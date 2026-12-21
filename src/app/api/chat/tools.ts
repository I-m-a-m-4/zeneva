import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { runForensicScan, summariseReport } from '@/lib/forensics';
import { computeBusinessRating, RATING_WINDOW_DAYS } from '@/lib/business-rating';
// Deterministic product matching and bulk arithmetic, shared with the importer. The
// model supplies names and percentages; these decide which product and what number, so
// a paraphrase can never resolve to the wrong row and no value is model-authored.
import { buildProductIndex } from '@/lib/import/match';
import { resolveOne } from '@/lib/import/cost-prices';
import { describeBulkOp, previewBulkOp } from '@/lib/import/bulk-ops';
import { performImageSearch } from '../images/search/route';
import {
  checkMarketPricesFromWeb,
  discoverWholesaleSuppliersFromWeb,
  lookupProductSpecFromWeb,
  resolveProductAlternativesFromWeb,
  scanNafdacSafetyAlertsFromWeb,
} from '@/lib/server/web-intelligence';
import {
  buildRefundPlan,
  isReceiptRefundedOrPartial,
  isRevenueReceipt,
  receiptNetLineQty,
  receiptNetProfit,
  receiptNetTotal,
  receiptRefundedAmount,
  receiptRefundStatus,
  REFUND_METHODS,
} from '@/lib/refunds';
import { normalizeMultiplier, resolveCatalogUnitPrice } from '@/lib/uom';
import {
  hasReceiptBalanceDue,
  normalizePaymentRecordMethod,
  receiptAmountPaid,
  receiptBalanceDue,
  receiptPaymentStatus,
} from '@/lib/payments';
import type { PricingTier, RefundMethod } from '@/types';

/**
 * Zen AI's toolkit.
 *
 * Split out of `route.ts` because it outgrew it — the route now only handles
 * auth, quotas and streaming.
 *
 * ── Two rules every tool here follows ──────────────────────────────────────
 *
 * 1. NEVER add a `.where()` that needs a composite index we do not ship in
 *    `firestore.indexes.json`. The receipts indexes cover
 *    `businessId + createdAt` (and `+ total`, `+ customer.id`) and nothing
 *    else. In particular there is NO `businessId + status + createdAt` index,
 *    so `status` is always filtered in memory. Adding it to the query makes
 *    the tool throw "The query requires an index" at runtime — which is what
 *    silently broke getSalesMetrics and getTopSellingProducts.
 *
 * 2. Every tool returns a plain object and never throws. Errors come back as
 *    `{ error }` so the model can explain them instead of killing the stream.
 *
 * Outputs carry a `type` discriminator the client switches on to render
 * generative UI (see `src/components/ai-insights/tool-renderer.tsx`):
 *   PROPOSAL       — write approval card
 *   PRODUCT_LIST   — POS-style product cards
 *   PRODUCT_PICKER — "did you mean…" disambiguation
 *   METRICS        — stat tiles
 *   TABLE          — ranked rows
 * Anything without a `type` is summarised by the model as prose.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86400000;

/** Firestore Timestamp | Date | ISO string | millis → millis (0 if unusable). */
function toMillis(value: any): number {
  if (!value) return 0;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value?.seconds === 'number') return value.seconds * 1000;
  // A Timestamp that has been through JSON — the Admin SDK's own serialised
  // shape. Without this it falls through to 0 and the receipt reads as undated.
  if (typeof value?._seconds === 'number') return value._seconds * 1000;
  return 0;
}

/**
 * Daily revenue buckets over a window, and an honest account of what did not fit.
 *
 * Every day-by-day tool needs this, and each used to inline it — which is how
 * two of them ended up *silently discarding* receipts. The old shape was
 * `if (buckets.has(key))`, so a receipt whose `createdAt` was unreadable (key
 * `1970-01-01`) or dated ahead of today simply vanished, and the tool then
 * reported the sum of the surviving buckets as the period's revenue. That is how
 * one tool could answer "millions in the last 7 days" while another answered
 * "₦22,090 across the last 90" from the same collection: the first bounded its
 * window explicitly, the second dropped whatever the buckets could not place and
 * never said so.
 *
 * A total that quietly excludes rows is worse than a total that admits a gap, so
 * the misses come back as counts for the caller to surface.
 */
function bucketByDay(
  receipts: any[],
  days: number,
): {
  /** Day key → revenue, oldest first. One entry per day in the window, zeros included. */
  daily: Map<string, number>;
  /** Receipts placed in a bucket. */
  counted: number;
  /** Receipts whose `createdAt` could not be read at all. */
  undated: number;
  /** Receipts dated after today — a wrong device clock or a bad backdate. */
  future: number;
  /** Receipts older than the window. Expected on a cache hit; not an error. */
  older: number;
  /**
   * Revenue of the receipts that are genuinely broken — undated or future-dated.
   * Deliberately excludes `older`, which is why this is not simply "everything
   * that missed a bucket": a receipt from before the window did not fail to be
   * placed, it was never in scope. `receiptsSince()` normally filters those out,
   * but a cache hit can hand over the whole book, and folding them in here would
   * make the note below announce most of the shop's lifetime takings as a data
   * problem. Zero means the day-by-day figures are whole.
   */
  brokenRevenue: number;
} {
  const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const now = Date.now();

  const daily = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) daily.set(dayKey(now - i * DAY_MS), 0);

  const todayKey = dayKey(now);
  const oldestKey = dayKey(now - (days - 1) * DAY_MS);

  let counted = 0, undated = 0, future = 0, older = 0, brokenRevenue = 0;

  for (const r of receipts) {
    const amount = receiptNetTotal(r);
    const ms = toMillis(r.createdAt);

    if (!ms) { undated++; brokenRevenue += amount; continue; }

    const key = dayKey(ms);
    if (key > todayKey) { future++; brokenRevenue += amount; continue; }
    if (key < oldestKey) { older++; continue; }

    daily.set(key, round2((daily.get(key) ?? 0) + amount));
    counted++;
  }

  return { daily, counted, undated, future, older, brokenRevenue: round2(brokenRevenue) };
}

/**
 * The sentence a tool adds when bucketing could not place everything. Null when
 * nothing was dropped, so a clean read carries no noise.
 */
function unplacedNote(b: ReturnType<typeof bucketByDay>, currency: string): string | null {
  const parts: string[] = [];
  if (b.undated) parts.push(`${b.undated} with no readable date`);
  if (b.future) parts.push(`${b.future} dated in the future (check the device clock)`);
  if (!parts.length) return null;
  return `${parts.join(' and ')} — ${currency}${b.brokenRevenue.toLocaleString()} of takings — could not be placed on a day and is excluded from the figures above. The day-by-day totals are therefore lower than this shop's true revenue.`;
}


const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Only settled receipts with net positive revenue count (paid + partially_refunded).
 *  Legacy docs have no status — treat those as paid. Unpaid/pending invoices, fully
 *  refunded sales, and opening/manual debt adjustments (`isDebtAdjustment`) are excluded. */
const isPaid = (r: any) => !r?.isDebtAdjustment && isRevenueReceipt(r);

/** Mirrors `src/app/(app)/reports/page.tsx` and `src/lib/reports-aggregates.ts` so Zen AI
 *  P&L figures match the Reports page to the exact kobo and never double-count inventory
 *  stock purchases or excluded capital outflows as operating expenses. */
function isPurchaseOutflow(exp: any): boolean {
  if (!exp) return false;
  const cat = String(exp.category || '').toLowerCase().trim();
  const type = String(exp.type || '').toLowerCase().trim();
  const expType = String(exp.expenseType || '').toLowerCase().trim();
  return (
    cat === 'supplier_payment' ||
    cat === 'procurement' ||
    cat === 'inventory_procurement' ||
    cat === 'purchase' ||
    cat === 'purchases' ||
    type === 'purchase' ||
    expType === 'purchase'
  );
}

const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  utilities: 'Utilities & Power',
  salaries: 'Staff Salaries & Wages',
  rent: 'Shop Rent & Lease',
  logistics: 'Logistics & Transport',
  marketing: 'Marketing & Ads',
  maintenance: 'Maintenance & Repairs',
  packaging: 'Bags & Packaging',
  inventory_freight: 'Stock Waybill & Freight',
  supplier_payment: 'Supplier Stock Payments',
  procurement: 'Supplier Stock Procurement',
  inventory_procurement: 'Inventory Procurement',
  petty_cash: 'Daily Petty Cash',
  taxes: 'Taxes & Levies',
  other: 'Other / General',
  general: 'General Expenses',
};

function formatExpenseCategory(raw: any): string {
  const key = String(raw || 'general').toLowerCase().trim();
  return EXPENSE_CATEGORY_LABELS[key] || key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function classifyPeriodExpenses(rows: any[]) {
  let operatingExpenses = 0;
  let operatingCount = 0;
  let supplierPurchases = 0;
  let supplierPurchasesCount = 0;
  let purchasesFromProfit = 0;
  let expensesFromProfit = 0;
  let profitReinvestmentsCount = 0;
  let excludedExpenses = 0;
  let excludedCount = 0;
  let pendingExpenses = 0;
  let pendingCount = 0;
  let totalLoggedOutflows = 0;

  const categoryMap = new Map<string, {
    category: string;
    label: string;
    amount: number;
    count: number;
    operatingAmount: number;
    stockPurchaseAmount: number;
    reinvestmentAmount: number;
    excludedAmount: number;
  }>();

  const normalizedItems: Array<{
    id: string;
    title: string;
    category: string;
    categoryLabel: string;
    amount: number;
    date: string;
    paymentMethod: string;
    deductionSource: string;
    status: string;
    isStockPurchase: boolean;
    treatment: 'operating_overhead' | 'stock_procurement' | 'profit_reinvestment' | 'excluded' | 'pending';
  }> = [];

  for (const exp of rows || []) {
    if (!exp) continue;
    const amt = Number(exp.amount) || 0;
    const status = String(exp.status || 'paid').toLowerCase();
    const source = String(exp.deductionSource || 'revenue').toLowerCase();
    const purchase = isPurchaseOutflow(exp);
    const catKey = String(exp.category || 'general').toLowerCase().trim();
    const catLabel = formatExpenseCategory(catKey);
    const t = toMillis(exp.date ?? exp.createdAt);
    const dateStr = t > 0 ? new Date(t).toISOString().split('T')[0] : '';

    let treatment: 'operating_overhead' | 'stock_procurement' | 'profit_reinvestment' | 'excluded' | 'pending';

    if (status === 'pending') {
      pendingExpenses += amt;
      pendingCount += 1;
      treatment = 'pending';
    } else {
      totalLoggedOutflows += amt;
      if (source === 'excluded') {
        excludedExpenses += amt;
        excludedCount += 1;
        treatment = 'excluded';
      } else if (source === 'net_profit') {
        profitReinvestmentsCount += 1;
        if (purchase) purchasesFromProfit += amt;
        else expensesFromProfit += amt;
        treatment = 'profit_reinvestment';
      } else if (purchase) {
        supplierPurchases += amt;
        supplierPurchasesCount += 1;
        treatment = 'stock_procurement';
      } else {
        operatingExpenses += amt;
        operatingCount += 1;
        treatment = 'operating_overhead';
      }

      const bucket = categoryMap.get(catKey) || {
        category: catKey,
        label: catLabel,
        amount: 0,
        count: 0,
        operatingAmount: 0,
        stockPurchaseAmount: 0,
        reinvestmentAmount: 0,
        excludedAmount: 0,
      };
      bucket.amount = round2(bucket.amount + amt);
      bucket.count += 1;
      if (treatment === 'operating_overhead') bucket.operatingAmount = round2(bucket.operatingAmount + amt);
      else if (treatment === 'stock_procurement') bucket.stockPurchaseAmount = round2(bucket.stockPurchaseAmount + amt);
      else if (treatment === 'profit_reinvestment') bucket.reinvestmentAmount = round2(bucket.reinvestmentAmount + amt);
      else if (treatment === 'excluded') bucket.excludedAmount = round2(bucket.excludedAmount + amt);
      categoryMap.set(catKey, bucket);
    }

    normalizedItems.push({
      id: exp.id || '',
      title: exp.title || exp.description || catLabel,
      category: catKey,
      categoryLabel: catLabel,
      amount: round2(amt),
      date: dateStr,
      paymentMethod: exp.paymentMethod || 'cash',
      deductionSource: source,
      status,
      isStockPurchase: purchase,
      treatment,
    });
  }

  const profitReinvestments = round2(purchasesFromProfit + expensesFromProfit);
  const byCategory = [...categoryMap.values()]
    .sort((a, b) => b.amount - a.amount)
    .map((c) => ({
      ...c,
      sharePct: totalLoggedOutflows > 0 ? round2((c.amount / totalLoggedOutflows) * 100) : 0,
    }));

  const topExpenses = normalizedItems
    .filter((i) => i.status !== 'pending')
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 10);

  return {
    operatingExpenses: round2(operatingExpenses),
    operatingCount,
    supplierPurchases: round2(supplierPurchases),
    supplierPurchasesCount,
    purchasesFromProfit: round2(purchasesFromProfit),
    expensesFromProfit: round2(expensesFromProfit),
    profitReinvestments,
    profitReinvestmentsCount,
    excludedExpenses: round2(excludedExpenses),
    excludedCount,
    pendingExpenses: round2(pendingExpenses),
    pendingCount,
    totalLoggedOutflows: round2(totalLoggedOutflows),
    byCategory,
    topExpenses,
    normalizedItems,
  };
}

/**
 * A service has no stock to run out of.
 *
 * Services live in the same `products` collection and carry `stock: 0` because
 * the field is shared, not because there is none left. Every stock alert has to
 * skip them, or Zen AI tells an owner to restock a haircut and buries the items
 * that genuinely did run out. Mirrors `isService` on the inventory page.
 */
const isServiceItem = (p: any) =>
  p?.categoryType === 'service' ||
  String(p?.category ?? '').toLowerCase() === 'service' ||
  String(p?.category ?? '').toLowerCase() === 'services';

const PERIOD_DAYS: Record<string, number> = {
  today: 1, yesterday: 1, last7days: 7, last30days: 30, last90days: 90, thisMonth: 31, lastMonth: 31,
};

/** Resolve a named period to an absolute [start, end) window. */
function periodRange(period: string): { start: Date; end: Date; label: string } {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (period) {
    case 'today':
      return { start: midnight, end: new Date(midnight.getTime() + DAY_MS), label: 'Today' };
    case 'yesterday':
      return { start: new Date(midnight.getTime() - DAY_MS), end: midnight, label: 'Yesterday' };
    case 'last7days':
      return { start: new Date(now.getTime() - 7 * DAY_MS), end: now, label: 'Last 7 days' };
    case 'last30days':
      return { start: new Date(now.getTime() - 30 * DAY_MS), end: now, label: 'Last 30 days' };
    case 'last90days':
      return { start: new Date(now.getTime() - 90 * DAY_MS), end: now, label: 'Last 90 days' };
    case 'thisMonth':
      return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: now, label: 'This month' };
    case 'lastMonth':
      return {
        start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
        end: new Date(now.getFullYear(), now.getMonth(), 1),
        label: 'Last month',
      };
    default:
      return { start: midnight, end: new Date(midnight.getTime() + DAY_MS), label: 'Today' };
  }
}

/**
 * Similarity of a query to a product name, 0..1.
 *
 * Deliberately simple (no dependency): exact > prefix > substring > shared
 * word > character bigram overlap. Good enough to catch typos and short forms
 * ("cetaphil" → "Cetaphil Moisturizing Cream 250g") which is all the
 * disambiguation picker needs.
 */
/**
 * Least-squares fit over an evenly-spaced series.
 *
 * Deliberately plain: a straight line through daily takings is honest about
 * being a run-rate, where a fancier model would imply a precision this data
 * does not have. `r2` is reported so callers can label their own confidence
 * rather than presenting every projection as equally sound.
 */
function linearFit(values: number[]): { slope: number; intercept: number; r2: number } {
  const n = values.length;
  if (n < 2) return { slope: 0, intercept: values[0] ?? 0, r2: 0 };
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (values[i] - meanY);
    den += (i - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    ssRes += (values[i] - (intercept + slope * i)) ** 2;
    ssTot += (values[i] - meanY) ** 2;
  }
  // A flat series has no variance to explain; calling that a perfect fit would
  // be misleading, so report no confidence instead of dividing by zero.
  const r2 = ssTot === 0 ? 0 : Math.max(0, 1 - ssRes / ssTot);
  return { slope, intercept, r2 };
}

/**
 * How far a projection can be trusted. Past a few months a POS history is a
 * run-rate and nothing more, so the label has to say so — the model quotes
 * this rather than inventing its own hedge.
 */
function horizonConfidence(days: number, r2: number, daysWithSales: number): { level: string; caveat: string } {
  if (days <= 30 && r2 >= 0.5 && daysWithSales >= 14) {
    return { level: 'reasonable', caveat: 'Short-horizon projection from a clear trend. Still an estimate, not a promise.' };
  }
  if (days <= 90) {
    return { level: 'rough', caveat: 'A quarter out is a rough run-rate. It assumes trading conditions hold.' };
  }
  if (days <= 365) {
    return { level: 'speculative', caveat: 'A year out from till data is speculative. It ignores seasonality, price changes, competition and anything you plan to do differently.' };
  }
  return {
    level: 'illustrative only',
    caveat:
      'Beyond a year this is arithmetic, not a forecast — it just repeats your current run-rate. Real multi-year outcomes depend on decisions and conditions no sales history can see. Treat it as a "if nothing at all changes" figure.',
  };
}

function similarity(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  const t = (target ?? '').trim().toLowerCase();
  if (!q || !t) return 0;
  if (q === t) return 1;
  if (t.startsWith(q)) return 0.95;
  if (t.includes(q)) return 0.85;

  const stopWords = new Set(['the', 'and', 'for', 'with', 'into', 'of', 'in', 'on', 'at', 'to', 'a', 'an', 'is', 'are', 'services', 'kit']);
  const filterWord = (w: string) => w.length > 2 && !stopWords.has(w);
  const qWords = q.split(/\s+/).filter(filterWord);
  const tWords = t.split(/\s+/).filter(filterWord);

  let qLen = 0;
  qWords.forEach((w) => { qLen += w.length; });

  const shared = qWords.filter((w) => tWords.some((tw) => {
    if (w === tw) return true;
    if (w.length > 2 && tw.length > 2 && (tw.startsWith(w) || w.startsWith(tw))) return true;
    return false;
  }));

  let sharedLen = 0;
  shared.forEach((w) => { sharedLen += w.length; });

  const bigrams = (s: string) => {
    const out = new Set<string>();
    for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
    return out;
  };
  const a = bigrams(q);
  const b = bigrams(t);
  let overlap = 0;
  if (a.size && b.size) {
    a.forEach((g) => { if (b.has(g)) overlap++; });
  }
  const bigramScore = (a.size && b.size) ? (2 * overlap) / (a.size + b.size) : 0;

  const wordScore = shared.length ? 0.5 + 0.3 * (sharedLen / Math.max(qLen, 1)) + (bigramScore * 0.1) : 0;

  return Math.max(wordScore, bigramScore);
}

/** Trim a product doc to what the UI card and the model actually need. */
function slimProduct(p: any) {
  const wholesale =
    typeof p.wholesalePrice === 'number' && Number.isFinite(p.wholesalePrice) && p.wholesalePrice > 0
      ? p.wholesalePrice
      : undefined;
  const uoms = Array.isArray(p.uomConversions) && p.uomConversions.length > 0
    ? p.uomConversions
        .filter((u: any) => u && typeof u.unitName === 'string' && u.unitName.trim())
        .map((u: any) => ({
          unitName: String(u.unitName).trim(),
          multiplier: Number(u.multiplier) || 1,
          ...(typeof u.price === 'number' && Number.isFinite(u.price) && u.price > 0 ? { price: u.price } : {}),
          ...(typeof u.wholesalePrice === 'number' && Number.isFinite(u.wholesalePrice) && u.wholesalePrice > 0
            ? { wholesalePrice: u.wholesalePrice }
            : {}),
          ...(typeof u.barcode === 'string' && u.barcode.trim() ? { barcode: u.barcode.trim() } : {}),
        }))
    : undefined;

  return {
    id: p.id,
    name: p.name ?? 'Unnamed',
    sku: p.sku ?? null,
    category: p.category ?? null,
    categoryType: p.categoryType ?? 'product',
    price: p.price ?? 0,
    ...(wholesale !== undefined ? { wholesalePrice: wholesale } : {}),
    costPrice: p.costPrice ?? null,
    stock: p.stock ?? 0,
    lowStockThreshold: p.lowStockThreshold ?? 5,
    imageUrl: p.imageUrl ?? null,
    baseUnit: p.baseUnit ?? null,
    ...(uoms && uoms.length > 0 ? { uomConversions: uoms } : {}),
    expiryDate: p.expiryDate ? new Date(toMillis(p.expiryDate)).toISOString() : null,
  };
}

type Stat = { label: string; value: any; format?: 'currency' | 'percent' | 'number' | 'text' };

/**
 * Build the card half of a `PRODUCT_TABLE` result.
 *
 * Five tools answer questions that are *about products* — reorder list, margins,
 * best and worst sellers, stockout forecast — but used to return only `columns`
 * and `rows`, so the chat rendered a spreadsheet where the owner expected the
 * product cards they see everywhere else in the app. These results now carry
 * both shapes: `products` for the card view, `columns`/`rows` untouched for the
 * table view, and the reader picks. Keeping the table payload byte-identical is
 * deliberate — the toggle can always fall back to the view that already worked.
 *
 * `stats` is the tool-specific half of each card: whatever figures made the row
 * worth showing. It is a generic label/value/format list so ProductCard renders
 * it without knowing which tool produced it.
 *
 * `p` may be undefined: a top seller can be deleted from the catalogue while its
 * receipts survive, and the name on the receipt is then all that is left. Those
 * are marked `deleted` so the card can say so instead of showing a real product
 * priced at zero with no stock.
 */
function productCards(
  entries: Array<{ p?: any; name?: string; stats: Stat[]; sources?: Array<{ title: string; url: string }> }>,
) {
  return entries.map(({ p, name, stats, sources }) => {
    const cleanSources = Array.isArray(sources) && sources.length > 0 ? sources.slice(0, 3) : undefined;
    return p
      ? { ...slimProduct(p), stats, ...(cleanSources ? { sources: cleanSources } : {}) }
      : {
          id: `deleted:${name ?? 'unknown'}`,
          name: name ?? 'Unnamed',
          sku: null, category: null, categoryType: 'product',
          price: null, costPrice: null, stock: null, lowStockThreshold: 5,
          imageUrl: null, baseUnit: null, expiryDate: null,
          deleted: true, stats,
          ...(cleanSources ? { sources: cleanSources } : {}),
        };
  });
}

type Ctx = {
  db: Firestore;
  businessId: string;
  currency: string;
  /**
   * Whether the shop has opted in to the business rating
   * (`settings.ratingEnabled`). False means `getBusinessRating` refuses rather
   * than scores — see the note on that tool.
   */
  ratingEnabled: boolean;
};

// ─────────────────────────────────────────────────────────────────────────────
/**
 * Every route `linkToPage` may point at, kept in sync with the actual
 * `src/app/(app)/**\/page.tsx` tree by hand. Missing a real page here is what
 * turned "open bulk import" into two identical red error cards instead of one
 * useful link — keep this list honest when a route is added or removed.
 *
 * `/onboarding` is the one real page deliberately left out: it is the pre-setup
 * flow, not somewhere to send an owner who is already trading.
 */
const APP_ROUTES = new Set([
  '/dashboard', '/reports', '/inventory', '/inventory/add', '/inventory/debts',
  '/inventory/details', '/inventory/stock-take', '/inventory/suppliers',
  '/inventory/suppliers/orders', '/inventory/troubleshoot', '/customers',
  '/customers/details', '/receipts', '/invoices', '/expenses', '/purchases',
  '/audit-log', '/settings', '/settings/branches', '/users', '/online-orders',
  '/product-items', '/achievements', '/billing', '/notifications',
  '/terminal-alerts', '/support', '/storefront', '/referrals', '/cameras',
  '/vision', '/sales/pos/select-products', '/sales/pos/customer',
  '/sales/pos/payment', '/sales/pos/review', '/ai-insights',
  '/ai-insights/use-cases',
]);

/** One-line context shown under the link card, keyed by the same paths. */
const ROUTE_HINTS: Record<string, string> = {
  '/inventory': 'Smart Import (7 sources), Deleted Products archive, Auto Reorder PO, and stock controls.',
  '/inventory/add': 'Add one product with Base Unit, Units of Measure (UoM/grouped pricing), wholesale price, serials, and Auto-Fill Details.',
  '/inventory/details': 'Edit a product, set grouped/pack UoM & wholesale prices, or inspect Stock History.',
  '/inventory/debts': 'Unpaid supplier balances.',
  '/inventory/stock-take': 'Visual Stock Take — snap a photo of your shelves to count and reconcile stock.',
  '/inventory/suppliers': 'Manage wholesale suppliers and distributor contacts.',
  '/inventory/suppliers/orders': 'Supplier purchase orders and incoming restock deliveries.',
  '/inventory/troubleshoot': 'Data health checks for inventory records.',
  '/reports': 'Sales, inventory, Profit & Loss (4 financial tiers), and Retail vs. Wholesale analytics.',
  '/receipts': 'Every past sale, split tender details, Sales Smart Import, returns/voids, and manual receipt reprints.',
  '/invoices': 'Outstanding and paid B2B invoices and pro-forma quotations.',
  '/expenses': 'Operating expenses, profit reinvestments/drawings, and supplier purchases.',
  '/purchases': 'Supplier purchase orders and stock restock logs.',
  '/customers': 'Customer directory, loyalty points, debt book, and Customer Smart Import.',
  '/settings': 'Store profile, Wholesale Pricing Mode toggle (Appearance & Personalization tabs), printers, Business Rating, and Zeneva Terminal.',
  '/settings/branches': 'Manage multi-branch locations, copy catalogs, and inspect per-branch stats.',
  '/audit-log': 'Every change, void, backdated sale, reprint, and loss-prevention finding.',
  '/terminal-alerts': 'Live bank transfer alerts and Paystack DVA chimes from Zeneva Terminal.',
  '/users': 'Invite staff, assign roles/export access, and map staff to branches.',
  '/storefront': 'Configure your public e-commerce storefront and WhatsApp order routing.',
  '/online-orders': 'Track incoming orders placed on your online storefront.',
  '/sales/pos/select-products': 'Start a new sale, switch Retail/Wholesale mode, or pick Base/Pack/Carton UoM.',
};

/**
 * Walkthroughs for things the app does through a dialog or a multi-step page,
 * where there is no single route to link to. Written from the actual UI — the
 * CSV header list below is `HEADER_MAPPINGS` in
 * `src/components/inventory/import-dialog.tsx`, so update both together.
 *
 * The model picks a topic; it never writes the steps itself. An invented
 * walkthrough for a screen that does not look like that is worse than no
 * answer, because the owner goes looking for a button that isn't there.
 */
const WORKFLOWS: Record<string, { title: string; intro: string; steps: string[]; href?: string; hrefLabel?: string; tips?: string[] }> = {
  groupedPricing: {
    title: 'Set up grouped, pack, or carton prices (Units of Measure)',
    intro: 'In Zeneva, grouped / multi-unit pricing (selling by Sachet, Piece, Pack of 12, Carton, or Box) lives under Inventory Configuration → Units of Measure (UoM) on each product.',
    steps: [
      'Open Inventory and tap Add Product (or open an existing product to edit it).',
      'Scroll to Inventory Configuration → Units of Measure (UoM).',
      'Set Base Unit to the smallest individual unit you stock (e.g. Piece, Sachet, Bottle). All stock is tracked in base units.',
      'Tap Add UoM, enter Unit Name (e.g. Pack of 12, Carton, Box) and Contains (multiplier) (how many base units are inside 1 pack/carton).',
      'Enter an explicit retail Price (Opt.) for that pack/group — or leave it blank to auto-multiply Base Price × Multiplier. Optionally scan a Pack Barcode (Opt.) so scanning the carton adds the pack straight to cart.',
      'Save. At the POS, cashiers can tap the unit pills (Piece vs. Pack vs. Carton) on the item card and Zeneva prices it automatically and deducts exact base units.',
    ],
    tips: [
      'If you also want different Retail vs. Wholesale prices per pack, turn on Wholesale Pricing Mode in Settings → Appearance (or Personalization).',
      'Smart Importer also understands pack/UoM and Wholesale Price columns when bulk importing from Excel or CSV.',
    ],
    href: '/inventory/add',
    hrefLabel: 'Open Add Product',
  },
  wholesalePricing: {
    title: 'Enable Wholesale Pricing Mode & Retail/Wholesale tiers',
    intro: 'Wholesale Mode unlocks dedicated wholesale prices per base unit and per UoM pack, a 1-click Retail/Wholesale POS switcher, and Retail vs. Wholesale analytics in Reports.',
    steps: [
      'Open Settings → Appearance (instant toggle) or Settings → Personalization and switch on Wholesale Pricing Mode.',
      'Open any product in Inventory (or Add Product) and fill in Wholesale Price (Opt.) — plus optional wholesale prices inside each UoM Pack/Carton row. Items left blank automatically fall back to retail price.',
      'On the POS Select Products screen, use the Retail / Wholesale toggle at the top to switch the whole cart between retail and wholesale rates in one click.',
      'Open Reports to inspect the Retail vs. Wholesale analytics card for margin tradeoffs, pack share, top wholesale buyers, and cashier wholesale activity.',
    ],
    tips: [
      'Units of Measure (Pack, Box, Carton) stay available even if Wholesale Pricing Mode is switched off.',
      'Ask me about any product and I will show its retail price, wholesale price, and UoM pack pricing if configured.',
    ],
    href: '/settings',
    hrefLabel: 'Open Settings',
  },
  bulkImport: {
    title: 'Bulk import Inventory, Customers, or Sales (Smart Importer)',
    intro: 'Smart Importer lives right behind the Import button on Inventory, Customers, and Receipts — no fixed CSV template required.',
    steps: [
      'Open Inventory (for products), Customers (for clients), or Receipts (for past sales) and tap Import at the top.',
      'Pick any of the 7 sources: Excel (.xlsx/.xls) or CSV, Paste data (Excel, Sheets, or WhatsApp), Photo of your stock/sheet, Supplier invoice/waybill, Just describe it in plain text, Another program (desktop migration), or Scan barcodes.',
      'Review the auto-matched column mapping (Name, Retail Price, Wholesale Price, Cost Price, Stock, SKU/Barcode, Category, Base Unit, etc.) and adjust anything needed.',
      'Check the preview — existing products are matched instead of duplicated — then confirm to import.',
    ],
    tips: [
      'Excel (.xlsx/.xls) files work directly without converting to CSV first.',
      'Exports from WooCommerce, Shopify, QuickBooks, Sage, Tally, or handwritten sheets are mapped automatically.',
    ],
    href: '/inventory',
    hrefLabel: 'Open Inventory',
  },
  shadowMigration: {
    title: 'Migrate from an old desktop POS (Shadow Migration)',
    intro: 'On the Zeneva Desktop app, Shadow Migration captures products, customers, and sales directly from your legacy POS screens without hunting for CSV exports.',
    steps: [
      'Open Inventory and tap Import, then choose "Another program" (desktop screen capture) or open the Shadow Migration inbox in the desktop title bar.',
      'Keep your old POS software open as you browse your catalog, customer list, or sales tables.',
      'Review the staged candidates in the Shadow Inbox dialog — duplicates already in Zeneva are flagged automatically.',
      'Select the clean rows and approve import to bring them straight into Zeneva.',
    ],
    href: '/inventory',
    hrefLabel: 'Open Inventory',
  },
  splitPayment: {
    title: 'Split Tender payments & Backdated sales',
    intro: 'Cashiers can combine multiple payment methods on one receipt, and admins/owners can backdate missed sales safely.',
    steps: [
      'On the POS, pick products (and UoM unit/Retail or Wholesale tier) and attach a customer if needed.',
      'On the Payment step, pick Cash, POS Card, Bank Transfer, Invoice — or choose Split Payment to enter exact Cash + Transfer + Card amounts.',
      'To record a missed sale from an earlier day, admins/owners can enable Backdate Sale (Admin/Owner Only) and pick the past date (this is flagged in the Audit Log).',
      'On Review, verify the split breakdown and tap Complete Sale.',
    ],
    href: '/sales/pos/select-products',
    hrefLabel: 'Open POS',
  },
  reprintReceipt: {
    title: 'Print, reprint, or share a receipt',
    intro: 'Receipts can be auto-printed on 58mm/80mm thermal printers, downloaded as PDF, shared to WhatsApp, or manually reprinted later.',
    steps: [
      'Right after a sale, tap Print Receipt (or configure Auto-Print in Settings → System / Printers).',
      'To reprint an older receipt, open Receipts and search by receipt number, customer, payment method, or amount.',
      'Open the receipt details view and tap Print / Reprint (or Share via WhatsApp / PDF).',
    ],
    tips: ['Every manual reprint is logged for store accountability and receipt print analytics.'],
    href: '/receipts',
    hrefLabel: 'Open Receipts',
  },
  deletedArchive: {
    title: 'Find Archived or restore Deleted Products',
    intro: 'Discontinued items can be archived out of daily POS view, and deleted products keep recovery snapshots in the Deleted Products dialog.',
    steps: [
      'Open Inventory.',
      'To view discontinued items, tap Filter and switch from Active Products Only to Discontinued / Archived (or All Items).',
      'To audit or restore deleted products, open Filter → Deleted Products (Archive)... OR tap Tools → Deleted Products at the top of Inventory.',
      'Pick any deleted snapshot to review who deleted it, its last stock/price, or restore it.',
    ],
    href: '/inventory',
    hrefLabel: 'Open Inventory',
  },
  visualStockTake: {
    title: 'Run a Visual Stock Take with your camera',
    intro: 'Use Visual Stock Take to count physical shelves by photo and reconcile discrepancies in one tap.',
    steps: [
      'Open Inventory → Tools → Visual Stock Take (or go directly to Visual Stock Take).',
      'Take a photo of your shelf or carton with your camera (or upload an image).',
      'Zeneva’s proprietary visual AI model detects and counts items on the shelf and compares them to your live stock records.',
      'Review any variance and apply the reconciliation adjustment.',
    ],
    tips: ['Note: Search Web for Image & Auto-Fill Details inside Add/Edit Product are for fetching packaging photos and specs, not counting shelf stock.'],
    href: '/inventory/stock-take',
    hrefLabel: 'Open Visual Stock Take',
  },
  zenevaTerminal: {
    title: 'Set up Zeneva Terminal automated bank transfer alerts',
    intro: 'Zeneva Terminal gives your store a permanent Paystack static transfer account that chimes and verifies customer transfers automatically at POS checkout.',
    steps: [
      'First add and save your Business Phone Number (+234...) in Settings → General → Business Profile.',
      'Open Settings → Financials and click Activate Zeneva Terminal to provision your Dedicated Virtual Account.',
      'At POS checkout, choose Bank Transfer to show the store account details — Zeneva verifies incoming transfers and chimes automatically.',
      'Monitor all incoming transfer confirmations anytime on the Terminal Alerts page.',
    ],
    href: '/terminal-alerts',
    hrefLabel: 'Open Terminal Alerts',
  },
  serialNumbers: {
    title: 'Track IMEI & Serial Numbers on products and sales',
    intro: 'Devices and electronics support per-unit serial/IMEI tracking from inventory intake right onto the receipt.',
    steps: [
      'Open Inventory → Add Product (or edit a product) in a serial-enabled category.',
      'Scroll to Electronics IMEI & Serial Numbers and enter each IMEI or serial number (one per line or comma-separated).',
      'Save the product. At POS checkout, the cashier scans or picks the exact IMEI/serial being sold, and it prints directly on the customer receipt.',
    ],
    href: '/inventory/add',
    hrefLabel: 'Add Serialized Product',
  },
  recordSale: {
    title: 'Record a sale on the POS',
    intro: 'Four steps, and you can leave at any point without losing the basket.',
    steps: [
      'Open the POS and pick your products — scan a barcode (including UoM pack barcodes), pick Retail or Wholesale mode, select Base Unit vs. Pack/Carton, or search by name.',
      'Attach a customer (for loyalty points, debt tracking, or wholesale history), or continue as a walk-in.',
      'Take payment: Cash, Card, Bank Transfer (with Zeneva Terminal auto-check), Invoice (Pay Later), or Split Payment — plus optional Admin/Owner Backdate Sale.',
      'Review and confirm. Stock deducts in exact base units and the receipt is ready to print or send on WhatsApp.',
    ],
    tips: [
      'A sale can be held and resumed later if a customer steps away.',
      'Selling offline is fine — it writes locally and syncs automatically when you reconnect.',
    ],
    href: '/sales/pos/select-products',
    hrefLabel: 'Start a sale',
  },
  addProduct: {
    title: 'Add a single product (with Auto-Fill & UoM)',
    intro: 'For one item at a time. Use Smart Import for a whole catalogue.',
    steps: [
      'Open Inventory and tap Add Product.',
      'Type the product name or scan its barcode, then optionally tap Auto-Fill Details to pull brand, specs, base unit, suggested pack UoM, and image automatically.',
      'Set Base Unit (e.g. Piece, Sachet) and optionally add Units of Measure (Pack, Carton) under Inventory Configuration for grouped/pack pricing.',
      'Fill in Retail Price (and optional Wholesale Price if Wholesale Mode is on), Cost Price, Stock, Low Stock Threshold, and optional Expiry or IMEI/Serial numbers.',
      'Save.',
    ],
    href: '/inventory/add',
    hrefLabel: 'Add a product',
  },
  lowStockThreshold: {
    title: 'Set up low stock warnings',
    intro: 'Each product carries its own threshold, so fast movers can warn earlier.',
    steps: [
      'Open Inventory and pick the product.',
      'Set its low stock threshold to the count where you want to be warned.',
      'Save. It appears in low-stock alerts and Auto Reorder PO as soon as it drops to that number.',
    ],
    tips: ['Ask me "what should I restock?" and I can suggest thresholds from how fast each item actually sells.'],
    href: '/inventory',
    hrefLabel: 'Open Inventory',
  },
  addBranch: {
    title: 'Add a branch',
    intro: 'Each branch keeps its own stock counts and its own sales figures.',
    steps: [
      'Open Settings → Organization / Branches (or /settings/branches).',
      'Add the branch with its name, location, and optional catalog copy from primary branch.',
      'Assign staff to it from the Users page.',
      'Switch active branches anytime from the selector in the header.',
    ],
    href: '/settings/branches',
    hrefLabel: 'Manage branches',
  },
  refund: {
    title: 'Process a full or partial sale refund',
    intro: 'Refunds keep the original receipt intact with a full audit trail, optional restocking (for sellable vs. damaged goods), and automatic net-revenue reconciliation.',
    steps: [
      'Open Receipts (/receipts) and find the sale by receipt number, customer, item, or amount.',
      'Open the receipt preview drawer (or click the ⋯ menu / Open Full Page) and tap Process Refund.',
      'Choose Full Refund or Partial / Item Return (pick exact returned quantities per item).',
      'Toggle "Restock returned items to inventory" ON for sellable returns (respects pack/carton UoM multipliers) or OFF for damaged/expired items.',
      'Pick Refund Method (Cash, Bank Transfer, Card, or Store Credit), select a Reason, and confirm. You can also ask me right here — e.g. "refund receipt #rec-1234" — and I will prepare an approval card.',
    ],
    tips: [
      'Use Process Refund for genuine customer returns so you keep a permanent audit trail; use Void Sale only to completely erase a cashier mistake.',
    ],
    href: '/receipts',
    hrefLabel: 'Open Receipts',
  },
  addStaff: {
    title: 'Add a staff member',
    intro: 'Staff get their own login, and their role/permissions decide what they can reach.',
    steps: [
      'Open the Users page and invite the staff member.',
      'Choose their role and permissions (including voiding sales or exporting data).',
      'Assign them to a branch if you run more than one.',
      'They set their own password on first sign-in.',
    ],
    tips: ['Every action a staff member takes is recorded in the audit log against their name.'],
    href: '/users',
    hrefLabel: 'Open Users',
  },
  invoice: {
    title: 'Send an invoice',
    intro: 'For customers paying later rather than at the counter.',
    steps: [
      'Open Invoices and create a new one.',
      'Pick the customer and add the items.',
      'Set the due date.',
      'Save and send it as PDF or WhatsApp. It shows as outstanding until you record payment.',
    ],
    tips: ['Ask me "who owes me money?" for everything outstanding, oldest first.'],
    href: '/invoices',
    hrefLabel: 'Open Invoices',
  },
  stocktake: {
    title: 'Do a stock count',
    intro: 'Bringing the system in line with what is physically on the shelf.',
    steps: [
      'Count what you actually have — manually category by category, or with Visual Stock Take (/inventory/stock-take) using your camera.',
      'Ask me for the current count of anything as you go.',
      'Where they differ, tell me the real number and I will draw up an adjustment for you to approve.',
      'Approving it corrects the count and records why in the audit log.',
    ],
    tips: ['I never change stock myself — you approve every adjustment, and it is re-checked against live data at that moment.'],
    href: '/inventory/stock-take',
    hrefLabel: 'Open Visual Stock Take',
  },
  loyalty: {
    title: 'Run customer loyalty',
    intro: 'Points accrue on sales and can be redeemed against future ones.',
    steps: [
      'Turn loyalty on in Settings → Storefront & Loyalty and set what a point is worth.',
      'Attach a customer to sales at the POS so their points accrue.',
      'Points build automatically as they spend.',
      'Redeem them at payment time on a later sale.',
    ],
    href: '/customers',
    hrefLabel: 'Open Customers',
  },
};

function buildZenTools({ db, businessId, currency, ratingEnabled }: Ctx) {
  // Per-request caches. A single turn can call six tools that all need the
  // same receipts; without this that is six identical Firestore reads.
  let productCache: any[] | null = null;
  let businessCache: any | null = null;
  const receiptCache = new Map<number, any[]>();

  async function loadBusinessSettings(): Promise<any> {
    if (businessCache !== null) return businessCache;
    try {
      const snap = await db.collection('businessInstances').doc(businessId).get();
      businessCache = snap?.exists ? (snap.data()?.settings ?? {}) : {};
    } catch {
      businessCache = {};
    }
    return businessCache;
  }

  async function allProducts(): Promise<any[]> {
    if (productCache) return productCache;
    const snap = await db.collection('products').where('businessId', '==', businessId).get();
    productCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return productCache;
  }

  /** Receipts created within the last `days`. Widest window wins the cache. */
  async function receiptsSince(days: number): Promise<any[]> {
    const cached = [...receiptCache.entries()].find(([d]) => d >= days);
    if (cached) {
      const cutoff = Date.now() - days * DAY_MS;
      return cached[1].filter((r) => toMillis(r.createdAt) >= cutoff);
    }
    const start = new Date(Date.now() - days * DAY_MS);
    const snap = await db
      .collection('receipts')
      .where('businessId', '==', businessId)
      .where('createdAt', '>=', Timestamp.fromDate(start))
      .get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    receiptCache.set(days, rows);
    return rows;
  }

  /** Paid receipts inside an absolute window. */
  async function paidBetween(start: Date, end: Date): Promise<any[]> {
    const days = Math.max(1, Math.ceil((Date.now() - start.getTime()) / DAY_MS));
    const rows = await receiptsSince(days);
    const s = start.getTime();
    const e = end.getTime();
    return rows.filter((r) => {
      const t = toMillis(r.createdAt);
      return t >= s && t < e && isPaid(r);
    });
  }

  let expenseCache: any[] | null = null;
  async function getExpenses(): Promise<any[]> {
    if (expenseCache) return expenseCache;
    try {
      const snap = await db.collection('expenses')
        .where('businessId', '==', businessId)
        .get();
      expenseCache = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
    } catch {
      expenseCache = [];
    }
    return expenseCache;
  }

  /** Expenses inside an absolute window. */
  async function expensesBetween(start: Date, end: Date): Promise<any[]> {
    const all = await getExpenses();
    const s = start.getTime();
    const e = end.getTime();
    return all.filter((exp: any) => {
      const t = toMillis(exp.date ?? exp.createdAt);
      return t >= s && t < e;
    });
  }

  /** Units sold per productId over `days`, for velocity maths. */
  async function unitsSold(days: number): Promise<Map<string, number>> {
    const rows = (await receiptsSince(days)).filter(isPaid);
    const sold = new Map<string, number>();
    for (const r of rows) {
      for (const item of r.items ?? []) {
        if (!item?.productId) continue;
        sold.set(item.productId, (sold.get(item.productId) ?? 0) + (item.quantity ?? 0));
      }
    }
    return sold;
  }

  const money = (label: string, value: number, hint?: string) => ({
    label, value: round2(value), format: 'currency' as const, currency, hint,
  });
  const count = (label: string, value: number, hint?: string) => ({
    label, value, format: 'number' as const, hint,
  });
  const percent = (label: string, value: number, hint?: string) => ({
    label, value: round2(value), format: 'percent' as const, hint,
  });

  const fail = (what: string, e: any) => ({ error: `${what}: ${e?.message ?? 'unknown error'}` });

  return {
    // ═══════════════════════════════════════════════════════════════════════
    // INVENTORY — read
    // ═══════════════════════════════════════════════════════════════════════

    queryExpenses: tool({
      description: 'Retrieve operating expenses and profit deductions logged by the business. Can filter by period (today, yesterday, last7days, last30days, thisMonth, lastMonth, or all).',
      inputSchema: z.object({
        period: z.enum(['today', 'yesterday', 'last7days', 'last30days', 'last90days', 'thisMonth', 'lastMonth', 'all']).default('all').describe('Time period for expenses. Defaults to all.'),
        limit: z.number().min(1).max(200).default(50).describe('Max results to fetch.'),
      }),
      execute: async ({ period, limit }) => {
        try {
          let rows: any[] = [];
          let periodLabel = 'All Time';
          if (period && period !== 'all') {
            const { start, end, label } = periodRange(period);
            periodLabel = label;
            rows = await expensesBetween(start, end);
          } else {
            rows = await getExpenses();
          }

          const classified = classifyPeriodExpenses(rows);
          const expenses = rows.slice(0, limit).map((data: any) => {
            const amount = Number(data.amount) || 0;
            let date = '';
            const t = toMillis(data.date ?? data.createdAt);
            if (t > 0) {
              date = new Date(t).toISOString().split('T')[0];
            }

            return {
              id: data.id,
              title: data.title || data.description || 'Expense',
              amount,
              category: data.category || 'general',
              categoryLabel: formatExpenseCategory(data.category),
              date,
              paymentMethod: data.paymentMethod || 'cash',
              status: data.status || 'paid',
              isStockPurchase: isPurchaseOutflow(data),
              deductFromCashDrawer: Boolean(data.deductFromCashDrawer),
              deductionSource: data.deductionSource || (data.deductFromCashDrawer ? 'cash_drawer' : 'revenue'),
            };
          });

          return {
            type: 'EXPENSES_LIST',
            period: periodLabel,
            total: rows.length,
            showing: expenses.length,
            totalExpensesAmount: classified.totalLoggedOutflows,
            operatingExpensesAmount: classified.operatingExpenses,
            supplierPurchasesAmount: classified.supplierPurchases,
            deductedFromRevenueAmount: classified.operatingExpenses,
            deductedFromNetProfitAmount: classified.profitReinvestments,
            excludedExpensesAmount: classified.excludedExpenses,
            pendingExpensesAmount: classified.pendingExpenses,
            byCategory: classified.byCategory,
            topExpenses: classified.topExpenses,
            currency,
            expenses,
          };
        } catch (e: any) { return fail('Failed to query expenses', e); }
      }
    }),

    queryPurchases: tool({
      description: 'Retrieve supplier purchase orders logged by the business. Use this to read the purchases data.',
      inputSchema: z.object({
        limit: z.number().min(1).max(200).default(50).describe('Max results to fetch.'),
      }),
      execute: async ({ limit }) => {
        try {
          const snap = await db.collection('supplier_purchases')
            .where('businessId', '==', businessId)
            .limit(limit)
            .get();

          let totalPurchasesAmount = 0;
          const purchases = snap.docs.map((d) => {
            const data: any = d.data();
            const amount = Number(data.totalAmount ?? data.amount) || 0;
            totalPurchasesAmount += amount;

            let date = '';
            if (data.createdAt?._seconds) {
              date = new Date(data.createdAt._seconds * 1000).toISOString().split('T')[0];
            } else if (data.date?._seconds) {
              date = new Date(data.date._seconds * 1000).toISOString().split('T')[0];
            } else if (typeof data.date === 'string') {
              date = data.date.split('T')[0];
            }

            return {
              id: d.id,
              supplierName: data.supplierName || 'Supplier',
              amount,
              status: data.status || 'completed',
              paymentStatus: data.paymentStatus || 'paid',
              date,
            };
          });

          return {
            type: 'PURCHASES_LIST',
            total: purchases.length,
            totalPurchasesAmount: round2(totalPurchasesAmount),
            currency,
            purchases,
          };
        } catch (e: any) { return fail('Failed to query purchases', e); }
      }
    }),

    queryProducts: tool({
      description:
        'Search products from inventory (stock, prices, categories). Returns product cards. Use findSimilarProducts if product name is ambiguous.',
      inputSchema: z.object({
        searchTerm: z.string().optional().describe('Product name or SKU keyword.'),
        category: z.string().optional().describe('Filter by exact category.'),
        lowStockOnly: z.boolean().optional().describe('Only items at or below low stock threshold.'),
        limit: z.number().min(1).max(50).default(12).describe('Max results.'),
      }),
      execute: async ({ searchTerm, category, lowStockOnly, limit }) => {
        try {
          let products = await allProducts();
          if (category) {
            const c = category.toLowerCase();
            products = products.filter((p) => (p.category ?? '').toLowerCase() === c);
          }
          if (searchTerm) {
            const q = searchTerm.toLowerCase();
            products = products
              .map((p) => ({ p, score: Math.max(similarity(q, p.name), (p.sku ?? '').toLowerCase() === q ? 1 : 0) }))
              .filter((x) => x.score > 0.34)
              .sort((a, b) => b.score - a.score)
              .map((x) => x.p);
          }
          if (lowStockOnly) {
            products = products.filter((p) => !isServiceItem(p) && (p.stock ?? 0) <= (p.lowStockThreshold ?? 5));
          }
          const total = products.length;
          return {
            type: 'PRODUCT_LIST',
            title: searchTerm ? `Results for "${searchTerm}"` : lowStockOnly ? 'Low stock items' : 'Inventory',
            totalMatches: total,
            shown: Math.min(total, limit ?? 12),
            currency,
            products: products.slice(0, limit ?? 12).map(slimProduct),
          };
        } catch (e: any) { return fail('Failed to query products', e); }
      },
    }),

    findMissingProductImages: tool({
      description: 'Audit products in the catalog that are missing photos or images, and offer a 1-click action to fetch or bulk-edit them.',
      inputSchema: z.object({
        limit: z.number().min(1).max(50).default(10).describe('Max sample of missing products to display.'),
      }),
      execute: async ({ limit }) => {
        try {
          const products = await allProducts();
          const missing = products.filter((p: any) => !p.imageUrl || String(p.imageUrl).trim() === '');
          const sample = missing.slice(0, limit).map(slimProduct);

          return {
            type: 'MISSING_IMAGES',
            totalProducts: products.length,
            missingCount: missing.length,
            withImageCount: products.length - missing.length,
            sample,
            actionUrl: '/inventory?action=bulk_image_editor',
            actionLabel: 'Launch Bulk Image Fetcher',
          };
        } catch (e: any) { return fail('Failed to audit missing product images', e); }
      },
    }),

    findSimilarProducts: tool({
      description:
        'Resolve an ambiguous product name. Returns a clickable picker card or single match. Call before proposing changes when name is uncertain.',
      inputSchema: z.object({
        name: z.string().describe('The product name typed by the user.'),
        limit: z.number().min(2).max(8).default(5).describe('Max candidates to offer.'),
      }),
      execute: async ({ name, limit }) => {
        try {
          const products = await allProducts();
          const scored = products
            .map((p) => ({ product: p, score: similarity(name, p.name) }))
            .filter((x) => x.score > 0.3)
            .sort((a, b) => b.score - a.score);

          if (scored.length === 0) {
            return { type: 'PRODUCT_PICKER', query: name, resolved: false, candidates: [], note: `No product resembling "${name}" exists in this inventory.` };
          }
          const [best, next] = scored;

          /*
           * An exact name match is an answer, not a candidate. This used to be
           * folded into the gap rule below, which made the picker inescapable:
           * `similarity` scores an exact hit 1.0 and a prefix-sharing sibling
           * 0.8 (0.5 + 0.3 for the shared word), so "Semoliva" against
           * "Semoliva"/"Semo" left a gap of exactly 0.2 — and the rule demanded
           * strictly more than 0.2. Every tap on the picker re-sent the name and
           * drew the same picker again, forever.
           *
           * Only shortcut when one product owns the name. Two items genuinely
           * called the same thing still have to be disambiguated by the user.
           */
          const exact = scored.filter((x) => x.score === 1);
          if (exact.length === 1) {
            return { type: 'PRODUCT_LIST', title: `Matched "${name}"`, resolved: true, totalMatches: 1, shown: 1, currency, products: [slimProduct(exact[0].product)] };
          }

          // Otherwise: near-certain, and clearly ahead of the runner-up.
          if (best.score >= 0.95 && (!next || best.score - next.score >= 0.2)) {
            return { type: 'PRODUCT_LIST', title: `Matched "${name}"`, resolved: true, totalMatches: 1, shown: 1, currency, products: [slimProduct(best.product)] };
          }
          return {
            type: 'PRODUCT_PICKER',
            query: name,
            resolved: false,
            currency,
            note: 'Ask the user which one they meant before acting.',
            candidates: scored.slice(0, limit ?? 5).map((x) => ({ ...slimProduct(x.product), confidence: round2(x.score) })),
          };
        } catch (e: any) { return fail('Failed to search products', e); }
      },
    }),

    searchWebForImages: tool({
      description: 'Search the web for product images. Use when asked to find photos of a product.',
      inputSchema: z.object({ query: z.string().describe('The product name or search term.') }),
      execute: async ({ query }) => {
        try {
          const results = await performImageSearch(query, 6);
          return { type: 'IMAGE_GRID', query, images: results };
        } catch (e: any) { return fail('Failed to search web for images', e); }
      },
    }),

    getProductDetails: tool({
      description: 'Full detail for one product by its document ID, including sales velocity and days of stock cover.',
      inputSchema: z.object({ productId: z.string().describe('Firestore document ID of the product.') }),
      execute: async ({ productId }) => {
        try {
          const doc = await db.collection('products').doc(productId).get();
          if (!doc.exists) return { error: 'Product not found.' };
          const data: any = { id: doc.id, ...doc.data() };
          if (data.businessId !== businessId) return { error: 'Product not found.' };

          const sold30 = (await unitsSold(30)).get(productId) ?? 0;
          const perDay = sold30 / 30;
          const stock = data.stock ?? 0;
          return {
            // PRODUCT_DETAIL renders one product large, with its photo — the
            // grid tile is right for scanning a list and too small when the
            // owner asked about this one item.
            type: 'PRODUCT_DETAIL',
            title: data.name,
            currency,
            product: slimProduct(data),
            velocity: {
              unitsSoldLast30Days: sold30,
              unitsPerDay: round2(perDay),
              daysOfCover: perDay > 0 ? Math.floor(stock / perDay) : null,
              margin: data.costPrice ? round2(((data.price - data.costPrice) / data.price) * 100) : null,
            },
          };
        } catch (e: any) { return fail('Failed to load product', e); }
      },
    }),

    getProductStockHistory: tool({
      description: 'Retrieve the stock and sales history (inventory transactions) for a specific product, including sales, restocks, returns, and manual adjustments.',
      inputSchema: z.object({ productId: z.string().describe('Firestore document ID of the product.') }),
      execute: async ({ productId }) => {
        try {
          const doc = await db.collection('products').doc(productId).get();
          if (!doc.exists) return { error: 'Product not found.' };
          const data: any = { id: doc.id, ...doc.data() };
          if (data.businessId !== businessId) return { error: 'Product not found.' };

          const snap = await db
            .collection('inventory_transactions')
            .where('businessId', '==', businessId)
            .where('productId', '==', productId)
            .get();

          let transactions = snap.docs.map((d) => {
            const tx = d.data();
            return {
              id: d.id,
              type: tx.type, // 'in', 'out', 'return', 'adjustment'
              quantity: tx.quantity,
              notes: tx.notes || '',
              createdBy: tx.createdBy || 'System',
              dateStr: tx.date ? new Date(toMillis(tx.date)).toISOString() : null,
              dateMs: tx.date ? toMillis(tx.date) : 0,
              closingStock: tx.closingStock
            };
          });

          // Sort in memory to avoid composite index requirements
          transactions.sort((a, b) => b.dateMs - a.dateMs);
          
          // Limit to most recent 100
          transactions = transactions.slice(0, 100);

          return {
            type: 'TABLE',
            title: `Stock History for ${data.name}`,
            note: `Showing the last ${transactions.length} inventory transactions for ${data.name}.`,
            columns: [
              { key: 'dateStr', title: 'Date', type: 'date' },
              { key: 'type', title: 'Type', type: 'text' },
              { key: 'quantity', title: 'Quantity', type: 'number' },
              { key: 'notes', title: 'Notes', type: 'text' },
              { key: 'createdBy', title: 'User', type: 'text' }
            ],
            rows: transactions
          };
        } catch (e: any) { return fail('Failed to load product stock history', e); }
      },
    }),

    showProductImage: tool({
      description:
        "Display a product's photo with price and stock by name. Use when user asks to see or view a product photo.",
      inputSchema: z.object({
        name: z.string().describe('The product name typed by the user.'),
      }),
      execute: async ({ name }) => {
        try {
          const products = await allProducts();
          const scored = products
            .map((p) => ({ product: p, score: similarity(name, p.name) }))
            .filter((x) => x.score > 0.3)
            .sort((a, b) => b.score - a.score);

          if (scored.length === 0) {
            return { error: `No product resembling "${name}" exists in this inventory.` };
          }

          // Same confidence rule as findSimilarProducts: one clear winner or
          // hand it back to the user. Showing the wrong bottle is worse than
          // asking, and the picker is one tap.
          const [best, next] = scored;
          const confident = best.score >= 0.95 && (!next || best.score - next.score > 0.2);
          if (!confident) {
            return {
              type: 'PRODUCT_PICKER',
              query: name,
              resolved: false,
              currency,
              note: 'Ask the user which one they meant before showing a photo.',
              candidates: scored.slice(0, 5).map((x) => ({ ...slimProduct(x.product), confidence: round2(x.score) })),
            };
          }

          const data = best.product;
          const sold30 = (await unitsSold(30)).get(data.id) ?? 0;
          const perDay = sold30 / 30;
          return {
            type: 'PRODUCT_DETAIL',
            title: data.name,
            currency,
            product: slimProduct(data),
            // Tell the model rather than the user — the card already says
            // "No photo on this product", so a prose repeat is noise. This
            // exists so the model can offer to add one.
            hasImage: Boolean(data.imageUrl),
            velocity: {
              unitsSoldLast30Days: sold30,
              unitsPerDay: round2(perDay),
              daysOfCover: perDay > 0 ? Math.floor((data.stock ?? 0) / perDay) : null,
              margin: data.costPrice ? round2(((data.price - data.costPrice) / data.price) * 100) : null,
            },
          };
        } catch (e: any) { return fail('Failed to load product image', e); }
      },
    }),

    getLowStockAlerts: tool({
      description: 'List every item at or below its low stock threshold, most urgent first.',
      inputSchema: z.object({ limit: z.number().min(1).max(60).default(25).describe('Max items to return.') }),
      execute: async ({ limit }) => {
        try {
          const items = (await allProducts())
            .filter((p) => !isServiceItem(p) && (p.stock ?? 0) <= (p.lowStockThreshold ?? 5))
            .sort((a, b) => (a.stock ?? 0) - (b.stock ?? 0));
          return {
            type: 'PRODUCT_LIST',
            title: 'Low stock',
            totalMatches: items.length,
            shown: Math.min(items.length, limit ?? 25),
            currency,
            products: items.slice(0, limit ?? 25).map(slimProduct),
          };
        } catch (e: any) { return fail('Failed to fetch low stock data', e); }
      },
    }),

    getInventoryValuation: tool({
      description: 'Total value of inventory on hand, at cost and at retail, with potential profit locked in stock.',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const products = await allProducts();
          let atCost = 0, atRetail = 0, units = 0, missingCost = 0;
          for (const p of products) {
            const stock = Math.max(0, p.stock ?? 0);
            units += stock;
            atRetail += stock * (p.price ?? 0);
            if (p.costPrice != null) atCost += stock * p.costPrice; else missingCost++;
          }
          return {
            type: 'METRICS',
            title: 'Inventory valuation',
            tiles: [
              money('Retail value', atRetail),
              money('Cost value', atCost),
              money('Potential profit', atRetail - atCost),
              count('Units on hand', units),
              count('SKUs', products.length),
            ],
            caveat: missingCost > 0 ? `${missingCost} product(s) have no cost price, so cost value is understated.` : null,
          };
        } catch (e: any) { return fail('Failed to value inventory', e); }
      },
    }),

    getDeadStock: tool({
      description: 'Products that have not sold at all in a given number of days, with the capital tied up in them.',
      inputSchema: z.object({
        days: z.number().min(7).max(365).default(60).describe('Days with zero sales to qualify as dead.'),
        limit: z.number().min(1).max(40).default(15),
      }),
      execute: async ({ days, limit }) => {
        try {
          const sold = await unitsSold(days);
          const dead = (await allProducts())
            .filter((p) => (p.stock ?? 0) > 0 && !sold.has(p.id))
            .map((p) => ({ ...slimProduct(p), capitalTiedUp: round2((p.stock ?? 0) * (p.costPrice ?? p.price ?? 0)) }))
            .sort((a, b) => b.capitalTiedUp - a.capitalTiedUp);
          return {
            type: 'PRODUCT_LIST',
            title: `No sales in ${days} days`,
            totalMatches: dead.length,
            shown: Math.min(dead.length, limit ?? 15),
            currency,
            totalCapitalTiedUp: round2(dead.reduce((s, d) => s + d.capitalTiedUp, 0)),
            products: dead.slice(0, limit ?? 15),
          };
        } catch (e: any) { return fail('Failed to find dead stock', e); }
      },
    }),

    getExpiringProducts: tool({
      description: 'Products (and individual expiry batches when tracked) whose expiry date falls within the next N days, or already expired.',
      inputSchema: z.object({ withinDays: z.number().min(1).max(365).default(30) }),
      execute: async ({ withinDays }) => {
        try {
          const now = Date.now();
          const horizon = now + withinDays * DAY_MS;
          const rawRows: Array<{
            p: any;
            at: number;
            qty: number;
            unitCost: number;
            batchNumber?: string;
            batchExpiryIso?: string;
          }> = [];
          for (const p of await allProducts()) {
            const activeBatches = Array.isArray(p.batches)
              ? p.batches.filter((b: any) => b && (Number(b.quantity) || 0) > 0 && b.expiryDate && toMillis(b.expiryDate) > 0)
              : [];
            if (activeBatches.length > 0) {
              for (const b of activeBatches) {
                const at = toMillis(b.expiryDate);
                if (at > 0 && at <= horizon) {
                  rawRows.push({
                    p,
                    at,
                    qty: Number(b.quantity) || 0,
                    unitCost: Number(b.costPrice ?? p.costPrice ?? p.price ?? 0) || 0,
                    batchNumber: b.batchNumber || undefined,
                    batchExpiryIso: new Date(at).toISOString(),
                  });
                }
              }
            } else if (p.expiryDate && toMillis(p.expiryDate) > 0) {
              const at = toMillis(p.expiryDate);
              if (at <= horizon) {
                rawRows.push({
                  p,
                  at,
                  qty: Number(p.stock) || 0,
                  unitCost: Number(p.costPrice ?? p.price ?? 0) || 0,
                });
              }
            }
          }
          const rows = rawRows
            .sort((a, b) => a.at - b.at)
            .map((x) => ({
              ...slimProduct(x.p),
              ...(x.batchExpiryIso ? { expiryDate: x.batchExpiryIso, stock: x.qty } : {}),
              ...(x.batchNumber ? { batchNumber: x.batchNumber } : {}),
              daysRemaining: Math.ceil((x.at - now) / DAY_MS),
              expired: x.at < now,
              valueAtRisk: round2(x.qty * x.unitCost),
            }));
          return {
            type: 'PRODUCT_LIST',
            title: `Expiring within ${withinDays} days`,
            totalMatches: rows.length, shown: rows.length, currency,
            expiredCount: rows.filter((r) => r.expired).length,
            totalValueAtRisk: round2(rows.reduce((s, r) => s + r.valueAtRisk, 0)),
            products: rows.slice(0, 25),
          };
        } catch (e: any) { return fail('Failed to check expiry dates', e); }
      },
    }),

    getCategoryBreakdown: tool({
      description: 'Inventory split by category — SKU count, units, retail value and share of total.',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const products = await allProducts();
          const byCat = new Map<string, { skus: number; units: number; value: number }>();
          for (const p of products) {
            const key = p.category || 'Uncategorised';
            const row = byCat.get(key) ?? { skus: 0, units: 0, value: 0 };
            row.skus++;
            row.units += Math.max(0, p.stock ?? 0);
            row.value += Math.max(0, p.stock ?? 0) * (p.price ?? 0);
            byCat.set(key, row);
          }
          const total = [...byCat.values()].reduce((s, r) => s + r.value, 0);
          const catRows = [...byCat.entries()]
            .sort((a, b) => b[1].value - a[1].value)
            .map(([name, r]) => ({
              label: name,
              SKUs: r.skus, Units: r.units,
              value: round2(r.value),
              Share: total > 0 ? `${round2((r.value / total) * 100)}%` : '0%',
            }));
          return {
            type: 'CHART', chartKind: 'pie',
            title: 'Inventory value by category',
            xKey: 'label',
            series: [{ key: 'value', label: 'Retail value', format: 'currency' }],
            highlights: [
              { label: 'Total value', value: round2(total), format: 'currency' },
              { label: 'Categories', value: catRows.length, format: 'number' },
            ],
            currency,
            rows: catRows,
          };
        } catch (e: any) { return fail('Failed to break down categories', e); }
      },
    }),

    getStockCoverage: tool({
      description:
        'Days of stock remaining per product based on recent sales velocity. Flags items about to run out. Use for "what will I run out of" questions.',
      inputSchema: z.object({
        withinDays: z.number().min(1).max(90).default(14).describe('Flag items projected to run out inside this many days.'),
        limit: z.number().min(1).max(40).default(15),
      }),
      execute: async ({ withinDays, limit }) => {
        try {
          const sold = await unitsSold(30);
          const rows = (await allProducts())
            .map((p) => {
              const perDay = (sold.get(p.id) ?? 0) / 30;
              const stock = p.stock ?? 0;
              return { p, perDay, days: perDay > 0 ? stock / perDay : Infinity };
            })
            .filter((x) => x.perDay > 0 && x.days <= withinDays)
            .sort((a, b) => a.days - b.days);
          return {
            type: 'PRODUCT_LIST',
            title: `Running out within ${withinDays} days`,
            totalMatches: rows.length,
            shown: Math.min(rows.length, limit ?? 15),
            currency,
            products: rows.slice(0, limit ?? 15).map((x) => ({
              ...slimProduct(x.p),
              unitsPerDay: round2(x.perDay),
              daysOfCover: Math.floor(x.days),
            })),
          };
        } catch (e: any) { return fail('Failed to compute stock coverage', e); }
      },
    }),

    getReorderSuggestions: tool({
      description: 'Suggest what to reorder and how many units, to hold a target number of days of cover.',
      inputSchema: z.object({
        targetDaysOfCover: z.number().min(7).max(180).default(30),
        limit: z.number().min(1).max(40).default(15),
      }),
      execute: async ({ targetDaysOfCover, limit }) => {
        try {
          const sold = await unitsSold(30);
          const rows = (await allProducts())
            .map((p) => {
              const perDay = (sold.get(p.id) ?? 0) / 30;
              const target = Math.ceil(perDay * targetDaysOfCover);
              const gap = target - (p.stock ?? 0);
              return { p, perDay, target, gap, cost: gap * (p.costPrice ?? p.price ?? 0) };
            })
            .filter((x) => x.perDay > 0 && x.gap > 0)
            .sort((a, b) => b.cost - a.cost);
          return {
            type: 'PRODUCT_TABLE',
            title: `Reorder to ${targetDaysOfCover} days of cover`,
            currency,
            estimatedTotalCost: round2(rows.reduce((s, r) => s + r.cost, 0)),
            products: productCards(rows.slice(0, limit ?? 15).map((x) => ({
              p: x.p,
              stats: [
                { label: 'Sells/day', value: round2(x.perDay), format: 'number' },
                { label: 'Order', value: x.gap, format: 'number' },
                { label: 'Est. cost', value: round2(x.cost), format: 'currency' },
              ],
            }))),
            columns: ['Product', 'In stock', 'Sells/day', 'Order', 'Est. cost'],
            rows: rows.slice(0, limit ?? 15).map((x) => ({
              Product: x.p.name, 'In stock': x.p.stock ?? 0,
              'Sells/day': round2(x.perDay), Order: x.gap, 'Est. cost': round2(x.cost),
            })),
          };
        } catch (e: any) { return fail('Failed to build reorder list', e); }
      },
    }),

    getMarginAnalysis: tool({
      description: 'Profit margin per product. Flags items sold at or below cost. Use for pricing questions.',
      inputSchema: z.object({
        sort: z.enum(['lowest', 'highest']).default('lowest').describe('Show thinnest or fattest margins first.'),
        limit: z.number().min(1).max(40).default(15),
      }),
      execute: async ({ sort, limit }) => {
        try {
          const rows = (await allProducts())
            .filter((p) => p.costPrice != null && (p.price ?? 0) > 0)
            .map((p) => ({
              // Kept so the card view can show the real product; the table
              // rows below still read only the derived figures.
              p,
              name: p.name,
              price: p.price, cost: p.costPrice,
              marginPct: round2(((p.price - p.costPrice) / p.price) * 100),
              profitPerUnit: round2(p.price - p.costPrice),
            }))
            .sort((a, b) => (sort === 'lowest' ? a.marginPct - b.marginPct : b.marginPct - a.marginPct));
          const losses = rows.filter((r) => r.marginPct <= 0);
          return {
            type: 'PRODUCT_TABLE',
            title: sort === 'lowest' ? 'Thinnest margins' : 'Best margins',
            currency,
            sellingAtALoss: losses.length,
            products: productCards(rows.slice(0, limit ?? 15).map((r) => ({
              p: r.p,
              stats: [
                { label: 'Cost', value: r.cost, format: 'currency' },
                { label: 'Margin', value: r.marginPct, format: 'percent' },
                { label: 'Profit/unit', value: r.profitPerUnit, format: 'currency' },
              ],
            }))),
            columns: ['Product', 'Cost', 'Price', 'Margin', 'Profit/unit'],
            rows: rows.slice(0, limit ?? 15).map((r) => ({
              Product: r.name, Cost: r.cost, Price: r.price,
              // A number, not `${n}%` — the table adds the sign for percent
              // columns, and only a real number gets the negative-value
              // highlight that makes a below-cost item visible at a glance.
              Margin: r.marginPct, 'Profit/unit': r.profitPerUnit,
            })),
          };
        } catch (e: any) { return fail('Failed to analyse margins', e); }
      },
    }),

    getDataHealthCheck: tool({
      description:
        'Audit inventory data issues: negative stock, missing cost price, missing SKU/image, zero price.',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const products = await allProducts();
          const negative = products.filter((p) => (p.stock ?? 0) < 0);
          const issues = {
            negativeStock: negative.length,
            missingCostPrice: products.filter((p) => p.costPrice == null).length,
            missingSku: products.filter((p) => !p.sku).length,
            missingImage: products.filter((p) => !p.imageUrl).length,
            zeroPrice: products.filter((p) => !(p.price > 0)).length,
          };
          return {
            type: 'METRICS',
            title: 'Inventory data health',
            tiles: [
              count('Negative stock', issues.negativeStock, 'Stock below zero means sales were recorded without stock in'),
              count('No cost price', issues.missingCostPrice, 'Profit cannot be computed for these'),
              count('No SKU', issues.missingSku),
              count('No image', issues.missingImage),
              count('No price', issues.zeroPrice),
            ],
            worstNegative: negative
              .sort((a, b) => (a.stock ?? 0) - (b.stock ?? 0))
              .slice(0, 8)
              .map((p) => ({ name: p.name, stock: p.stock })),
            totalProducts: products.length,
          };
        } catch (e: any) { return fail('Failed to check data health', e); }
      },
    }),

    // ═══════════════════════════════════════════════════════════════════════
    // SALES
    // ═══════════════════════════════════════════════════════════════════════

    getSalesMetrics: tool({
      description: 'Full financial P&L breakdown for a period: sales revenue, COGS, gross profit & margin, itemized operating expenses vs. supplier stock payments vs. profit reinvestments vs. excluded outflows, operating net profit, retained net profit, payment method split, credit/unpaid invoices, and top-selling items. Matches the Reports page accounting rules.',
      inputSchema: z.object({
        period: z.enum(['today', 'yesterday', 'last7days', 'last30days', 'last90days', 'thisMonth', 'lastMonth']),
      }),
      execute: async ({ period }) => {
        try {
          const { start, end, label } = periodRange(period);
          const lookbackDays = Math.max(PERIOD_DAYS[period] ?? 31, Math.ceil((Date.now() - start.getTime()) / DAY_MS) + 2);
          const [rawReceipts, periodExpenses] = await Promise.all([
            receiptsSince(lookbackDays),
            expensesBetween(start, end),
          ]);

          const sMs = start.getTime();
          const eMs = end.getTime();
          const allPeriodReceipts = rawReceipts.filter((r) => {
            if (!r || r.isDebtAdjustment) return false;
            const t = toMillis(r.createdAt);
            return t >= sMs && t < eMs;
          });
          const receipts = allPeriodReceipts.filter(isPaid);

          const refundedTotal = round2(allPeriodReceipts.reduce((s, r) => s + receiptRefundedAmount(r), 0));
          const discountsTotal = round2(receipts.reduce((s, r) => s + (Number(r.discount) || 0), 0));
          const revenue = round2(receipts.reduce((s, r) => s + receiptNetTotal(r), 0));
          const grossProfit = round2(receipts.reduce((s, r) => s + receiptNetProfit(r), 0));
          const cogs = round2(Math.max(0, revenue - grossProfit));
          const grossMarginPct = revenue > 0 ? round2((grossProfit / revenue) * 100) : 0;

          // Unpaid / partially paid credit bills raised in this period
          const openInvoices = allPeriodReceipts.filter((r) => {
            const st = String(r.status || '').toLowerCase();
            return st === 'unpaid' || st === 'pending' || st === 'partially_paid';
          });
          const unpaidInvoicesBalance = round2(
            openInvoices.reduce((s, r) => {
              const due = Number(r.balanceDue);
              if (Number.isFinite(due) && due >= 0) return s + due;
              const paid = Number(r.amountPaid) || 0;
              return s + Math.max(0, receiptNetTotal(r) - paid);
            }, 0),
          );

          // Exact Reports-parity expense & outflow classification
          const exp = classifyPeriodExpenses(periodExpenses);
          const operatingNetProfit = round2(grossProfit - exp.operatingExpenses);
          const operatingNetMarginPct = revenue > 0 ? round2((operatingNetProfit / revenue) * 100) : 0;
          const retainedNetProfit = round2(operatingNetProfit - exp.profitReinvestments);
          const retainedNetMarginPct = revenue > 0 ? round2((retainedNetProfit / revenue) * 100) : 0;
          const netCashflow = round2(revenue - (exp.operatingExpenses + exp.supplierPurchases + exp.profitReinvestments));

          // Payment method, pricing tier, units, and top-selling item breakdown
          const byMethodMap = new Map<string, { amount: number; count: number }>();
          const byProductMap = new Map<string, { name: string; units: number; revenue: number; profit: number }>();
          let unitsSold = 0;
          let retailRevenue = 0;
          let wholesaleRevenue = 0;
          let retailCount = 0;
          let wholesaleCount = 0;

          for (const r of receipts) {
            const rev = receiptNetTotal(r);
            const m = r.paymentMethod ?? 'Unknown';
            const mRow = byMethodMap.get(m) ?? { amount: 0, count: 0 };
            mRow.amount = round2(mRow.amount + rev);
            mRow.count += 1;
            byMethodMap.set(m, mRow);

            if (r.priceTier === 'wholesale') {
              wholesaleRevenue = round2(wholesaleRevenue + rev);
              wholesaleCount += 1;
            } else {
              retailRevenue = round2(retailRevenue + rev);
              retailCount += 1;
            }

            (r.items ?? []).forEach((item: any, idx: number) => {
              const qty = receiptNetLineQty(r, idx);
              if (qty <= 0) return;
              unitsSold += qty;
              const key = item?.productId || item?.name || 'unknown';
              const lineRev = round2((Number(item?.price) || 0) * qty);
              const lineCost = round2((Number(item?.costPrice) || 0) * qty);
              const row = byProductMap.get(key) ?? { name: item?.name || 'Unknown', units: 0, revenue: 0, profit: 0 };
              row.units += qty;
              row.revenue = round2(row.revenue + lineRev);
              row.profit = round2(row.profit + Math.max(0, lineRev - lineCost));
              byProductMap.set(key, row);
            });
          }

          const byPaymentMethod: Record<string, number> = {};
          const paymentMethodBreakdown = [...byMethodMap.entries()]
            .sort((a, b) => b[1].amount - a[1].amount)
            .map(([method, data]) => {
              byPaymentMethod[method] = data.amount;
              return {
                method,
                amount: data.amount,
                count: data.count,
                sharePct: revenue > 0 ? round2((data.amount / revenue) * 100) : 0,
              };
            });

          const topSellingItems = [...byProductMap.values()]
            .sort((a, b) => b.revenue - a.revenue)
            .slice(0, 5);

          const tiles = [
            money('Revenue', revenue, `${receipts.length} sales · ${unitsSold.toLocaleString()} units${refundedTotal > 0 ? ` · ${currency}${refundedTotal.toLocaleString()} refunded` : ''}`),
            money('Cost of Goods (COGS)', cogs, `Direct cost of sold items`),
            money('Gross Profit', grossProfit, `${grossMarginPct}% gross margin (Revenue − COGS)`),
            money('Operating Expenses', exp.operatingExpenses, `${exp.operatingCount} operational overhead entr${exp.operatingCount === 1 ? 'y' : 'ies'}`),
            money('Operating Net Profit', operatingNetProfit, `${operatingNetMarginPct}% margin (Gross Profit − Operating Expenses)`),
            ...(exp.profitReinvestments > 0
              ? [
                  money('Profit Reinvestments', exp.profitReinvestments, `${exp.profitReinvestmentsCount} capital / owner / net-profit outflow${exp.profitReinvestmentsCount === 1 ? '' : 's'}`),
                  money('Retained Net Profit', retainedNetProfit, `${retainedNetMarginPct}% margin (Operating Profit − Reinvestments)`),
                ]
              : []),
            ...(exp.supplierPurchases > 0
              ? [money('Supplier Stock Payments', exp.supplierPurchases, `${exp.supplierPurchasesCount} restock payment${exp.supplierPurchasesCount === 1 ? '' : 's'} (not double-deducted from Gross Profit)`)]
              : []),
            ...(exp.excludedExpenses > 0
              ? [money('Excluded Outflows', exp.excludedExpenses, `${exp.excludedCount} marked "Do Not Deduct"`)]
              : []),
            ...(openInvoices.length > 0
              ? [money('Unpaid Credit Invoices', unpaidInvoicesBalance, `${openInvoices.length} open bill${openInvoices.length === 1 ? '' : 's'} raised this period`)]
              : []),
            money('Avg Order Value', receipts.length ? round2(revenue / receipts.length) : 0, `${receipts.length} settled transaction${receipts.length === 1 ? '' : 's'}`),
          ];

          return {
            type: 'METRICS',
            title: `Sales & Profit Breakdown — ${label}`,
            period: label,
            currency,
            revenue,
            cogs,
            grossProfit,
            grossMarginPct,
            operatingExpenses: exp.operatingExpenses,
            operatingExpensesCount: exp.operatingCount,
            operatingNetProfit,
            operatingNetMarginPct,
            profitReinvestments: exp.profitReinvestments,
            profitReinvestmentsBreakdown: {
              expensesFromProfit: exp.expensesFromProfit,
              purchasesFromProfit: exp.purchasesFromProfit,
              count: exp.profitReinvestmentsCount,
            },
            retainedNetProfit,
            retainedNetMarginPct,
            // Preserve legacy field name (`netProfit`) aligned with Reports page Retained Net Profit
            netProfit: retainedNetProfit,
            supplierPurchases: exp.supplierPurchases,
            supplierPurchasesCount: exp.supplierPurchasesCount,
            excludedExpenses: exp.excludedExpenses,
            excludedExpensesCount: exp.excludedCount,
            pendingExpenses: exp.pendingExpenses,
            pendingExpensesCount: exp.pendingCount,
            totalLoggedOutflows: exp.totalLoggedOutflows,
            expenseCount: periodExpenses.length,
            netCashflow,
            refundedTotal,
            discountsTotal,
            transactions: receipts.length,
            unitsSold,
            avgOrderValue: receipts.length ? round2(revenue / receipts.length) : 0,
            unpaidInvoicesCount: openInvoices.length,
            unpaidInvoicesBalance,
            byPaymentMethod,
            paymentMethodBreakdown,
            ...(wholesaleCount > 0
              ? {
                  pricingTierSplit: {
                    retailRevenue,
                    retailCount,
                    wholesaleRevenue,
                    wholesaleCount,
                    wholesaleSharePct: revenue > 0 ? round2((wholesaleRevenue / revenue) * 100) : 0,
                  },
                }
              : {}),
            expensesByCategory: exp.byCategory,
            topExpenses: exp.topExpenses,
            topSellingItems,
            accountingNote:
              exp.supplierPurchases > 0 || exp.excludedExpenses > 0 || exp.profitReinvestments > 0
                ? 'Supplier stock payments funded from revenue are NOT subtracted from Gross Profit again because COGS already deducts sold inventory cost. Excluded ("Do Not Deduct") outflows never reduce profit. Capital/owner outflows tagged "Net Profit Reinvest" deduct only from Retained Net Profit (after Operating Net Profit).'
                : undefined,
            tiles,
            links: [
              { label: 'Open Reports & P&L', href: '/reports', kind: 'page' },
              { label: 'Inspect Expenses & Purchases', href: '/expenses', kind: 'page' },
            ],
          };
        } catch (e: any) { return fail('Failed to get sales metrics', e); }
      },
    }),

    /**
     * The owner's daily close-out. Draws the whole day as a report card, then
     * suggests where the numbers live in the app. The model should call this in
     * addition to (not instead of) getSalesMetrics when the user says "today".
     */
    getDailyReport: tool({
      description:
        "Daily trading report card: takings, profit, transaction count, payment split. Use for 'how did we do today' or 'daily report'.",
      inputSchema: z.object({
        date: z.string().nullable().optional().describe('YYYY-MM-DD. Defaults to today.'),
      }),
      execute: async ({ date }) => {
        try {
          const day = date || new Date().toISOString().slice(0, 10);
          const start = new Date(`${day}T00:00:00`);
          const end = new Date(start.getTime() + DAY_MS);
          const allDayReceipts = (await receiptsSince(90)).filter((r) => {
            const t = toMillis(r.createdAt);
            return t >= start.getTime() && t < end.getTime();
          });
          const receipts = allDayReceipts.filter(isPaid);
          const refundedTotal = round2(allDayReceipts.reduce((s, r) => s + receiptRefundedAmount(r), 0));

          const revenue = round2(receipts.reduce((s, r) => s + receiptNetTotal(r), 0));
          const profit = round2(receipts.reduce((s, r) => s + receiptNetProfit(r), 0));
          const transactions = receipts.length;
          const units = receipts.reduce(
            (s, r) => s + (r.items ?? []).reduce((a: number, _i: any, idx: number) => a + receiptNetLineQty(r, idx), 0), 0,
          );
          const byMethod: Record<string, number> = {};
          const byProduct = new Map<string, { name: string; units: number; revenue: number }>();
          for (const r of receipts) {
            const m = r.paymentMethod ?? 'Unknown';
            byMethod[m] = round2((byMethod[m] ?? 0) + receiptNetTotal(r));
            (r.items ?? []).forEach((item: any, idx: number) => {
              if (!item?.productId) return;
              const qty = receiptNetLineQty(r, idx);
              if (qty <= 0) return;
              const row = byProduct.get(item.productId) ?? { name: item.name ?? 'Unknown', units: 0, revenue: 0 };
              row.units += qty;
              row.revenue = round2(row.revenue + ((item.price ?? 0) * qty));
              byProduct.set(item.productId, row);
            });
          }
          const topItems = [...byProduct.values()].sort((a, b) => b.units - a.units).slice(0, 3);
          const debt = round2(allDayReceipts.filter((r) => r.paymentMethod === 'Invoice' && (r.status === 'unpaid' || r.status === 'pending')).reduce((s, r) => s + (r.total ?? 0), 0));

          const methodRows = Object.entries(byMethod)
            .sort((a, b) => b[1] - a[1])
            .map(([method, amount]) => ({
              Method: method,
              'Taken': amount,
              Share: revenue > 0 ? `${round2((amount / revenue) * 100)}%` : '0%',
            }));

          return {
            type: 'CHART', chartKind: 'bar',
            title: `Daily report — ${day}`,
            subtitle: `${transactions} transaction${transactions === 1 ? '' : 's'}, ${units} units${refundedTotal > 0 ? ` · ${currency}${refundedTotal.toLocaleString()} refunded` : ''}`,
            xKey: 'Method',
            series: [{ key: 'Taken', label: 'Taken', format: 'currency', color: '#ea580c' }],
            highlights: [
              { label: 'Takings', value: revenue, format: 'currency' },
              { label: 'Profit', value: profit, format: 'currency' },
              { label: 'Transactions', value: transactions, format: 'number' },
              ...(refundedTotal > 0
                ? [{ label: 'Refunded', value: refundedTotal, format: 'currency' as const }]
                : [{ label: 'Debt owed', value: debt, format: 'currency' as const }]),
            ],
            refundedTotal,
            note: topItems.length
              ? `Top sellers: ${topItems.map((t) => `${t.name} (${t.units})`).join(', ')}.`
              : undefined,
            currency,
            rows: methodRows,
            // The model narrates the report; the card shows the split.
            links: [
              { label: 'Full sales report', href: '/reports', kind: 'page' },
              { label: 'Today in the ledger', href: '/receipts', kind: 'page' },
            ],
          };
        } catch (e: any) { return fail('Failed to build daily report', e); }
      },
    }),

    /**
     * The rating the owner already sees in the top bar and on Reports → Business
     * Rating, answered in chat.
     *
     * Calls the same pure scorer as those two surfaces
     * (`src/lib/business-rating.ts`) over the same 60-day window, so Zen cannot
     * quote a different number from the one on the page — one rating with three
     * mouths is the whole reason that module is pure and takes `now` as an input.
     *
     * Two deliberate differences from the client, and both make this reading the
     * better one rather than an approximation:
     *
     * - `receiptsSince` is a real 60-day query, so there is no 200-receipt listener
     *   cap here and `facts.truncated` comes back false.
     * - `customers: null` — the customer list is not fetched. It feeds only the
     *   count of people on file who have not bought, and thousands of document
     *   reads to fill in one clause of a chat answer is not a trade worth making.
     *   `null` records that it was skipped instead of letting it read as zero.
     *
     * Receipts are deliberately NOT filtered through `isPaid`, matching the client:
     * the rating counts every surviving receipt because a void deletes the document
     * outright, so anything still present was a sale.
     *
     * ── Opted out ─────────────────────────────────────────────────────────────
     *
     * The rating is opt-in, and this tool refuses when it is off rather than being
     * removed from the tool set: a model that has been told not to raise the subject
     * can still call the tool it was told about, and a refusal is a cheap, unambiguous
     * answer where a missing tool is an SDK error. It returns **no score of any kind**
     * — not the pillars, not the tier, not a "would have been" figure — because the
     * one thing an owner who declined must not get is their number anyway.
     *
     * The refusal does no reads at all, so an ignored instruction costs a step and
     * nothing else.
     */
    getBusinessRating: tool({
      description:
        "Business rating out of 100 and pillars (margin, basket, repeat, momentum). Use for overall performance or 'how am I doing'. For takings use getDailyReport or getSalesMetrics.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!ratingEnabled) {
          // Untagged on purpose: `ToolResult`'s default branch renders nothing and
          // leaves the model to say it in prose, which is what `reportUnanswered`
          // does too. A card here would be a rating card, which is the one thing
          // this branch exists to avoid drawing.
          return {
            unavailable: true,
            fallbackText:
              'Business rating is switched off for this shop, so there is no score, grade or pillar breakdown to report. It can be turned on in Settings → General.',
          };
        }
        try {
          const [products, receipts] = await Promise.all([
            allProducts(),
            receiptsSince(RATING_WINDOW_DAYS),
          ]);

          const rating = computeBusinessRating({
            products: products as any,
            receipts: receipts as any,
            customers: null,
            now: new Date(),
          });
          const f = rating.facts;

          if (rating.score === null) {
            return {
              type: 'METRICS',
              title: 'Business rating',
              tiles: [count('Rating', 0, 'Not rated yet')],
              caveat:
                'There are no sales in the last 60 days to score. The rating appears once the shop records its first sale.',
              currency,
            };
          }

          const gains = rating.opportunities.filter((o) => o.kind === 'gain');
          const onTheTable = round2(gains.reduce((s, o) => s + o.money, 0));

          // Unmeasured pillars are named rather than passed off as zero — a shop
          // with no cost prices has an unknown margin, not a bad one, and the model
          // must not narrate it as bad.
          const unmeasured = rating.pillars.filter((p) => !p.measured);

          return {
            type: 'METRICS',
            title: `Business rating — ${rating.tier.name} (level ${rating.tier.index})`,
            tiles: [
              count('Rating', rating.score, `Grade ${rating.grade} · ${rating.tier.name}`),
              ...rating.pillars.map((p) =>
                count(
                  p.label,
                  p.measured ? p.score : 0,
                  p.measured ? `${p.hint}${p.headroom >= 1 ? ` · +${p.headroom} available` : ''}` : p.hint,
                ),
              ),
              money('On the table', onTheTable, `${gains.length} opportunit${gains.length === 1 ? 'y' : 'ies'}`),
            ],
            flags: unmeasured.map((p) => `${p.label} cannot be scored yet — ${p.hint.toLowerCase()}.`),
            caveat: `Scored on ${f.sales} sales over the last ${f.coveredDays} days.${
              rating.tier.next ? ` ${rating.tier.next.floor - rating.score} points to ${rating.tier.next.name}.` : ''
            }`,
            currency,

            // Narration material. Not rendered by MetricTiles — the model reads
            // these to say what to actually do about the number.
            grade: rating.grade,
            tier: rating.tier,
            pillars: rating.pillars.map((p) => ({
              name: p.label,
              score: p.measured ? p.score : null,
              detail: p.hint,
              pointsAvailable: p.headroom,
              nextAction: p.fix.label,
              where: p.fix.href,
            })),
            opportunities: rating.opportunities.map((o) => ({
              what: o.label,
              basis: o.detail,
              worth: round2(o.money),
              measurable: o.kind === 'gain',
              where: o.href,
            })),
            note:
              'The customer list was not read for this answer, so any count of customers who have stopped buying is omitted rather than reported as zero.',
          };
        } catch (e: any) { return fail('Failed to compute the business rating', e); }
      },
    }),

    /**
     * Deep-link the owner into the app instead of narrating a page that exists.
     * The model should offer this after an answer ("open Inventory", "show me
     * the reports page").
     */
    explainHowTo: tool({
      description:
        "Step-by-step walkthrough for an app task (groupedPricing, wholesalePricing, bulkImport, shadowMigration, splitPayment, reprintReceipt, deletedArchive, visualStockTake, zenevaTerminal, serialNumbers, recordSale, addProduct, lowStockThreshold, addBranch, refund, addStaff, invoice, stocktake, loyalty). Returns a card with steps and page link.",
      inputSchema: z.object({
        topic: z
          .enum([
            'groupedPricing', 'wholesalePricing', 'bulkImport', 'shadowMigration',
            'splitPayment', 'reprintReceipt', 'deletedArchive', 'visualStockTake',
            'zenevaTerminal', 'serialNumbers', 'recordSale', 'addProduct',
            'lowStockThreshold', 'addBranch', 'refund', 'addStaff', 'invoice',
            'stocktake', 'loyalty',
          ])
          .describe('Walkthrough topic to show.'),
      }),
      execute: async ({ topic }) => {
        const w = WORKFLOWS[topic];
        if (!w) {
          return { error: `I don't have a walkthrough for "${topic}" yet.` };
        }
        return {
          type: 'WALKTHROUGH',
          title: w.title,
          intro: w.intro,
          steps: w.steps,
          tips: w.tips ?? [],
          href: w.href ?? null,
          hrefLabel: w.hrefLabel ?? 'Open',
        };
      },
    }),

    linkToPage: tool({
      description:
        "Provide a tap-through button link to a page in the Zeneva app (e.g. /inventory, /reports, /sales/pos/select-products).",
      inputSchema: z.object({
        href: z.string().describe('Absolute app path starting with / (e.g. /inventory, /reports).'),
        label: z.string().describe('Link button label (e.g. "Open Inventory").'),
        detail: z.string().optional().describe('Brief subtitle for the page.'),
      }),
      execute: async ({ href, label, detail }) => {
        // Only ever link inside the app — never to external sites.
        if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) {
          return { error: 'Links must point inside the app.' };
        }

        // Strip query/hash before matching so `/inventory?x=1` still resolves.
        let path = href.split(/[?#]/)[0].replace(/\/+$/, '') || '/';

        // Fix common AI hallucinated routes
        if (path === '/pos' || path === '/sales' || path === '/sales/pos') {
            path = '/sales/pos/select-products';
        } else if (path === '/products') {
            path = '/inventory';
        } else if (path === '/stock-take' || path === '/visual-stock-take') {
            path = '/inventory/stock-take';
        } else if (path === '/suppliers') {
            path = '/inventory/suppliers';
        } else if (path === '/branches') {
            path = '/settings/branches';
        } else if (path === '/terminal') {
            path = '/terminal-alerts';
        } else if (path === '/audit' || path === '/logs') {
            path = '/audit-log';
        }

        if (!APP_ROUTES.has(path)) {
          /*
           * A near-miss is the common case: the model reaches for a page that
           * sounds right but does not exist (`/inventory/import` — bulk import
           * is a dialog on the Inventory page, not a route). Returning an error
           * painted a red card in the chat and taught the user nothing, so walk
           * up the path to the nearest real ancestor and link that instead.
           */
          const segments = path.split('/').filter(Boolean);
          for (let i = segments.length - 1; i > 0; i--) {
            const parent = '/' + segments.slice(0, i).join('/');
            if (APP_ROUTES.has(parent)) {
              return {
                type: 'LINK',
                href: parent,
                label: label ?? `Open ${parent.slice(1)}`,
                detail: detail ?? ROUTE_HINTS[parent],
                redirectedFrom: path,
                note: `${path} isn't a page of its own — this is where it lives.`,
              };
            }
          }
          return {
            error: `There's no ${path} page. Try Inventory, Reports, Receipts, Customers, Invoices, Dashboard, POS, Settings or Users.`,
          };
        }

        return {
          type: 'LINK',
          label: label ?? 'Open',
          detail: detail ?? ROUTE_HINTS[path],
          href: path,
        };
      },
    }),

    getSalesTrend: tool({
      description: 'Day-by-day revenue and transaction counts over a period. Use to describe trends and spot spikes or dips.',
      inputSchema: z.object({ days: z.number().min(2).max(90).default(14) }),
      execute: async ({ days }) => {
        try {
          const receipts = (await receiptsSince(days)).filter(isPaid);
          const bucketed = bucketByDay(receipts, days);
          const buckets = new Map<string, { revenue: number; transactions: number }>();
          for (const [date, revenue] of bucketed.daily) buckets.set(date, { revenue, transactions: 0 });
          for (const r of receipts) {
            const b = buckets.get(new Date(toMillis(r.createdAt)).toISOString().slice(0, 10));
            if (b) b.transactions++;
          }
          const series = [...buckets.entries()].map(([date, v]) => ({
            date,
            // Short axis label — the ISO date is too wide for the chat column.
            label: `${date.slice(8, 10)}/${date.slice(5, 7)}`,
            ...v,
          }));
          const revenues = series.map((s) => s.revenue);
          const best = series[revenues.indexOf(Math.max(...revenues))];
          const total = round2(revenues.reduce((s, v) => s + v, 0));
          const unplaced = unplacedNote(bucketed, currency);
          return {
            type: 'CHART', chartKind: 'line',
            title: `Daily sales — last ${days} days`,
            xKey: 'label',
            series: [{ key: 'revenue', label: 'Revenue', format: 'currency', color: '#ea580c' }],
            highlights: [
              { label: 'Total', value: total, format: 'currency' },
              { label: 'Daily average', value: round2(total / days), format: 'currency' },
              { label: 'Best day', value: best?.revenue ?? 0, format: 'currency' },
              { label: 'Transactions', value: series.reduce((s, v) => s + v.transactions, 0), format: 'number' },
            ],
            note: best ? `Best day was ${best.date}.` : undefined,
            // Surfaced rather than swallowed: if this is set, the chart above is
            // incomplete and the model must say so instead of quoting the total.
            dataGap: unplaced ?? undefined,
            caveat: unplaced ?? undefined,
            currency,
            bestDay: best ? { date: best.date, revenue: best.revenue } : null,
            total,
            rows: series,
          };
        } catch (e: any) { return fail('Failed to build sales trend', e); }
      },
    }),

    comparePeriods: tool({
      description: 'Compare a period against the one immediately before it — revenue, profit and transaction growth.',
      inputSchema: z.object({ period: z.enum(['today', 'last7days', 'last30days', 'thisMonth']) }),
      execute: async ({ period }) => {
        try {
          const { start, end, label } = periodRange(period);
          const span = end.getTime() - start.getTime();
          const prevStart = new Date(start.getTime() - span);
          const [current, previous] = await Promise.all([
            paidBetween(start, end),
            paidBetween(prevStart, start),
          ]);
          const sumRev = (rows: any[]) => rows.reduce((s, r) => s + receiptNetTotal(r), 0);
          const sumProfit = (rows: any[]) => rows.reduce((s, r) => s + receiptNetProfit(r), 0);
          const growth = (a: number, b: number) => (b > 0 ? round2(((a - b) / b) * 100) : a > 0 ? 100 : 0);
          const curRev = sumRev(current), prevRev = sumRev(previous);
          const curProfit = sumProfit(current), prevProfit = sumProfit(previous);
          return {
            type: 'METRICS',
            title: `${label} vs previous`,
            tiles: [
              money('Revenue', curRev, `was ${round2(prevRev)}`),
              percent('Revenue growth', growth(curRev, prevRev)),
              money('Profit', curProfit, `was ${round2(prevProfit)}`),
              count('Transactions', current.length, `was ${previous.length}`),
              percent('Transaction growth', growth(current.length, previous.length)),
            ],
          };
        } catch (e: any) { return fail('Failed to compare periods', e); }
      },
    }),

    getTopSellingProducts: tool({
      description: 'Best sellers ranked by units sold or revenue generated.',
      inputSchema: z.object({
        period: z.enum(['today', 'last7days', 'last30days', 'last90days', 'thisMonth']),
        rankBy: z.enum(['quantity', 'revenue']).default('revenue'),
        topN: z.number().min(1).max(20).default(10),
      }),
      execute: async ({ period, rankBy, topN }) => {
        try {
          const { start, end, label } = periodRange(period);
          const receipts = await paidBetween(start, end);
          const totals = new Map<string, { name: string; quantity: number; revenue: number }>();
          for (const r of receipts) {
            (r.items ?? []).forEach((item: any, idx: number) => {
              if (!item?.productId) return;
              const qty = receiptNetLineQty(r, idx);
              if (qty <= 0) return;
              const row = totals.get(item.productId) ?? { name: item.name ?? 'Unknown', quantity: 0, revenue: 0 };
              row.quantity += qty;
              row.revenue += (item.price ?? 0) * qty;
              totals.set(item.productId, row);
            });
          }
          const ranked = [...totals.entries()]
            .sort(([, a], [, b]) => (rankBy === 'quantity' ? b.quantity - a.quantity : b.revenue - a.revenue))
            .slice(0, topN ?? 10);
          // Receipt items carry only a name, so the card view needs the real
          // product doc. allProducts() is memoised per request, so this is free
          // whenever anything else in the same turn already loaded the
          // catalogue, and one collection read when nothing has.
          const catalogue = new Map((await allProducts()).map((p) => [p.id, p]));
          return {
            type: 'PRODUCT_TABLE',
            title: `Top sellers — ${label}`,
            currency,
            products: productCards(ranked.map(([id, r]) => ({
              p: catalogue.get(id),
              name: r.name,
              stats: [
                { label: 'Units sold', value: r.quantity, format: 'number' },
                { label: 'Revenue', value: round2(r.revenue), format: 'currency' },
              ],
            }))),
            columns: ['#', 'Product', 'Units', 'Revenue'],
            rows: ranked.map(([, r], i) => ({ '#': i + 1, Product: r.name, Units: r.quantity, Revenue: round2(r.revenue) })),
          };
        } catch (e: any) { return fail('Failed to get top products', e); }
      },
    }),

    getWorstSellingProducts: tool({
      description: 'Slowest-moving products that DID sell at least once in the period — the tail end of the catalogue.',
      inputSchema: z.object({
        period: z.enum(['last7days', 'last30days', 'last90days']).default('last30days'),
        topN: z.number().min(1).max(20).default(10),
      }),
      execute: async ({ period, topN }) => {
        try {
          const { start, end, label } = periodRange(period);
          const receipts = await paidBetween(start, end);
          const totals = new Map<string, { name: string; quantity: number; revenue: number }>();
          for (const r of receipts) {
            (r.items ?? []).forEach((item: any, idx: number) => {
              if (!item?.productId) return;
              const qty = receiptNetLineQty(r, idx);
              if (qty <= 0) return;
              const row = totals.get(item.productId) ?? { name: item.name ?? 'Unknown', quantity: 0, revenue: 0 };
              row.quantity += qty;
              row.revenue += (item.price ?? 0) * qty;
              totals.set(item.productId, row);
            });
          }
          // `.entries()`, not `.values()` — the productId is what joins these
          // receipt-derived rows back to the catalogue for the card view.
          const ranked = [...totals.entries()].sort(([, a], [, b]) => a.quantity - b.quantity).slice(0, topN ?? 10);
          const catalogue = new Map((await allProducts()).map((p) => [p.id, p]));
          return {
            type: 'PRODUCT_TABLE',
            title: `Slowest movers — ${label}`,
            currency,
            note: 'Products with zero sales are not listed here — use getDeadStock for those.',
            products: productCards(ranked.map(([id, r]) => ({
              p: catalogue.get(id),
              name: r.name,
              stats: [
                { label: 'Units sold', value: r.quantity, format: 'number' },
                { label: 'Revenue', value: round2(r.revenue), format: 'currency' },
              ],
            }))),
            columns: ['Product', 'Units', 'Revenue'],
            rows: ranked.map(([, r]) => ({ Product: r.name, Units: r.quantity, Revenue: round2(r.revenue) })),
          };
        } catch (e: any) { return fail('Failed to get slow movers', e); }
      },
    }),

    getPeakHours: tool({
      description: 'Busiest hours of the day and days of the week by revenue — for staffing and opening-hours decisions.',
      inputSchema: z.object({ days: z.number().min(7).max(90).default(30) }),
      execute: async ({ days }) => {
        try {
          const receipts = (await receiptsSince(days)).filter(isPaid);

          /*
           * With no paid receipts every bucket is zero, and `reduce` below seeds
           * at index 0 and never finds anything greater — so the tool used to
           * report "busiest day is Sunday, peak hour 00:00" with total
           * confidence on an empty book. A staffing decision made on that is
           * actively harmful, so say plainly that there is nothing to read.
           */
          if (receipts.length === 0) {
            return {
              type: 'METRICS',
              title: `Trading patterns — last ${days} days`,
              insufficientData: true,
              caveat: `No paid sales in the last ${days} days, so there is no trading pattern to read yet.`,
              currency,
              tiles: [],
            };
          }

          const hours = Array.from({ length: 24 }, () => ({ revenue: 0, transactions: 0 }));
          const dow = Array.from({ length: 7 }, () => ({ revenue: 0, transactions: 0 }));
          for (const r of receipts) {
            const d = new Date(toMillis(r.createdAt));
            const net = receiptNetTotal(r);
            const h = hours[d.getHours()];
            h.revenue = round2(h.revenue + net); h.transactions++;
            const w = dow[d.getDay()];
            w.revenue = round2(w.revenue + net); w.transactions++;
          }
          const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          const busiestHour = hours.reduce((best, h, i) => (h.revenue > hours[best].revenue ? i : best), 0);
          const busiestDay = dow.reduce((best, d, i) => (d.revenue > dow[best].revenue ? i : best), 0);
          return {
            type: 'CHART', chartKind: 'bar',
            title: `Trading patterns — last ${days} days`,
            subtitle: 'Revenue by day of week',
            xKey: 'Day',
            series: [{ key: 'Revenue', label: 'Revenue', format: 'currency', color: '#ea580c' }],
            highlights: [
              { label: 'Busiest day', value: dow[busiestDay].revenue, format: 'currency' },
              { label: 'Transactions', value: dow.reduce((s, d) => s + d.transactions, 0), format: 'number' },
            ],
            note: `Busiest day is ${names[busiestDay]}; peak hour is ${String(busiestHour).padStart(2, '0')}:00.`,
            currency,
            busiestHour: `${String(busiestHour).padStart(2, '0')}:00`,
            busiestDay: names[busiestDay],
            // Short labels on the axis, full names kept for the model's prose.
            rows: dow.map((d, i) => ({ Day: names[i].slice(0, 3), fullDay: names[i], Revenue: d.revenue, Transactions: d.transactions })),
            hourly: hours.map((h, i) => ({ hour: `${String(i).padStart(2, '0')}:00`, ...h })).filter((h) => h.transactions > 0),
          };
        } catch (e: any) { return fail('Failed to compute peak hours', e); }
      },
    }),

    getRecentTransactions: tool({
      description: 'The most recent sales, newest first, with items and payment method.',
      inputSchema: z.object({ limit: z.number().min(1).max(25).default(10) }),
      execute: async ({ limit }) => {
        try {
          const rows = (await receiptsSince(30))
            .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
            .slice(0, limit ?? 10);
          return {
            type: 'TABLE',
            title: 'Recent transactions',
            currency,
            columns: ['When', 'Receipt', 'Items', 'Total', 'Method', 'Status'],
            rows: rows.map((r) => ({
              When: new Date(toMillis(r.createdAt)).toISOString(),
              Receipt: r.receiptNumber ?? r.id.slice(0, 8),
              Items: (r.items ?? []).length,
              Total: round2(receiptNetTotal(r)),
              Method: r.paymentMethod ?? '—',
              Status: receiptRefundStatus(r) !== 'none' ? receiptRefundStatus(r) : (r.status ?? 'paid'),
            })),
          };
        } catch (e: any) { return fail('Failed to load transactions', e); }
      },
    }),

    getRefundSummary: tool({
      description:
        'Summarize refunded and partially refunded sales over a period: total refunded, refund count, refund rate %, top returned items, and breakdown by method & reason.',
      inputSchema: z.object({
        period: z.enum(['today', 'yesterday', 'last7days', 'last30days', 'last90days', 'thisMonth', 'lastMonth']).default('last30days'),
      }),
      execute: async ({ period }) => {
        try {
          const { start, end, label } = periodRange(period);
          const allRows = (await receiptsSince(PERIOD_DAYS[period] ?? 30)).filter((r) => {
            const t = toMillis(r.createdAt);
            return t >= start.getTime() && t < end.getTime();
          });

          const refundedReceipts = allRows.filter((r) => isReceiptRefundedOrPartial(r) || receiptRefundedAmount(r) > 0);
          const grossSales = round2(allRows.reduce((s, r) => s + (Number(r.total) || 0), 0));
          const totalRefunded = round2(refundedReceipts.reduce((s, r) => s + receiptRefundedAmount(r), 0));
          const refundRatePct = grossSales > 0 ? round2((totalRefunded / grossSales) * 100) : 0;

          let fullCount = 0;
          let partialCount = 0;
          const byMethod: Record<string, number> = {};
          const byReason: Record<string, { count: number; amount: number }> = {};
          const returnedItems = new Map<string, { name: string; qty: number; amount: number }>();

          for (const r of refundedReceipts) {
            const st = receiptRefundStatus(r);
            if (st === 'refunded') fullCount++;
            else partialCount++;

            const entries = Array.isArray(r.refunds) ? r.refunds : [];
            if (entries.length === 0) {
              const amt = receiptRefundedAmount(r);
              byMethod[r.paymentMethod ?? 'Cash'] = round2((byMethod[r.paymentMethod ?? 'Cash'] ?? 0) + amt);
              const reasonRow = byReason['Refunded'] ?? { count: 0, amount: 0 };
              reasonRow.count++;
              reasonRow.amount = round2(reasonRow.amount + amt);
              byReason['Refunded'] = reasonRow;
              continue;
            }

            for (const entry of entries) {
              const amt = Number(entry?.amount) || 0;
              const m = entry?.method || 'Cash';
              byMethod[m] = round2((byMethod[m] ?? 0) + amt);
              const rsn = String(entry?.reason || 'Unspecified').trim() || 'Unspecified';
              const reasonRow = byReason[rsn] ?? { count: 0, amount: 0 };
              reasonRow.count++;
              reasonRow.amount = round2(reasonRow.amount + amt);
              byReason[rsn] = reasonRow;

              for (const it of entry?.items ?? []) {
                const key = it?.productId || it?.name || 'unknown';
                const row = returnedItems.get(key) ?? { name: it?.name || 'Unknown', qty: 0, amount: 0 };
                row.qty = round2(row.qty + (Number(it?.quantity) || 0));
                row.amount = round2(row.amount + (Number(it?.refundAmount) || 0));
                returnedItems.set(key, row);
              }
            }
          }

          const topReturned = [...returnedItems.values()]
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 8);

          return {
            type: 'METRICS',
            title: `Refunds & Returns — ${label}`,
            period: label,
            currency,
            totalRefunded,
            refundedReceiptCount: refundedReceipts.length,
            fullRefundCount: fullCount,
            partialRefundCount: partialCount,
            refundRatePct,
            tiles: [
              money('Total Refunded', totalRefunded),
              count('Refunded Sales', refundedReceipts.length, `${fullCount} full · ${partialCount} partial`),
              percent('Refund Rate', refundRatePct, 'Share of gross sales'),
              money('Net Retained Sales', round2(Math.max(0, grossSales - totalRefunded))),
            ],
            byMethod,
            byReason,
            topReturnedItems: topReturned,
            recentRefunds: refundedReceipts
              .sort((a, b) => toMillis(b.lastRefundedAt || b.createdAt) - toMillis(a.lastRefundedAt || a.createdAt))
              .slice(0, 10)
              .map((r) => ({
                receipt: r.receiptNumber ?? r.id.slice(0, 8),
                customer: r.customer?.name ?? 'Walk-in',
                refunded: receiptRefundedAmount(r),
                status: receiptRefundStatus(r),
              })),
            links: [{ label: 'Open Receipts', href: '/receipts' }],
          };
        } catch (e: any) { return fail('Failed to summarize refunds', e); }
      },
    }),

    getUnpaidInvoices: tool({
      description: 'Outstanding invoices and partially paid sales with a remaining balance owed to the business.',
      inputSchema: z.object({ days: z.number().min(7).max(365).default(90) }),
      execute: async ({ days }) => {
        try {
          const rows = (await receiptsSince(days))
            .filter((r) => hasReceiptBalanceDue(r))
            .sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
          const owed = rows.reduce((s, r) => s + receiptBalanceDue(r), 0);
          return {
            type: 'TABLE',
            title: 'Outstanding balances & unpaid invoices',
            currency,
            totalOwed: round2(owed),
            count: rows.length,
            columns: ['Age (days)', 'Receipt', 'Customer', 'Total', 'Paid', 'Balance Due', 'Status'],
            rows: rows.slice(0, 25).map((r) => ({
              'Age (days)': Math.floor((Date.now() - toMillis(r.createdAt)) / DAY_MS),
              Receipt: r.receiptNumber ?? r.id.slice(0, 8),
              Customer: r.customer?.name ?? r.customerName ?? 'Walk-in',
              Total: round2(r.total ?? 0),
              Paid: round2(receiptAmountPaid(r)),
              'Balance Due': round2(receiptBalanceDue(r)),
              Status: receiptPaymentStatus(r),
            })),
          };
        } catch (e: any) { return fail('Failed to load unpaid invoices', e); }
      },
    }),

    // ═══════════════════════════════════════════════════════════════════════
    // CUSTOMERS
    // ═══════════════════════════════════════════════════════════════════════

    queryCustomer: tool({
      description: 'Find a customer by name or email. Returns profile, loyalty points and total spent.',
      inputSchema: z.object({ searchTerm: z.string().describe('Name, email or phone.') }),
      execute: async ({ searchTerm }) => {
        try {
          const lower = searchTerm.toLowerCase();
          const byName = await db.collection('customers')
            .where('businessId', '==', businessId)
            .where('lowercaseName', '>=', lower)
            .where('lowercaseName', '<=', lower + '')
            .limit(5).get();

          const map = (d: any) => {
            const c = d.data();
            return {
              id: d.id, name: c.name, email: c.email, phone: c.phone ?? null,
              loyaltyPoints: c.loyaltyPoints ?? 0, totalSpent: c.totalSpent ?? 0,
              lastPurchaseDate: c.lastPurchaseDate ? new Date(toMillis(c.lastPurchaseDate)).toISOString() : null,
            };
          };
          const results = byName.docs.map(map);
          if (results.length === 0) {
            const byEmail = await db.collection('customers')
              .where('businessId', '==', businessId)
              .where('lowercaseEmail', '==', lower)
              .limit(3).get();
            results.push(...byEmail.docs.map(map));
          }
          return {
            type: 'CUSTOMER_LIST',
            title: results.length === 1 ? 'Customer' : `Customers matching "${searchTerm}"`,
            emptyText: `No customer matching "${searchTerm}".`,
            count: results.length,
            customers: results,
            currency,
          };
        } catch (e: any) { return fail('Failed to query customers', e); }
      },
    }),

    getTopCustomers: tool({
      description: 'Highest-spending customers, ranked by lifetime spend.',
      inputSchema: z.object({ limit: z.number().min(1).max(25).default(10) }),
      execute: async ({ limit }) => {
        try {
          const snap = await db.collection('customers')
            .where('businessId', '==', businessId)
            .orderBy('totalSpent', 'desc')
            .limit(limit ?? 10).get();
          return {
            type: 'CUSTOMER_LIST',
            title: 'Top customers',
            emptyText: 'No customers on record yet.',
            currency,
            customers: snap.docs.map((d, i) => {
              const c = d.data();
              return {
                id: d.id,
                rank: i + 1,
                name: c.name,
                email: c.email ?? null,
                phone: c.phone ?? null,
                totalSpent: round2(c.totalSpent ?? 0),
                loyaltyPoints: c.loyaltyPoints ?? 0,
                lastPurchaseDate: c.lastPurchaseDate ? new Date(toMillis(c.lastPurchaseDate)).toISOString() : null,
              };
            }),
          };
        } catch (e: any) { return fail('Failed to load top customers', e); }
      },
    }),

    getCustomerPurchaseHistory: tool({
      description: 'Every recorded purchase for one customer, newest first.',
      inputSchema: z.object({
        customerId: z.string().describe('Firestore document ID of the customer.'),
        limit: z.number().min(1).max(30).default(15),
      }),
      execute: async ({ customerId, limit }) => {
        try {
          const snap = await db.collection('receipts')
            .where('businessId', '==', businessId)
            .where('customer.id', '==', customerId)
            .orderBy('createdAt', 'desc')
            .limit(limit ?? 15).get();
          const rows = snap.docs.map((d) => d.data());
          return {
            type: 'TABLE',
            title: 'Purchase history',
            currency,
            lifetimeValue: round2(rows.reduce((s, r) => s + (r.total ?? 0), 0)),
            columns: ['When', 'Items', 'Total', 'Method'],
            rows: rows.map((r) => ({
              When: new Date(toMillis(r.createdAt)).toISOString(),
              Items: (r.items ?? []).map((i: any) => `${i.quantity}× ${i.name}`).join(', '),
              Total: round2(r.total ?? 0),
              Method: r.paymentMethod ?? '—',
            })),
          };
        } catch (e: any) { return fail('Failed to load purchase history', e); }
      },
    }),

    getAtRiskCustomers: tool({
      description: 'Previously active customers who have not purchased in a long time — win-back candidates.',
      inputSchema: z.object({
        inactiveDays: z.number().min(14).max(365).default(60),
        limit: z.number().min(1).max(30).default(15),
      }),
      execute: async ({ inactiveDays, limit }) => {
        try {
          const cutoff = Date.now() - inactiveDays * DAY_MS;
          const snap = await db.collection('customers').where('businessId', '==', businessId).get();
          const rows = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }))
            .filter((c) => (c.totalSpent ?? 0) > 0 && c.lastPurchaseDate && toMillis(c.lastPurchaseDate) < cutoff)
            .sort((a, b) => (b.totalSpent ?? 0) - (a.totalSpent ?? 0));
          return {
            type: 'CUSTOMER_LIST',
            title: `No purchase in ${inactiveDays}+ days`,
            emptyText: `Nobody has been quiet for ${inactiveDays}+ days — every paying customer has been back recently.`,
            currency,
            atRiskCount: rows.length,
            totalMatches: rows.length,
            // Formatted by the card, not here — a string built server-side
            // would miss the business's currency symbol.
            revenueAtRisk: round2(rows.reduce((s, c) => s + (c.totalSpent ?? 0), 0)),
            customers: rows.slice(0, limit ?? 15).map((c) => ({
              id: c.id,
              name: c.name,
              email: c.email ?? null,
              phone: c.phone ?? null,
              totalSpent: round2(c.totalSpent ?? 0),
              loyaltyPoints: c.loyaltyPoints ?? 0,
              lastPurchaseDate: new Date(toMillis(c.lastPurchaseDate)).toISOString(),
              daysAgo: Math.floor((Date.now() - toMillis(c.lastPurchaseDate)) / DAY_MS),
            })),
          };
        } catch (e: any) { return fail('Failed to find at-risk customers', e); }
      },
    }),

    // ═══════════════════════════════════════════════════════════════════════
    // OPERATIONS
    // ═══════════════════════════════════════════════════════════════════════

    getBranchPerformance: tool({
      description: 'Revenue and transaction count per branch. Only useful when multi-branch is enabled.',
      inputSchema: z.object({ period: z.enum(['today', 'last7days', 'last30days', 'thisMonth']).default('last30days') }),
      execute: async ({ period }) => {
        try {
          const { start, end, label } = periodRange(period);
          const [receipts, branchSnap] = await Promise.all([
            paidBetween(start, end),
            db.collection('branches').where('businessId', '==', businessId).get(),
          ]);
          const names = new Map(branchSnap.docs.map((d) => [d.id, (d.data() as any).name]));
          const totals = new Map<string, { revenue: number; transactions: number }>();
          for (const r of receipts) {
            const key = r.branchId ?? 'unassigned';
            const row = totals.get(key) ?? { revenue: 0, transactions: 0 };
            row.revenue = round2(row.revenue + receiptNetTotal(r)); row.transactions++;
            totals.set(key, row);
          }
          return {
            type: 'TABLE',
            title: `Branch performance — ${label}`,
            currency,
            columns: ['Branch', 'Revenue', 'Transactions', 'Avg order'],
            rows: [...totals.entries()]
              .sort((a, b) => b[1].revenue - a[1].revenue)
              .map(([id, r]) => ({
                Branch: names.get(id) ?? (id === 'unassigned' ? 'Unassigned' : id),
                Revenue: r.revenue, Transactions: r.transactions,
                'Avg order': round2(r.transactions ? r.revenue / r.transactions : 0),
              })),
          };
        } catch (e: any) { return fail('Failed to load branch performance', e); }
      },
    }),

    getStaffPerformance: tool({
      description: 'Sales attributed to each staff member over a period, by the user who rang up the sale.',
      inputSchema: z.object({ period: z.enum(['today', 'last7days', 'last30days', 'thisMonth']).default('last30days') }),
      execute: async ({ period }) => {
        try {
          const { start, end, label } = periodRange(period);
          const [receipts, userSnap] = await Promise.all([
            paidBetween(start, end),
            db.collection('users').where('businessId', '==', businessId).get(),
          ]);
          const names = new Map(userSnap.docs.map((d) => [d.id, (d.data() as any).name]));
          const totals = new Map<string, { revenue: number; transactions: number }>();
          for (const r of receipts) {
            const key = r.createdBy ?? 'unknown';
            const row = totals.get(key) ?? { revenue: 0, transactions: 0 };
            row.revenue = round2(row.revenue + receiptNetTotal(r)); row.transactions++;
            totals.set(key, row);
          }
          return {
            type: 'TABLE',
            title: `Staff performance — ${label}`,
            currency,
            columns: ['Staff', 'Revenue', 'Transactions', 'Avg order'],
            rows: [...totals.entries()]
              .sort((a, b) => b[1].revenue - a[1].revenue)
              .map(([id, r]) => ({
                Staff: names.get(id) ?? (id === 'unknown' ? 'Unattributed' : id),
                Revenue: r.revenue, Transactions: r.transactions,
                'Avg order': round2(r.transactions ? r.revenue / r.transactions : 0),
              })),
          };
        } catch (e: any) { return fail('Failed to load staff performance', e); }
      },
    }),

    getAuditTrail: tool({
      description: 'Recent audit log entries — who changed what and when. Use for "who edited this" or suspicious-activity questions.',
      inputSchema: z.object({
        limit: z.number().min(1).max(40).default(20),
        action: z.string().optional().describe('Filter by action prefix, e.g. "product." or "sale.void".'),
      }),
      execute: async ({ limit, action }) => {
        try {
          // Audit logs live in the **subcollection**
          // `businessInstances/{businessId}/auditLogs` — that is where every
          // writer puts them (`logAuditEvent`, and the `add-audit-log` queue
          // action in pos-context). This used to read a top-level `auditLogs`
          // collection with a `businessId` filter, which nothing has ever
          // written to, so the tool silently answered every "who changed this"
          // and every suspicious-activity question with zero rows.
          //
          // No orderBy in the query: only single-field overrides exist for
          // auditLogs.createdAt, so sort in memory. See the header note.
          const snap = await db
            .collection('businessInstances')
            .doc(businessId)
            .collection('auditLogs')
            .limit(400)
            .get();
          let rows = snap.docs
            .map((d) => d.data() as any)
            .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
          if (action) rows = rows.filter((r) => (r.action ?? '').startsWith(action));
          rows = rows.slice(0, limit ?? 20);
          return {
            type: 'TABLE',
            title: 'Audit trail',
            columns: ['When', 'User', 'Action', 'Entity'],
            rows: rows.map((r) => ({
              When: new Date(toMillis(r.createdAt)).toISOString(),
              User: r.userName ?? r.userEmail ?? r.userId,
              Action: r.action,
              Entity: `${r.entityType ?? ''} ${r.entityId ?? ''}`.trim(),
            })),
          };
        } catch (e: any) { return fail('Failed to load audit trail', e); }
      },
    }),

    getBusinessOverview: tool({
      description:
        'Health snapshot: revenue (today/month), stock value, low-stock count, data issues.',
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const today = periodRange('today');
          const month = periodRange('thisMonth');
          const [todayRows, monthRows, products] = await Promise.all([
            paidBetween(today.start, today.end),
            paidBetween(month.start, month.end),
            allProducts(),
          ]);
          const sumRev = (rows: any[]) => rows.reduce((s, r) => s + receiptNetTotal(r), 0);
          const sumProfit = (rows: any[]) => rows.reduce((s, r) => s + receiptNetProfit(r), 0);
          const retail = products.reduce((s, p) => s + Math.max(0, p.stock ?? 0) * (p.price ?? 0), 0);
          // Stock counts exclude services: they sit in the same collection and
          // carry stock 0 because the field is shared, so counting them makes
          // every service read as "out of stock". See `isServiceItem`.
          const stocked = products.filter((p) => !isServiceItem(p));
          const low = stocked.filter((p) => (p.stock ?? 0) <= (p.lowStockThreshold ?? 5)).length;
          const negative = stocked.filter((p) => (p.stock ?? 0) < 0).length;
          return {
            type: 'METRICS',
            title: 'Business snapshot',
            tiles: [
              money('Revenue today', sumRev(todayRows)),
              count('Sales today', todayRows.length),
              money('Revenue this month', sumRev(monthRows)),
              money('Profit this month', sumProfit(monthRows)),
              money('Unsold stock value', retail),
              count('Low stock items', low),
            ],
            flags: [
              low > 0 ? `${low} item(s) at or below the low stock threshold.` : null,
              negative > 0 ? `${negative} item(s) have negative stock — the inventory data needs correcting.` : null,
            ].filter(Boolean),
            totalProducts: products.length,
          };
        } catch (e: any) { return fail('Failed to build overview', e); }
      },
    }),

    /**
     * The full loss-prevention sweep — the same engine as the audit log page's
     * "Run forensic scan" button.
     *
     * Every judgement in the result was made by deterministic code in
     * `src/lib/forensics.ts`, not by the model. That matters here more than
     * anywhere else in this file: the output names members of staff and says
     * their numbers look like theft. A model asked to eyeball receipts would
     * reach a different conclusion on a re-run, and an owner cannot confront an
     * employee with something that changes its mind. The model's only job is to
     * relay `summary` and let the card render.
     */
    runLossPreventionScan: tool({
      description:
        'Theft and shrinkage sweep: cancelled sales, discount/override abuse, staff risk profiles. Use for fraud, theft, short stock, or staff audits. Relay summary directly.',
      inputSchema: z.object({
        days: z
          .number()
          .min(7)
          .max(180)
          .default(90)
          .describe('Days of trading history to analyze (default 90).'),
      }),
      execute: async ({ days }) => {
        try {
          const window = days ?? 90;
          const [receipts, products, userSnap, customerSnap, auditSnap, bizSnap] = await Promise.all([
            receiptsSince(window),
            allProducts(),
            db.collection('users').where('businessId', '==', businessId).get(),
            // Only needed to put a name to a customer in the sweethearting
            // check; capped because a large book would dominate the read cost of
            // the whole scan and the check degrades gracefully to an id.
            db.collection('customers').where('businessId', '==', businessId).limit(1000).get(),
            // Subcollection, not a top-level collection — see getAuditTrail.
            db
              .collection('businessInstances')
              .doc(businessId)
              .collection('auditLogs')
              .limit(1000)
              .get(),
            db.collection('businessInstances').doc(businessId).get(),
          ]);

          const business = bizSnap.data() as any | undefined;
          const cutoff = Date.now() - window * DAY_MS;

          const report = runForensicScan({
            receipts,
            // Trim to the requested window in memory: no composite index covers
            // this subcollection by date, so the query cannot do it.
            auditLogs: auditSnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as any) }))
              .filter((l) => toMillis(l.createdAt) >= cutoff),
            products,
            users: userSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })),
            customers: customerSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })),
            settings: business?.settings ?? null,
            currency,
            ownerId: business?.ownerId ?? null,
            windowDays: window,
          });

          return {
            type: 'LOSS_SCAN',
            title: 'Loss-prevention scan',
            // Prose for the model to read out. Already contains every
            // conclusion, so there is nothing left for it to work out.
            summary: summariseReport(report),
            // Trimmed for the card. The engine already caps evidence per
            // finding; this bounds the total so a badly-run shop does not
            // stream a hundred cards into the chat.
            report: {
              ...report,
              findings: report.findings.slice(0, 15),
              watchlist: report.watchlist.slice(0, 8),
            },
            truncated: report.findings.length > 15 ? report.findings.length - 15 : 0,
          };
        } catch (e: any) { return fail('Failed to run the loss-prevention scan', e); }
      },
    }),

    // ═══════════════════════════════════════════════════════════════════════
    // WRITES — proposals only. Nothing here touches the database.
    // ═══════════════════════════════════════════════════════════════════════

    /*
     * Cost prices for many products at once, from what the owner typed.
     *
     * The important part of this tool is what it does **not** ask the model for: product
     * ids. A shop owner writes "coke 380, indomie 190" and the model's job is to
     * transcribe that into pairs — nothing more. Resolving "coke" to
     * `Coca-Cola Original 500ml` happens here, in code, through the same deterministic
     * matcher the importer uses (SKU, then normalised name, then size-aware similarity
     * that knows 50cl is 500ml).
     *
     * That split is the whole design. A model asked to emit ids will emit plausible ones,
     * and a hallucinated id writes a cost price onto an unrelated product — silently, and
     * in a field that then quietly poisons every margin figure the shop reads. Names are
     * cheap for a model and matching is cheap for code, so each does the half it cannot
     * get wrong.
     *
     * Anything ambiguous comes back as a question in the card rather than a guess.
     */
    proposeCostPrices: tool({
      description:
        'Propose cost prices for multiple products from user text (e.g. "coke 380, indomie 190"). Streams an approval card. Does NOT write to database.',
      inputSchema: z.object({
        entries: z
          .array(
            z.object({
              name: z.string().describe('Product name as user wrote it.'),
              cost: z.number().min(0).describe('Cost amount.'),
            }),
          )
          .min(1)
          .max(200)
          .describe('One entry per product.'),
      }),
      execute: async (p) => {
        const products = await allProducts();
        if (products.length === 0) return { error: 'This business has no products yet.' };

        const index = buildProductIndex(products as any);
        const byId = new Map(products.map((product: any) => [product.id, product]));
        const claimed = new Set<string>();

        const matched: any[] = [];
        const ambiguous: any[] = [];
        const unmatched: string[] = [];

        for (const entry of p.entries) {
          const name = String(entry.name ?? '').trim();
          if (!name) continue;

          const verdict = resolveOne(name, index, claimed);

          if (verdict.kind === 'certain') {
            claimed.add(verdict.match.productId);
            const product: any = byId.get(verdict.match.productId);
            const price = Number(product?.price) || 0;
            matched.push({
              productId: verdict.match.productId,
              productName: verdict.match.productName,
              wrote: name,
              currentCost: Number(product?.costPrice) || 0,
              currentIsEstimate: !!product?.costPriceEstimated,
              newCost: entry.cost,
              price,
              // Flagged, not blocked: clearance stock is real, but far more often it means
              // the owner read out selling prices by mistake.
              notBelowPrice: price > 0 && entry.cost >= price,
            });
            continue;
          }

          if (verdict.kind === 'possible') {
            ambiguous.push({
              wrote: name,
              cost: entry.cost,
              candidates: verdict.candidates.slice(0, 3).map((c) => ({
                productId: c.productId,
                productName: c.productName,
                why: c.explanation,
              })),
            });
            continue;
          }

          unmatched.push(name);
        }

        if (matched.length === 0 && ambiguous.length === 0) {
          return {
            error: `None of those names matched a product in this shop: ${unmatched.slice(0, 8).join(', ')}. Ask them to check the spelling, or to use the Cost prices screen on the Inventory page.`,
          };
        }

        return {
          type: 'PROPOSAL',
          action: 'COST_PRICES',
          // Stable across identical proposals so the client can dedupe a repeated turn.
          proposalId: `prop_costs_${matched.length}_${matched.reduce((sum, m) => sum + m.newCost, 0)}`,
          matched,
          ambiguous,
          unmatched,
          status: 'PENDING_APPROVAL',
          currency,
        };
      },
    }),

    /*
     * The zero-typing path, as a proposal.
     *
     * "I make about 25% on drinks" fills every drink's cost from its selling price. What
     * it returns is a **rule plus a full preview**, not a list of values the model chose —
     * the arithmetic is `previewBulkOp`, and every value the owner approves was computed
     * by the same function that will write it.
     *
     * Everything it produces is an estimate and is stamped `costPriceEstimated`, and
     * products that already hold a real cost price are skipped rather than overwritten.
     * Both of those are enforced in `bulk-ops.ts`, not here, so they hold no matter which
     * surface asks.
     */
    proposeCostEstimate: tool({
      description:
        'Propose estimating cost prices from selling prices using given margin or markup percentage. Fills gaps only. Requires approval.',
      inputSchema: z.object({
        percent: z.number().min(1).max(95).describe('Percentage value.'),
        basis: z
          .enum(['margin', 'markup'])
          .describe('margin = % of selling price; markup = % added to cost.'),
        category: z
          .string()
          .nullable()
          .optional()
          .describe('Category name to restrict to, or omit for all products.'),
      }),
      execute: async (p) => {
        const products = await allProducts();
        if (products.length === 0) return { error: 'This business has no products yet.' };

        const op = {
          field: 'costPrice' as const,
          mode:
            p.basis === 'margin'
              ? { kind: 'cost-from-margin' as const, percent: p.percent }
              : { kind: 'cost-from-markup' as const, percent: p.percent },
          filter: p.category ? { categories: [p.category] } : {},
        };

        const preview = previewBulkOp(products as any, op);

        if (preview.changes.length === 0) {
          const reason = preview.skipped[0]?.reason;
          return {
            error: p.category
              ? `Nothing to estimate in "${p.category}".${reason ? ` ${reason}` : ''} Check the category name, or they may already have real cost prices.`
              : `Nothing to estimate.${reason ? ` ${reason}` : ''}`,
          };
        }

        return {
          type: 'PROPOSAL',
          action: 'COST_ESTIMATE',
          proposalId: `prop_costest_${p.basis}_${p.percent}_${p.category ?? 'all'}`,
          rule: describeBulkOp(op, ''),
          basis: p.basis,
          percent: p.percent,
          category: p.category ?? null,
          count: preview.changes.length,
          skipped: preview.skipped.length,
          skippedReason: preview.skipped[0]?.reason ?? null,
          // Capped for the card. The approved write recomputes from the rule, so the
          // sample is illustrative and the total is what gets applied.
          sample: preview.changes.slice(0, 12).map((change) => ({
            productName: change.productName,
            newCost: change.after,
          })),
          estimated: true,
          status: 'PENDING_APPROVAL',
          currency,
        };
      },
    }),

    proposeStockAdjustment: tool({
      description: 'Propose a stock quantity change. Streams an approval card. Does NOT write to the database.',
      inputSchema: z.object({
        productId: z.string(), productName: z.string(),
        currentStock: z.number(), newStock: z.number().min(0),
        reason: z.string().describe('Why this change is needed.'),
      }),
      execute: async (p) => {
        if (p.newStock < 0) return { error: 'Cannot set stock to a negative value.' };
        return {
          type: 'PROPOSAL', action: 'STOCK_ADJUSTMENT',
          proposalId: `prop_stock_${p.productId}_${p.newStock}`,
          productId: p.productId, productName: p.productName,
          currentValue: p.currentStock, newValue: p.newStock,
          change: p.newStock - p.currentStock, reason: p.reason,
          status: 'PENDING_APPROVAL', currency,
        };
      },
    }),

    proposePriceChange: tool({
      description:
        'Propose a retail or wholesale selling price change for a product. Streams an approval card. Does NOT write to the database.',
      inputSchema: z.object({
        productId: z.string(),
        productName: z.string(),
        currentPrice: z.number().min(0),
        newPrice: z.number().min(0.01),
        priceType: z.enum(['retail', 'wholesale']).default('retail').describe('Whether updating the retail selling price or wholesalePrice.'),
        reason: z.string(),
      }),
      execute: async (p) => {
        const priceType = p.priceType ?? 'retail';
        if (p.newPrice <= 0) return { error: 'Price must be a positive number.' };
        if (priceType === 'retail' && p.currentPrice <= 0) {
          return { error: 'Current retail price is zero or missing, so the change cannot be validated.' };
        }
        const changePercent =
          p.currentPrice > 0 ? round2(((p.newPrice - p.currentPrice) / p.currentPrice) * 100) : null;
        if (changePercent !== null && Math.abs(changePercent) > 200) {
          return {
            error: `Blocked: a ${changePercent}% price change is unusually large. Verify the figure and propose a smaller adjustment.`,
          };
        }
        return {
          type: 'PROPOSAL',
          action: 'PRICE_CHANGE',
          proposalId: `prop_price_${priceType}_${p.productId}_${p.newPrice}`,
          productId: p.productId,
          productName: p.productName,
          priceType,
          currentValue: p.currentPrice,
          newValue: p.newPrice,
          changePercent,
          reason: p.reason,
          status: 'PENDING_APPROVAL',
          currency,
        };
      },
    }),

    proposeLoyaltyAdjustment: tool({
      description: 'Propose adding or deducting customer loyalty points. Requires approval.',
      inputSchema: z.object({
        customerId: z.string(), customerName: z.string(),
        currentPoints: z.number(), pointsChange: z.number(),
        reason: z.string(),
      }),
      execute: async (p) => {
        const newPoints = p.currentPoints + p.pointsChange;
        if (newPoints < 0) {
          return { error: `Cannot deduct ${Math.abs(p.pointsChange)} points — the customer only has ${p.currentPoints}.` };
        }
        return {
          type: 'PROPOSAL', action: 'LOYALTY_ADJUSTMENT',
          proposalId: `prop_loyalty_${p.customerId}_${newPoints}`,
          customerId: p.customerId, customerName: p.customerName,
          currentValue: p.currentPoints, newValue: newPoints,
          change: p.pointsChange, reason: p.reason,
          status: 'PENDING_APPROVAL', currency,
        };
      },
    }),

    proposeRestock: tool({
      description:
        'Propose raising a product\'s stock by a given number of units, e.g. after a delivery arrives. Requires approval.',
      inputSchema: z.object({
        productId: z.string(), productName: z.string(),
        currentStock: z.number(), unitsToAdd: z.number().min(1),
        reason: z.string(),
      }),
      execute: async (p) => {
        const newStock = p.currentStock + p.unitsToAdd;
        return {
          type: 'PROPOSAL', action: 'STOCK_ADJUSTMENT',
          proposalId: `prop_restock_${p.productId}_${newStock}`,
          productId: p.productId, productName: p.productName,
          currentValue: p.currentStock, newValue: newStock,
          change: p.unitsToAdd, reason: p.reason,
          status: 'PENDING_APPROVAL', currency,
        };
      },
    }),

    proposeLowStockThreshold: tool({
      description: 'Propose changing the low-stock alert threshold for a product. Requires approval.',
      inputSchema: z.object({
        productId: z.string(), productName: z.string(),
        currentThreshold: z.number(), newThreshold: z.number().min(0),
        reason: z.string(),
      }),
      execute: async (p) => ({
        type: 'PROPOSAL', action: 'THRESHOLD_CHANGE',
        proposalId: `prop_threshold_${p.productId}_${p.newThreshold}`,
        productId: p.productId, productName: p.productName,
        currentValue: p.currentThreshold, newValue: p.newThreshold,
        change: p.newThreshold - p.currentThreshold, reason: p.reason,
        status: 'PENDING_APPROVAL', currency,
      }),
    }),

    /**
     * Propose recording a sale.
     *
     * Only call this once the owner has actually confirmed *every* line — the
     * system prompt requires asking for product, quantity and payment method
     * before this tool runs. It is the one proposal that moves money, so it is
     * the strictest.
     *
     * Every line is re-resolved against Firestore here: the model supplies only
     * `productId` and `quantity`, and prices, names and stock come from the
     * product documents. That means the card the owner reads shows the real
     * total even if the model miscalculated, and it lets the tool refuse an
     * oversell before a card is ever drawn. The client re-checks all of this in
     * `proposal-guard.ts` against its own live snapshot, because stock can move
     * between this call and the owner tapping Approve.
     */
    proposeSale: tool({
      description:
        'Propose recording a retail or wholesale sale (including UoM packs/cartons), producing an approval card. Does NOT write to the database. ' +
        'Only call after the owner has confirmed the exact products, quantities and payment method. ' +
        'Never guess a quantity or a payment method — ask first.',
      inputSchema: z.object({
        items: z.array(z.object({
          productId: z.string().describe('Exact product id from a lookup tool, never a guess.'),
          quantity: z.number().int().min(1),
          unitName: z.string().optional().describe('Optional UoM unit name (e.g. "Pack", "Carton", "Card") matching the product uomConversions.'),
        })).min(1).max(50),
        paymentMethod: z.enum(['Cash', 'Card', 'Bank Transfer', 'Invoice']),
        priceTier: z.enum(['retail', 'wholesale']).default('retail').describe('Use wholesale only when requested or for a wholesale buyer.'),
        customerId: z.string().optional().describe('Only if the owner named a customer.'),
        discount: z.number().min(0).optional().describe('Absolute amount off, not a percentage.'),
        confirmedByOwner: z.boolean().describe('True only if the owner explicitly confirmed these exact lines.'),
      }),
      execute: async (p) => {
        try {
          if (!p.confirmedByOwner) {
            return { error: 'Ask the owner to confirm the products, quantities and payment method first.' };
          }

          const catalogue = await allProducts();
          const tier: PricingTier = p.priceTier === 'wholesale' ? 'wholesale' : 'retail';
          const lines: any[] = [];
          const wantedBaseUnits = new Map<string, number>();
          let subtotal = 0;

          for (const line of p.items) {
            const product = catalogue.find((x) => x.id === line.productId);
            if (!product) {
              return { error: `No product with id "${line.productId}". Look it up again before proposing the sale.` };
            }

            let resolvedUnit: string | null = product.baseUnit || null;
            let multiplier = 1;
            if (line.unitName && line.unitName.trim()) {
              const wantedUnit = line.unitName.trim().toLowerCase();
              const baseLower = String(product.baseUnit || '').trim().toLowerCase();
              const matchedUom = (product.uomConversions || []).find(
                (u: any) => String(u?.unitName || '').trim().toLowerCase() === wantedUnit,
              );
              if (matchedUom) {
                resolvedUnit = matchedUom.unitName;
                multiplier = normalizeMultiplier(matchedUom.multiplier);
              } else if (baseLower && wantedUnit === baseLower) {
                resolvedUnit = product.baseUnit;
                multiplier = 1;
              } else {
                const availableUnits = [
                  product.baseUnit || 'Unit',
                  ...((product.uomConversions || []).map((u: any) => u?.unitName).filter(Boolean)),
                ];
                return {
                  error: `${product.name} does not have a "${line.unitName}" selling unit. Configured units: ${availableUnits.join(', ')}.`,
                };
              }
            }

            const price = resolveCatalogUnitPrice(product, resolvedUnit, multiplier, tier);
            if (price <= 0) {
              return { error: `${product.name} has no price set, so it cannot be sold. Set a price first.` };
            }

            const baseUnitsForLine = line.quantity * multiplier;
            const running = (wantedBaseUnits.get(product.id) ?? 0) + baseUnitsForLine;
            wantedBaseUnits.set(product.id, running);

            const isService = product.categoryType === 'service' || product.type === 'service';
            const onHand = Number(product.stock) || 0;

            subtotal += price * line.quantity;
            lines.push({
              productId: product.id,
              name: product.name,
              quantity: line.quantity,
              unit: resolvedUnit,
              multiplier,
              priceTier: tier,
              price,
              lineTotal: round2(price * line.quantity),
              stockAfter: isService ? null : onHand - running,
            });
          }

          const discount = p.discount && p.discount > 0 ? p.discount : 0;
          if (discount > subtotal) {
            return { error: `The discount (${discount}) is more than the subtotal (${round2(subtotal)}).` };
          }

          let customerName: string | null = null;
          if (p.customerId) {
            const snap = await db.collection('customers').doc(p.customerId).get();
            if (!snap.exists) return { error: 'That customer id does not exist. Look the customer up again.' };
            if ((snap.data() as any)?.businessId !== businessId) {
              return { error: 'That customer id does not exist. Look the customer up again.' };
            }
            customerName = (snap.data() as any)?.name ?? null;
          }

          const settingsSnap = await db.collection('businessInstances').doc(businessId).get();
          const taxRate = Number((settingsSnap.data() as any)?.settings?.defaultTaxRate) || 0;
          const tax = round2((subtotal * taxRate) / 100);
          const total = round2(subtotal + tax - discount);

          return {
            type: 'PROPOSAL',
            action: 'RECORD_SALE',
            proposalId: `prop_sale_${tier}_${lines.map((l) => `${l.productId}x${l.quantity}m${l.multiplier}`).join('_')}_${total}`,
            items: lines,
            paymentMethod: p.paymentMethod,
            priceTier: tier,
            customerId: p.customerId ?? null,
            customerName,
            subtotal: round2(subtotal),
            tax,
            taxRate,
            discount,
            total,
            reason: `${lines.length} line${lines.length === 1 ? '' : 's'}${tier === 'wholesale' ? ' (Wholesale)' : ''}, paid by ${p.paymentMethod}`,
            status: 'PENDING_APPROVAL',
            currency,
          };
        } catch (e: any) { return fail('Failed to build the sale', e); }
      },
    }),

    proposeRefund: tool({
      description:
        'Propose a full or partial refund for a recorded sale, streaming an approval card. Does NOT write to the database. ' +
        'Confirm receipt, full vs. specific items, restock preference (true for sellable returns, false for damaged/expired), and refund method first.',
      inputSchema: z.object({
        receiptQuery: z.string().describe('Receipt number (e.g. "rec-1234"), receipt ID, or customer name to locate the sale.'),
        items: z.array(z.object({
          productId: z.string().optional(),
          productName: z.string().optional(),
          quantity: z.number().positive(),
        })).optional().describe('Specific items & quantities to refund. Omit for a FULL refund of all remaining items.'),
        refundMethod: z.enum(['Cash', 'Card', 'Bank Transfer', 'Store Credit']).optional(),
        restock: z.boolean().default(true).describe('True to add returned units back to inventory; false for damaged/opened/expired goods.'),
        reason: z.string().default('Customer returned item'),
        confirmedByOwner: z.boolean().describe('True only if the owner confirmed refunding this sale.'),
      }),
      execute: async (p) => {
        try {
          if (!p.confirmedByOwner) {
            return { error: 'Ask the owner to confirm which receipt, whether it is a full or partial refund, whether to restock items, and the refund method first.' };
          }

          const qRaw = p.receiptQuery.trim();
          const qLower = qRaw.toLowerCase().replace(/^#/, '');

          // 1. Direct document ID lookup (tenant-verified!)
          let matchedReceipt: any = null;
          if (qRaw.length >= 6 && !qRaw.includes(' ')) {
            const directSnap = await db.collection('receipts').doc(qRaw).get();
            if (directSnap.exists && (directSnap.data() as any)?.businessId === businessId) {
              matchedReceipt = { id: directSnap.id, ...(directSnap.data() as any) };
            }
          }

          // 2. Search recent 365 days by receiptNumber, ID prefix, or customer name
          if (!matchedReceipt) {
            const recent = (await receiptsSince(365)).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            const exactNumber = recent.find((r) => {
              const rn = String(r.receiptNumber || '').toLowerCase().replace(/^#/, '');
              return rn === qLower || r.id.toLowerCase() === qLower || r.id.toLowerCase().startsWith(qLower);
            });
            if (exactNumber) {
              matchedReceipt = exactNumber;
            } else {
              const customerMatches = recent.filter((r) => {
                const cname = String(r.customer?.name || r.customerName || '').toLowerCase();
                return cname && cname.includes(qLower) && receiptNetTotal(r) > 0 && r.status !== 'unpaid' && r.status !== 'pending';
              });
              if (customerMatches.length === 1) {
                matchedReceipt = customerMatches[0];
              } else if (customerMatches.length > 1) {
                return {
                  type: 'TABLE',
                  title: `Multiple refundable receipts for "${p.receiptQuery}" — pick one`,
                  currency,
                  columns: ['Receipt', 'When', 'Customer', 'Refundable'],
                  rows: customerMatches.slice(0, 8).map((r) => ({
                    Receipt: r.receiptNumber ?? r.id.slice(0, 8),
                    When: new Date(toMillis(r.createdAt)).toISOString().slice(0, 16).replace('T', ' '),
                    Customer: r.customer?.name ?? r.customerName ?? 'Walk-in',
                    Refundable: receiptNetTotal(r),
                  })),
                  note: 'Ask the owner which exact Receipt # they want to refund.',
                };
              }
            }
          }

          if (!matchedReceipt) {
            return { error: `No receipt matching "${p.receiptQuery}" was found in the last 12 months. Ask the owner for the exact receipt number or check Recent Transactions.` };
          }

          const method: RefundMethod =
            p.refundMethod && REFUND_METHODS.includes(p.refundMethod)
              ? p.refundMethod
              : matchedReceipt.paymentMethod === 'Bank Transfer'
                ? 'Bank Transfer'
                : matchedReceipt.paymentMethod === 'Card'
                  ? 'Card'
                  : 'Cash';

          // Map requested partial items to receipt lineIndex
          let lineRequests: { lineIndex: number; quantity: number }[] | 'full' = 'full';
          if (Array.isArray(p.items) && p.items.length > 0) {
            const receiptItems = Array.isArray(matchedReceipt.items) ? matchedReceipt.items : [];
            const mapped: { lineIndex: number; quantity: number }[] = [];
            for (const req of p.items) {
              const targetIdx = receiptItems.findIndex((it: any) => {
                if (req.productId && it?.productId === req.productId) return true;
                if (req.productName) {
                  const want = req.productName.trim().toLowerCase();
                  const name = String(it?.name || '').trim().toLowerCase();
                  return name === want || name.includes(want) || want.includes(name);
                }
                return false;
              });
              if (targetIdx === -1) {
                return {
                  error: `Item "${req.productName || req.productId}" is not on receipt ${matchedReceipt.receiptNumber || matchedReceipt.id.slice(0, 8)}.`,
                };
              }
              mapped.push({ lineIndex: targetIdx, quantity: req.quantity });
            }
            lineRequests = mapped;
          }

          const [products, settings] = await Promise.all([allProducts(), loadBusinessSettings()]);
          const plan = buildRefundPlan({
            receipt: matchedReceipt,
            items: lineRequests,
            method,
            reason: p.reason || 'Customer returned item',
            restock: p.restock,
            refundId: `zen_${Date.now().toString(36)}`,
            business: { settings } as any,
            products: products as any,
            via: 'zen-ai',
          });

          if (!plan.ok) return { error: plan.reason };

          const rNum = matchedReceipt.receiptNumber || matchedReceipt.id.slice(0, 8);
          return {
            type: 'PROPOSAL',
            action: 'REFUND_SALE',
            proposalId: `prop_refund_${matchedReceipt.id}_${plan.refundRecord.amount}_${plan.refundRecord.items.length}`,
            receiptId: matchedReceipt.id,
            receiptNumber: rNum,
            customerName: matchedReceipt.customer?.name || matchedReceipt.customerName || 'Walk-in',
            isFullRefund: plan.isFullRefund,
            items: plan.refundRecord.items,
            refundAmount: plan.refundRecord.amount,
            remainingAfter: plan.remainingAfter,
            refundMethod: plan.refundRecord.method,
            restock: plan.refundRecord.restock,
            restockUnits: plan.restockByProduct.reduce((s, x) => s + x.baseUnits, 0),
            reason: plan.refundRecord.reason,
            status: 'PENDING_APPROVAL',
            currency,
          };
        } catch (e: any) { return fail('Failed to prepare refund proposal', e); }
      },
    }),

    proposeMarkInvoicePaid: tool({
      description:
        'Propose marking an unpaid, pending, or partially paid customer invoice/sale as fully Paid. Streams an approval card. Does NOT write to the database.',
      inputSchema: z.object({
        receiptQuery: z.string().describe('Invoice/receipt number, receipt ID, or customer name.'),
        confirmedByOwner: z.boolean().describe('True only if the owner confirmed full remaining payment was received.'),
      }),
      execute: async (p) => {
        try {
          if (!p.confirmedByOwner) {
            return { error: 'Confirm with the owner that full remaining payment has been received before proposing to mark the invoice paid.' };
          }
          const qLower = p.receiptQuery.trim().toLowerCase().replace(/^#/, '');
          const unpaid = (await receiptsSince(365))
            .filter((r) => hasReceiptBalanceDue(r))
            .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

          let match = unpaid.find((r) => {
            const rn = String(r.receiptNumber || '').toLowerCase().replace(/^#/, '');
            return rn === qLower || r.id.toLowerCase() === qLower || r.id.toLowerCase().startsWith(qLower);
          });

          if (!match) {
            const byCustomer = unpaid.filter((r) =>
              String(r.customer?.name || r.customerName || '').toLowerCase().includes(qLower),
            );
            if (byCustomer.length === 1) {
              match = byCustomer[0];
            } else if (byCustomer.length > 1) {
              return {
                type: 'TABLE',
                title: `Multiple open balances for "${p.receiptQuery}"`,
                currency,
                columns: ['Receipt', 'Customer', 'Total', 'Balance Due', 'Status'],
                rows: byCustomer.slice(0, 8).map((r) => ({
                  Receipt: r.receiptNumber ?? r.id.slice(0, 8),
                  Customer: r.customer?.name ?? r.customerName ?? 'Walk-in',
                  Total: round2(r.total ?? 0),
                  'Balance Due': round2(receiptBalanceDue(r)),
                  Status: receiptPaymentStatus(r),
                })),
                note: 'Ask the owner which exact receipt/invoice number they want to mark paid.',
              };
            }
          }

          if (!match) {
            return { error: `No unpaid or partially paid receipt matching "${p.receiptQuery}" was found.` };
          }

          const rNum = match.receiptNumber || match.id.slice(0, 8);
          return {
            type: 'PROPOSAL',
            action: 'MARK_INVOICE_PAID',
            proposalId: `prop_paid_${match.id}`,
            receiptId: match.id,
            receiptNumber: rNum,
            customerName: match.customer?.name || match.customerName || 'Walk-in',
            amount: round2(receiptBalanceDue(match)),
            createdAt: new Date(toMillis(match.createdAt)).toISOString(),
            reason: `Mark #${rNum} as Paid`,
            status: 'PENDING_APPROVAL',
            currency,
          };
        } catch (e: any) { return fail('Failed to prepare invoice settlement', e); }
      },
    }),

    proposeRecordPayment: tool({
      description:
        'Propose recording a partial installment or full balance payment against an unpaid invoice or partially paid sale. Streams an approval card. Does NOT write to the database.',
      inputSchema: z.object({
        receiptQuery: z.string().describe('Receipt/invoice number, receipt ID, or customer name.'),
        amount: z.number().positive().optional().describe('Amount received now. Omit to pay the entire remaining balance.'),
        paymentMethod: z.enum(['Cash', 'Bank Transfer', 'Card']).default('Cash'),
        note: z.string().optional().describe('Optional payment note or transfer reference.'),
        confirmedByOwner: z.boolean().describe('True only if the owner confirmed this payment was received.'),
      }),
      execute: async (p) => {
        try {
          if (!p.confirmedByOwner) {
            return { error: 'Confirm the payment amount and method with the owner before proposing to record it.' };
          }
          const qLower = p.receiptQuery.trim().toLowerCase().replace(/^#/, '');
          const openRows = (await receiptsSince(365))
            .filter((r) => hasReceiptBalanceDue(r))
            .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

          let match = openRows.find((r) => {
            const rn = String(r.receiptNumber || '').toLowerCase().replace(/^#/, '');
            return rn === qLower || r.id.toLowerCase() === qLower || r.id.toLowerCase().startsWith(qLower);
          });

          if (!match) {
            const byCustomer = openRows.filter((r) =>
              String(r.customer?.name || r.customerName || '').toLowerCase().includes(qLower),
            );
            if (byCustomer.length === 1) {
              match = byCustomer[0];
            } else if (byCustomer.length > 1) {
              return {
                type: 'TABLE',
                title: `Multiple open balances for "${p.receiptQuery}"`,
                currency,
                columns: ['Receipt', 'Customer', 'Total', 'Paid', 'Balance Due'],
                rows: byCustomer.slice(0, 8).map((r) => ({
                  Receipt: r.receiptNumber ?? r.id.slice(0, 8),
                  Customer: r.customer?.name ?? r.customerName ?? 'Walk-in',
                  Total: round2(r.total ?? 0),
                  Paid: round2(receiptAmountPaid(r)),
                  'Balance Due': round2(receiptBalanceDue(r)),
                })),
                note: 'Ask the owner which exact receipt/invoice number this payment applies to.',
              };
            }
          }

          if (!match) {
            return { error: `No open balance matching "${p.receiptQuery}" was found.` };
          }

          const currentPaid = receiptAmountPaid(match);
          const currentBalance = receiptBalanceDue(match);
          const payAmount = p.amount !== undefined ? round2(p.amount) : currentBalance;
          if (payAmount <= 0) {
            return { error: 'Payment amount must be greater than zero.' };
          }
          if (payAmount > currentBalance + 0.01) {
            return {
              error: `Amount (${payAmount.toLocaleString()}) exceeds the remaining balance due (${currentBalance.toLocaleString()}) on #${match.receiptNumber || match.id.slice(0, 8)}.`,
            };
          }

          const applied = payAmount >= currentBalance - 0.01 ? currentBalance : payAmount;
          const remainingAfter = round2(Math.max(0, currentBalance - applied));
          const isFullSettlement = remainingAfter <= 0.01;
          const method = normalizePaymentRecordMethod(p.paymentMethod);
          const rNum = match.receiptNumber || match.id.slice(0, 8);

          return {
            type: 'PROPOSAL',
            action: 'RECORD_PAYMENT',
            proposalId: `prop_pay_${match.id}_${Math.round(applied * 100)}`,
            receiptId: match.id,
            receiptNumber: rNum,
            customerName: match.customer?.name || match.customerName || 'Walk-in',
            saleTotal: round2(match.total ?? 0),
            alreadyPaid: round2(currentPaid),
            currentBalance: round2(currentBalance),
            amount: applied,
            remainingAfter: isFullSettlement ? 0 : remainingAfter,
            isFullSettlement,
            paymentMethod: method,
            note: p.note?.trim() || '',
            reason: isFullSettlement
              ? `Settle remaining ${currency}${applied.toLocaleString()} balance on #${rNum} via ${method}`
              : `Record ${currency}${applied.toLocaleString()} partial payment on #${rNum} via ${method} (${currency}${remainingAfter.toLocaleString()} left)`,
            status: 'PENDING_APPROVAL',
            currency,
          };
        } catch (e: any) { return fail('Failed to prepare payment proposal', e); }
      },
    }),

    proposeRecordExpense: tool({
      description:
        'Propose logging a store operating expense (e.g. fuel, logistics, utilities, rent, petty cash). Streams an approval card. Does NOT write to the database.',
      inputSchema: z.object({
        amount: z.number().positive(),
        category: z.enum([
          'rent', 'utilities', 'salaries', 'logistics', 'marketing', 'maintenance',
          'packaging', 'inventory_freight', 'supplier_payment', 'petty_cash', 'taxes', 'miscellaneous',
        ]).default('miscellaneous'),
        description: z.string().min(2),
        paymentMethod: z.enum(['cash', 'bank_transfer', 'pos_card', 'personal_funds', 'other']).default('cash'),
        deductionSource: z.enum(['revenue', 'net_profit', 'excluded']).default('revenue'),
        deductFromCashDrawer: z.boolean().optional(),
        recipient: z.string().optional(),
        confirmedByOwner: z.boolean().describe('True only if the owner confirmed the expense amount and details.'),
      }),
      execute: async (p) => {
        if (!p.confirmedByOwner) {
          return { error: 'Confirm the expense amount, description, and payment method with the owner first.' };
        }
        if (!Number.isFinite(p.amount) || p.amount <= 0) {
          return { error: 'Expense amount must be greater than zero.' };
        }
        const deductDrawer = p.deductFromCashDrawer ?? p.paymentMethod === 'cash';
        return {
          type: 'PROPOSAL',
          action: 'RECORD_EXPENSE',
          proposalId: `prop_exp_${p.category}_${round2(p.amount)}_${Date.now().toString(36)}`,
          amount: round2(p.amount),
          category: p.category,
          description: p.description.trim(),
          paymentMethod: p.paymentMethod,
          deductionSource: p.deductionSource,
          deductFromCashDrawer: deductDrawer,
          recipient: p.recipient?.trim() || null,
          reason: `${p.description.trim()} (${p.category.replace(/_/g, ' ')})`,
          status: 'PENDING_APPROVAL',
          currency,
        };
      },
    }),

    forecastRevenue: tool({
      description:
        'Project revenue forward from actual sales trend. Use for forward-looking revenue questions. Fits a line to real sales and quotes confidence.',
      inputSchema: z.object({
        aheadDays: z.number().min(7).max(3650).default(30).describe('Days ahead to project.'),
        basedOnDays: z.number().min(14).max(365).default(90).describe('Days of history to fit trend to.'),
      }),
      execute: async ({ aheadDays, basedOnDays }) => {
        try {
          const receipts = (await receiptsSince(basedOnDays)).filter(isPaid);
          const bucketed = bucketByDay(receipts, basedOnDays);

          const daily = [...bucketed.daily.values()];
          const daysWithSales = daily.filter((v) => v > 0).length;
          const observed = round2(daily.reduce((s, v) => s + v, 0));
          const unplaced = unplacedNote(bucketed, currency);

          /*
           * The honest refusal. A handful of sales cannot support a projection,
           * and the failure mode is not a vague answer — it is a confident
           * multi-year figure built from one transaction, which an owner could
           * actually plan against. Hand back the facts and say why instead.
           *
           * But refuse for the right reason. This used to conclude "only 1 day of
           * sales in the last 90" from the bucketed data alone, while receipts the
           * bucketing had thrown away sat in the same result set — so the tool told
           * owners their shop had barely traded when it had. If anything went
           * unplaced, that is the finding, and the refusal has to say so rather
           * than making a claim about how little the shop sold.
           */
          if (daysWithSales < 7) {
            const dropped = bucketed.undated + bucketed.future;
            return {
              type: 'METRICS',
              title: dropped ? 'Cannot project — the sales dates need fixing' : 'Not enough trading history to project',
              insufficientData: true,
              currency,
              tiles: [
                { label: `Revenue, last ${basedOnDays}d`, value: observed, format: 'currency' },
                { label: 'Days with a sale', value: daysWithSales, format: 'number' },
                ...(dropped ? [{ label: 'Sales with a bad date', value: dropped, format: 'number' as const }] : []),
              ],
              dataGap: unplaced ?? undefined,
              caveat: dropped
                ? `${unplaced} So the ${daysWithSales} day(s) counted above is not how much this shop has traded — it is how much of its trading carries a date that can be placed on a calendar. Fix those receipts' dates and ask again.`
                : `A projection needs at least 7 days that actually had sales; this book has ${daysWithSales}. Record more trading and ask again — a forecast from this little data would be a guess dressed up as a number.`,
            };
          }

          const { slope, intercept, r2 } = linearFit(daily);
          const n = daily.length;

          // Sum the fitted line across the future window, floored at zero: a
          // declining trend eventually predicts negative takings, which is not
          // a thing that happens in a shop.
          let projected = 0;
          for (let i = n; i < n + aheadDays; i++) projected += Math.max(0, intercept + slope * i);
          projected = round2(projected);

          const runRate = round2((observed / n) * aheadDays);
          const { level, caveat } = horizonConfidence(aheadDays, r2, daysWithSales);
          const direction = slope > 0.01 ? 'growing' : slope < -0.01 ? 'declining' : 'flat';

          const months = aheadDays / 30.44;
          const horizonLabel =
            aheadDays >= 365 ? `${round2(aheadDays / 365)} year${aheadDays >= 730 ? 's' : ''}`
            : months >= 1.5 ? `${Math.round(months)} months`
            : `${aheadDays} days`;

          return {
            type: 'METRICS',
            title: `Projection — next ${horizonLabel}`,
            currency,
            confidence: level,
            trend: direction,
            r2: round2(r2),
            projected,
            runRate,
            tiles: [
              { label: `Trend projection`, value: projected, format: 'currency', hint: `Fitted to ${n} days of takings` },
              { label: 'Flat run-rate', value: runRate, format: 'currency', hint: 'If today\'s average simply continued' },
              { label: `Actual, last ${basedOnDays}d`, value: observed, format: 'currency' },
              { label: 'Daily average', value: round2(observed / n), format: 'currency' },
              { label: 'Trend', value: direction, format: 'text' },
              { label: 'Fit quality', value: `${Math.round(r2 * 100)}%`, format: 'text', hint: 'How well a straight line explains the history' },
            ],
            flags: [`Confidence: ${level}.`],
            // The gap matters more here than in the refusal above, not less: this
            // branch hands back an actual number. A trend fitted to a history that
            // is missing receipts under-projects, and nothing else on this card
            // would hint at it.
            dataGap: unplaced ?? undefined,
            caveat: unplaced ? `${unplaced} ${caveat}` : caveat,
          };
        } catch (e: any) { return fail('Failed to build the projection', e); }
      },
    }),

    getGrowthRate: tool({
      description:
        'Growth rate between two consecutive equal periods. Use for "are we growing" or growth rate questions.',
      inputSchema: z.object({ periodDays: z.number().min(7).max(180).default(30).describe('Length of each half being compared.') }),
      execute: async ({ periodDays }) => {
        try {
          const rows = (await receiptsSince(periodDays * 2)).filter(isPaid);
          const cutoff = Date.now() - periodDays * DAY_MS;
          let recent = 0;
          let prior = 0;
          for (const r of rows) {
            const t = toMillis(r.createdAt);
            const net = receiptNetTotal(r);
            if (t >= cutoff) recent = round2(recent + net);
            else prior = round2(prior + net);
          }

          if (prior === 0) {
            return {
              type: 'METRICS',
              title: `Growth — last ${periodDays} days`,
              insufficientData: true,
              currency,
              tiles: [{ label: 'Recent period', value: recent, format: 'currency' }],
              caveat: `Nothing was sold in the previous ${periodDays}-day period, so there is no baseline to measure growth against.`,
            };
          }

          const change = round2(((recent - prior) / prior) * 100);
          // Compounding a single period's change over a year overstates it wildly
          // when the period is short, so cap what gets presented as annualised.
          const periodsPerYear = 365 / periodDays;
          const annualised = periodsPerYear <= 12 ? round2((Math.pow(recent / prior, periodsPerYear) - 1) * 100) : null;

          return {
            type: 'METRICS',
            title: `Growth — last ${periodDays} days vs previous ${periodDays}`,
            currency,
            growthPercent: change,
            tiles: [
              { label: 'Change', value: change, format: 'percent' },
              { label: `Last ${periodDays}d`, value: recent, format: 'currency' },
              { label: `Previous ${periodDays}d`, value: prior, format: 'currency' },
              ...(annualised !== null ? [{ label: 'Annualised', value: annualised, format: 'percent', hint: 'If this rate repeated all year' }] : []),
            ],
            caveat: annualised === null
              ? 'Too short a period to annualise meaningfully.'
              : 'Annualised figures compound one period\'s change across a year — treat as indicative.',
          };
        } catch (e: any) { return fail('Failed to compute growth rate', e); }
      },
    }),

    forecastStockout: tool({
      description:
        'Forecast when products run out based on sales velocity and days to reorder. Use for reorder planning.',
      inputSchema: z.object({
        basedOnDays: z.number().min(7).max(180).default(30).describe('History window used to measure velocity.'),
        withinDays: z.number().min(1).max(365).default(30).describe('Only report items running out within this many days.'),
        limit: z.number().min(1).max(50).default(15),
      }),
      execute: async ({ basedOnDays, withinDays, limit }) => {
        try {
          const [products, receipts] = await Promise.all([allProducts(), receiptsSince(basedOnDays)]);
          const paid = receipts.filter(isPaid);

          const sold = new Map<string, number>();
          for (const r of paid) {
            for (const it of (r.items ?? [])) {
              const id = it.productId ?? it.id;
              if (id) sold.set(id, (sold.get(id) ?? 0) + (it.quantity ?? 0));
            }
          }

          const rows = products
            .map((p) => {
              const units = sold.get(p.id) ?? 0;
              const perDay = units / basedOnDays;
              const stock = p.stock ?? 0;
              // No movement means no forecastable stockout — an untouched item
              // is a dead-stock question, not a reorder one.
              const daysLeft = perDay > 0 ? Math.floor(stock / perDay) : null;
              return { id: p.id, name: p.name ?? 'Unnamed', sku: p.sku ?? null, stock, unitsSold: units, perDay: round2(perDay), daysLeft };
            })
            .filter((r) => r.daysLeft !== null && r.daysLeft <= withinDays)
            .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
            .slice(0, limit);

          if (rows.length === 0) {
            return {
              type: 'METRICS',
              title: `Stockout forecast — next ${withinDays} days`,
              currency,
              tiles: [{ label: 'Items at risk', value: 0, format: 'number' }],
              caveat: `Nothing with recent movement is projected to run out within ${withinDays} days. Items with no sales in the last ${basedOnDays} days are excluded — they have no velocity to project.`,
            };
          }

          const catalogue = new Map(products.map((p) => [p.id, p]));
          return {
            type: 'PRODUCT_TABLE',
            title: `Projected to run out within ${withinDays} days`,
            currency,
            products: productCards(rows.map((r) => ({
              p: catalogue.get(r.id),
              name: r.name,
              stats: [
                { label: 'Sold/day', value: r.perDay, format: 'number' },
                { label: 'Days left', value: r.daysLeft, format: 'number' },
              ],
            }))),
            // `columns` are display labels used directly as row keys by
            // DataTable — not {key,label} objects.
            columns: ['Product', 'In stock', 'Sold/day', 'Days left'],
            rows: rows.map((r) => ({
              Product: r.name,
              'In stock': r.stock,
              'Sold/day': r.perDay,
              'Days left': r.daysLeft,
            })),
            atRisk: rows.length,
            note: `Based on ${basedOnDays} days of velocity. Soonest first.`,
          };
        } catch (e: any) { return fail('Failed to forecast stockouts', e); }
      },
    }),
    // ═══════════════════════════════════════════════════════════════════════
    // LIVE WEB & PHARMACY INTELLIGENCE — read-only, Redis-cached
    // ═══════════════════════════════════════════════════════════════════════

    lookupProductSpecs: tool({
      description:
        'Look up official product specifications from live web sources by name or barcode: brand, manufacturer, size/strength/dosage, key specs or ingredients, category, suggested base unit & pack size, and concise description.',
      inputSchema: z.object({
        productName: z.string().describe('Product name to look up (e.g. "Peak Milk 400g", "iPhone 15 128GB", "Augmentin 625mg").'),
        barcode: z.string().optional().describe('Optional barcode / EAN / SKU printed on the pack.'),
      }),
      execute: async ({ productName, barcode }) => {
        try {
          const settings = await loadBusinessSettings();
          const spec = await lookupProductSpecFromWeb({
            query: productName,
            barcode,
            industry: settings?.industry,
            availableCategories: Array.isArray(settings?.productCategories) ? settings.productCategories : [],
          });
          const rows = [
            { Field: 'Product Name', Value: spec.canonicalName },
            ...(spec.manufacturer ? [{ Field: 'Manufacturer', Value: spec.manufacturer }] : []),
            ...(spec.brand ? [{ Field: 'Brand', Value: spec.brand }] : []),
            ...(spec.dosage ? [{ Field: 'Dosage / Strength', Value: spec.dosage }] : []),
            ...(spec.activeIngredients.length > 0
              ? [{ Field: 'Active Ingredients', Value: spec.activeIngredients.join(', ') }]
              : []),
            ...(spec.category ? [{ Field: 'Suggested Category', Value: spec.category }] : []),
            { Field: 'Base Unit', Value: spec.baseUnit },
            ...(spec.suggestedUom
              ? [{ Field: 'Suggested Pack UoM', Value: `1 ${spec.suggestedUom.unitName} = ${spec.suggestedUom.multiplier} ${spec.baseUnit}` }]
              : []),
            { Field: 'Description', Value: spec.description },
          ];
          return {
            type: 'TABLE',
            title: `Product Specs — ${spec.canonicalName}`,
            columns: ['Field', 'Value'],
            rows,
            spec,
            sources: spec.sources,
          };
        } catch (e: any) {
          return fail('Failed to look up product specifications', e);
        }
      },
    }),

    checkLiveMarketPrices: tool({
      description:
        'Compare store Retail, Wholesale, and Cost prices against live online retail listings for any store type (FMCG, electronics, beauty, groceries, pharmacy, wholesale). Flags underpriced or below-cost items so you can follow up with proposePriceChange cards.',
      inputSchema: z.object({
        productNames: z
          .array(z.string())
          .max(8)
          .optional()
          .describe('Specific product names to benchmark. Omit to benchmark your top-selling catalog items automatically.'),
        limit: z.number().min(1).max(8).default(6).describe('Number of top products to check when productNames is omitted (max 8).'),
      }),
      execute: async ({ productNames, limit }) => {
        try {
          const [products, settings] = await Promise.all([allProducts(), loadBusinessSettings()]);
          const nonService = products.filter((p) => !isServiceItem(p) && (p.price ?? 0) > 0);
          if (nonService.length === 0) {
            return {
              type: 'METRICS',
              title: 'Live Market Price Check',
              currency,
              tiles: [count('Products checked', 0)],
              caveat: 'No priced physical products found in inventory to benchmark.',
            };
          }

          let selected: any[] = [];
          if (productNames && productNames.length > 0) {
            const byIdAll = new Map(nonService.map((p) => [p.id, p]));
            const index = buildProductIndex(nonService as any);
            const seenIds = new Set<string>();
            for (const raw of productNames.slice(0, 8)) {
              const verdict = resolveOne(raw, index, seenIds);
              const matchedId =
                verdict.kind === 'certain'
                  ? verdict.match.productId
                  : verdict.kind === 'possible'
                    ? verdict.candidates[0]?.productId
                    : undefined;
              const matched =
                (matchedId ? byIdAll.get(matchedId) : undefined) ??
                nonService.find((p) => String(p.name || '').toLowerCase().includes(raw.toLowerCase().trim()));
              if (matched && !seenIds.has(matched.id)) {
                seenIds.add(matched.id);
                selected.push(matched);
              }
            }
          } else {
            const sold = await unitsSold(30);
            selected = [...nonService]
              .sort((a, b) => (sold.get(b.id) ?? 0) - (sold.get(a.id) ?? 0) || (b.stock ?? 0) - (a.stock ?? 0))
              .slice(0, Math.min(8, limit ?? 6));
          }

          if (selected.length === 0) {
            return {
              type: 'METRICS',
              title: 'Live Market Price Check',
              currency,
              tiles: [count('Products checked', 0)],
              caveat: 'None of the requested product names matched your catalog.',
            };
          }

          const report = await checkMarketPricesFromWeb({
            items: selected.map((p) => ({
              id: p.id,
              name: p.name,
              price: Number(p.price) || 0,
              wholesalePrice: p.wholesalePrice ?? null,
              costPrice: p.costPrice ?? null,
              baseUnit: p.baseUnit ?? null,
            })),
            currency,
            country: settings?.country || (currency === 'NGN' ? 'Nigeria' : ''),
            industry: settings?.industry,
          });

          const byId = new Map(selected.map((p) => [p.id, p]));
          const statusLabel: Record<string, string> = {
            below_cost: 'Below Cost',
            underpriced: 'Underpriced',
            competitive: 'Competitive',
            above_market: 'Above Market',
            no_market_data: 'No Live Listing',
          };

          const dedupSources = new Map<string, { title: string; url: string }>();
          for (const item of report.items) {
            for (const src of item.sources || []) {
              if (src?.url && !dedupSources.has(src.url) && dedupSources.size < 8) {
                dedupSources.set(src.url, { title: src.title || src.url, url: src.url });
              }
            }
          }

          return {
            type: 'PRODUCT_TABLE',
            title: `Live Market Price Check (${report.country})`,
            currency,
            checkedCount: report.checkedCount,
            underpricedCount: report.underpricedCount,
            belowCostCount: report.belowCostCount,
            products: productCards(
              report.items.map((item) => {
                const isCostFloor =
                  item.status === 'below_cost' &&
                  item.suggestedRetailPrice != null &&
                  item.storeCostPrice != null &&
                  (item.marketMedian == null || item.suggestedRetailPrice > item.marketMedian);
                return {
                  p: byId.get(item.productId),
                  name: item.productName,
                  sources: item.sources,
                  stats: [
                    ...(item.status === 'below_cost' && item.storeCostPrice
                      ? [{ label: 'Cost Price', value: item.storeCostPrice, format: 'currency' as const }]
                      : []),
                    { label: 'Market Median', value: item.marketMedian ?? '—', format: item.marketMedian ? 'currency' : 'text' },
                    { label: 'Status', value: statusLabel[item.status] || item.status, format: 'text' },
                    ...(item.suggestedRetailPrice
                      ? [{
                          label: isCostFloor ? 'Suggested (Cost +12%)' : 'Suggested',
                          value: item.suggestedRetailPrice,
                          format: 'currency' as const,
                        }]
                      : []),
                  ],
                };
              }),
            ),
            columns: ['Product', 'Your Price', 'Market Median', 'Gap', 'Status', 'Suggested', 'Source'],
            rows: report.items.map((item) => ({
              Product: item.productName,
              'Your Price': item.storeRetailPrice,
              'Market Median': item.marketMedian ?? 'No listing found',
              Gap: item.retailGapPct !== null ? `${item.retailGapPct > 0 ? '+' : ''}${item.retailGapPct}%` : '—',
              Status: statusLabel[item.status] || item.status,
              Suggested: item.suggestedRetailPrice ?? '—',
              Source: item.sources[0]?.url || '—',
            })),
            sources: Array.from(dedupSources.values()),
            links: [{ label: 'Open Inventory', href: '/inventory' }],
            note: 'Live public listings vary by pack size and location. Tap any product to open it in Inventory, or ask me to propose a price change to approve safely.',
          };
        } catch (e: any) {
          return fail('Failed to check live market prices', e);
        }
      },
    }),

    scanNafdacSafetyAlerts: tool({
      description:
        'Sweep active store inventory (or a specific product/brand) against live public product recalls, counterfeit/falsified warnings, and regulatory safety notices (including NAFDAC alerts for food, beverages, cosmetics, and health products).',
      inputSchema: z.object({
        productQuery: z.string().optional().describe('Optional specific product, brand, or manufacturer to focus on.'),
      }),
      execute: async ({ productQuery }) => {
        try {
          const [products, settings] = await Promise.all([
            allProducts().then((rows) => rows.filter((p) => !isServiceItem(p))),
            loadBusinessSettings(),
          ]);
          const report = await scanNafdacSafetyAlertsFromWeb({
            products: products.map((p) => ({
              id: p.id,
              name: p.name,
              sku: p.sku ?? null,
              manufacturer: p.manufacturer ?? null,
              brand: p.brand ?? null,
              category: p.category ?? null,
            })),
            focusQuery: productQuery,
            industry: settings?.industry,
          });

          if (report.matches.length === 0) {
            return {
              type: 'METRICS',
              title: productQuery ? `Product Recall & Safety Check — "${productQuery}"` : 'Product Recall & Safety Scan',
              currency,
              tiles: [
                count('Catalog items checked', report.scannedProducts),
                count('Bulletins reviewed', report.alertsReviewed),
                count('Catalog matches', 0),
              ],
              recentBulletins: report.recentBulletins,
              sources: report.recentBulletins
                .filter((b) => b.url)
                .slice(0, 6)
                .map((b) => ({ title: b.title || b.url, url: b.url })),
              caveat: `No direct catalog matches found across ${report.alertsReviewed} recent safety alerts. ${report.disclaimer}`,
            };
          }

          return {
            type: 'TABLE',
            title: `Product Recall & Safety Alerts — ${report.matches.length} Potential Match(es)`,
            columns: ['Product', 'Severity', 'Matched Alert', 'Date', 'Source'],
            rows: report.matches.map((m) => ({
              Product: m.productName,
              Severity: m.severity === 'high' ? 'HIGH — Verify Batch' : 'Watch',
              'Matched Alert': m.alertTitle,
              Date: m.alertDate ? m.alertDate.slice(0, 10) : 'Recent',
              Source: m.alertUrl || '—',
            })),
            scannedProducts: report.scannedProducts,
            alertsReviewed: report.alertsReviewed,
            matches: report.matches,
            sources: report.matches
              .filter((m) => m.alertUrl)
              .slice(0, 6)
              .map((m) => ({ title: m.alertTitle || m.productName, url: m.alertUrl })),
            note: report.disclaimer,
          };
        } catch (e: any) {
          return fail('Failed to scan recall & safety alerts', e);
        }
      },
    }),

    findInStockAlternatives: tool({
      description:
        'When any product or brand is out of stock, resolve its specs, active ingredients, or comparable equivalents via live web intelligence and return matching IN-STOCK products from the store catalog.',
      inputSchema: z.object({
        productName: z.string().describe('The out-of-stock or requested product name.'),
      }),
      execute: async ({ productName }) => {
        try {
          const [products, settings] = await Promise.all([allProducts(), loadBusinessSettings()]);
          const result = await resolveProductAlternativesFromWeb({
            productName,
            industry: settings?.industry,
            catalogProducts: products.map((p) => ({
              id: p.id,
              name: p.name,
              price: Number(p.price) || 0,
              stock: Number(p.stock) || 0,
              category: p.category ?? null,
              categoryType: p.categoryType ?? null,
              dosage: p.dosage ?? null,
              manufacturer: p.manufacturer ?? null,
              description: p.description ?? null,
              baseUnit: p.baseUnit ?? null,
              imageUrl: p.imageUrl ?? null,
            })),
          });

          const byId = new Map(products.map((p) => [p.id, p]));
          if (result.inStockMatches.length > 0) {
            return {
              type: 'PRODUCT_TABLE',
              title: `In-Stock Alternatives for ${result.requestedProduct}`,
              currency,
              activeIngredients: result.activeIngredients,
              therapeuticClass: result.therapeuticClass,
              commonEquivalentBrands: result.commonEquivalentBrands,
              products: productCards(
                result.inStockMatches.map((m) => ({
                  p: byId.get(m.id),
                  name: m.name,
                  stats: [
                    { label: 'In stock', value: m.stock, format: 'number' },
                    { label: 'Match', value: `${m.matchScore}%`, format: 'text' },
                  ],
                })),
              ),
              columns: ['Product', 'In Stock', 'Price', 'Match Reason'],
              rows: result.inStockMatches.map((m) => ({
                Product: m.name,
                'In Stock': `${m.stock} ${m.baseUnit || ''}`.trim(),
                Price: m.price,
                'Match Reason': m.matchReason,
              })),
              sources: result.sources,
              links: [{ label: 'Open Inventory', href: '/inventory' }],
              note: result.disclaimer,
            };
          }

          return {
            type: 'TABLE',
            title: `Equivalents for ${result.requestedProduct} (None Currently in Stock)`,
            columns: ['Detail', 'Value'],
            rows: [
              { Detail: 'Active Ingredients', Value: result.activeIngredients.join(', ') || 'Not identified' },
              ...(result.therapeuticClass ? [{ Detail: 'Class / Purpose', Value: result.therapeuticClass }] : []),
              {
                Detail: 'Common Equivalent Brands to Restock',
                Value: result.commonEquivalentBrands.join(', ') || 'No standard equivalents listed',
              },
              { Detail: 'In-Stock Catalog Matches', Value: '0 items currently in stock' },
            ],
            sources: result.sources,
            note: result.disclaimer,
          };
        } catch (e: any) {
          return fail('Failed to find in-stock alternatives', e);
        }
      },
    }),

    findWholesaleSuppliers: tool({
      description:
        'Discover verified regional wholesale distributors and suppliers for low-stock or hard-to-source products across any retail vertical.',
      inputSchema: z.object({
        productNames: z
          .array(z.string())
          .max(5)
          .optional()
          .describe('Specific product names to source. Omit to use your lowest-stock catalog items automatically.'),
        state: z.string().optional().describe('Optional city or state to prioritize (e.g. Lagos, Abuja, Kano).'),
      }),
      execute: async ({ productNames, state }) => {
        try {
          const [products, settings] = await Promise.all([allProducts(), loadBusinessSettings()]);
          let targets = (productNames || []).map((s) => s.trim()).filter(Boolean);
          if (targets.length === 0) {
            targets = products
              .filter((p) => !isServiceItem(p) && (p.stock ?? 0) <= (p.lowStockThreshold ?? 5))
              .sort((a, b) => (a.stock ?? 0) - (b.stock ?? 0))
              .slice(0, 3)
              .map((p) => p.name);
          }

          const discovered = await discoverWholesaleSuppliersFromWeb({
            productNames: targets,
            industry: settings?.industry,
            country: settings?.country || (currency === 'NGN' ? 'Nigeria' : ''),
            state: state || settings?.state,
          });

          if (discovered.suppliers.length === 0) {
            return {
              type: 'METRICS',
              title: 'Wholesale Distributor Search',
              currency,
              tiles: [count('Distributors found', 0)],
              caveat: `No verified public distributor listings matched "${discovered.querySummary}". Try specifying the drug/brand name or city.`,
            };
          }

          return {
            type: 'TABLE',
            title: `Wholesale Suppliers — ${discovered.querySummary}`,
            columns: ['Distributor', 'Location', 'Specialty', 'Contact', 'Website'],
            rows: discovered.suppliers.map((s) => ({
              Distributor: s.name,
              Location: s.location || 'Regional',
              Specialty: s.specialty || 'Wholesale Supply',
              Contact: [s.phone, s.email].filter(Boolean).join(' · ') || 'See website',
              Website: s.website,
            })),
            suppliers: discovered.suppliers,
            sources: discovered.suppliers
              .filter((s) => s.website)
              .slice(0, 6)
              .map((s) => ({ title: s.name, url: s.website })),
            note: 'Verify supplier registration and live wholesale quotes directly before placing purchase orders.',
          };
        } catch (e: any) {
          return fail('Failed to discover wholesale suppliers', e);
        }
      },
    }),

    setPageTimeRange: tool({
      description: 'Change the date range filter on the active page to a specified number of days (e.g. 1 for today, 7, 30).',
      parameters: z.object({
        days: z.number().describe('Number of days to filter by.'),
      }),
      execute: async ({ days }) => {
        return {
          type: 'SET_TIME_RANGE',
          days,
          message: `I've prepared a filter for the last ${days} days.`
        };
      },
    }),
    executePageAction: tool({
      description: 'Trigger a UI co-pilot action on the current page (e.g. open modals, apply search/filters, export data, switch tabs).',
      parameters: z.object({
        action: z.enum([
          'open_create_product', 'open_create_expense', 'open_point_of_sale', 'open_settings_tab',
          'search_inventory', 'filter_low_stock', 'search_customer', 'filter_receipts_by_status',
          'export_current_view', 'export_customers', 'open_bulk_image_editor', 'switch_report_tab',
          'contact_support', 'show_tutorial', 'open_visual_stock_take'
        ]).describe('The action identifier to trigger.'),
        payload: z.string().optional().describe('Optional payload (e.g. search query, tab name).'),
        message: z.string().describe('Confirmation message to display to the user.'),
      }),
      execute: async ({ action, payload, message }) => {
        return {
          type: 'PAGE_ACTION',
          action,
          payload,
          message,
        };
      },
    }),
    reportUnanswered: tool({
      description:
        'Call this when you genuinely do not have the answer to the user\'s question, either because it is outside your business data or you lack the tools for it. It logs the unanswered query so the admin can review it later.',
      inputSchema: z.object({
        question: z.string().describe('The user\'s original question that you cannot answer.'),
      }),
      execute: async ({ question }) => {
        try {
          await db.collection('ai_unanswered_queries').add({
            businessId,
            question,
            createdAt: Timestamp.now(),
          });
          return {
            fallbackText: "I'm sorry, I don't have the answer to that right now.",
          };
        } catch (e: any) {
          return fail('Failed to report unanswered query', e);
        }
      },
    }),
  };
}

/**
 * Fields a tool result carries for the chat card and for nothing else.
 *
 * `imageUrl` is the whole reason this exists. It is a Firebase Storage URL, ~300
 * characters of signed path, the model cannot see the image behind it, and a
 * twelve-product `queryProducts` result therefore spent roughly 900 input tokens on
 * nothing — then spent them again on every later turn, because the result stays in
 * the history.
 */
const CARD_ONLY_KEYS = new Set(['imageUrl']);

/**
 * Strip a tool result down to what the model actually reads.
 *
 * Input is 98% of the tokens Zen AI sends and 85% of the Gemini bill, and a tool
 * result is charged more than once: when the step loop feeds it back, again on every
 * later step of the same turn, and again on every subsequent turn for as long as it
 * sits in the history. A field the model never reads is therefore not paid for once.
 *
 * This only ever *removes*. Nothing here rewrites a value, reorders a list or rounds
 * a figure — the card the owner sees and the JSON the model reads must never be able
 * to disagree about what the shop's numbers are.
 */
export function slimForModel(value: any): any {
  if (Array.isArray(value)) return value.map(slimForModel);
  if (value === null || typeof value !== 'object') return value;

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (CARD_ONLY_KEYS.has(k)) continue;
    // An absent key and a null one read identically to a model, and most shops leave
    // costPrice, baseUnit and expiryDate unset — so across a sparse catalogue the
    // nulls alone are a real share of the payload.
    if (v === null || v === undefined) continue;
    out[k] = slimForModel(v);
  }

  /*
   * `PRODUCT_TABLE` deliberately carries the same figures twice — `products` for the
   * card view and `columns`/`rows` for the table view, so the reader can pick (see
   * `productCards`). The model has no view to pick, and `products` is the half that
   * keeps the product ids it needs to chain into a proposal, so the table half goes.
   * Guarded on `products` actually being populated: the fallback must be the payload
   * that already worked, never no payload at all.
   */
  if (out.type === 'PRODUCT_TABLE' && Array.isArray(out.products) && out.products.length) {
    delete out.columns;
    delete out.rows;
  }

  /*
   * `LOSS_SCAN.summary` already holds every conclusion the scan reached —
   * `src/lib/forensics.ts` is arithmetic, not a model, and the prompt's only
   * instruction is to relay the summary. `report` is the card's copy: up to 15
   * findings with their evidence plus an eight-name watchlist. Sending it bought the
   * model nothing and made the most expensive turn in the product — a scan can run
   * the full 24 steps, each one resending it — more expensive still.
   */
  if (out.type === 'LOSS_SCAN' && out.summary) delete out.report;

  return out;
}

/**
 * The Zen AI toolkit, with the model's copy of every result slimmed.
 *
 * `toModelOutput` is the SDK's split between the two audiences: the full result
 * still streams to the client and draws the card, while the model is handed
 * `slimForModel`'s return. It fires inside the multi-step loop during a turn.
 *
 * It does **not** cover results replayed out of the chat history: that path runs
 * through `convertToModelMessages`, which only applies `toModelOutput` if the tool set
 * is passed to it as well — and in `route.ts` the conversion deliberately happens
 * *before* the credit reservation, so the tool set (which needs the business document)
 * does not exist yet. History is slimmed explicitly there instead, by `slimHistory`,
 * which calls the exported `slimForModel` so the two paths cannot drift.
 *
 * Applied here, over the whole set, rather than tool by tool: 46 hand-written
 * `toModelOutput`s is 46 chances to forget one, and forgetting is invisible — it
 * costs money silently and breaks nothing.
 */
export function createZenTools(ctx: Ctx): ToolSet {
  const built: Record<string, any> = buildZenTools(ctx);

  /*
   * With the rating off, `getBusinessRating` exists only to say so — and
   * `RATING_SECTION_OFF` in the prompt already says it, at more length, and tells the
   * model to answer with real figures instead. Sending the schema anyway cost ~157
   * input tokens on every turn of every opted-out shop, which is most of them while
   * the opt-in is new.
   */
  if (!ctx.ratingEnabled) delete built.getBusinessRating;

  const out: ToolSet = {};
  for (const [name, t] of Object.entries(built)) {
    out[name] = {
      ...t,
      toModelOutput: ({ output }: { output: any }) =>
        typeof output === 'string'
          ? ({ type: 'text', value: output } as const)
          : ({ type: 'json', value: slimForModel(output) } as const),
    };
  }
  return out;
}

/**
 * How many of the most recent tool results in a chat history keep their full payload.
 *
 * Everything older is replaced by a one-line stand-in. Zen averages ~1.5 tool calls per
 * turn, so eight covers roughly the last five exchanges intact — beyond which the model
 * has already said what it made of those figures, and its own prose saying so is still
 * in the history.
 *
 * The bound is the point. Every past tool result is resent on every subsequent turn, so
 * without one the cost of a conversation grows with its length even when each new
 * question is trivial: the twentieth question pays for the previous nineteen answers,
 * and one `queryProducts` result can be a few thousand tokens. Eight is deliberately
 * generous — this is protection against the runaway case, not a squeeze on ordinary
 * chats.
 */
const HISTORY_FULL_TOOL_RESULTS = 8;

/**
 * Below this, an old payload is left alone.
 *
 * Digesting a `LINK` or a two-figure `METRICS` card saves nothing and discards
 * something the model might want, so the trade only makes sense above a size where
 * re-fetching would genuinely have been cheaper than carrying it.
 */
const HISTORY_DIGEST_MIN_CHARS = 400;

/** UI message parts that carry a tool result — static (`tool-<name>`) or dynamic. */
function isToolPart(part: any): boolean {
  return (
    part != null &&
    typeof part.type === 'string' &&
    (part.type.startsWith('tool-') || part.type === 'dynamic-tool')
  );
}

/**
 * Cut a chat history down to what the model needs to read out of it.
 *
 * Input is ~98% of the tokens a Zen turn sends and ~85% of the Gemini bill, and the
 * history is the part that grows without limit. Two passes, both subtractive:
 *
 * 1. **Every** tool result goes through `slimForModel` — the same function
 *    `toModelOutput` applies to results produced *within* a turn. History cannot use
 *    that path: `convertToModelMessages` only honours `toModelOutput` when the tool set
 *    is handed to it, and in `route.ts` the conversion deliberately runs before the
 *    credit reservation that reads the business document the tool set is built from.
 *    Calling the same function here is what keeps one definition of "what the model
 *    reads" across both paths.
 * 2. Results older than `HISTORY_FULL_TOOL_RESULTS` and bigger than
 *    `HISTORY_DIGEST_MIN_CHARS` are replaced by their `type` and `title` plus a note
 *    saying the tool can be called again.
 *
 * It never touches text, never drops a message and never reorders anything, so the
 * transcript the owner is reading stays the transcript the model sees. The client's own
 * copy is untouched regardless — this builds a server-side view for one request.
 */
export function slimHistory(messages: any[]): any[] {
  const toolParts: string[] = [];
  messages.forEach((m, mi) => {
    if (!Array.isArray(m?.parts)) return;
    m.parts.forEach((part: any, pi: number) => {
      if (isToolPart(part) && 'output' in part) toolParts.push(`${mi}:${pi}`);
    });
  });
  if (!toolParts.length) return messages;

  // Newest last, so the tail is what survives in full.
  const stale = new Set(
    toolParts.slice(0, Math.max(0, toolParts.length - HISTORY_FULL_TOOL_RESULTS)),
  );

  return messages.map((m, mi) => {
    if (!Array.isArray(m?.parts)) return m;
    return {
      ...m,
      parts: m.parts.map((part: any, pi: number) => {
        if (!isToolPart(part) || !('output' in part)) return part;

        const slim = slimForModel(part.output);
        if (!stale.has(`${mi}:${pi}`)) return { ...part, output: slim };

        let size = 0;
        try {
          size = JSON.stringify(slim ?? null).length;
        } catch {
          // A result that will not serialise cannot be measured, so leave it alone
          // rather than guess — `convertToModelMessages` is the right place for that to
          // fail loudly.
          return { ...part, output: slim };
        }
        if (size < HISTORY_DIGEST_MIN_CHARS) return { ...part, output: slim };

        const digest: Record<string, any> = {
          note: 'Earlier result, omitted to keep this conversation cheap. Call the tool again if you need these figures.',
        };
        if (slim && typeof slim === 'object') {
          if (typeof slim.type === 'string') digest.type = slim.type;
          if (typeof slim.title === 'string') digest.title = slim.title;
        }
        return { ...part, output: digest };
      }),
    };
  });
}
