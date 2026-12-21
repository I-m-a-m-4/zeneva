/**
 * Reports aggregation — the arithmetic behind the Reports page panels.
 *
 * Pure. No React, no Firestore, no clock: **`now` is an input**, the same rule
 * `src/lib/forensics.ts` and `src/lib/business-rating.ts` hold to. "Why did this
 * number change" has no answer if the function reads the clock, and it is what
 * makes these functions drivable from a throwaway `npx tsx` script.
 *
 * ## Two measures of revenue, and why they do not match
 *
 * This matters more than it looks, and getting it wrong is how a page starts
 * contradicting itself:
 *
 * - **Receipt revenue** is `Σ receipt.total`. It is net of the receipt-level
 *   discount and *includes* tax. The KPI cards and `staff` use this, because it
 *   is what actually came through the till.
 * - **Line revenue** is `Σ (item.price × item.quantity)`. It is gross of the
 *   receipt-level discount and *excludes* tax. Per-item and per-category figures
 *   have to use this, because `Receipt.discount` is a single receipt-level number
 *   with no way to attribute it to a line.
 *
 * So per-item revenue will not sum to the revenue KPI, and that is correct rather
 * than a bug. Every share (`revenueShare`) is therefore computed against the
 * **line-revenue total of the same scope**, so shares add to 100% within a panel
 * and are never mixed across the two measures.
 *
 * ## Receipts are not filtered by payment status
 *
 * Matching `src/lib/business-rating.ts` and the existing KPI cards on the page: a
 * void *deletes* the receipt, so anything still present was a sale. Filtering on
 * `status === 'paid'` here would make every panel disagree with the KPI row above
 * it.
 *
 * ## Unknown cost is unknown, never zero
 *
 * A shop that has not entered cost prices has an **unknown** margin, not a bad
 * one — the rule from `docs/business-rating.md`. So `profit` and `marginPct` are
 * `null` unless cost is known for essentially every unit sold, and
 * `costCoverage` reports how much of the volume was actually priced. Callers must
 * render `null` as an em-dash with a reason, never as `0`.
 *
 * Cost is read from the **receipt line first** (`item.costPrice`, captured at the
 * moment of sale) and only falls back to the product's *current* `costPrice`.
 * Preferring the line is what stops a later cost change from rewriting history.
 */

import { safeToDate } from '@/lib/utils';
import type { Product, Receipt, UserProfile, Expense } from '@/types';
import { isService } from '@/lib/product-kind';
import {
  normalizeMultiplier,
  resolveBaseUnitsSold,
  resolveCatalogUnitPrice,
  resolveReceiptLineUnitCost,
} from '@/lib/uom';
import {
  isReceiptRefundedOrPartial,
  receiptNetLineQty,
  receiptNetTotal,
  receiptRefundedAmount,
} from '@/lib/refunds';

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

const num = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** `safeToDate` returns the epoch for anything missing; treat that as "no date". */
function realDate(value: any): Date | null {
  const d = safeToDate(value);
  const t = d.getTime();
  return t > 0 ? d : null;
}

/** Cost per sold unit is known only if some source actually carries a number. */
function unitCost(line: any, product: Product | undefined): number | null {
  return resolveReceiptLineUnitCost(line, product, { treatZeroAsMissing: false });
}

/** Essentially-all-units coverage. Below this, profit reads as unknown. */
const FULL_COVERAGE = 0.999;

function indexProducts(products: Product[] | null | undefined): Map<string, Product> {
  const byId = new Map<string, Product>();
  for (const p of products || []) {
    if (p?.id) byId.set(p.id, p);
  }
  return byId;
}

/**
 * Products keyed by name, for receipt lines whose `productId` no longer resolves.
 * Only used as a fallback — a name index cannot distinguish two products that
 * share a name, which is exactly the ambiguity the id keying exists to avoid.
 */
function indexProductsByName(products: Product[] | null | undefined): Map<string, Product> {
  const byName = new Map<string, Product>();
  for (const p of products || []) {
    const key = String(p?.name ?? '').trim().toLowerCase();
    if (key && !byName.has(key)) byName.set(key, p);
  }
  return byName;
}

/* ------------------------------------------------------------------ *
 * Per-item
 * ------------------------------------------------------------------ */

export type ItemStat = {
  /** Stable identity: the product id when it resolves, else `name:<normalised>`. */
  key: string;
  productId: string | null;
  /** Display name, with the variant suffix the old chart produced. */
  name: string;
  sku: string | null;
  category: string;
  isService: boolean;
  units: number;
  /** Line revenue — see the header note on the two revenue measures. */
  revenue: number;
  /** Share of the scope's line-revenue total, 0..1. */
  revenueShare: number;
  /** Null unless cost is known for essentially every unit. */
  cost: number | null;
  profit: number | null;
  marginPct: number | null;
  costKnown: boolean;
  /** Fraction of units that had a cost from any source, 0..1. */
  costCoverage: number;
  /** Distinct receipts this item appeared on. */
  orders: number;
  lastSoldAt: Date | null;
  /** Units sold at a manually overridden price. */
  overriddenUnits: number;
  /** Money given away by overrides: Σ (listPrice − price) × qty, when positive. */
  overrideGiveaway: number;
};

export type AggregateItemsResult = {
  items: ItemStat[];
  /** Line-revenue total across every item in scope — the share denominator. */
  lineRevenueTotal: number;
  /** Receipts examined. */
  receiptCount: number;
};

/**
 * Roll receipt lines up per item.
 *
 * **Keyed by `productId`, not by display name.** The chart this replaces keyed on
 * the label, which merged two different products that happened to share a name and
 * split one product that was renamed mid-period — so the "top seller" could be two
 * items added together, and a renamed item could vanish from its own chart.
 *
 * Products are indexed once instead of `products.find()` inside the line loop,
 * which was O(receipts × items × products) and the page's hot spot at the
 * 5,000-receipt ceiling.
 */
export function aggregateItems(
  receipts: Receipt[] | null | undefined,
  products: Product[] | null | undefined,
  opts: { kind?: 'product' | 'service' | 'all' } = {},
): AggregateItemsResult {
  const kind = opts.kind ?? 'all';
  const byId = indexProducts(products);
  const byName = indexProductsByName(products);

  type Acc = {
    stat: ItemStat;
    costedUnits: number;
    costSum: number;
    receiptIds: Set<string>;
  };
  const acc = new Map<string, Acc>();
  let lineRevenueTotal = 0;
  let receiptCount = 0;

  for (const r of receipts || []) {
    if (!r || r.isDebtAdjustment) continue;
    receiptCount += 1;
    const soldAt = realDate(r.createdAt);

    for (let lineIdx = 0; lineIdx < (r.items || []).length; lineIdx++) {
      const line = r.items[lineIdx];
      if (!line) continue;

      const qty = receiptNetLineQty(r, lineIdx);
      if (qty <= 0) continue;

      const pid = String(line.productId ?? '').trim();
      let product = pid ? byId.get(pid) : undefined;
      if (!product) {
        product = byName.get(String(line.name ?? '').trim().toLowerCase());
      }

      const service = isService((product ?? { category: null, categoryType: null, type: null }) as any);
      if (kind === 'product' && service) continue;
      if (kind === 'service' && !service) continue;

      // Identity: prefer the resolved product's own id. A line whose product is
      // gone falls back to its name, which is the best that remains.
      const key = product?.id
        ? product.id
        : pid
          ? pid
          : `name:${String(line.name ?? 'unknown').trim().toLowerCase()}`;

      // Label from the catalogue's *current* name when the product still resolves,
      // falling back to whatever the receipt recorded. Keying is by id, so a
      // renamed product is already one row — this makes that row carry the name
      // the owner will recognise rather than whichever spelling was on the oldest
      // line we happened to read first.
      let displayName = String(product?.name ?? line.name ?? 'Unknown item');
      if (product?.parentId) {
        const parent = byId.get(product.parentId);
        if (parent) displayName = `${parent.name} (${product.variantValue || product.name})`;
      }

      const baseUnits = qty * normalizeMultiplier(line.multiplier);
      const revenue = num(line.price) * qty;
      lineRevenueTotal += revenue;

      let entry = acc.get(key);
      if (!entry) {
        entry = {
          stat: {
            key,
            productId: product?.id ?? (pid || null),
            name: displayName,
            sku: product?.sku ?? null,
            category: String(product?.category ?? '').trim() || 'Uncategorised',
            isService: service,
            units: 0,
            revenue: 0,
            revenueShare: 0,
            cost: null,
            profit: null,
            marginPct: null,
            costKnown: false,
            costCoverage: 0,
            orders: 0,
            lastSoldAt: null,
            overriddenUnits: 0,
            overrideGiveaway: 0,
          },
          costedUnits: 0,
          costSum: 0,
          receiptIds: new Set<string>(),
        };
        acc.set(key, entry);
      }

      entry.stat.units += baseUnits;
      entry.stat.revenue += revenue;
      if (r.id) entry.receiptIds.add(r.id);
      if (soldAt && (!entry.stat.lastSoldAt || soldAt > entry.stat.lastSoldAt)) {
        entry.stat.lastSoldAt = soldAt;
      }

      const cost = unitCost(line, product);
      if (cost !== null) {
        entry.costedUnits += baseUnits;
        entry.costSum += cost * qty;
      }

      if (line.priceOverridden) {
        entry.stat.overriddenUnits += baseUnits;
        const list = num(line.listPrice);
        const paid = num(line.price);
        if (list > paid) entry.stat.overrideGiveaway += (list - paid) * qty;
      }
    }
  }

  const items: ItemStat[] = [];
  for (const entry of acc.values()) {
    const s = entry.stat;
    s.orders = entry.receiptIds.size;
    s.costCoverage = s.units > 0 ? entry.costedUnits / s.units : 0;
    s.costKnown = s.units > 0 && s.costCoverage >= FULL_COVERAGE;
    if (s.costKnown) {
      s.cost = entry.costSum;
      s.profit = s.revenue - entry.costSum;
      s.marginPct = s.revenue > 0 ? (s.profit / s.revenue) * 100 : null;
    }
    s.revenueShare = lineRevenueTotal > 0 ? s.revenue / lineRevenueTotal : 0;
    items.push(s);
  }

  return { items, lineRevenueTotal, receiptCount };
}

export type RankBy = 'units' | 'revenue' | 'profit';

/**
 * Rank items by a measure.
 *
 * Ranking by units — all the old chart could do — puts 50 units of a loss leader
 * above 5 units of the shop's best-margin line, which is the opposite of useful.
 *
 * Items whose profit is unknown sort **last** under `profit` rather than being
 * treated as zero, so a missing cost price never reads as "makes no money".
 */
export function rankItems(items: ItemStat[], by: RankBy): ItemStat[] {
  const sorted = [...items];
  sorted.sort((a, b) => {
    if (by === 'profit') {
      const ap = a.profit;
      const bp = b.profit;
      if (ap === null && bp === null) return b.revenue - a.revenue;
      if (ap === null) return 1;
      if (bp === null) return -1;
      return bp - ap;
    }
    if (by === 'revenue') return b.revenue - a.revenue;
    return b.units - a.units;
  });
  return sorted;
}

/* ------------------------------------------------------------------ *
 * Per-category
 * ------------------------------------------------------------------ */

export type CategoryStat = {
  category: string;
  units: number;
  revenue: number;
  revenueShare: number;
  cost: number | null;
  profit: number | null;
  marginPct: number | null;
  costKnown: boolean;
  costCoverage: number;
  /** Distinct items sold in this category. */
  items: number;
};

/**
 * Category money. Nothing else on the Reports page does this — ABC analysis is
 * per-product, and the pie chart on the dashboard counts stock, not revenue.
 *
 * Built from `aggregateItems` output so the two panels can never disagree.
 */
export function aggregateCategories(itemStats: ItemStat[]): CategoryStat[] {
  type Acc = CategoryStat & { costedUnits: number; costSum: number };
  const acc = new Map<string, Acc>();
  let total = 0;

  for (const s of itemStats) {
    total += s.revenue;
    const key = s.category || 'Uncategorised';
    let entry = acc.get(key);
    if (!entry) {
      entry = {
        category: key,
        units: 0,
        revenue: 0,
        revenueShare: 0,
        cost: null,
        profit: null,
        marginPct: null,
        costKnown: false,
        costCoverage: 0,
        items: 0,
        costedUnits: 0,
        costSum: 0,
      };
      acc.set(key, entry);
    }
    entry.units += s.units;
    entry.revenue += s.revenue;
    entry.items += 1;
    // Only fully-costed items contribute cost, so coverage stays interpretable.
    entry.costedUnits += s.costKnown ? s.units : 0;
    entry.costSum += s.costKnown ? (s.cost ?? 0) : 0;
  }

  const out: CategoryStat[] = [];
  for (const entry of acc.values()) {
    entry.costCoverage = entry.units > 0 ? entry.costedUnits / entry.units : 0;
    entry.costKnown = entry.units > 0 && entry.costCoverage >= FULL_COVERAGE;
    if (entry.costKnown) {
      entry.cost = entry.costSum;
      entry.profit = entry.revenue - entry.costSum;
      entry.marginPct = entry.revenue > 0 ? (entry.profit / entry.revenue) * 100 : null;
    }
    entry.revenueShare = total > 0 ? entry.revenue / total : 0;
    const { costedUnits, costSum, ...rest } = entry;
    out.push(rest);
  }

  out.sort((a, b) => b.revenue - a.revenue);
  return out;
}

/**
 * Fold everything past `keep` into a single "Other" row.
 *
 * A categorical chart cannot carry an unbounded number of series — past a handful
 * the colours stop being distinguishable and the legend stops being readable. So
 * the tail collapses into one honest bucket rather than being silently dropped.
 */
/**
 * Folds everything past `keep` into one row.
 *
 * `otherLabel` is passed in rather than built here: this module is pure and has no `t`,
 * and the folded row is drawn on the chart axis, so a hardcoded "Other" was the one
 * English word left on a translated panel. The caller knows the tail count before
 * calling (`rows.length - keep`), so it can format the whole label itself.
 */
export function foldTail(
  rows: CategoryStat[],
  keep: number,
  otherLabel?: string,
): CategoryStat[] {
  if (rows.length <= keep) return rows;
  const head = rows.slice(0, keep);
  const tail = rows.slice(keep);
  const other: CategoryStat = {
    category: otherLabel ?? `Other (${tail.length})`,
    units: tail.reduce((s, r) => s + r.units, 0),
    revenue: tail.reduce((s, r) => s + r.revenue, 0),
    revenueShare: tail.reduce((s, r) => s + r.revenueShare, 0),
    // Deliberately unknown: summing a mix of costed and uncosted categories would
    // invent a margin for the ones that never had one.
    cost: null,
    profit: null,
    marginPct: null,
    costKnown: false,
    costCoverage: 0,
    items: tail.reduce((s, r) => s + r.items, 0),
  };
  return [...head, other];
}

/* ------------------------------------------------------------------ *
 * Per-staff
 * ------------------------------------------------------------------ */

export type StaffStat = {
  /** `null` for receipts with no `createdBy` — see the note below. */
  userId: string | null;
  name: string;
  role: string | null;
  sales: number;
  /** Receipt revenue (`Σ receipt.total`), so it reconciles with the KPI row. */
  revenue: number;
  units: number;
  avgBasket: number;
  itemsPerSale: number;
  /** Receipt-level discount given, summed. */
  discountTotal: number;
  discountedSales: number;
  /** Share of this person's sales that carried a discount, 0..1. */
  discountRate: number;
  /** Lines sold at a manually typed price. */
  overriddenLines: number;
  lastSaleAt: Date | null;
};

/**
 * Per-person till activity.
 *
 * **This is a performance panel, not an accusation.** `src/lib/forensics.ts` owns
 * "these numbers look like theft" — it compares a person against the median of
 * their colleagues with the subject excluded, it is deliberately not AI, and it
 * runs only when the owner explicitly asks for it. See `docs/loss-prevention.md`.
 * Nothing here flags, scores or ranks anyone as suspicious; a high discount rate
 * on this panel means "ask about it", and the audit log is where you go next.
 *
 * `Receipt.createdBy` is optional, so sales that predate it (or arrived without
 * it) land in a single **Unattributed** row rather than being dropped. Dropping
 * them would make the per-person revenue silently fail to sum to the shop's.
 */
export function aggregateStaff(
  receipts: Receipt[] | null | undefined,
  users: UserProfile[] | null | undefined,
): StaffStat[] {
  const userById = new Map<string, UserProfile>();
  for (const u of users || []) {
    if (u?.id) userById.set(u.id, u);
  }

  type Acc = StaffStat & { _key: string };
  const acc = new Map<string, Acc>();

  for (const r of receipts || []) {
    if (!r || r.isDebtAdjustment) continue;
    const uid = String(r.createdBy ?? '').trim();
    const key = uid || '__unattributed__';

    let entry = acc.get(key);
    if (!entry) {
      const user = uid ? userById.get(uid) : undefined;
      entry = {
        _key: key,
        userId: uid || null,
        name: user?.name || (uid ? 'Removed member' : 'Unattributed'),
        role: user?.role ?? null,
        sales: 0,
        revenue: 0,
        units: 0,
        avgBasket: 0,
        itemsPerSale: 0,
        discountTotal: 0,
        discountedSales: 0,
        discountRate: 0,
        overriddenLines: 0,
        lastSaleAt: null,
      };
      acc.set(key, entry);
    }

    entry.sales += 1;
    entry.revenue += receiptNetTotal(r);
    const discount = num(r.discount);
    if (discount > 0) {
      entry.discountTotal += discount;
      entry.discountedSales += 1;
    }
    (r.items || []).forEach((line, lineIdx) => {
      const netQty = receiptNetLineQty(r, lineIdx);
      entry.units += netQty * normalizeMultiplier(line?.multiplier);
      if (line?.priceOverridden) entry.overriddenLines += 1;
    });
    const at = realDate(r.createdAt);
    if (at && (!entry.lastSaleAt || at > entry.lastSaleAt)) entry.lastSaleAt = at;
  }

  const out: StaffStat[] = [];
  for (const entry of acc.values()) {
    entry.avgBasket = entry.sales > 0 ? entry.revenue / entry.sales : 0;
    entry.itemsPerSale = entry.sales > 0 ? entry.units / entry.sales : 0;
    entry.discountRate = entry.sales > 0 ? entry.discountedSales / entry.sales : 0;
    const { _key, ...rest } = entry;
    out.push(rest);
  }

  out.sort((a, b) => b.revenue - a.revenue);
  return out;
}

/* ------------------------------------------------------------------ *
 * Margin leaks
 * ------------------------------------------------------------------ */

export type BelowCostRow = {
  key: string;
  name: string;
  sku: string | null;
  units: number;
  revenue: number;
  cost: number;
  /** Positive number: how much was lost on this item over the period. */
  loss: number;
  marginPct: number;
};

export type OverrideRow = {
  key: string;
  name: string;
  sku: string | null;
  overriddenUnits: number;
  giveaway: number;
};

export type MarginLeaks = {
  /** Items whose sales did not cover their own cost. Only fully-costed items. */
  belowCost: BelowCostRow[];
  totalBelowCostLoss: number;
  /** Money handed back through manually typed prices, per item. */
  overrides: OverrideRow[];
  totalOverrideGiveaway: number;
  /**
   * Receipt-level discount over the period.
   *
   * Reported as one figure and **never attributed to a product**: `Receipt.discount`
   * is a single number on the sale with no per-line breakdown, so splitting it
   * across the basket would be an invention.
   */
  discountTotal: number;
  discountedSales: number;
  /** Items excluded from `belowCost` because their cost is unknown. */
  uncostedItems: number;
};

export function findMarginLeaks(
  itemStats: ItemStat[],
  receipts: Receipt[] | null | undefined,
): MarginLeaks {
  const belowCost: BelowCostRow[] = [];
  const overrides: OverrideRow[] = [];
  let uncostedItems = 0;

  for (const s of itemStats) {
    if (!s.costKnown || s.cost === null) {
      uncostedItems += 1;
    } else if (s.revenue < s.cost) {
      belowCost.push({
        key: s.key,
        name: s.name,
        sku: s.sku,
        units: s.units,
        revenue: s.revenue,
        cost: s.cost,
        loss: s.cost - s.revenue,
        marginPct: s.marginPct ?? 0,
      });
    }

    if (s.overrideGiveaway > 0) {
      overrides.push({
        key: s.key,
        name: s.name,
        sku: s.sku,
        overriddenUnits: s.overriddenUnits,
        giveaway: s.overrideGiveaway,
      });
    }
  }

  belowCost.sort((a, b) => b.loss - a.loss);
  overrides.sort((a, b) => b.giveaway - a.giveaway);

  let discountTotal = 0;
  let discountedSales = 0;
  for (const r of receipts || []) {
    if (!r || r.isDebtAdjustment) continue;
    const d = num(r?.discount);
    if (d > 0) {
      discountTotal += d;
      discountedSales += 1;
    }
  }

  return {
    belowCost,
    totalBelowCostLoss: belowCost.reduce((s, r) => s + r.loss, 0),
    overrides,
    totalOverrideGiveaway: overrides.reduce((s, r) => s + r.giveaway, 0),
    discountTotal,
    discountedSales,
    uncostedItems,
  };
}

/* ------------------------------------------------------------------ *
 * Period comparison
 * ------------------------------------------------------------------ */

export type PeriodSummary = {
  revenue: number;
  sales: number;
  units: number;
  avgBasket: number;
  /** Null when no receipt in the period carried a cost. */
  profit: number | null;
  marginPct: number | null;
  /** Distinct identified buyers. Anonymous sales are not counted. */
  buyers: number;
  receiptCount: number;
  totalExpenses: number;
  netProfit: number;
  totalProfitReinvested?: number;
  purchasesFromProfit?: number;
  expensesFromProfit?: number;
  grossRevenue?: number;
  netRevenue?: number;
  refundedAmount?: number;
  refundedSales?: number;
  totalPurchases?: number;
};

/** Roll a set of receipts into the figures the KPI row compares. */
export function summarisePeriod(
  receipts: Receipt[] | null | undefined,
  products: Product[] | null | undefined,
  expenses?: Expense[] | null
): PeriodSummary {
  const list = (receipts || []).filter((r) => r && !r.isDebtAdjustment);
  const byId = indexProducts(products);

  let revenue = 0;
  let refundedAmount = 0;
  let refundedSales = 0;
  let units = 0;
  let costSum = 0;
  let costedRevenue = 0;
  let anyCost = false;
  const buyers = new Set<string>();

  for (const r of list) {
    if (!r) continue;
    revenue += receiptNetTotal(r);
    const rRefunded = receiptRefundedAmount(r);
    if (rRefunded > 0 || isReceiptRefundedOrPartial(r)) {
      refundedAmount += rRefunded;
      refundedSales += 1;
    }
    if (r.customer?.id) buyers.add(r.customer.id);
    (r.items || []).forEach((line, lineIdx) => {
      const qty = receiptNetLineQty(r, lineIdx);
      if (qty <= 0) return;
      units += qty * normalizeMultiplier(line?.multiplier);
      const cost = unitCost(line, line?.productId ? byId.get(String(line.productId)) : undefined);
      if (cost !== null) {
        anyCost = true;
        costSum += cost * qty;
        costedRevenue += num(line?.price) * qty;
      }
    });
  }

  const isPurchase = (exp: any) => {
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
  };

  let totalExpenses = 0;
  let totalPurchases = 0;
  let purchasesFromProfit = 0;
  let expensesFromProfit = 0;

  for (const exp of expenses || []) {
    if (exp?.status !== 'pending') { // Only count actual spent money (paid)
      const amt = num(exp?.amount);
      const source = (exp as any)?.deductionSource;
      // Excluded outflows never deduct from profit or sales revenue
      if (source === 'excluded') continue;

      const isProfitDeduction = source === 'net_profit';
      if (isPurchase(exp)) {
        if (isProfitDeduction) {
          purchasesFromProfit += amt;
        } else {
          totalPurchases += amt;
        }
      } else {
        if (isProfitDeduction) {
          expensesFromProfit += amt;
        } else {
          totalExpenses += amt;
        }
      }
    }
  }

  const sales = list.length;
  const grossRevenue = revenue;
  // Sales revenue is gross revenue from sales. Expenses and purchases never reduce sales revenue.
  const netRevenue = grossRevenue;
  const costSumVal = anyCost ? costSum : 0;

  // Gross Profit = Net Revenue - direct unit costs of sold items (costSumVal)
  const grossProfit = anyCost ? Math.max(0, netRevenue - costSumVal) : netRevenue;
  const profit = anyCost ? grossProfit : null;

  // Operating Net Profit = Gross Profit - Operating Expenses (funded from revenue)
  const operatingNetProfit = grossProfit - totalExpenses;
  // Profit Reinvestments = Outflows funded from accumulated net profit
  const totalProfitReinvested = purchasesFromProfit + expensesFromProfit;
  // Retained Net Profit = Operating Net Profit - Profit Reinvestments
  const netProfit = operatingNetProfit - totalProfitReinvested;

  return {
    revenue: grossRevenue,
    grossRevenue,
    netRevenue: grossRevenue,
    refundedAmount,
    refundedSales,
    totalPurchases,
    sales,
    units,
    avgBasket: sales > 0 ? netRevenue / sales : 0,
    profit,
    marginPct: profit !== null && netRevenue > 0 ? (profit / netRevenue) * 100 : null,
    buyers: buyers.size,
    receiptCount: sales,
    totalExpenses,
    netProfit,
    totalProfitReinvested,
    purchasesFromProfit,
    expensesFromProfit
  };
}

export type Direction = 'up' | 'down' | 'flat' | 'new' | 'unknown';

export type KpiDelta = {
  current: number;
  previous: number | null;
  /** Null when a percentage would be meaningless — see below. */
  deltaPct: number | null;
  absolute: number | null;
  direction: Direction;
};

/**
 * Compare one figure against the equivalent previous period.
 *
 * Two cases that must not produce a number:
 *
 * - **No previous period** (`null`) → `unknown`. There is nothing to compare to,
 *   which is different from no change.
 * - **Previous was zero and current is not** → `new`, with `deltaPct: null`. The
 *   percentage change from zero is undefined; rendering it as `+∞%` or `+100%`
 *   is a fabrication either way.
 */
export function periodDelta(current: number, previous: number | null): KpiDelta {
  if (previous === null || previous === undefined || !Number.isFinite(previous)) {
    return { current, previous: null, deltaPct: null, absolute: null, direction: 'unknown' };
  }
  const absolute = current - previous;
  if (previous === 0) {
    return {
      current,
      previous,
      deltaPct: null,
      absolute,
      direction: current > 0 ? 'new' : 'flat',
    };
  }
  const deltaPct = (absolute / Math.abs(previous)) * 100;
  let direction: Direction = 'flat';
  // Sub-0.5% moves read as flat rather than as noise dressed up as a trend.
  if (deltaPct > 0.5) direction = 'up';
  else if (deltaPct < -0.5) direction = 'down';
  return { current, previous, deltaPct, absolute, direction };
}

/**
 * The previous window of the same length, immediately before `from`.
 *
 * Length is inclusive of both ends, so "1–31 Aug" compares against "1–31 Jul"
 * rather than a window one day short.
 */
export function previousWindow(from: Date, to: Date): { from: Date; to: Date } {
  const span = to.getTime() - from.getTime();
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  return { from: prevFrom, to: prevTo };
}

/* ------------------------------------------------------------------ *
 * Retail vs. Wholesale & Pack/Carton Insights (pure, clock-free)
 * ------------------------------------------------------------------ */

export type ReceiptTierFilter = 'all' | 'retail' | 'wholesale';

/** True when the receipt (or any line inside it) was billed at Wholesale rates. */
export function isWholesaleReceipt(r: Receipt | null | undefined): boolean {
  if (!r) return false;
  if (r.priceTier === 'wholesale') return true;
  return (r.items || []).some((line) => line?.priceTier === 'wholesale');
}

/** Filter receipts cleanly by pricing tier without mutating the source array. */
export function filterReceiptsByTier(
  receipts: Receipt[] | null | undefined,
  tier: ReceiptTierFilter,
): Receipt[] {
  const list = receipts || [];
  if (tier === 'all') return list;
  if (tier === 'wholesale') return list.filter(isWholesaleReceipt);
  return list.filter((r) => !isWholesaleReceipt(r));
}

export type TierBucketStat = {
  sales: number;
  /** Receipt revenue (`Σ receipt.total`). */
  revenue: number;
  revenueShare: number;
  /** Gross line revenue (`Σ item.price × item.quantity`) used for cost/margin math. */
  lineRevenue: number;
  baseUnits: number;
  baseUnitsShare: number;
  avgOrderValue: number;
  cost: number | null;
  profit: number | null;
  marginPct: number | null;
  costKnown: boolean;
  costCoverage: number;
};

export type PackagingBucketStat = {
  lines: number;
  baseUnits: number;
  baseUnitsShare: number;
  revenue: number;
  revenueShare: number;
  marginPct: number | null;
};

export type WholesaleBuyerStat = {
  customerId: string;
  name: string;
  orders: number;
  revenue: number;
  profit: number | null;
  avgOrder: number;
  lastOrderAt: Date | null;
  daysSinceLastOrder: number | null;
};

export type StaffWholesaleStat = {
  userId: string | null;
  name: string;
  role: string | null;
  totalSales: number;
  wholesaleSales: number;
  /** 0..100 share of this cashier's receipts billed at wholesale. */
  wholesaleSharePct: number;
  wholesaleRevenue: number;
  /** Wholesale sales paid in Cash with no identified customer attached. */
  unnamedCashWholesaleSales: number;
  unnamedCashWholesaleRevenue: number;
  /** Median wholesale share % of peer cashiers (subject excluded — Law 4). */
  peerMedianWholesalePct: number | null;
  /** Pure-arithmetic review signal for unusual unnamed-cash wholesale concentration. */
  flagged: boolean;
};

export type WholesaleInsights = {
  totalReceipts: number;
  retail: TierBucketStat;
  wholesale: TierBucketStat;
  /** Difference between retail catalog value and wholesale sold price across wholesale lines. */
  wholesaleDiscountValue: number;
  packaging: {
    loose: PackagingBucketStat;
    bulk: PackagingBucketStat;
  };
  topBuyers: WholesaleBuyerStat[];
  totalWholesaleBuyers: number;
  walkInWholesaleSales: number;
  walkInWholesaleRevenue: number;
  staffWholesale: StaffWholesaleStat[];
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Compute Retail vs. Wholesale economics, Loose vs. Pack/Carton volume,
 * Top Wholesale Buyers, and Cashier Wholesale Watch using pure arithmetic.
 *
 * Clock-free: `now` is passed in so results are deterministic and testable.
 */
export function aggregateWholesaleInsights(
  receipts: Receipt[] | null | undefined,
  products: Product[] | null | undefined,
  users: UserProfile[] | null | undefined,
  now: Date = new Date(),
): WholesaleInsights {
  const list = (receipts || []).filter((r) => r && !r.isDebtAdjustment);
  const byId = indexProducts(products);
  const byName = indexProductsByName(products);
  const userById = new Map<string, UserProfile>();
  for (const u of users || []) {
    if (u?.id) userById.set(u.id, u);
  }

  type BucketAcc = {
    sales: number;
    revenue: number;
    lineRevenue: number;
    baseUnits: number;
    costedUnits: number;
    costSum: number;
  };
  const emptyAcc = (): BucketAcc => ({
    sales: 0,
    revenue: 0,
    lineRevenue: 0,
    baseUnits: 0,
    costedUnits: 0,
    costSum: 0,
  });

  const retailAcc = emptyAcc();
  const wholesaleAcc = emptyAcc();

  type PackAcc = {
    lines: number;
    baseUnits: number;
    revenue: number;
    costedUnits: number;
    costSum: number;
  };
  const looseAcc: PackAcc = { lines: 0, baseUnits: 0, revenue: 0, costedUnits: 0, costSum: 0 };
  const bulkAcc: PackAcc = { lines: 0, baseUnits: 0, revenue: 0, costedUnits: 0, costSum: 0 };

  let wholesaleDiscountValue = 0;
  let walkInWholesaleSales = 0;
  let walkInWholesaleRevenue = 0;

  type BuyerAcc = {
    customerId: string;
    name: string;
    orders: number;
    revenue: number;
    lineRevenue: number;
    baseUnits: number;
    costedUnits: number;
    costSum: number;
    lastOrderAt: Date | null;
  };
  const buyers = new Map<string, BuyerAcc>();

  type StaffAcc = {
    userId: string | null;
    name: string;
    role: string | null;
    totalSales: number;
    wholesaleSales: number;
    wholesaleRevenue: number;
    unnamedCashWholesaleSales: number;
    unnamedCashWholesaleRevenue: number;
  };
  const staffMap = new Map<string, StaffAcc>();

  for (const r of list) {
    if (!r) continue;
    const isWsReceipt = isWholesaleReceipt(r);
    const tierAcc = isWsReceipt ? wholesaleAcc : retailAcc;
    const receiptTotal = receiptNetTotal(r);
    tierAcc.sales += 1;
    tierAcc.revenue += receiptTotal;

    const soldAt = realDate(r.createdAt);

    // Staff tracking
    const uid = String(r.createdBy ?? '').trim();
    const staffKey = uid || '__unattributed__';
    let staffEntry = staffMap.get(staffKey);
    if (!staffEntry) {
      const user = uid ? userById.get(uid) : undefined;
      staffEntry = {
        userId: uid || null,
        name: user?.name || (uid ? 'Removed member' : 'Unattributed'),
        role: user?.role ?? null,
        totalSales: 0,
        wholesaleSales: 0,
        wholesaleRevenue: 0,
        unnamedCashWholesaleSales: 0,
        unnamedCashWholesaleRevenue: 0,
      };
      staffMap.set(staffKey, staffEntry);
    }
    staffEntry.totalSales += 1;

    const customerId = String(r.customerId || r.customer?.id || '').trim();
    const customerName = String(r.customer?.name || (r as any).customerName || '').trim();
    const isNamedCustomer = Boolean(
      customerId &&
      customerId.toLowerCase() !== 'walk-in' &&
      customerName &&
      customerName.toLowerCase() !== 'walk-in customer' &&
      customerName.toLowerCase() !== 'walk-in',
    );

    const paymentLower = String(r.paymentMethod || '').toLowerCase();
    const isCashPayment =
      paymentLower === 'cash' ||
      (paymentLower === 'split' &&
        Array.isArray(r.splitPayments) &&
        r.splitPayments.some((sp) => String(sp?.method || '').toLowerCase() === 'cash' && num(sp?.amount) > 0));

    if (isWsReceipt) {
      staffEntry.wholesaleSales += 1;
      staffEntry.wholesaleRevenue += receiptTotal;
      if (!isNamedCustomer) {
        walkInWholesaleSales += 1;
        walkInWholesaleRevenue += receiptTotal;
        if (isCashPayment) {
          staffEntry.unnamedCashWholesaleSales += 1;
          staffEntry.unnamedCashWholesaleRevenue += receiptTotal;
        }
      }
    }

    let buyerEntry: BuyerAcc | undefined;
    if (isWsReceipt && isNamedCustomer) {
      buyerEntry = buyers.get(customerId);
      if (!buyerEntry) {
        buyerEntry = {
          customerId,
          name: customerName,
          orders: 0,
          revenue: 0,
          lineRevenue: 0,
          baseUnits: 0,
          costedUnits: 0,
          costSum: 0,
          lastOrderAt: null,
        };
        buyers.set(customerId, buyerEntry);
      }
      buyerEntry.orders += 1;
      buyerEntry.revenue += receiptTotal;
      if (soldAt && (!buyerEntry.lastOrderAt || soldAt > buyerEntry.lastOrderAt)) {
        buyerEntry.lastOrderAt = soldAt;
      }
    }

    for (let lineIdx = 0; lineIdx < (r.items || []).length; lineIdx++) {
      const line = r.items[lineIdx];
      if (!line) continue;
      const qty = receiptNetLineQty(r, lineIdx);
      if (qty <= 0) continue;
      const pid = String(line.productId ?? '').trim();
      let product = pid ? byId.get(pid) : undefined;
      if (!product) {
        product = byName.get(String(line.name ?? '').trim().toLowerCase());
      }

      const mult = normalizeMultiplier(line.multiplier);
      const baseUnits = qty * mult;
      const linePrice = num(line.price);
      const lineRev = linePrice * qty;
      const cost = unitCost(line, product);

      tierAcc.lineRevenue += lineRev;
      tierAcc.baseUnits += baseUnits;
      if (cost !== null) {
        tierAcc.costedUnits += baseUnits;
        tierAcc.costSum += cost * qty;
      }

      // Wholesale discount tradeoff relative to official Retail price
      const lineIsWs = line.priceTier === 'wholesale' || isWsReceipt;
      if (lineIsWs && product) {
        const retailUnitPrice = resolveCatalogUnitPrice(product, line.unit, mult, 'retail');
        if (retailUnitPrice > linePrice) {
          wholesaleDiscountValue += (retailUnitPrice - linePrice) * qty;
        }
      }

      // Loose (single unit) vs Pack/Carton (multiplier > 1)
      const pAcc = mult > 1 ? bulkAcc : looseAcc;
      pAcc.lines += 1;
      pAcc.baseUnits += baseUnits;
      pAcc.revenue += lineRev;
      if (cost !== null) {
        pAcc.costedUnits += baseUnits;
        pAcc.costSum += cost * qty;
      }

      if (buyerEntry) {
        buyerEntry.lineRevenue += lineRev;
        buyerEntry.baseUnits += baseUnits;
        if (cost !== null) {
          buyerEntry.costedUnits += baseUnits;
          buyerEntry.costSum += cost * qty;
        }
      }
    }
  }

  const totalReceiptRev = retailAcc.revenue + wholesaleAcc.revenue;
  const totalBaseUnits = retailAcc.baseUnits + wholesaleAcc.baseUnits;

  const finalizeBucket = (acc: BucketAcc): TierBucketStat => {
    const costCoverage = acc.baseUnits > 0 ? acc.costedUnits / acc.baseUnits : 0;
    const costKnown = acc.baseUnits > 0 && costCoverage >= FULL_COVERAGE;
    const cost = costKnown ? acc.costSum : null;
    const profit = costKnown ? acc.lineRevenue - acc.costSum : null;
    const marginPct = costKnown && acc.lineRevenue > 0 && profit !== null ? (profit / acc.lineRevenue) * 100 : null;
    return {
      sales: acc.sales,
      revenue: acc.revenue,
      revenueShare: totalReceiptRev > 0 ? acc.revenue / totalReceiptRev : 0,
      lineRevenue: acc.lineRevenue,
      baseUnits: acc.baseUnits,
      baseUnitsShare: totalBaseUnits > 0 ? acc.baseUnits / totalBaseUnits : 0,
      avgOrderValue: acc.sales > 0 ? acc.revenue / acc.sales : 0,
      cost,
      profit,
      marginPct,
      costKnown,
      costCoverage,
    };
  };

  const totalPackUnits = looseAcc.baseUnits + bulkAcc.baseUnits;
  const totalPackRev = looseAcc.revenue + bulkAcc.revenue;
  const finalizePack = (acc: PackAcc): PackagingBucketStat => {
    const coverage = acc.baseUnits > 0 ? acc.costedUnits / acc.baseUnits : 0;
    const costKnown = acc.baseUnits > 0 && coverage >= FULL_COVERAGE;
    const marginPct =
      costKnown && acc.revenue > 0 ? ((acc.revenue - acc.costSum) / acc.revenue) * 100 : null;
    return {
      lines: acc.lines,
      baseUnits: acc.baseUnits,
      baseUnitsShare: totalPackUnits > 0 ? acc.baseUnits / totalPackUnits : 0,
      revenue: acc.revenue,
      revenueShare: totalPackRev > 0 ? acc.revenue / totalPackRev : 0,
      marginPct,
    };
  };

  const nowMs = now.getTime();
  const topBuyers: WholesaleBuyerStat[] = Array.from(buyers.values())
    .map((b) => {
      const cov = b.baseUnits > 0 ? b.costedUnits / b.baseUnits : 0;
      const costKnown = b.baseUnits > 0 && cov >= FULL_COVERAGE;
      const daysSinceLastOrder = b.lastOrderAt
        ? Math.max(0, Math.floor((nowMs - b.lastOrderAt.getTime()) / (24 * 60 * 60 * 1000)))
        : null;
      return {
        customerId: b.customerId,
        name: b.name,
        orders: b.orders,
        revenue: b.revenue,
        profit: costKnown ? b.lineRevenue - b.costSum : null,
        avgOrder: b.orders > 0 ? b.revenue / b.orders : 0,
        lastOrderAt: b.lastOrderAt,
        daysSinceLastOrder,
      };
    })
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);

  // Cashier Wholesale Watch — peer median excludes the subject (Law 4).
  const rawStaff = Array.from(staffMap.values()).map((s) => ({
    ...s,
    wholesaleSharePct: s.totalSales > 0 ? (s.wholesaleSales / s.totalSales) * 100 : 0,
  }));

  const staffWholesale: StaffWholesaleStat[] = rawStaff
    .filter((s) => s.wholesaleSales > 0)
    .map((s) => {
      const peerShares = rawStaff
        .filter((other) => other !== s && other.userId !== null && other.totalSales >= 3)
        .map((other) => other.wholesaleSharePct);
      const peerMedianWholesalePct = median(peerShares);
      // Flag only when a cashier logs >= 3 unnamed walk-in Cash Wholesale sales
      // AND stands meaningfully above colleagues (or >= 60% when sole cashier).
      const abovePeers =
        peerMedianWholesalePct !== null
          ? s.wholesaleSharePct >= peerMedianWholesalePct + 25
          : s.wholesaleSharePct >= 60;
      const flagged = s.unnamedCashWholesaleSales >= 3 && abovePeers;

      return {
        userId: s.userId,
        name: s.name,
        role: s.role,
        totalSales: s.totalSales,
        wholesaleSales: s.wholesaleSales,
        wholesaleSharePct: s.wholesaleSharePct,
        wholesaleRevenue: s.wholesaleRevenue,
        unnamedCashWholesaleSales: s.unnamedCashWholesaleSales,
        unnamedCashWholesaleRevenue: s.unnamedCashWholesaleRevenue,
        peerMedianWholesalePct,
        flagged,
      };
    })
    .sort((a, b) => {
      if (a.flagged !== b.flagged) return a.flagged ? -1 : 1;
      return b.wholesaleRevenue - a.wholesaleRevenue;
    });

  return {
    totalReceipts: list.length,
    retail: finalizeBucket(retailAcc),
    wholesale: finalizeBucket(wholesaleAcc),
    wholesaleDiscountValue,
    packaging: {
      loose: finalizePack(looseAcc),
      bulk: finalizePack(bulkAcc),
    },
    topBuyers,
    totalWholesaleBuyers: buyers.size,
    walkInWholesaleSales,
    walkInWholesaleRevenue,
    staffWholesale,
  };
}
