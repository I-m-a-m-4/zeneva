/**
 * The Invoice & Historical Sales / Receipts Smart Importer engine.
 *
 * Pure, deterministic, and offline-ready — mirroring `customers.ts` and
 * `commit.ts`. Every source (Excel, CSV, pasted table, PDF invoice, photo of a
 * paper invoice or receipt book, or typed/pasted WhatsApp order text) converges
 * onto `RawTable` → `DraftSaleRecord[]` → `StagedSaleRow[]` → `SaleWriteBundle`.
 *
 * ## Key Migration Invariants
 *
 * 1. **Multi-row itemized exports collapse automatically.** QuickBooks, Zoho,
 *    Shopify, Square, and Loyverse frequently export one row per line item with
 *    the Invoice # or Receipt # repeated. Rows sharing the same non-empty
 *    `reference` merge into ONE multi-item Zeneva `Receipt` with accurate
 *    subtotal, tax, discount, and grand total.
 * 2. **Historical records NEVER corrupt current shelf stock.** By default
 *    (`deductStock: false`), migrated invoices and past sales write
 *    `stockDeducted: false` and `productUpdates: []` so importing 6 months of
 *    history never pushes today's live stock negative — and voiding them later
 *    never invents phantom stock.
 * 3. **Safe duplicate shield.** Exact `receiptNumber` hits auto-default to
 *    `skip`; same-day + same-total + same-customer hits surface as a question
 *    for the merchant to confirm.
 * 4. **All writes go through `addToQueue` (Law 1).** Never direct Firestore
 *    writes, so RBAC (`record_sales`), `activeBranchId`, offline resilience, and
 *    Desktop SQLite (`zeneva.db`) all work identically.
 */

import type { Customer, Product, Receipt } from '@/types';
import type { RawTable } from './types';
import { normalizeHeader } from './column-map';
import { parseDate, parseMoney, parseQuantity, tidyName } from './normalize';
import { buildProductIndex, matchDraft } from './match';
import { normalizeName, normalizePhone, realEmail } from '@/lib/customer-health';
import { safeToDate } from '@/lib/utils';

// ─────────────────────────────────────────────────────────────────────────────
// Mode & Fields
// ─────────────────────────────────────────────────────────────────────────────

export type SalesImportMode = 'invoice' | 'sale';

export const SALES_IMPORT_FIELDS = [
  'reference',
  'date',
  'customerName',
  'customerPhone',
  'customerEmail',
  'itemName',
  'quantity',
  'unitPrice',
  'lineTotal',
  'subtotal',
  'tax',
  'discount',
  'total',
  'paymentMethod',
  'status',
  'notes',
] as const;

export type SalesImportField = (typeof SALES_IMPORT_FIELDS)[number];

export const SALES_FIELD_LABELS: Record<SalesImportField, string> = {
  reference: 'Invoice / Receipt #',
  date: 'Date',
  customerName: 'Customer name',
  customerPhone: 'Customer phone',
  customerEmail: 'Customer email',
  itemName: 'Item / Description',
  quantity: 'Quantity',
  unitPrice: 'Unit price',
  lineTotal: 'Line amount',
  subtotal: 'Subtotal',
  tax: 'Tax / VAT',
  discount: 'Discount',
  total: 'Total amount',
  paymentMethod: 'Payment method',
  status: 'Status',
  notes: 'Notes / Memo',
};

/**
 * Header aliases across QuickBooks, Zoho Invoice, Wave, Square, Loyverse,
 * Shopify, WooCommerce, Sage, Tally, Bumpa, Paystack, and hand-made sheets.
 */
const SALES_HEADER_ALIASES: Record<SalesImportField, string[]> = {
  reference: [
    'invoicenumber', 'invoiceno', 'invoiceid', 'invoice', 'invno', 'invnumber', 'inv',
    'receiptnumber', 'receiptno', 'receiptid', 'receipt', 'recno', 'ordernumber',
    'orderno', 'orderid', 'order', 'transactionid', 'txn', 'txnid', 'ref', 'refno',
    'reference', 'referenceno', 'billno', 'billnumber', 'docno', 'documentno', 'number', 'no',
  ],
  date: [
    'date', 'invoicedate', 'saledate', 'orderdate', 'receiptdate', 'transactiondate',
    'txndate', 'createdat', 'created', 'issuedate', 'issued', 'timestamp', 'time',
    'day', 'billingdate', 'paiddate', 'dateissued', 'datetime',
  ],
  customerName: [
    'customer', 'customername', 'client', 'clientname', 'buyer', 'buyername',
    'accountname', 'billto', 'billedto', 'company', 'companyname', 'contact',
    'contactname', 'debtor', 'party', 'partyname', 'soldto', 'recipient', 'name',
  ],
  customerPhone: [
    'customerphone', 'clientphone', 'phone', 'phonenumber', 'mobile', 'tel',
    'telephone', 'whatsapp', 'gsm', 'contactphone',
  ],
  customerEmail: [
    'customeremail', 'clientemail', 'email', 'emailaddress', 'mail', 'contactemail',
  ],
  itemName: [
    'item', 'itemname', 'product', 'productname', 'description', 'itemdescription',
    'lineitem', 'particulars', 'goods', 'service', 'sku', 'producttitle', 'title',
    'lineitemname', 'article',
  ],
  quantity: [
    'qty', 'quantity', 'units', 'count', 'itemqty', 'lineqty', 'soldqty', 'qtysold',
    'pieces', 'pcs', 'numitems',
  ],
  unitPrice: [
    'unitprice', 'price', 'rate', 'unitrate', 'itemprice', 'sellingprice',
    'saleprice', 'each', 'costperunit', 'priceeach',
  ],
  lineTotal: [
    'lineamount', 'linetotal', 'extended', 'extendedprice', 'itemtotal', 'grossline',
    'producttotal',
  ],
  subtotal: [
    'subtotal', 'sub', 'netamount', 'net', 'netsales', 'amountbeforetax', 'pretax',
  ],
  tax: [
    'tax', 'vat', 'gst', 'salestax', 'totaltax', 'taxamount', 'vatamount',
  ],
  discount: [
    'discount', 'discounts', 'totaldiscount', 'discountamount', 'rebate', 'deduction',
  ],
  total: [
    'total', 'grandtotal', 'invoicetotal', 'invoiceamount', 'amount', 'totalamount',
    'totalsale', 'totalsales', 'nettotal', 'grosssales', 'gross', 'balance',
    'balancedue', 'amountdue', 'payable', 'totalpaid', 'paidamount', 'value', 'sum',
  ],
  paymentMethod: [
    'paymentmethod', 'payment', 'paymenttype', 'tender', 'tendertype', 'paymethod',
    'modeofpayment', 'paymentmode', 'channel', 'method', 'paidvia', 'via',
    'howpaid', 'paidby', 'paidwith', 'paychannel',
  ],
  status: [
    'status', 'paymentstatus', 'invoicestatus', 'state', 'paidstatus', 'paid',
    'paidyet', 'ispaid', 'settled', 'fulfillmentstatus',
  ],
  notes: [
    'notes', 'note', 'memo', 'remark', 'remarks', 'comment', 'comments', 'narration',
    'internalnotes', 'terms', 'cashiernote', 'cashiernotes', 'salenote', 'invoicenote',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// Column Mapping
// ─────────────────────────────────────────────────────────────────────────────

export type SalesMappingVia = 'exact' | 'alias' | 'fuzzy' | 'value' | 'ai' | 'manual';

export type SalesColumnMapping = {
  index: number;
  source: string;
  field: SalesImportField | null;
  confidence: number;
  via: SalesMappingVia;
};

export type SalesMappingResult = {
  columns: SalesColumnMapping[];
  uncertain: SalesColumnMapping[];
  needsAi: boolean;
};

export const SALES_AI_MAPPING_THRESHOLD = 0.7;

function scoreSalesHeader(header: string): {
  field: SalesImportField | null;
  confidence: number;
  via: 'exact' | 'alias' | 'fuzzy';
} {
  const key = normalizeHeader(header);
  if (!key) return { field: null, confidence: 0, via: 'fuzzy' };

  for (const field of SALES_IMPORT_FIELDS) {
    if (SALES_HEADER_ALIASES[field].includes(key)) {
      return { field, confidence: 1, via: key === field.toLowerCase() ? 'exact' : 'alias' };
    }
  }

  let best: { field: SalesImportField; alias: string } | null = null;
  for (const field of SALES_IMPORT_FIELDS) {
    for (const alias of SALES_HEADER_ALIASES[field]) {
      if (alias.length < 4) continue;
      // Avoid bare "paid" under `status` hijacking payment-method/amount headers like "howpaid" or "totalpaid".
      if (field === 'status' && alias === 'paid') continue;
      if (!key.includes(alias)) continue;
      if (!best || alias.length > best.alias.length) best = { field, alias };
    }
  }

  if (best) {
    const coverage = best.alias.length / key.length;
    return { field: best.field, confidence: 0.55 + coverage * 0.4, via: 'fuzzy' };
  }

  return { field: null, confidence: 0, via: 'fuzzy' };
}

function looksLikePaymentMethod(v: string): boolean {
  return /^(cash|card|pos|debit|credit|bank\s*transfer|transfer|wire|invoice|check|cheque|paystack|opay|moniepoint|palmpay|momo|mobile\s*money|split)$/i.test(
    v.trim(),
  );
}

function looksLikeStatus(v: string): boolean {
  return /^(paid|unpaid|pending|overdue|draft|open|partial|partially\s*paid|settled|sent|void|cancelled|completed|complete|due|owed)$/i.test(
    v.trim(),
  );
}

function looksLikeReference(v: string): boolean {
  const s = v.trim();
  if (/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(s)) return false;
  return /^(?:(?:inv|rec|ord|sale|bill|txn|ref|pos|till|qb|doc|so|po|#)[-_/\s]?[a-z0-9-]{2,}|[a-z]{2,5}[-_/#]\d{2,}[a-z0-9-]*)$/i.test(s);
}

function looksLikeDateValue(v: string): boolean {
  const s = v.trim();
  const hasMonth = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(s);
  const hasSepDate = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(s);
  if (!hasMonth && !hasSepDate) return false;
  const iso = parseDate(s);
  if (!iso) return false;
  const year = Number(iso.slice(0, 4));
  return year >= 1990 && year <= 2100;
}

function looksLikePhoneValue(v: string): boolean {
  const s = v.trim();
  if (!s || looksLikeDateValue(s)) return false;
  if (/[₦$£€¥₵₹]/.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  if (digits.length / s.replace(/\s/g, '').length < 0.7) return false;
  return /^\+/.test(s) || /^0\d/.test(digits) || digits.length >= 10;
}

function inferSalesFromValues(table: RawTable, columns: SalesColumnMapping[]): void {
  const taken = new Set(columns.map((c) => c.field).filter(Boolean) as SalesImportField[]);
  const open = () => columns.filter((c) => c.field === null);

  const assign = (col: SalesColumnMapping, field: SalesImportField, confidence: number) => {
    col.field = field;
    col.confidence = confidence;
    col.via = 'value';
    taken.add(field);
  };

  for (const col of open()) {
    const sample = table.rows
      .map((r) => String(r[col.index] ?? '').trim())
      .filter(Boolean)
      .slice(0, 30);
    if (sample.length < 1) continue;

    const share = (fn: (s: string) => boolean) => sample.filter(fn).length / sample.length;

    if (!taken.has('customerEmail') && share((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) >= 0.7) {
      assign(col, 'customerEmail', 0.9);
      continue;
    }
    if (!taken.has('reference') && share(looksLikeReference) >= 0.65) {
      assign(col, 'reference', 0.85);
      continue;
    }
    if (!taken.has('status') && share(looksLikeStatus) >= 0.7) {
      assign(col, 'status', 0.85);
      continue;
    }
    if (!taken.has('paymentMethod') && share(looksLikePaymentMethod) >= 0.7) {
      assign(col, 'paymentMethod', 0.85);
      continue;
    }
    if (!taken.has('date') && share(looksLikeDateValue) >= 0.7) {
      assign(col, 'date', 0.82);
      continue;
    }
    if (!taken.has('customerPhone') && share(looksLikePhoneValue) >= 0.7) {
      assign(col, 'customerPhone', 0.8);
      continue;
    }
  }

  // Remaining numeric column → total (largest mean) or quantity (small integers)
  const numericCols = open()
    .map((col) => {
      const sample = table.rows
        .map((r) => String(r[col.index] ?? '').trim())
        .filter(Boolean)
        .slice(0, 30);
      if (!sample.length) return null;
      // Never interpret phone numbers or dates as money totals.
      if (sample.filter((s) => looksLikePhoneValue(s) || looksLikeDateValue(s)).length / sample.length >= 0.5) {
        return null;
      }
      const parsed = sample.map(parseMoney).filter((v): v is number => v !== null);
      if (parsed.length / sample.length < 0.75) return null;
      const mean = parsed.reduce((a, b) => a + Math.abs(b), 0) / parsed.length;
      const intShare = parsed.filter((v) => Number.isInteger(v)).length / parsed.length;
      return { col, mean, intShare };
    })
    .filter((x): x is { col: SalesColumnMapping; mean: number; intShare: number } => Boolean(x))
    .sort((a, b) => b.mean - a.mean);

  if (!taken.has('total') && numericCols.length > 0) {
    assign(numericCols[0].col, 'total', 0.75);
  }
  if (!taken.has('quantity') && numericCols.length > 1) {
    const qtyCand = numericCols.slice(1).find((n) => n.intShare >= 0.9 && n.mean <= 500);
    if (qtyCand) assign(qtyCand.col, 'quantity', 0.72);
  }

  // Remaining text column → customerName (if unset) or itemName
  if (!taken.has('customerName')) {
    const textCand = open().find((col) => {
      const sample = table.rows.map((r) => String(r[col.index] ?? '').trim()).filter(Boolean).slice(0, 20);
      if (!sample.length) return false;
      const alpha = sample.filter((s) => /[a-z]/i.test(s) && parseMoney(s) === null).length / sample.length;
      return alpha >= 0.7;
    });
    if (textCand) assign(textCand, 'customerName', 0.65);
  }
}

export function mapSalesColumns(table: RawTable): SalesMappingResult {
  const width = Math.max(
    table.headers.length,
    ...table.rows.slice(0, 50).map((r) => r.length),
    0,
  );

  const columns: SalesColumnMapping[] = Array.from({ length: width }, (_, index) => {
    const header = table.hasHeaderRow ? String(table.headers[index] ?? '').trim() : '';
    const source = header || `Column ${index + 1}`;
    if (!table.hasHeaderRow || !header) {
      return { index, source, field: null, confidence: 0, via: 'fuzzy' as const };
    }
    const scored = scoreSalesHeader(header);
    return {
      index,
      source,
      field: scored.confidence >= SALES_AI_MAPPING_THRESHOLD ? scored.field : null,
      confidence: scored.confidence,
      via: scored.via,
    };
  });

  // Deduplicate: keep highest-confidence column per field.
  const claimed = new Map<SalesImportField, SalesColumnMapping>();
  for (const col of columns) {
    if (!col.field) continue;
    const held = claimed.get(col.field);
    if (!held) {
      claimed.set(col.field, col);
      continue;
    }
    const loser = col.confidence > held.confidence ? held : col;
    const winner = loser === held ? col : held;
    loser.field = null;
    loser.confidence = 0;
    claimed.set(winner.field!, winner);
  }

  inferSalesFromValues(table, columns);

  const mapped = new Set(columns.map((c) => c.field).filter(Boolean) as SalesImportField[]);
  const hasMoney = mapped.has('total') || mapped.has('lineTotal') || mapped.has('unitPrice') || mapped.has('subtotal');
  const uncertain = columns.filter(
    (c) => c.field === null && table.rows.some((row) => String(row[c.index] ?? '').trim().length > 0),
  );

  return {
    columns,
    uncertain,
    needsAi: !hasMoney || uncertain.length > 0,
  };
}

export function applySalesAiMapping(
  result: SalesMappingResult,
  suggestions: { index: number; field: SalesImportField | null }[],
): SalesMappingResult {
  const columns = result.columns.map((c) => ({ ...c }));
  const claimed = new Set(columns.map((c) => c.field).filter(Boolean) as SalesImportField[]);

  for (const s of suggestions) {
    const col = columns.find((c) => c.index === s.index);
    if (!col || col.field !== null) continue;
    if (!s.field || !SALES_IMPORT_FIELDS.includes(s.field)) continue;
    if (claimed.has(s.field)) continue;
    claimed.add(s.field);
    col.field = s.field;
    col.confidence = 0.85;
    col.via = 'ai';
  }

  const mapped = new Set(columns.map((c) => c.field).filter(Boolean) as SalesImportField[]);
  const hasMoney = mapped.has('total') || mapped.has('lineTotal') || mapped.has('unitPrice') || mapped.has('subtotal');
  return {
    columns,
    uncertain: columns.filter((c) => c.field === null),
    needsAi: !hasMoney,
  };
}

export function setSalesMapping(
  result: SalesMappingResult,
  index: number,
  field: SalesImportField | null,
): SalesMappingResult {
  const columns = result.columns.map((c) => {
    if (field !== null && c.field === field && c.index !== index) {
      return { ...c, field: null, confidence: 0, via: 'manual' as const };
    }
    if (c.index !== index) return c;
    return { ...c, field, confidence: field ? 1 : 0, via: 'manual' as const };
  });

  const mapped = new Set(columns.map((c) => c.field).filter(Boolean) as SalesImportField[]);
  const hasMoney = mapped.has('total') || mapped.has('lineTotal') || mapped.has('unitPrice') || mapped.has('subtotal');
  return {
    columns,
    uncertain: columns.filter((c) => c.field === null),
    needsAi: !hasMoney,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Normalization Helpers
// ─────────────────────────────────────────────────────────────────────────────

export type NormalizedPaymentMethod = 'Cash' | 'Card' | 'Bank Transfer' | 'Invoice';
export type NormalizedReceiptStatus = 'paid' | 'unpaid' | 'pending';

export function normalizePaymentMethod(
  raw: string | undefined,
  mode: SalesImportMode,
): NormalizedPaymentMethod {
  if (mode === 'invoice') return 'Invoice';
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'Cash';
  if (/invoice|credit|debt|bnpl|later|owed|receivable|account/.test(s)) return 'Invoice';
  if (/transfer|bank|wire|opay|moniepoint|palmpay|kuda|paystack|flutterwave|ussd|momo|mobile/.test(s)) {
    return 'Bank Transfer';
  }
  if (/card|pos|debit|visa|master|verve|atm|terminal|stripe|square/.test(s)) {
    return 'Card';
  }
  return 'Cash';
}

export function normalizeReceiptStatus(
  raw: string | undefined,
  mode: SalesImportMode,
): NormalizedReceiptStatus {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return mode === 'invoice' ? 'unpaid' : 'paid';
  if (/^(unpaid|overdue|due|open|owed|not\s*paid|false|no|0)$/i.test(s) || /unpaid|overdue|due/.test(s)) {
    return 'unpaid';
  }
  if (/partial|pending|draft|processing|sent|awaiting|part/.test(s)) {
    return 'pending';
  }
  if (/paid|settled|complete|completed|closed|success|cleared|true|yes|1/.test(s)) {
    return 'paid';
  }
  return mode === 'invoice' ? 'unpaid' : 'paid';
}

export function normalizeReference(ref: string | undefined): string {
  return String(ref ?? '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// ─────────────────────────────────────────────────────────────────────────────
// Draft Building (Including Automatic Multi-Row Line-Item Grouping)
// ─────────────────────────────────────────────────────────────────────────────

export type DraftSaleItem = {
  name: string;
  quantity: number;
  price: number;
  productId?: string;
  matchedProductName?: string;
  costPrice?: number;
};

export type SaleDraftIssue = {
  field?: SalesImportField;
  message: string;
  severity: 'warn' | 'error';
};

export type DraftSaleRecord = {
  key: string;
  reference?: string;
  /** `YYYY-MM-DD` parsed date (defaults to today if absent, flagged with a warning). */
  dateIso: string;
  dateWasMissing?: boolean;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  items: DraftSaleItem[];
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paymentMethod: NormalizedPaymentMethod;
  status: NormalizedReceiptStatus;
  notes?: string;
  issues: SaleDraftIssue[];
};

export function buildSalesDrafts(
  table: RawTable,
  mapping: SalesMappingResult,
  mode: SalesImportMode,
  todayIso: string = new Date().toISOString().slice(0, 10),
): { drafts: DraftSaleRecord[]; skippedRows: number } {
  const byField = new Map<SalesImportField, number>();
  for (const col of mapping.columns) {
    if (col.field && !byField.has(col.field)) byField.set(col.field, col.index);
  }

  const cell = (row: string[], field: SalesImportField): string | undefined => {
    const idx = byField.get(field);
    if (idx === undefined) return undefined;
    const v = row[idx];
    return v === undefined || v === null ? undefined : String(v).trim();
  };

  type RawRowParsed = {
    rowIndex: number;
    reference?: string;
    refKey: string;
    dateIso: string | null;
    customerName?: string;
    customerPhone?: string;
    customerEmail?: string;
    itemName?: string;
    quantity: number | null;
    unitPrice: number | null;
    lineTotal: number | null;
    subtotal: number | null;
    tax: number | null;
    discount: number | null;
    total: number | null;
    paymentMethodRaw?: string;
    statusRaw?: string;
    notes?: string;
  };

  const parsedRows: RawRowParsed[] = [];
  let skippedRows = 0;

  table.rows.forEach((row, rowIndex) => {
    const reference = cell(row, 'reference')?.replace(/^#+/, '').trim() || undefined;
    const customerName = cell(row, 'customerName')?.replace(/\s+/g, ' ').trim() || undefined;
    const itemName = cell(row, 'itemName')?.replace(/\s+/g, ' ').trim() || undefined;
    const total = parseMoney(cell(row, 'total'));
    const lineTotal = parseMoney(cell(row, 'lineTotal'));
    const unitPrice = parseMoney(cell(row, 'unitPrice'));
    const subtotal = parseMoney(cell(row, 'subtotal'));

    // Skip blank or total/summary footer rows (whether the label sits in the
    // reference column, customer column, or item column).
    const FOOTER_LABEL_RE =
      /^(total|grand\s*total|sub-?total|summary|report\s*total|overall\s*total|balance\s*carried\s*forward)$/i;
    const looksLikeFooter =
      (Boolean(reference) && FOOTER_LABEL_RE.test(reference!)) ||
      (!reference && FOOTER_LABEL_RE.test(customerName || itemName || ''));
    const hasAnyAmount =
      (total !== null && total !== 0) ||
      (lineTotal !== null && lineTotal !== 0) ||
      (unitPrice !== null && unitPrice !== 0) ||
      (subtotal !== null && subtotal !== 0);

    if (looksLikeFooter || (!hasAnyAmount && !reference && !itemName && !customerName)) {
      skippedRows++;
      return;
    }

    parsedRows.push({
      rowIndex,
      reference,
      refKey: normalizeReference(reference),
      dateIso: parseDate(cell(row, 'date')),
      customerName,
      customerPhone: cell(row, 'customerPhone') || undefined,
      customerEmail: cell(row, 'customerEmail') || undefined,
      itemName,
      quantity: parseQuantity(cell(row, 'quantity')),
      unitPrice,
      lineTotal,
      subtotal,
      tax: parseMoney(cell(row, 'tax')),
      discount: parseMoney(cell(row, 'discount')),
      total,
      paymentMethodRaw: cell(row, 'paymentMethod'),
      statusRaw: cell(row, 'status'),
      notes: cell(row, 'notes') || undefined,
    });
  });

  // Group rows that share the same non-empty Invoice/Receipt reference number.
  const groups: RawRowParsed[][] = [];
  const byRef = new Map<string, RawRowParsed[]>();

  for (const r of parsedRows) {
    if (r.refKey) {
      const existing = byRef.get(r.refKey);
      if (existing) {
        existing.push(r);
      } else {
        const bucket = [r];
        byRef.set(r.refKey, bucket);
        groups.push(bucket);
      }
    } else {
      groups.push([r]);
    }
  }

  const drafts: DraftSaleRecord[] = [];

  groups.forEach((group, groupIdx) => {
    const first = group[0];
    const issues: SaleDraftIssue[] = [];

    const reference = group.find((g) => g.reference)?.reference;
    const rawDate = group.find((g) => g.dateIso)?.dateIso;
    const dateIso = rawDate || todayIso;
    const dateWasMissing = !rawDate;
    if (dateWasMissing) {
      issues.push({
        field: 'date',
        message: 'No date found — defaulted to today. Edit if this is a past record.',
        severity: 'warn',
      });
    }

    const customerName = group.find((g) => g.customerName)?.customerName;
    const customerPhone = group.find((g) => g.customerPhone)?.customerPhone;
    const customerEmail = group.find((g) => g.customerEmail)?.customerEmail;
    const notes = group
      .map((g) => g.notes)
      .filter((n): n is string => Boolean(n))
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .join(' · ') || undefined;

    const paymentMethod = normalizePaymentMethod(
      group.find((g) => g.paymentMethodRaw)?.paymentMethodRaw,
      mode,
    );
    const status = normalizeReceiptStatus(group.find((g) => g.statusRaw)?.statusRaw, mode);

    const items: DraftSaleItem[] = [];
    for (const r of group) {
      if (!r.itemName && group.length === 1) continue;
      const qty = r.quantity && r.quantity > 0 ? r.quantity : 1;
      let price = 0;
      if (r.unitPrice !== null && r.unitPrice >= 0) {
        price = r.unitPrice;
      } else if (r.lineTotal !== null && r.lineTotal >= 0) {
        price = round2(r.lineTotal / qty);
      } else if (r.total !== null && r.total >= 0 && group.length === 1) {
        price = round2(r.total / qty);
      }
      items.push({
        name: tidyName(r.itemName || (mode === 'invoice' ? 'Invoice item' : 'Sale item')),
        quantity: qty,
        price: round2(price),
      });
    }

    const computedItemSum = round2(items.reduce((acc, it) => acc + it.quantity * it.price, 0));

    // When a CSV repeats the invoice grand total on every line row, all rows carry
    // the same `total`; when each row carries its own line amount in `total`, they sum.
    const rowTotals = group.map((g) => g.total).filter((t): t is number => t !== null && t >= 0);
    const distinctTotals = new Set(rowTotals.map((t) => round2(t)));
    let explicitTotal: number | null = null;
    if (rowTotals.length > 0) {
      if (group.length === 1 || distinctTotals.size === 1) {
        explicitTotal = rowTotals[0];
      } else if (computedItemSum > 0) {
        explicitTotal = computedItemSum;
      } else {
        explicitTotal = round2(rowTotals.reduce((a, b) => a + b, 0));
      }
    }

    const taxVals = group.map((g) => g.tax).filter((v): v is number => v !== null && v >= 0);
    const tax =
      taxVals.length === 0
        ? 0
        : new Set(taxVals).size === 1 && group.length > 1
          ? taxVals[0]
          : round2(taxVals.reduce((a, b) => a + b, 0));

    const discountVals = group
      .map((g) => g.discount)
      .filter((v): v is number => v !== null && v >= 0);
    const discount =
      discountVals.length === 0
        ? 0
        : new Set(discountVals).size === 1 && group.length > 1
          ? discountVals[0]
          : round2(discountVals.reduce((a, b) => a + b, 0));

    const explicitSubtotal = group.find((g) => g.subtotal !== null && g.subtotal >= 0)?.subtotal ?? null;

    let subtotal = computedItemSum > 0 ? computedItemSum : explicitSubtotal ?? 0;
    let total = explicitTotal !== null ? round2(explicitTotal) : round2(Math.max(0, subtotal + tax - discount));

    if (subtotal === 0 && total > 0) {
      subtotal = round2(Math.max(0, total - tax + discount));
    }
    if (total === 0 && subtotal > 0) {
      total = round2(Math.max(0, subtotal + tax - discount));
    }

    // Ensure every imported receipt/invoice has at least one visible line item so
    // ReceiptDetails, PDF export, and thermal print render cleanly.
    if (items.length === 0) {
      const label =
        mode === 'invoice'
          ? reference
            ? `Imported Invoice #${reference}`
            : 'Imported Invoice'
          : reference
            ? `Imported Sale #${reference}`
            : 'Imported Sale';
      items.push({
        name: label,
        quantity: 1,
        price: round2(subtotal || total),
      });
    }

    if (total <= 0) {
      issues.push({
        field: 'total',
        message: 'Total amount is 0 — check the amount column before importing.',
        severity: 'warn',
      });
    }
    if (mode === 'invoice' && !customerName) {
      issues.push({
        field: 'customerName',
        message: 'No customer name — will be saved as Walk-in Customer unless edited.',
        severity: 'warn',
      });
    }

    drafts.push({
      key: `s${groupIdx}-${first.rowIndex}`,
      reference,
      dateIso,
      dateWasMissing,
      customerName,
      customerPhone,
      customerEmail,
      items,
      subtotal: round2(subtotal),
      tax: round2(tax),
      discount: round2(discount),
      total: round2(total),
      paymentMethod,
      status,
      notes,
      issues,
    });
  });

  return { drafts, skippedRows };
}

/**
 * Convert structured AI-extracted invoice/sale records (from PDF, photo, or text)
 * straight into `DraftSaleRecord[]` so every source shares the exact same staging,
 * deduplication, linking, and commit pipeline.
 */
export type AiSaleDocumentRecord = {
  reference?: string;
  date?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  paymentMethod?: string;
  status?: string;
  subtotal?: string;
  tax?: string;
  discount?: string;
  total?: string;
  notes?: string;
  items?: {
    name: string;
    quantity?: string;
    unitPrice?: string;
    lineTotal?: string;
  }[];
};

export function aiSalesToDrafts(
  records: AiSaleDocumentRecord[],
  mode: SalesImportMode,
  todayIso: string = new Date().toISOString().slice(0, 10),
): DraftSaleRecord[] {
  return records
    .map((rec, idx): DraftSaleRecord | null => {
      const issues: SaleDraftIssue[] = [];
      const reference = rec.reference?.replace(/^#+/, '').trim() || undefined;
      const parsedDate = parseDate(rec.date);
      const dateIso = parsedDate || todayIso;
      if (!parsedDate) {
        issues.push({
          field: 'date',
          message: 'Date was not clear in the source — defaulted to today.',
          severity: 'warn',
        });
      }

      const items: DraftSaleItem[] = (rec.items ?? [])
        .filter((it) => it && String(it.name ?? '').trim().length > 0)
        .map((it) => {
          const qty = parseQuantity(it.quantity) || 1;
          const uPrice = parseMoney(it.unitPrice);
          const lTotal = parseMoney(it.lineTotal);
          const price =
            uPrice !== null && uPrice >= 0
              ? uPrice
              : lTotal !== null && lTotal >= 0
                ? round2(lTotal / qty)
                : 0;
          return {
            name: tidyName(String(it.name).trim()),
            quantity: qty,
            price: round2(price),
          };
        });

      const itemSum = round2(items.reduce((s, it) => s + it.quantity * it.price, 0));
      const parsedSubtotal = parseMoney(rec.subtotal);
      const parsedTax = Math.max(0, parseMoney(rec.tax) ?? 0);
      const parsedDiscount = Math.max(0, parseMoney(rec.discount) ?? 0);
      const parsedTotal = parseMoney(rec.total);

      let subtotal = itemSum > 0 ? itemSum : Math.max(0, parsedSubtotal ?? 0);
      let total =
        parsedTotal !== null && parsedTotal >= 0
          ? round2(parsedTotal)
          : round2(Math.max(0, subtotal + parsedTax - parsedDiscount));

      if (subtotal === 0 && total > 0) {
        subtotal = round2(Math.max(0, total - parsedTax + parsedDiscount));
      }

      if (items.length === 0 && total <= 0 && !rec.customerName && !reference) {
        return null;
      }

      if (items.length === 0) {
        items.push({
          name:
            mode === 'invoice'
              ? reference
                ? `Imported Invoice #${reference}`
                : 'Imported Invoice'
              : reference
                ? `Imported Sale #${reference}`
                : 'Imported Sale',
          quantity: 1,
          price: round2(subtotal || total),
        });
      }

      if (total <= 0) {
        issues.push({
          field: 'total',
          message: 'Total amount could not be read — please verify before importing.',
          severity: 'warn',
        });
      }

      return {
        key: `ai-${idx}`,
        reference,
        dateIso,
        dateWasMissing: !parsedDate,
        customerName: rec.customerName?.trim() || undefined,
        customerPhone: rec.customerPhone?.trim() || undefined,
        customerEmail: rec.customerEmail?.trim() || undefined,
        items,
        subtotal: round2(subtotal),
        tax: round2(parsedTax),
        discount: round2(parsedDiscount),
        total: round2(total),
        paymentMethod: normalizePaymentMethod(rec.paymentMethod, mode),
        status: normalizeReceiptStatus(rec.status, mode),
        notes: rec.notes?.trim() || undefined,
        issues,
      };
    })
    .filter((r): r is DraftSaleRecord => r !== null);
}

// ─────────────────────────────────────────────────────────────────────────────
// Staging: Deduplication + Customer Linking + Catalog Product Linking
// ─────────────────────────────────────────────────────────────────────────────

export type SaleDuplicateVerdict =
  | { kind: 'new' }
  | { kind: 'duplicate'; existingId: string; reason: 'reference'; explanation: string }
  | { kind: 'possible-duplicate'; existingId: string; reason: 'signature'; explanation: string };

export type SaleRowDecision = { action: 'import' } | { action: 'skip' };

export type StagedSaleRow = {
  draft: DraftSaleRecord;
  verdict: SaleDuplicateVerdict;
  decision: SaleRowDecision;
  decidedByUser: boolean;
  matchedCustomer?: { id: string; name: string; email: string; phone?: string };
  matchedProductCount: number;
};

export function stageSaleDrafts(
  drafts: DraftSaleRecord[],
  existingReceipts: Receipt[],
  existingCustomers: Customer[],
  existingProducts: Product[],
): StagedSaleRow[] {
  // 1. Existing receipt indexes for deduplication
  const byRef = new Map<string, Receipt>();
  const bySignature = new Map<string, Receipt>();
  for (const r of existingReceipts) {
    if (!r) continue;
    const refKey = normalizeReference(r.receiptNumber);
    if (refKey && !byRef.has(refKey)) byRef.set(refKey, r);

    const d = safeToDate(r.createdAt);
    const day = d.getTime() > 0 ? d.toISOString().slice(0, 10) : '';
    const custKey = normalizeName(r.customer?.name || r.customerName || '');
    const sig = `${day}|${round2(Number(r.total) || 0)}|${custKey}`;
    if (day && !bySignature.has(sig)) bySignature.set(sig, r);
  }

  // 2. Existing customer indexes for linking
  const custByPhone = new Map<string, Customer>();
  const custByEmail = new Map<string, Customer>();
  const custByName = new Map<string, Customer>();
  for (const c of existingCustomers) {
    const phone = normalizePhone(c.phone);
    if (phone && !custByPhone.has(phone)) custByPhone.set(phone, c);
    const email = realEmail(c)?.toLowerCase();
    if (email && !custByEmail.has(email)) custByEmail.set(email, c);
    const name = normalizeName(c.name);
    if (name && !custByName.has(name)) custByName.set(name, c);
  }

  // 3. Existing product index for COGS + catalog linking
  const productById = new Map(existingProducts.map((p) => [p.id, p]));
  const productIndex = existingProducts.length > 0 ? buildProductIndex(existingProducts) : null;

  const seenRefsInBatch = new Set<string>();

  return drafts.map((draft) => {
    // Link line items to catalog products (only certain matches — never guess!)
    let matchedProductCount = 0;
    const linkedItems: DraftSaleItem[] = draft.items.map((item, idx) => {
      if (!productIndex || !item.name) return item;
      const m = matchDraft(
        {
          key: `${draft.key}-i${idx}`,
          name: item.name,
          price: item.price,
          stock: item.quantity,
          raw: {},
          issues: [],
          source: 'spreadsheet',
        },
        productIndex,
      );
      if (m.kind === 'certain') {
        const p = productById.get(m.match.productId);
        matchedProductCount++;
        return {
          ...item,
          productId: m.match.productId,
          matchedProductName: m.match.productName,
          costPrice: typeof p?.costPrice === 'number' ? p.costPrice : undefined,
        };
      }
      return item;
    });

    const linkedDraft: DraftSaleRecord = { ...draft, items: linkedItems };

    // Link customer
    const phoneKey = normalizePhone(draft.customerPhone);
    const emailKey = realEmail({ email: draft.customerEmail || '' })?.toLowerCase();
    const nameKey = normalizeName(draft.customerName);
    const matchedCust =
      (phoneKey && custByPhone.get(phoneKey)) ||
      (emailKey && custByEmail.get(emailKey)) ||
      (nameKey && custByName.get(nameKey)) ||
      undefined;

    const matchedCustomer = matchedCust
      ? {
          id: matchedCust.id,
          name: matchedCust.name,
          email: matchedCust.email || '',
          phone: matchedCust.phone,
        }
      : undefined;

    // Duplicate check
    const refKey = normalizeReference(draft.reference);
    let verdict: SaleDuplicateVerdict = { kind: 'new' };
    let decision: SaleRowDecision = { action: 'import' };

    if (refKey && (byRef.has(refKey) || seenRefsInBatch.has(refKey))) {
      const existing = byRef.get(refKey);
      verdict = {
        kind: 'duplicate',
        existingId: existing?.id || '',
        reason: 'reference',
        explanation: existing
          ? `Already in Zeneva (#${existing.receiptNumber || existing.id.slice(0, 8)})`
          : 'Duplicate reference in this upload',
      };
      decision = { action: 'skip' };
    } else {
      if (refKey) seenRefsInBatch.add(refKey);
      const sig = `${draft.dateIso}|${round2(draft.total)}|${nameKey}`;
      const sigHit = bySignature.get(sig);
      if (sigHit && draft.total > 0) {
        verdict = {
          kind: 'possible-duplicate',
          existingId: sigHit.id,
          reason: 'signature',
          explanation: `Matches an existing record on ${draft.dateIso} for the same amount`,
        };
        decision = { action: 'import' };
      }
    }

    return {
      draft: linkedDraft,
      verdict,
      decision,
      decidedByUser: false,
      matchedCustomer,
      matchedProductCount,
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Commit Planning & Queue Write Builder (Law 1: Strictly via `addToQueue`)
// ─────────────────────────────────────────────────────────────────────────────

export type SalesCommitPlan = {
  toImport: StagedSaleRow[];
  skipped: StagedSaleRow[];
  totalAmount: number;
  newCustomerNames: string[];
};

export function planSalesCommit(
  rows: StagedSaleRow[],
  createMissingCustomers: boolean,
): SalesCommitPlan {
  const toImport = rows.filter((r) => r.decision.action === 'import');
  const skipped = rows.filter((r) => r.decision.action === 'skip');
  const totalAmount = round2(toImport.reduce((acc, r) => acc + r.draft.total, 0));

  const newNames = new Map<string, string>();
  if (createMissingCustomers) {
    for (const row of toImport) {
      if (row.matchedCustomer) continue;
      const clean = row.draft.customerName?.trim();
      if (!clean || /^walk[-\s]?in/i.test(clean)) continue;
      const key = normalizeName(clean);
      if (key && !newNames.has(key)) newNames.set(key, clean);
    }
  }

  return {
    toImport,
    skipped,
    totalAmount,
    newCustomerNames: [...newNames.values()],
  };
}

export type SaleWrite =
  | { type: 'add-customer'; payload: Record<string, any>; description: string }
  | { type: 'complete-sale'; payload: Record<string, any>; description: string };

export type SaleWriteBundle = {
  writes: SaleWrite[];
  importedCount: number;
  createdCustomersCount: number;
  skippedCount: number;
};

export interface BuildSaleWritesOptions {
  businessId: string;
  actorName: string;
  /** Default `false` for historical migrations so current shelf stock is NEVER pushed negative. */
  deductStock: boolean;
  /** Create customer records for unmatched named clients so debt & history stay linked. */
  createMissingCustomers: boolean;
  /** Default `false` during migrations so customer `totalSpent` isn't double-counted. */
  updateCustomerTotals: boolean;
  newId: () => string;
}

export function buildSaleWrites(
  plan: SalesCommitPlan,
  existingProducts: Product[],
  opts: BuildSaleWritesOptions,
): SaleWriteBundle {
  const writes: SaleWrite[] = [];
  const productById = new Map(existingProducts.map((p) => [p.id, p]));

  // Track newly created customers in this batch so multiple invoices for the same
  // client all link to the same customer ID.
  const createdCustomers = new Map<string, { id: string; name: string; email: string; phone: string }>();

  for (const row of plan.toImport) {
    const d = row.draft;
    let customerRef: { id: string; name: string; email: string } | null = row.matchedCustomer
      ? {
          id: row.matchedCustomer.id,
          name: row.matchedCustomer.name,
          email: row.matchedCustomer.email || '',
        }
      : null;

    if (!customerRef && opts.createMissingCustomers && d.customerName && !/^walk[-\s]?in/i.test(d.customerName)) {
      const key = normalizeName(d.customerName);
      let created = createdCustomers.get(key);
      if (!created && key) {
        const custId = opts.newId();
        const email = realEmail({ email: d.customerEmail || '' }) || '';
        const phone = d.customerPhone || '';
        created = { id: custId, name: d.customerName, email, phone };
        createdCustomers.set(key, created);
        writes.push({
          type: 'add-customer',
          payload: {
            id: custId,
            businessId: opts.businessId,
            name: d.customerName,
            lowercaseName: d.customerName.toLowerCase(),
            phone,
            email,
            lowercaseEmail: email.toLowerCase(),
            code: '',
            totalSpent: 0,
            loyaltyPoints: 0,
          },
          description: `Import customer ${d.customerName}`,
        });
      }
      if (created) {
        customerRef = { id: created.id, name: created.name, email: created.email };
      }
    }

    const receiptId = opts.newId();
    const items = d.items.map((it) => ({
      productId: it.productId || '',
      name: it.name,
      quantity: it.quantity,
      price: it.price,
      ...(typeof it.costPrice === 'number' ? { costPrice: it.costPrice } : {}),
    }));

    const totalCost = round2(
      items.reduce((sum, it) => sum + (typeof it.costPrice === 'number' ? it.costPrice * it.quantity : 0), 0),
    );
    const hasCost = items.some((it) => typeof it.costPrice === 'number');
    const profit = hasCost ? round2(d.total - totalCost) : undefined;

    // Preserve historical date at midday UTC so timezone offsets (e.g. UTC+1 Lagos)
    // never shift the date backwards by one day.
    const createdAtIso = `${d.dateIso}T12:00:00.000Z`;

    const receiptData: Record<string, any> = {
      id: receiptId,
      businessId: opts.businessId,
      receiptNumber: d.reference || (d.paymentMethod === 'Invoice' ? `INV-${receiptId.slice(0, 8).toUpperCase()}` : `REC-${receiptId.slice(0, 8).toUpperCase()}`),
      items,
      customer: customerRef || (d.customerName ? { id: '', name: d.customerName, email: d.customerEmail || '' } : null),
      customerId: customerRef?.id || '',
      customerName: customerRef?.name || d.customerName || 'Walk-in Customer',
      customerPhone: d.customerPhone || row.matchedCustomer?.phone || '',
      subtotal: d.subtotal,
      tax: d.tax,
      discount: d.discount,
      total: d.total,
      ...(hasCost ? { totalCost, profit } : {}),
      paymentMethod: d.paymentMethod,
      status: d.status,
      createdAt: createdAtIso,
      isBackdated: true,
      isImported: true,
      stockDeducted: opts.deductStock,
      createdBy: opts.actorName,
      ...(d.notes ? { notes: d.notes } : {}),
    };

    const productUpdates = opts.deductStock
      ? items
          .filter((it) => Boolean(it.productId))
          .map((it) => {
            const p = productById.get(it.productId);
            return {
              id: it.productId,
              quantitySold: it.quantity,
              newStock: (Number(p?.stock) || 0) - it.quantity,
            };
          })
      : [];

    const customerUpdate =
      opts.updateCustomerTotals && customerRef?.id
        ? { id: customerRef.id, totalSpent: d.total }
        : null;

    const label = d.paymentMethod === 'Invoice' ? 'invoice' : 'sale';
    writes.push({
      type: 'complete-sale',
      payload: {
        receiptData,
        productUpdates,
        customerUpdate,
        selectedCustomer: opts.updateCustomerTotals ? customerRef : null,
        secureTotal: d.total,
        pointsEarned: 0,
      },
      description: `Import ${label} ${receiptData.receiptNumber}`,
    });
  }

  return {
    writes,
    importedCount: plan.toImport.length,
    createdCustomersCount: createdCustomers.size,
    skippedCount: plan.skipped.length,
  };
}

