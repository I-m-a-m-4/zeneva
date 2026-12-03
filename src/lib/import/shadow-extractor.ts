/**
 * Pure, $0-cost deterministic retail entity extractor for 48-Hour Shadow Mode.
 *
 * Turns local UIA/OCR snapshots of a merchant's legacy POS/accounting window into
 * deduplicated candidate Products, Customers, and Sales without burning cloud Vision tokens.
 */

import { mapColumns } from './column-map';
import { buildDrafts } from './build';
import { buildSalesDrafts, mapSalesColumns, normalizePaymentMethod } from './sales';
import { normalizeName, parseDate, parseMoney, parseQuantity, tidyName } from './normalize';
import {
  detectLegacyAppProfile,
  hashText,
  snapshotToRawTable,
  type DesktopSnapshot,
  type LegacyAppProfile,
} from './desktop-capture';
import type { AiOrganizedShadowResponse } from './client';

export type ShadowCandidateKind = 'product' | 'customer' | 'sale';

export interface ShadowProductPayload {
  name: string;
  price?: number;
  costPrice?: number;
  stock?: number;
  sku?: string;
  category?: string;
  baseUnit?: string;
  expiryDate?: string;
  batchNumber?: string;
  /** Distinguishes authoritative inventory/catalog reads from checkout cart rows so sold Qty never overwrites shelf stock. */
  sourceContext?: 'inventory' | 'checkout' | 'ai';
  sourceApp: string;
  windowTitle: string;
}

export interface ShadowCustomerPayload {
  name: string;
  phone?: string;
  email?: string;
  code?: string;
  notes?: string;
  /** Parsed opening debt/receivable amount ONLY when customer owes the shop (never Cr advance credit!). */
  balanceOwed?: number;
  /** Parsed advance credit / overpayment when legacy accounting ledger ends in `Cr` or negative sign. */
  creditAdvance?: number;
  totalSpent?: number;
  sourceApp: string;
  windowTitle: string;
}

export interface ShadowSaleItem {
  name: string;
  quantity: number;
  price: number;
}

export interface ShadowSalePayload {
  receiptRef?: string;
  dateIso?: string;
  total: number;
  paymentMethod: 'Cash' | 'Card' | 'Bank Transfer' | 'Invoice' | 'Split';
  status?: 'paid' | 'unpaid' | 'pending';
  customerName?: string;
  notes?: string;
  items: ShadowSaleItem[];
  sourceApp: string;
  windowTitle: string;
}

export interface ShadowCandidate {
  id: string;
  businessId: string;
  kind: ShadowCandidateKind;
  dedupeKey: string;
  name: string;
  payload: ShadowProductPayload | ShadowCustomerPayload | ShadowSalePayload;
  confidence: number;
  sightings: number;
  firstSeenAt: number;
  lastSeenAt: number;
  status: 'staged' | 'imported' | 'ignored';
}

const UI_CHROME_EXACT = new Set([
  'file', 'edit', 'view', 'insert', 'format', 'tools', 'help', 'window', 'settings',
  'save', 'cancel', 'close', 'ok', 'apply', 'delete', 'remove', 'print', 'export',
  'import', 'refresh', 'search', 'filter', 'home', 'dashboard', 'inventory', 'products',
  'sales', 'customers', 'reports', 'suppliers', 'logout', 'login', 'menu', 'back', 'next',
  'previous', 'new', 'add', 'create', 'update', 'submit', 'confirm', 'yes', 'no', 'all',
  'none', 'actions', 'status', 'date', 'time', 'total', 'subtotal', 'grand total', 'tax',
  'vat', 'discount', 'balance', 'change', 'cash', 'card', 'transfer', 'bank transfer',
  'amount', 'qty', 'quantity', 'price', 'unit price', 'cost', 'cost price', 'stock', 'sku',
  'barcode', 'item', 'product', 'name', 'description', 'category', 'customer', 'phone',
  'email', 'address', 'receipt', 'invoice',
]);

const SENSITIVE_CONTENT_RE = /\b(password|passcode|pin\s*code|cvv|seed\s*phrase|secret\s*key|bearer\s+[a-z0-9._-]{16,})\b/i;
const PHONE_RE = /(?:\+?\d[\d\s\-().]{7,16}\d)/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const URL_RE = /^https?:\/\/|^www\./i;
const RECEIPT_REF_RE = /\b(?:REC|INV|ORD|TXN|RCPT|POS)[-#]?\s?(?=[A-Z0-9-]*\d)[A-Z0-9-]{3,16}\b|#\s?\d{4,10}\b/i;
const TOTAL_LINE_RE = /\b(?:grand\s*total|net\s*total|total\s*due|amount\s*paid|total\s*amount|total)\b/i;
const PAYMENT_RE = /\b(bank\s*transfer|transfer|pos\s*card|card|cash|invoice|split)\b/i;

const FORM_LABEL_PREFIX_RE = /^(product\s*name|item\s*name|sku|barcode|price|selling\s*price|unit\s*price|cost|cost\s*price|stock|qty|quantity|category|customer|phone|email|total|subtotal|grand\s*total|receipt|invoice|payment|expiry|exp\.?\s*date|batch|lot)\s*:/i;
const EXPIRY_INLINE_RE = /\b(?:exp(?:iry)?\.?(?:\s*date)?|best\s*before|bb)\s*:?\s*(\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}[-/]\d{2,4})\b/i;
const BATCH_INLINE_RE = /\b(?:batch(?:\s*no\.?)?|bn|lot(?:\s*no\.?)?)\s*:?\s*([A-Z0-9][A-Z0-9-]{2,18})\b/i;
const UNIT_SUFFIX_RE = /\b\d+(?:\.\d+)?\s*(ctn|cartons?|pcs?|pieces?|packs?|pks?|btls?|bottles?|tins?|jars?|boxes?|bx|bags?|kg|g|ml|l|ltrs?|sachets?|strips?|tabs?|rolls?|doz(?:en)?)\b/i;

/**
 * Parse accounting balances safely across TallyPrime, Sage, QuickBooks, and generic POS ledgers.
 * - `45,000 Dr` or `Bal: 45,000` -> customer owes shop (`balanceOwed = 45000`)
 * - `45,000 Cr` or `-45,000` or `(45,000)` -> customer has store credit/advance (`creditAdvance = 45000`, `balanceOwed = undefined`)
 * Prevents turning a customer's advance payment (`Cr`) into a false debt invoice!
 */
export function parseAccountingBalance(raw: string): {
  balanceOwed?: number;
  creditAdvance?: number;
  noteLabel?: string;
} {
  const s = String(raw ?? '').trim();
  if (!s) return {};
  const isCredit =
    /\bcr\.?$/i.test(s) ||
    /\bcr\b/i.test(s) ||
    /\bcredit\s*bal/i.test(s) ||
    /\badvance\b/i.test(s) ||
    /^\s*-/.test(s) ||
    /^\s*\([^)]+\)\s*$/.test(s);
  const cleaned = s.replace(/\b(?:dr|cr)\.?\b/gi, '').replace(/[()]/g, '').replace(/^\s*-/, '').trim();
  const amt = parseMoney(cleaned);
  if (amt == null || amt <= 0) return {};
  if (isCredit) {
    return {
      creditAdvance: amt,
      noteLabel: `Advance credit: ${amt.toLocaleString()} Cr (not debt)`,
    };
  }
  return {
    balanceOwed: amt,
    noteLabel: `Balance owed: ${amt.toLocaleString()}`,
  };
}

function normalizeExpiryToken(raw: string): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const parsed = parseDate(s);
  if (parsed) return parsed;
  // Support pharmacy MM/YY or MM/YYYY format (e.g., "08/27" -> "2027-08-28")
  const mmYy = /^(\d{1,2})[-/](\d{2}|\d{4})$/.exec(s);
  if (mmYy) {
    const mm = Number(mmYy[1]);
    let yy = Number(mmYy[2]);
    if (mm >= 1 && mm <= 12) {
      if (yy < 100) yy += 2000;
      if (yy >= 2020 && yy <= 2045) {
        return `${yy}-${String(mm).padStart(2, '0')}-28`;
      }
    }
  }
  return undefined;
}

function extractInlineUnit(text: string): string | undefined {
  const m = UNIT_SUFFIX_RE.exec(text);
  if (!m) return undefined;
  const raw = m[1].toLowerCase();
  if (raw.startsWith('ctn') || raw.startsWith('carton')) return 'Carton';
  if (raw.startsWith('pc') || raw.startsWith('piece')) return 'Piece';
  if (raw.startsWith('pk') || raw.startsWith('pack')) return 'Pack';
  if (raw.startsWith('btl') || raw.startsWith('bottle')) return 'Bottle';
  if (raw.startsWith('tin')) return 'Tin';
  if (raw.startsWith('jar')) return 'Jar';
  if (raw === 'bx' || raw.startsWith('box')) return 'Box';
  if (raw.startsWith('bag')) return 'Bag';
  if (raw === 'kg') return 'kg';
  if (raw === 'g') return 'g';
  if (raw === 'ml') return 'ml';
  if (raw === 'l' || raw.startsWith('ltr')) return 'L';
  if (raw.startsWith('sachet')) return 'Sachet';
  if (raw.startsWith('strip')) return 'Strip';
  if (raw.startsWith('tab')) return 'Tablet';
  if (raw.startsWith('roll')) return 'Roll';
  if (raw.startsWith('doz')) return 'Dozen';
  return undefined;
}

function isPlausibleProductName(raw: string): boolean {
  const s = tidyName(raw);
  if (!s || s.length < 2 || s.length > 110) return false;
  if (URL_RE.test(s)) return false;
  if (EMAIL_RE.test(s)) return false;
  if (FORM_LABEL_PREFIX_RE.test(s)) return false;
  if (UI_CHROME_EXACT.has(s.toLowerCase())) return false;
  // Must have at least 2 letters (reject pure numbers, dates, timestamps, currency symbols)
  const letters = s.match(/[A-Za-z]/g);
  if (!letters || letters.length < 2) return false;
  if (/^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}/.test(s)) return false;
  if (/^page\s+\d+\s+of\s+\d+$/i.test(s)) return false;
  return true;
}

function isPlausiblePersonName(raw: string): boolean {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 70) return false;
  if (URL_RE.test(s) || EMAIL_RE.test(s)) return false;
  if (UI_CHROME_EXACT.has(s.toLowerCase())) return false;
  // Person/business customer name shouldn't be mostly digits
  const letters = (s.match(/[A-Za-z]/g) || []).length;
  const digits = (s.match(/\d/g) || []).length;
  if (letters < 2 || digits > letters) return false;
  return true;
}

function cleanPhone(raw: string): string | undefined {
  const m = PHONE_RE.exec(raw);
  if (!m) return undefined;
  const normalized = m[0].replace(/[^\d+]/g, '');
  const digitsOnly = normalized.replace(/\D/g, '');
  if (digitsOnly.length < 9 || digitsOnly.length > 15) return undefined;
  // Avoid mistaking 13-digit EAN barcodes for phone numbers unless prefixed or spaced like a phone
  if (digitsOnly.length === 13 && !raw.includes('+') && !raw.includes(' ') && !raw.includes('-')) {
    return undefined;
  }
  return normalized;
}

function parsePaymentMethod(text: string): ShadowSalePayload['paymentMethod'] {
  const m = PAYMENT_RE.exec(text);
  if (!m) return 'Cash';
  const v = m[1].toLowerCase();
  if (v.includes('transfer')) return 'Bank Transfer';
  if (v.includes('card')) return 'Card';
  if (v.includes('invoice')) return 'Invoice';
  if (v.includes('split')) return 'Split';
  return 'Cash';
}

function makeCandidateId(businessId: string, kind: ShadowCandidateKind, dedupeKey: string): string {
  return `sh_${kind}_${hashText(`${businessId}::${kind}::${dedupeKey}`).replace(':', '_')}`;
}

/**
 * Extract structured retail candidates from a single local desktop window snapshot.
 * Zero external network/AI calls; runs in < 5ms on desktop CPU.
 */
export function extractCandidatesFromSnapshot(
  businessId: string,
  snapshot: DesktopSnapshot,
  now = Date.now(),
): ShadowCandidate[] {
  const allText = (snapshot.rawLines || []).join('\n');
  if (!allText.trim() || SENSITIVE_CONTENT_RE.test(allText)) {
    return [];
  }

  const out: ShadowCandidate[] = [];
  const seenKeys = new Set<string>();
  const sourceApp = snapshot.appName || snapshot.processName || 'Legacy POS';
  const windowTitle = snapshot.windowTitle || sourceApp;
  const isCheckoutContext =
    /\b(checkout|receipt|bill|register|cart|tender|change\s*due|pos\s*till|pos\s*checkout)\b/i.test(
      `${windowTitle} ${allText.slice(0, 400)}`,
    ) || TOTAL_LINE_RE.test(allText);

  const pushUnique = (candidate: ShadowCandidate) => {
    const k = `${candidate.kind}::${candidate.dedupeKey}`;
    if (seenKeys.has(k)) return;
    seenKeys.add(k);
    out.push(candidate);
  };

  // ── 1. Structured Table Extraction (Products & Customers) ──────────────────
  // Skip tabular parsing when the screen has no grid rows and is purely a Key: Value form.
  const nonEmptyRaw = (snapshot.rawLines || []).filter((l) => l.trim().length > 0);
  const kvLineCount = nonEmptyRaw.filter((l) => /^\s*[A-Za-z][A-Za-z0-9\s/]{1,28}?\s*:\s*.+/.test(l)).length;
  const looksLikePureForm = (snapshot.rows?.length ?? 0) === 0 && nonEmptyRaw.length > 0 && kvLineCount >= Math.ceil(nonEmptyRaw.length * 0.6);

  const { table } = looksLikePureForm ? { table: { headers: [], rows: [], hasHeaderRow: false, label: '' } } : snapshotToRawTable(snapshot);
  if (table.rows.length > 0) {
    const mapping = mapColumns(table);
    const hasNameCol = mapping.columns.some((c) => c.field === 'name');
    const hasMoneyOrQtyCol = mapping.columns.some(
      (c) => c.field === 'price' || c.field === 'costPrice' || c.field === 'stock' || c.field === 'sku',
    );

    if (hasNameCol && hasMoneyOrQtyCol) {
      const { drafts } = buildDrafts(table, mapping, 'desktop', 'sh');
      for (const draft of drafts) {
        if (!isPlausibleProductName(draft.name)) continue;
        // Require at least one retail signal (price, cost, stock, or SKU) to avoid capturing UI menus
        const hasSignal =
          (typeof draft.price === 'number' && draft.price > 0) ||
          (typeof draft.costPrice === 'number' && draft.costPrice > 0) ||
          typeof draft.stock === 'number' ||
          Boolean(draft.sku);
        if (!hasSignal) continue;

        const name = tidyName(draft.name);
        const dedupeKey = normalizeName(name);
        if (!dedupeKey) continue;

        // CRITICAL: On a checkout/cart screen, `Qty` is quantity SOLD (not shelf stock)
        // and the price column may be a line total — never store cart Qty as inventory stock!
        const safeStock =
          !isCheckoutContext && typeof draft.stock === 'number' ? draft.stock : undefined;

        // Extract pharmacy/wholesale expiry, batch, and unit hints from the matching raw row when present
        const sourceRowText =
          table.rows
            .find((r) => r.some((cell) => normalizeName(String(cell ?? '')) === dedupeKey))
            ?.join(' ') ?? '';
        const expMatch = EXPIRY_INLINE_RE.exec(sourceRowText);
        const expiryDate = draft.expiryDate || (expMatch ? normalizeExpiryToken(expMatch[1]) : undefined);
        const batchMatch = BATCH_INLINE_RE.exec(sourceRowText);
        const batchNumber = batchMatch ? batchMatch[1].trim() : undefined;
        const baseUnit = draft.baseUnit || extractInlineUnit(sourceRowText);

        pushUnique({
          id: makeCandidateId(businessId, 'product', dedupeKey),
          businessId,
          kind: 'product',
          dedupeKey,
          name,
          payload: {
            name,
            ...(typeof draft.price === 'number' && draft.price > 0 ? { price: draft.price } : {}),
            ...(typeof draft.costPrice === 'number' && draft.costPrice > 0 ? { costPrice: draft.costPrice } : {}),
            ...(safeStock !== undefined ? { stock: safeStock } : {}),
            ...(draft.sku ? { sku: draft.sku } : {}),
            ...(draft.category ? { category: draft.category } : {}),
            ...(baseUnit ? { baseUnit } : {}),
            ...(expiryDate ? { expiryDate } : {}),
            ...(batchNumber ? { batchNumber } : {}),
            sourceContext: isCheckoutContext ? 'checkout' : 'inventory',
            sourceApp,
            windowTitle,
          },
          confidence: snapshot.method === 'uia_grid' ? 0.94 : 0.82,
          sightings: 1,
          firstSeenAt: now,
          lastSeenAt: now,
          status: 'staged',
        });
      }
    }

    // Check table rows for Customer records (name + phone or email)
    for (const row of table.rows) {
      const cells = row.map((c) => String(c ?? '').trim()).filter(Boolean);
      if (cells.length < 2) continue;
      const phone = cells.map(cleanPhone).find(Boolean);
      const email = cells.map((c) => EMAIL_RE.exec(c)?.[0]).find(Boolean);
      if (!phone && !email) continue;

      const nameCell = cells.find(
        (c) => (!phone || !c.includes(phone)) && (!email || !c.includes(email)) && isPlausiblePersonName(c),
      );
      if (!nameCell) continue;

      // Check remaining cells for accounting balance (handles Tally/Sage `45,000 Dr` vs `45,000 Cr` safely!)
      const balCell = cells.find(
        (c) =>
          c !== nameCell &&
          (!phone || !c.includes(phone)) &&
          (!email || !c.includes(email)) &&
          (/(?:bal|owed|debt|due|dr|cr)/i.test(c) || /[₦$£€]/.test(c)),
      );
      const parsedBal = balCell ? parseAccountingBalance(balCell) : {};

      const dedupeKey = (phone || email || normalizeName(nameCell)).toLowerCase();
      pushUnique({
        id: makeCandidateId(businessId, 'customer', dedupeKey),
        businessId,
        kind: 'customer',
        dedupeKey,
        name: nameCell,
        payload: {
          name: nameCell,
          ...(phone ? { phone } : {}),
          ...(email ? { email } : {}),
          ...(parsedBal.balanceOwed ? { balanceOwed: parsedBal.balanceOwed } : {}),
          ...(parsedBal.creditAdvance ? { creditAdvance: parsedBal.creditAdvance } : {}),
          ...(parsedBal.noteLabel ? { notes: parsedBal.noteLabel } : {}),
          sourceApp,
          windowTitle,
        },
        confidence: phone && email ? 0.92 : 0.8,
        sightings: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        status: 'staged',
      });
    }
  }

  // ── 1b. Multi-Row Sales / Invoice History Table Extraction ────────────────
  if (table.rows.length > 0) {
    const salesMapping = mapSalesColumns(table);
    const hasSaleMoney = salesMapping.columns.some(
      (c) => c.field === 'total' || c.field === 'lineTotal',
    );
    const hasSaleIdentity = salesMapping.columns.some(
      (c) => c.field === 'reference' || c.field === 'date' || c.field === 'paymentMethod' || c.field === 'customerName',
    );
    // Avoid confusing a product catalog (Name + Price + Stock) with a sales history table
    const looksLikeCatalog =
      mapColumns(table).columns.some((c) => c.field === 'stock' || c.field === 'costPrice' || c.field === 'sku') &&
      !salesMapping.columns.some((c) => c.field === 'reference' || c.field === 'date' || c.field === 'paymentMethod');

    if (hasSaleMoney && hasSaleIdentity && !looksLikeCatalog) {
      const { drafts: saleDrafts } = buildSalesDrafts(table, salesMapping, 'sale');
      for (const sd of saleDrafts) {
        if (sd.total <= 0) continue;
        const dedupeKey = sd.reference
          ? `ref:${sd.reference.toLowerCase()}`
          : `sale:${sd.dateIso}:${Math.round(sd.total)}:${normalizeName(sd.customerName || sd.items[0]?.name || '') || hashText(sd.key).slice(0, 8)}`;
        const saleTitle = sd.reference
          ? `Sale ${sd.reference} (${sourceApp})`
          : sd.customerName
            ? `Sale · ${sd.customerName} (${Math.round(sd.total).toLocaleString()})`
            : `Sale · ${Math.round(sd.total).toLocaleString()} (${sourceApp})`;

        pushUnique({
          id: makeCandidateId(businessId, 'sale', dedupeKey),
          businessId,
          kind: 'sale',
          dedupeKey,
          name: saleTitle,
          payload: {
            ...(sd.reference ? { receiptRef: sd.reference } : {}),
            dateIso: sd.dateIso,
            total: sd.total,
            paymentMethod: sd.paymentMethod,
            status: sd.status,
            ...(sd.customerName ? { customerName: sd.customerName } : {}),
            ...(sd.notes ? { notes: sd.notes } : {}),
            items: sd.items.map((it) => ({ name: it.name, quantity: it.quantity, price: it.price })),
            sourceApp,
            windowTitle,
          },
          confidence: snapshot.method === 'uia_grid' ? 0.93 : 0.84,
          sightings: 1,
          firstSeenAt: now,
          lastSeenAt: now,
          status: 'staged',
        });
      }
    }
  }

  // ── 2. Key-Value & Stacked Multi-Line Form Extraction (supports 1-card modals AND multi-card screens!) ──
  const flushProductCard = (fields: Record<string, string>) => {
    if (!fields.name || !isPlausibleProductName(fields.name)) return;
    const price = fields.price ? parseMoney(fields.price) : null;
    const costPrice = fields.cost ? parseMoney(fields.cost) : null;
    const stock = fields.stock ? parseQuantity(fields.stock) : null;
    if ((price != null && price > 0) || (costPrice != null && costPrice > 0) || stock != null || fields.sku) {
      const name = tidyName(fields.name);
      const dedupeKey = normalizeName(name);
      if (dedupeKey) {
        const formExpiry = fields.expiryDate ? normalizeExpiryToken(fields.expiryDate) : undefined;
        const formUnit = fields.stock ? extractInlineUnit(fields.stock) : undefined;
        pushUnique({
          id: makeCandidateId(businessId, 'product', dedupeKey),
          businessId,
          kind: 'product',
          dedupeKey,
          name,
          payload: {
            name,
            ...(price != null && price > 0 ? { price } : {}),
            ...(costPrice != null && costPrice > 0 ? { costPrice } : {}),
            ...(stock != null ? { stock } : {}),
            ...(fields.sku ? { sku: fields.sku } : {}),
            ...(fields.category ? { category: fields.category } : {}),
            ...(formUnit ? { baseUnit: formUnit } : {}),
            ...(formExpiry ? { expiryDate: formExpiry } : {}),
            ...(fields.batchNumber ? { batchNumber: fields.batchNumber } : {}),
            sourceContext: 'inventory',
            sourceApp,
            windowTitle,
          },
          confidence: 0.88,
          sightings: 1,
          firstSeenAt: now,
          lastSeenAt: now,
          status: 'staged',
        });
      }
    }
  };

  const flushCustomerCard = (fields: Record<string, string>) => {
    if (!fields.customerName || !isPlausiblePersonName(fields.customerName)) return;
    const phone = fields.customerPhone ? cleanPhone(fields.customerPhone) : undefined;
    const email = fields.customerEmail ? EMAIL_RE.exec(fields.customerEmail)?.[0] : undefined;
    const parsedBal = fields.customerBalance ? parseAccountingBalance(fields.customerBalance) : {};
    const balanceNote = parsedBal.noteLabel;
    if (phone || email || balanceNote) {
      const dedupeKey = (phone || email || normalizeName(fields.customerName)).toLowerCase();
      pushUnique({
        id: makeCandidateId(businessId, 'customer', dedupeKey),
        businessId,
        kind: 'customer',
        dedupeKey,
        name: fields.customerName,
        payload: {
          name: fields.customerName,
          ...(phone ? { phone } : {}),
          ...(email ? { email } : {}),
          ...(balanceNote ? { notes: balanceNote } : {}),
          ...(parsedBal.balanceOwed ? { balanceOwed: parsedBal.balanceOwed } : {}),
          ...(parsedBal.creditAdvance ? { creditAdvance: parsedBal.creditAdvance } : {}),
          sourceApp,
          windowTitle,
        },
        confidence: 0.88,
        sightings: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        status: 'staged',
      });
    }
  };

  const STACKED_LABEL_RE = /^(?:(product|item)\s*name|product|item|description|(?:selling\s*|unit\s*|retail\s*)?price|(?:cost|buying|purchase)\s*price|unit\s*cost|cost|stock|qty|quantity|on\s*hand|in\s*stock|sku|barcode|item\s*code|product\s*code|category|department|group|expiry|exp\.?\s*date|best\s*before|batch(?:\s*no\.?)?|lot(?:\s*no\.?)?|customer(?:\s*name)?|client|buyer|(?:customer\s*)?(?:phone|mobile|tel)|(?:customer\s*)?email|balance(?:\s*owed)?|amount\s*owed|debt|credit\s*balance|closing\s*balance)\s*:?$/i;

  let productFields: Record<string, string> = {};
  let customerFields: Record<string, string> = {};
  let firstDetectedCustomerName: string | undefined;

  const assignFormField = (rawKey: string, rawVal: string) => {
    const key = rawKey.trim().toLowerCase().replace(/:$/, '').trim();
    const val = rawVal.trim();
    if (!val) return;

    if (/^(product|item)\s*name$|^product$|^item$|^description$/.test(key)) {
      if (productFields.name) {
        flushProductCard(productFields);
        productFields = {};
      }
      productFields.name = val;
    } else if (/^(selling\s*)?price$|^unit\s*price$|^retail\s*price$/.test(key) && !productFields.price) {
      productFields.price = val;
    } else if (/^(cost|buying|purchase)\s*price$|^unit\s*cost$|^cost$/.test(key) && !productFields.cost) {
      productFields.cost = val;
    } else if (/^(stock|qty|quantity|on\s*hand|in\s*stock)$/.test(key) && !productFields.stock) {
      productFields.stock = val;
    } else if (/^(sku|barcode|item\s*code|product\s*code)$/.test(key) && !productFields.sku) {
      productFields.sku = val;
    } else if (/^category$|^department$|^group$/.test(key) && !productFields.category) {
      productFields.category = val;
    } else if (/^(expiry|exp\.?\s*date|best\s*before)$/.test(key) && !productFields.expiryDate) {
      productFields.expiryDate = val;
    } else if (/^(batch|batch\s*no\.?|lot|lot\s*no\.?)$/.test(key) && !productFields.batchNumber) {
      productFields.batchNumber = val;
    } else if (/^customer(\s*name)?$|^client$|^buyer$/.test(key)) {
      if (customerFields.customerName) {
        flushCustomerCard(customerFields);
        customerFields = {};
      }
      customerFields.customerName = val;
      if (!firstDetectedCustomerName) firstDetectedCustomerName = val;
    } else if (/^(customer\s*)?(phone|mobile|tel)$/.test(key) && !customerFields.customerPhone) {
      customerFields.customerPhone = val;
    } else if (/^(customer\s*)?email$/.test(key) && !customerFields.customerEmail) {
      customerFields.customerEmail = val;
    } else if (/^(balance|balance\s*owed|amount\s*owed|debt|credit\s*balance|closing\s*balance)$/.test(key) && !customerFields.customerBalance) {
      customerFields.customerBalance = val;
    }
  };

  const rawLines = snapshot.rawLines || [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const kv = /^\s*([A-Za-z][A-Za-z0-9\s/]{1,28}?)\s*(?:\t|:)\s*(.+?)\s*$/.exec(line);
    if (kv) {
      assignFormField(kv[1], kv[2]);
      continue;
    }
    // Stacked multi-line form field: label on line `i`, value on line `i + 1`
    const trimmed = line.trim();
    if (STACKED_LABEL_RE.test(trimmed) && i + 1 < rawLines.length) {
      const nextLine = rawLines[i + 1].trim();
      if (nextLine && !STACKED_LABEL_RE.test(nextLine)) {
        assignFormField(trimmed, nextLine);
        i++;
      }
    }
  }

  flushProductCard(productFields);
  flushCustomerCard(customerFields);
  const formFields = { customerName: firstDetectedCustomerName || customerFields.customerName };

  // ── 3. Receipt / Checkout Sale Detection ──────────────────────────────────
  let detectedTotal: number | null = null;
  let receiptRef: string | undefined;
  const saleItems: ShadowSaleItem[] = [];

  for (const line of snapshot.rawLines || []) {
    if (!receiptRef) {
      const refMatch = RECEIPT_REF_RE.exec(line);
      if (refMatch) receiptRef = refMatch[0].trim();
    }
    if (TOTAL_LINE_RE.test(line)) {
      // Grab the rightmost numeric value on a Total line
      const parts = line.split(/[\t:]+|\s{2,}/).filter(Boolean);
      for (let i = parts.length - 1; i >= 0; i--) {
        const amt = parseMoney(parts[i]);
        if (amt != null && amt > 0 && amt < 50_000_000) {
          detectedTotal = amt;
          break;
        }
      }
    }
    // Line-item heuristic: "Product Name  x2  4,500" or "Product Name \t 2 \t 4500"
    const qtyItem = /^\s*([A-Za-z][^|\t]{2,55}?)\s+(?:x|\*|×)\s*(\d{1,4})\s+([₦$£€#N]?\s*[\d,]+(?:\.\d{1,2})?)\s*$/i.exec(line);
    if (qtyItem && isPlausibleProductName(qtyItem[1])) {
      const q = parseQuantity(qtyItem[2]) ?? 1;
      const p = parseMoney(qtyItem[3]);
      if (p != null && p > 0) {
        saleItems.push({ name: tidyName(qtyItem[1]), quantity: Math.max(1, q), price: p });
      }
    }
  }

  // Only stage a sale if there is an explicit Total AND either a receipt ref, line items, or checkout title
  const isCheckoutWindow = /\b(pos|checkout|receipt|invoice|bill|sale|order|register|cart)\b/i.test(
    `${windowTitle} ${allText.slice(0, 400)}`,
  );
  if (detectedTotal != null && detectedTotal > 0 && (receiptRef || saleItems.length > 0 || isCheckoutWindow)) {
    // Also fallback to captured product items on this screen when explicit xQty wasn't formatted
    if (saleItems.length === 0) {
      for (const c of out) {
        if (c.kind === 'product') {
          const pp = c.payload as ShadowProductPayload;
          if (typeof pp.price === 'number' && pp.price > 0) {
            saleItems.push({ name: pp.name, quantity: Math.max(1, pp.stock ?? 1), price: pp.price });
          }
        }
      }
    }

    const dayBucket = new Date(now).toISOString().slice(0, 10);
    const itemsSig = saleItems
      .slice(0, 5)
      .map((i) => `${normalizeName(i.name)}:${i.quantity}`)
      .join(',');
    const dedupeKey = receiptRef
      ? `ref:${receiptRef.toLowerCase()}`
      : `sale:${dayBucket}:${Math.round(detectedTotal)}:${itemsSig || hashText(allText).slice(0, 8)}`;

    const paymentMethod = parsePaymentMethod(allText);
    const saleTitle = receiptRef
      ? `Sale ${receiptRef} (${sourceApp})`
      : `Checkout ${Math.round(detectedTotal).toLocaleString()} (${sourceApp})`;

    pushUnique({
      id: makeCandidateId(businessId, 'sale', dedupeKey),
      businessId,
      kind: 'sale',
      dedupeKey,
      name: saleTitle,
      payload: {
        ...(receiptRef ? { receiptRef } : {}),
        total: detectedTotal,
        paymentMethod,
        ...(formFields.customerName ? { customerName: formFields.customerName } : {}),
        items: saleItems.slice(0, 30),
        sourceApp,
        windowTitle,
      },
      confidence: receiptRef ? 0.9 : 0.76,
      sightings: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: 'staged',
    });
  }

  return out;
}

/**
 * Merge a repeated sighting across 48 hours into an existing candidate without losing
 * previously discovered fields (e.g., Day 1 price + Day 2 costPrice/stock/SKU).
 */
export function mergeShadowCandidate(existing: ShadowCandidate, incoming: ShadowCandidate): ShadowCandidate {
  let mergedPayload: any = { ...existing.payload };

  if (existing.kind === 'product' && incoming.kind === 'product') {
    const a = existing.payload as ShadowProductPayload;
    const b = incoming.payload as ShadowProductPayload;
    const aIsAuthoritative = a.sourceContext === 'inventory' || a.sourceContext === 'ai';
    const bIsCheckout = b.sourceContext === 'checkout';

    // CRITICAL DATA-SAFETY GUARD:
    // A checkout/cart sighting must NEVER overwrite an inventory/AI sighting's
    // unit price, cost price, or shelf stock (cart Qty is units sold, not stock on hand).
    const preferExistingMoneyAndStock = aIsAuthoritative && bIsCheckout;

    mergedPayload = {
      ...a,
      name: b.name.length > a.name.length ? b.name : a.name,
      price: preferExistingMoneyAndStock ? (a.price ?? b.price) : (b.price ?? a.price),
      costPrice: preferExistingMoneyAndStock ? (a.costPrice ?? b.costPrice) : (b.costPrice ?? a.costPrice),
      stock: preferExistingMoneyAndStock ? a.stock : (b.stock ?? a.stock),
      sku: b.sku ?? a.sku,
      category: b.category && b.category !== 'Uncategorized' ? b.category : a.category,
      baseUnit: b.baseUnit ?? a.baseUnit,
      expiryDate: b.expiryDate ?? a.expiryDate,
      batchNumber: b.batchNumber ?? a.batchNumber,
      sourceContext:
        b.sourceContext === 'ai'
          ? 'ai'
          : a.sourceContext === 'inventory' || b.sourceContext === 'inventory'
            ? 'inventory'
            : b.sourceContext ?? a.sourceContext,
      sourceApp: b.sourceApp || a.sourceApp,
      windowTitle: b.windowTitle || a.windowTitle,
    } satisfies ShadowProductPayload;
  } else if (existing.kind === 'customer' && incoming.kind === 'customer') {
    const a = existing.payload as ShadowCustomerPayload;
    const b = incoming.payload as ShadowCustomerPayload;
    mergedPayload = {
      ...a,
      name: b.name.length > a.name.length ? b.name : a.name,
      phone: b.phone ?? a.phone,
      email: b.email ?? a.email,
      code: b.code ?? a.code,
      notes: b.notes ?? a.notes,
      balanceOwed: b.balanceOwed ?? a.balanceOwed,
      creditAdvance: b.creditAdvance ?? a.creditAdvance,
      totalSpent: b.totalSpent ?? a.totalSpent,
      sourceApp: b.sourceApp || a.sourceApp,
      windowTitle: b.windowTitle || a.windowTitle,
    } satisfies ShadowCustomerPayload;
  } else if (existing.kind === 'sale' && incoming.kind === 'sale') {
    const a = existing.payload as ShadowSalePayload;
    const b = incoming.payload as ShadowSalePayload;
    mergedPayload = {
      ...a,
      receiptRef: b.receiptRef ?? a.receiptRef,
      dateIso: b.dateIso ?? a.dateIso,
      total: b.total || a.total,
      paymentMethod: b.paymentMethod || a.paymentMethod,
      status: b.status ?? a.status,
      customerName: b.customerName ?? a.customerName,
      notes: b.notes ?? a.notes,
      items: b.items.length >= a.items.length ? b.items : a.items,
      sourceApp: b.sourceApp || a.sourceApp,
      windowTitle: b.windowTitle || a.windowTitle,
    } satisfies ShadowSalePayload;
  }

  return {
    ...existing,
    name: mergedPayload.name || existing.name,
    payload: mergedPayload,
    confidence: Math.max(existing.confidence, incoming.confidence),
    sightings: existing.sightings + 1,
    lastSeenAt: Math.max(existing.lastSeenAt, incoming.lastSeenAt),
    // Keep 'imported' or 'ignored' status if the merchant already handled it
    status: existing.status,
  };
}

/**
 * Convert Groq's text-only `AiOrganizedShadowResponse` back through Zeneva's
 * deterministic parsers (`parseMoney`, `parseQuantity`, `tidyName`, `parseDate`)
 * so every AI-cleaned Product, Category, Customer, and Sale obeys the exact same
 * normalization & trust boundary as local captures.
 */
export function aiOrganizedToShadowCandidates(
  businessId: string,
  organized: AiOrganizedShadowResponse,
  sourceApp: string,
  now = Date.now(),
): ShadowCandidate[] {
  const out: ShadowCandidate[] = [];
  const seen = new Set<string>();

  const push = (c: ShadowCandidate) => {
    const k = `${c.kind}::${c.dedupeKey}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(c);
  };

  for (const raw of organized.products ?? []) {
    if (!raw?.name || !isPlausibleProductName(raw.name)) continue;
    const name = tidyName(raw.name);
    const dedupeKey = normalizeName(name);
    if (!dedupeKey) continue;

    const price = raw.price ? parseMoney(raw.price) : null;
    const costPrice = raw.costPrice ? parseMoney(raw.costPrice) : null;
    const stock = raw.stock ? parseQuantity(raw.stock) : null;
    const category = raw.category?.trim();

    push({
      id: makeCandidateId(businessId, 'product', dedupeKey),
      businessId,
      kind: 'product',
      dedupeKey,
      name,
      payload: {
        name,
        ...(price != null && price > 0 ? { price } : {}),
        ...(costPrice != null && costPrice > 0 ? { costPrice } : {}),
        ...(stock != null ? { stock } : {}),
        ...(raw.sku?.trim() ? { sku: raw.sku.trim() } : {}),
        ...(category ? { category } : {}),
        ...(raw.unit?.trim() ? { baseUnit: raw.unit.trim() } : {}),
        ...(raw.expiryDate?.trim() ? { expiryDate: parseDate(raw.expiryDate) ?? raw.expiryDate.trim() } : {}),
        sourceContext: 'ai',
        sourceApp,
        windowTitle: 'Groq AI Organized',
      },
      confidence: 0.95,
      sightings: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: 'staged',
    });
  }

  for (const raw of organized.customers ?? []) {
    if (!raw?.name || !isPlausiblePersonName(raw.name)) continue;
    const name = raw.name.replace(/\s+/g, ' ').trim();
    const phone = raw.phone ? cleanPhone(raw.phone) ?? raw.phone.trim() : undefined;
    const email = raw.email ? EMAIL_RE.exec(raw.email)?.[0] : undefined;
    const totalSpent = raw.totalSpent ? parseMoney(raw.totalSpent) : null;
    const debtMatch = raw.notes
      ? /(?:balance|owed|debt|due|credit)\s*:?\s*([₦$£€#N]?\s*[\d,]+(?:\.\d{1,2})?(?:\s*(?:dr|cr)\.?)?)/i.exec(raw.notes)
      : null;
    const parsedBal = debtMatch ? parseAccountingBalance(debtMatch[1]) : {};
    const dedupeKey = (phone || email || normalizeName(name)).toLowerCase();
    if (!dedupeKey) continue;

    push({
      id: makeCandidateId(businessId, 'customer', dedupeKey),
      businessId,
      kind: 'customer',
      dedupeKey,
      name,
      payload: {
        name,
        ...(phone ? { phone } : {}),
        ...(email ? { email } : {}),
        ...(raw.code?.trim() ? { code: raw.code.trim() } : {}),
        ...(raw.notes?.trim() ? { notes: raw.notes.trim() } : {}),
        ...(parsedBal.balanceOwed ? { balanceOwed: parsedBal.balanceOwed } : {}),
        ...(parsedBal.creditAdvance ? { creditAdvance: parsedBal.creditAdvance } : {}),
        ...(totalSpent != null && totalSpent > 0 ? { totalSpent } : {}),
        sourceApp,
        windowTitle: 'Groq AI Organized',
      },
      confidence: 0.93,
      sightings: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: 'staged',
    });
  }

  for (const raw of organized.sales ?? []) {
    const items: ShadowSaleItem[] = (raw.items ?? [])
      .filter((it) => it && String(it.name ?? '').trim().length >= 2)
      .map((it) => {
        const q = parseQuantity(it.quantity) ?? 1;
        const unit = it.unitPrice ? parseMoney(it.unitPrice) : null;
        const line = it.lineTotal ? parseMoney(it.lineTotal) : null;
        const price = unit != null && unit >= 0 ? unit : line != null && line >= 0 ? line / Math.max(1, q) : 0;
        return { name: tidyName(it.name), quantity: Math.max(1, q), price };
      });

    const parsedTotal = raw.total ? parseMoney(raw.total) : null;
    const itemSum = items.reduce((sum, it) => sum + it.quantity * it.price, 0);
    const total = parsedTotal != null && parsedTotal > 0 ? parsedTotal : itemSum;
    if (total <= 0) continue;

    const receiptRef = raw.reference?.replace(/^#+/, '').trim() || undefined;
    const dateIso = parseDate(raw.date) || new Date(now).toISOString().slice(0, 10);
    const paymentMethod = normalizePaymentMethod(raw.paymentMethod, 'sale');
    const statusRaw = String(raw.status ?? '').toLowerCase();
    const status: ShadowSalePayload['status'] =
      statusRaw.includes('unpaid') || statusRaw.includes('due')
        ? 'unpaid'
        : statusRaw.includes('pend')
          ? 'pending'
          : paymentMethod === 'Invoice'
            ? 'unpaid'
            : 'paid';

    const dedupeKey = receiptRef
      ? `ref:${receiptRef.toLowerCase()}`
      : `sale:${dateIso}:${Math.round(total)}:${normalizeName(raw.customerName || items[0]?.name || '') || hashText(JSON.stringify(items)).slice(0, 8)}`;

    const saleTitle = receiptRef
      ? `Sale ${receiptRef} (${sourceApp})`
      : raw.customerName
        ? `Sale · ${raw.customerName} (${Math.round(total).toLocaleString()})`
        : `Sale · ${Math.round(total).toLocaleString()} (${sourceApp})`;

    push({
      id: makeCandidateId(businessId, 'sale', dedupeKey),
      businessId,
      kind: 'sale',
      dedupeKey,
      name: saleTitle,
      payload: {
        ...(receiptRef ? { receiptRef } : {}),
        dateIso,
        total,
        paymentMethod,
        status,
        ...(raw.customerName?.trim() ? { customerName: raw.customerName.trim() } : {}),
        ...(raw.notes?.trim() ? { notes: raw.notes.trim() } : {}),
        items: items.slice(0, 30),
        sourceApp,
        windowTitle: 'Groq AI Organized',
      },
      confidence: 0.92,
      sightings: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      status: 'staged',
    });
  }

  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cross-Day Fuzzy OCR Typo Deduplication & Smart Coverage Coach (v2.0)
// ─────────────────────────────────────────────────────────────────────────────

/** Repair digit-adjacent Windows OCR lookalikes (`7Og` -> `70g`, `5OOg` -> `500g`) BEFORE token sorting. */
function repairOcrNumericLookalikes(raw: string): string {
  return raw
    .replace(/(\d)([oO]+)(?=\d|[a-zA-Z]|\b)/g, (_, d: string, os: string) => d + '0'.repeat(os.length))
    .replace(/\b([oO])(\d)/g, '0$2')
    .replace(/(\d)([iIlL])(?=\d|[a-zA-Z])/g, '$11');
}

/** Canonicalize common Windows OCR digit/letter confusions (`0/O`, `1/I/l`, `5/S`, `8/B`) for matching. */
function ocrCanonical(raw: string): string {
  return normalizeName(repairOcrNumericLookalikes(raw))
    .replace(/o/g, '0')
    .replace(/[il]/g, '1')
    .replace(/s/g, '5')
    .replace(/b/g, '8');
}

/** Extract explicit pack-size/numeric tokens (`400g`, `1kg`, `50cl`, `500mg`) so variants never cross-merge. */
function extractSizeSignature(raw: string): string {
  const canonical = repairOcrNumericLookalikes(raw).toLowerCase();
  const tokens = canonical.match(/\d+(?:\.\d+)?\s*(?:kg|g|mg|ml|cl|l|ltr|oz|pk|pcs?|ctn|mm|cm)?\b/g) || [];
  return tokens.map((t) => t.replace(/\s+/g, '')).sort().join('|');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/**
 * Find an existing candidate that represents the same real-world item/customer even when
 * Day 1 vs Day 2 OCR introduced a character typo (`Indomie 70g` vs `Indomie 7Og`) or
 * shared the same SKU/phone number under a shortened name.
 *
 * Strictly guards against merging distinct pack sizes (`Peak Milk 400g` vs `Peak Milk 900g`)
 * or items with wildly divergent prices (>25%).
 */
export function findFuzzyCandidateMatch<T extends ShadowCandidate>(
  existingById: Map<string, T>,
  incoming: ShadowCandidate,
): T | undefined {
  const exact = existingById.get(incoming.id);
  if (exact) return exact;

  if (incoming.kind === 'product') {
    const inc = incoming.payload as ShadowProductPayload;
    const incSku = inc.sku?.trim().toLowerCase() || '';
    const incCanon = ocrCanonical(inc.name);
    const incSize = extractSizeSignature(inc.name);

    for (const candidate of existingById.values()) {
      if (candidate.kind !== 'product') continue;
      const cur = candidate.payload as ShadowProductPayload;

      // 1. Exact non-empty SKU match
      if (incSku && cur.sku && cur.sku.trim().toLowerCase() === incSku) {
        return candidate;
      }

      // 2. Fuzzy OCR-canonical name match (strict pack-size & price-band guard)
      const curSize = extractSizeSignature(cur.name);
      if (incSize !== curSize) continue;

      const curCanon = ocrCanonical(cur.name);
      if (!incCanon || !curCanon) continue;
      if (incCanon === curCanon) return candidate;

      const maxLen = Math.max(incCanon.length, curCanon.length);
      if (maxLen < 6 || Math.abs(incCanon.length - curCanon.length) > 2) continue;
      const dist = levenshtein(incCanon, curCanon);
      const similarity = 1 - dist / maxLen;
      if (similarity >= 0.89) {
        // Price guard: if both carry prices, require within 25% so different tiers never collapse
        if (
          typeof inc.price === 'number' &&
          inc.price > 0 &&
          typeof cur.price === 'number' &&
          cur.price > 0
        ) {
          const ratio = Math.abs(inc.price - cur.price) / Math.max(inc.price, cur.price);
          if (ratio > 0.25) continue;
        }
        return candidate;
      }
    }
  } else if (incoming.kind === 'customer') {
    const inc = incoming.payload as ShadowCustomerPayload;
    const incPhone = inc.phone?.replace(/[^\d+]/g, '') || '';
    const incEmail = inc.email?.trim().toLowerCase() || '';
    const incName = normalizeName(inc.name);

    for (const candidate of existingById.values()) {
      if (candidate.kind !== 'customer') continue;
      const cur = candidate.payload as ShadowCustomerPayload;
      if (incPhone && cur.phone && cur.phone.replace(/[^\d+]/g, '') === incPhone) return candidate;
      if (incEmail && cur.email && cur.email.trim().toLowerCase() === incEmail) return candidate;
      if (incName && normalizeName(cur.name) === incName) return candidate;
    }
  }

  return undefined;
}

export interface ShadowCoverageReport {
  profile: LegacyAppProfile;
  productCount: number;
  productsWithPrice: number;
  productsWithCost: number;
  productsWithStock: number;
  productsWithCategory: number;
  productsWithExpiry: number;
  customerCount: number;
  customersWithDebt: number;
  customersWithCredit: number;
  saleCount: number;
  readinessScore: number;
  /** Tailored actionable coaching hints telling the merchant which screen to open next for 100% coverage. */
  tips: string[];
}

/**
 * Pure deterministic Migration Coverage Coach:
 * evaluates completeness across Products (Price, Cost, Stock, Categories, Expiry),
 * Customers (Debt vs Credit Advance), and Historical Sales, returning app-specific next steps.
 */
export function computeShadowCoverage(
  candidates: ShadowCandidate[],
  appMeta?: { processName?: string | null; appName?: string | null; windowTitle?: string | null },
): ShadowCoverageReport {
  const profile = detectLegacyAppProfile(
    appMeta?.processName,
    appMeta?.appName,
    appMeta?.windowTitle,
  );
  const staged = candidates.filter((c) => c.status === 'staged' || c.status === 'imported');
  const products = staged.filter((c) => c.kind === 'product');
  const customers = staged.filter((c) => c.kind === 'customer');
  const sales = staged.filter((c) => c.kind === 'sale');

  let productsWithPrice = 0;
  let productsWithCost = 0;
  let productsWithStock = 0;
  let productsWithCategory = 0;
  let productsWithExpiry = 0;

  for (const c of products) {
    const p = c.payload as ShadowProductPayload;
    if (typeof p.price === 'number' && p.price > 0) productsWithPrice++;
    if (typeof p.costPrice === 'number' && p.costPrice > 0) productsWithCost++;
    if (typeof p.stock === 'number') productsWithStock++;
    if (p.category && p.category.toLowerCase() !== 'uncategorized') productsWithCategory++;
    if (p.expiryDate) productsWithExpiry++;
  }

  let customersWithDebt = 0;
  let customersWithCredit = 0;
  for (const c of customers) {
    const cu = c.payload as ShadowCustomerPayload;
    if (typeof cu.balanceOwed === 'number' && cu.balanceOwed > 0) customersWithDebt++;
    if (typeof cu.creditAdvance === 'number' && cu.creditAdvance > 0) customersWithCredit++;
  }

  // Weighted migration readiness score (0..100)
  let score = 0;
  if (products.length > 0) {
    score += 30;
    score += Math.round((productsWithPrice / products.length) * 20);
    score += Math.round((productsWithStock / products.length) * 15);
    score += Math.round((productsWithCost / products.length) * 10);
    score += Math.round((productsWithCategory / products.length) * 10);
  }
  if (customers.length > 0) score += 8;
  if (sales.length > 0) score += 7;
  const readinessScore = Math.min(100, score);

  const tips: string[] = [];
  if (products.length === 0) {
    tips.push(`Products: ${profile.productScreenHint}.`);
  } else {
    const missingCostPct = Math.round(((products.length - productsWithCost) / products.length) * 100);
    if (missingCostPct >= 35) {
      tips.push(`${missingCostPct}% of products have no buying cost yet — ${profile.costScreenHint}.`);
    }
    const uncatCount = products.length - productsWithCategory;
    if (uncatCount > 0) {
      tips.push(`${uncatCount} product${uncatCount === 1 ? '' : 's'} still uncategorized — click "Smart Clean & Categorize (Groq AI)" below.`);
    }
  }
  if (customers.length === 0) {
    tips.push(`Customers & Debts: ${profile.customerScreenHint}.`);
  }
  if (sales.length === 0) {
    tips.push(`Sales History: ${profile.salesScreenHint}.`);
  }

  return {
    profile,
    productCount: products.length,
    productsWithPrice,
    productsWithCost,
    productsWithStock,
    productsWithCategory,
    productsWithExpiry,
    customerCount: customers.length,
    customersWithDebt,
    customersWithCredit,
    saleCount: sales.length,
    readinessScore,
    tips,
  };
}
