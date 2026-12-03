/**
 * Pure utilities for Zeneva's Antigravity-style Agent Trace.
 *
 * Kept free of React / browser APIs so it can be unit-tested directly in Node
 * and shared seamlessly between `/ai-insights` and the floating `ZenAIWidget`.
 */

import { CURRENCY_SYMBOLS } from '@/lib/constants';

export type TraceStepStatus = 'running' | 'done' | 'error';
export type TraceCategory =
  | 'sales'
  | 'inventory'
  | 'customer'
  | 'audit'
  | 'proposal'
  | 'navigation'
  | 'analysis';

export interface TraceParam {
  key: string;
  value: string;
}

export interface AgentTraceStep {
  id: string;
  toolName: string;
  runningLabel: string;
  doneLabel: string;
  category: TraceCategory;
  status: TraceStepStatus;
  params: TraceParam[];
  summary?: string;
  error?: string;
  durationMs?: number;
}

export interface StepTimingRecord {
  startedAt: number;
  finishedAt?: number;
}

/** Human-readable action labels matching all 53 tools in `src/app/api/chat/tools.ts`. */
export const TRACE_TOOL_LABELS: Record<string, string> = {
  queryProducts: 'Scanning inventory',
  findMissingProductImages: 'Auditing missing product photos',
  findSimilarProducts: 'Matching product names',
  showProductImage: 'Fetching product photo',
  getProductDetails: 'Pulling product record',
  getLowStockAlerts: 'Checking shelf levels',
  getInventoryValuation: 'Valuing stock on hand',
  getDeadStock: 'Hunting dead stock',
  getExpiringProducts: 'Checking expiry dates',
  getCategoryBreakdown: 'Grouping by category',
  getStockCoverage: 'Projecting days of cover',
  getReorderSuggestions: 'Building reorder list',
  getMarginAnalysis: 'Analyzing profit margins',
  getDataHealthCheck: 'Auditing inventory data',
  getSalesMetrics: 'Totalling the takings',
  getDailyReport: 'Closing off day book',
  getBusinessRating: 'Rating business metrics',
  linkToPage: 'Finding the right page',
  explainHowTo: 'Writing out the steps',
  getSalesTrend: 'Plotting sales curve',
  comparePeriods: 'Comparing against last period',
  getTopSellingProducts: 'Ranking best sellers',
  getWorstSellingProducts: 'Finding slow movers',
  getPeakHours: 'Mapping trading hours',
  forecastRevenue: 'Projecting revenue trend',
  getGrowthRate: 'Measuring business growth',
  forecastStockout: 'Projecting stockouts',
  getRecentTransactions: 'Reading recent receipts',
  getUnpaidInvoices: 'Checking outstanding credit',
  queryCustomer: 'Looking up customer',
  getTopCustomers: 'Ranking your regulars',
  getCustomerPurchaseHistory: 'Reading purchase history',
  queryExpenses: 'Reviewing operating expenses',
  queryPurchases: 'Reviewing supplier purchases',
  getAtRiskCustomers: 'Spotting lapsed customers',
  getBranchPerformance: 'Comparing branches',
  getStaffPerformance: 'Totalling sales per staff',
  getAuditTrail: 'Reading audit trail',
  runLossPreventionScan: 'Sweeping for losses',
  getBusinessOverview: 'Taking a full store-take',
  proposeStockAdjustment: 'Drafting stock adjustment',
  proposeCostPrices: 'Matching cost prices',
  proposeCostEstimate: 'Calculating cost estimates',
  proposePriceChange: 'Drafting price update',
  proposeLoyaltyAdjustment: 'Drafting loyalty adjustment',
  proposeRestock: 'Drafting restock order',
  proposeLowStockThreshold: 'Drafting threshold change',
  proposeSale: 'Ringing up the sale',
  searchWebForImages: 'Searching web for images',
  lookupProductSpecs: 'Looking up product specs',
  checkLiveMarketPrices: 'Checking live market prices',
  scanNafdacSafetyAlerts: 'Scanning recall & safety alerts',
  findInStockAlternatives: 'Finding in-stock alternatives',
  findWholesaleSuppliers: 'Searching wholesale distributors',
  getProductStockHistory: 'Reading stock history',
  setPageTimeRange: 'Setting date filter',
  executePageAction: 'Executing page action',
  reportUnanswered: 'Logging unanswered query',
};

const PAST_TENSE_VERBS: Record<string, string> = {
  Scanning: 'Scanned',
  Auditing: 'Audited',
  Matching: 'Matched',
  Fetching: 'Fetched',
  Pulling: 'Pulled',
  Checking: 'Checked',
  Valuing: 'Valued',
  Hunting: 'Checked',
  Grouping: 'Grouped',
  Projecting: 'Projected',
  Building: 'Built',
  Analyzing: 'Analyzed',
  Totalling: 'Totalled',
  Closing: 'Compiled',
  Rating: 'Rated',
  Finding: 'Found',
  Writing: 'Wrote',
  Plotting: 'Plotted',
  Comparing: 'Compared',
  Ranking: 'Ranked',
  Mapping: 'Mapped',
  Measuring: 'Measured',
  Reading: 'Read',
  Looking: 'Looked',
  Reviewing: 'Reviewed',
  Spotting: 'Spotted',
  Sweeping: 'Swept',
  Taking: 'Completed',
  Drafting: 'Drafted',
  Calculating: 'Calculated',
  Ringing: 'Prepared',
  Searching: 'Searched',
  Setting: 'Applied',
  Executing: 'Executed',
  Logging: 'Logged',
};

/** Convert a present-participle action ("Checking shelf levels") to past tense ("Checked shelf levels"). */
export function toPastTenseLabel(runningLabel: string): string {
  const idx = runningLabel.indexOf(' ');
  if (idx === -1) return PAST_TENSE_VERBS[runningLabel] ?? runningLabel;
  const first = runningLabel.slice(0, idx);
  const rest = runningLabel.slice(idx);
  const past = PAST_TENSE_VERBS[first];
  return past ? `${past}${rest}` : runningLabel;
}

export function getTraceRunningLabel(toolName: string): string {
  if (TRACE_TOOL_LABELS[toolName]) return TRACE_TOOL_LABELS[toolName];
  // Humanize unknown camelCase tool names gracefully
  const spaced = toolName
    .replace(/^(get|query|find|run|propose)/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim();
  return spaced ? `Checking ${spaced.toLowerCase()}` : toolName;
}

export function classifyToolCategory(toolName: string): TraceCategory {
  if (toolName.startsWith('propose')) return 'proposal';
  if (/^(linkToPage|explainHowTo|setPageTimeRange|executePageAction|reportUnanswered)$/.test(toolName)) {
    return 'navigation';
  }
  if (/Customer|Loyalty|AtRisk/i.test(toolName)) return 'customer';
  if (/Staff|Branch|Audit|LossPrevention|BusinessRating|BusinessOverview|Nafdac/i.test(toolName)) {
    return 'audit';
  }
  if (/Sales|DailyReport|Revenue|Growth|Peak|ComparePeriods|Transactions|Invoice|Expense|Purchase|Margin|TopSelling|WorstSelling|MarketPrices/i.test(toolName)) {
    return 'sales';
  }
  if (/Product|Stock|Inventory|DeadStock|Expir|Category|Reorder|Image|DataHealth|Alternatives|Suppliers/i.test(toolName)) {
    return 'inventory';
  }
  return 'analysis';
}

const PERIOD_LABELS: Record<string, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last7days: 'Last 7 days',
  last30days: 'Last 30 days',
  last90days: 'Last 90 days',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  all: 'All time',
};

const HIDDEN_PARAM_KEYS = new Set([
  'id',
  'businessid',
  'userid',
  'productid',
  'customerid',
  'branchid',
  'proposalid',
  'token',
  'secret',
  'password',
  'apikey',
  'base64',
  'imageurl',
  'url',
  'dataurl',
]);

const PARAM_KEY_LABELS: Record<string, string> = {
  period: 'Period',
  periodA: 'From',
  periodB: 'Compare',
  search: 'Search',
  query: 'Query',
  name: 'Item',
  productName: 'Product',
  customerName: 'Customer',
  category: 'Category',
  days: 'Window',
  horizonDays: 'Horizon',
  limit: 'Limit',
  delta: 'Change',
  quantity: 'Qty',
  qty: 'Qty',
  newPrice: 'New price',
  costPrice: 'Cost',
  threshold: 'Threshold',
  status: 'Status',
  paymentMethod: 'Payment',
  date: 'Date',
  range: 'Range',
  topic: 'Topic',
  page: 'Page',
  sortBy: 'Sort',
  mode: 'Mode',
};

/**
 * Extract up to 4 clean, merchant-safe parameter pills from a tool input object.
 * Strictly strips internal IDs, credentials, URLs, and oversized payloads.
 */
export function sanitizeToolParams(input: unknown): TraceParam[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [];
  const entries = Object.entries(input as Record<string, unknown>);
  const params: TraceParam[] = [];

  for (const [rawKey, rawVal] of entries) {
    if (params.length >= 4) break;
    if (rawVal == null || rawVal === '') continue;

    const lowerKey = rawKey.toLowerCase();
    if (HIDDEN_PARAM_KEYS.has(lowerKey) || lowerKey.endsWith('id') || lowerKey.includes('secret') || lowerKey.includes('token')) {
      continue;
    }

    const label =
      PARAM_KEY_LABELS[rawKey] ??
      rawKey
        .replace(/([A-Z])/g, ' $1')
        .replace(/^./, (c) => c.toUpperCase())
        .trim();

    let formatted = '';
    if (typeof rawVal === 'string') {
      const trimmed = rawVal.trim();
      if (!trimmed || /^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:')) continue;
      if (PERIOD_LABELS[trimmed]) {
        formatted = PERIOD_LABELS[trimmed];
      } else {
        formatted = trimmed.length > 34 ? `${trimmed.slice(0, 33)}…` : trimmed;
      }
    } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      if (rawKey === 'delta' && rawVal > 0) formatted = `+${rawVal.toLocaleString()}`;
      else if (rawKey === 'days' || rawKey === 'horizonDays') formatted = `${rawVal}d`;
      else formatted = rawVal.toLocaleString();
    } else if (typeof rawVal === 'boolean') {
      if (!rawVal) continue; // skip noisy false flags
      formatted = 'Yes';
    } else if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue;
      formatted = `${rawVal.length} item${rawVal.length === 1 ? '' : 's'}`;
    } else {
      continue;
    }

    if (formatted) {
      params.push({ key: label, value: formatted });
    }
  }

  return params;
}

function fmtMoneyShort(value: number, currency?: string, fallbackSymbol = '₦'): string {
  const sym = (currency && CURRENCY_SYMBOLS[currency]) || fallbackSymbol;
  return `${sym}${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

/**
 * Turn any Zen AI tool output into a crisp 1-line finding suitable for an
 * Antigravity-style trace step. Never dumps raw JSON or leaks vendor names.
 */
export function summarizeToolOutput(
  toolName: string,
  output: unknown,
  currencySymbol = '₦',
): string | undefined {
  if (!output || typeof output !== 'object') return undefined;
  const o = output as Record<string, any>;

  if (typeof o.error === 'string' && o.error.trim()) {
    const clean = o.error.trim();
    return clean.length > 90 ? `${clean.slice(0, 89)}…` : clean;
  }

  const currency = typeof o.currency === 'string' ? o.currency : undefined;
  const type = typeof o.type === 'string' ? o.type : '';

  if (type === 'PROPOSAL') {
    const title = typeof o.title === 'string' ? o.title : 'Action proposal ready';
    const itemCount =
      Array.isArray(o.items) ? o.items.length
      : Array.isArray(o.changes) ? o.changes.length
      : Array.isArray(o.updates) ? o.updates.length
      : 0;
    return itemCount > 1 ? `${title} (${itemCount} items) — awaiting approval` : `${title} — awaiting approval`;
  }

  if (type === 'METRICS') {
    if (Array.isArray(o.tiles) && o.tiles.length > 0) {
      const topTiles = o.tiles.slice(0, 3).map((t: any) => {
        if (t.format === 'currency') return `${t.label} ${fmtMoneyShort(t.value, t.currency ?? currency, currencySymbol)}`;
        if (t.format === 'percent') return `${t.label} ${Number(t.value ?? 0)}%`;
        return `${t.label} ${t.value ?? '—'}`;
      });
      return topTiles.join(' · ');
    }
    if (typeof o.revenue === 'number') {
      const parts = [`Revenue ${fmtMoneyShort(o.revenue, currency, currencySymbol)}`];
      if (typeof o.netProfit === 'number') parts.push(`Net ${fmtMoneyShort(o.netProfit, currency, currencySymbol)}`);
      return parts.join(' · ');
    }
  }

  if (type === 'PRODUCT_LIST' || type === 'PRODUCT_TABLE') {
    const count = Array.isArray(o.products) ? o.products.length : 0;
    if (count === 0) return 'No matching products found';
    const extra = typeof o.totalCount === 'number' && o.totalCount > count ? ` of ${o.totalCount}` : '';
    return `${count}${extra} product${count === 1 ? '' : 's'} matched`;
  }

  if (type === 'PRODUCT_PICKER') {
    const count = Array.isArray(o.matches) ? o.matches.length : Array.isArray(o.products) ? o.products.length : 0;
    return count > 0 ? `${count} close matches found to confirm` : 'No close product matches';
  }

  if (type === 'TABLE') {
    const rows = Array.isArray(o.rows) ? o.rows.length : 0;
    if (rows === 0) return '0 records found';
    if (typeof o.totalAmount === 'number' || typeof o.totalOwed === 'number' || typeof o.total === 'number') {
      const amt = o.totalAmount ?? o.totalOwed ?? o.total;
      return `${rows} record${rows === 1 ? '' : 's'} · ${fmtMoneyShort(amt, currency, currencySymbol)}`;
    }
    if (typeof o.subtitle === 'string' && o.subtitle.trim()) {
      return `${rows} row${rows === 1 ? '' : 's'} · ${o.subtitle.trim().slice(0, 50)}`;
    }
    return `${rows} row${rows === 1 ? '' : 's'} retrieved`;
  }

  if (type === 'CHART') {
    const pts = Array.isArray(o.points) ? o.points.length : Array.isArray(o.data) ? o.data.length : 0;
    return pts > 0 ? `Plotted ${pts} data points` : 'Chart data ready';
  }

  if (type === 'BUSINESS_RATING' || typeof o.overallScore === 'number') {
    const score = o.overallScore ?? o.score;
    const grade = o.grade ? ` (${o.grade})` : '';
    return `Store rating ${score}/100${grade}`;
  }

  if (type === 'FORENSIC_REPORT' || Array.isArray(o.findings)) {
    const n = Array.isArray(o.findings) ? o.findings.length : 0;
    return n === 0 ? 'No anomalies flagged' : `${n} anomaly alert${n === 1 ? '' : 's'} flagged`;
  }

  if (type === 'LINK' || toolName === 'linkToPage') {
    return o.label || o.path ? `Link ready → ${o.label || o.path}` : 'Page link ready';
  }

  if (toolName === 'getDataHealthCheck' || typeof o.missingCostPrice === 'number') {
    const issues: string[] = [];
    if (o.missingCostPrice) issues.push(`${o.missingCostPrice} missing cost`);
    if (o.missingImages || o.missingImage) issues.push(`${o.missingImages ?? o.missingImage} missing photo`);
    if (o.missingSku) issues.push(`${o.missingSku} missing SKU`);
    if (o.negativeStock) issues.push(`${o.negativeStock} negative stock`);
    const total = typeof o.totalProducts === 'number' ? `${o.totalProducts} items audited` : '';
    if (issues.length > 0) return [total, ...issues].filter(Boolean).join(' · ');
    return total ? `${total} · All clean` : 'Catalogue health check complete';
  }

  if (toolName === 'getUnpaidInvoices' && (typeof o.count === 'number' || Array.isArray(o.invoices))) {
    const n = typeof o.count === 'number' ? o.count : o.invoices.length;
    if (n === 0) return 'No unpaid invoices';
    const amt = typeof o.totalOutstanding === 'number' ? o.totalOutstanding : o.total;
    return typeof amt === 'number'
      ? `${n} unpaid invoice${n === 1 ? '' : 's'} · ${fmtMoneyShort(amt, currency, currencySymbol)}`
      : `${n} unpaid invoice${n === 1 ? '' : 's'}`;
  }

  if (toolName === 'getLowStockAlerts') {
    const out = Array.isArray(o.outOfStock) ? o.outOfStock.length : Number(o.outOfStockCount ?? 0);
    const low = Array.isArray(o.lowStock) ? o.lowStock.length : Number(o.lowStockCount ?? 0);
    if (out === 0 && low === 0) return 'All stock levels healthy';
    const parts: string[] = [];
    if (out > 0) parts.push(`${out} out of stock`);
    if (low > 0) parts.push(`${low} low stock`);
    return parts.join(' · ');
  }

  if (toolName === 'queryExpenses' && typeof o.totalExpenses === 'number') {
    const n = Array.isArray(o.expenses) ? o.expenses.length : o.count;
    return `${fmtMoneyShort(o.totalExpenses, currency, currencySymbol)}${typeof n === 'number' ? ` across ${n} expense${n === 1 ? '' : 's'}` : ''}`;
  }

  if (Array.isArray(o.products)) {
    return `${o.products.length} product${o.products.length === 1 ? '' : 's'} checked`;
  }
  if (Array.isArray(o.customers)) {
    return `${o.customers.length} customer${o.customers.length === 1 ? '' : 's'} matched`;
  }
  if (Array.isArray(o.receipts)) {
    return `${o.receipts.length} receipt${o.receipts.length === 1 ? '' : 's'} checked`;
  }
  if (typeof o.summary === 'string' && o.summary.trim()) {
    const s = o.summary.trim();
    return s.length > 85 ? `${s.slice(0, 84)}…` : s;
  }
  if (typeof o.message === 'string' && o.message.trim()) {
    const m = o.message.trim();
    return m.length > 85 ? `${m.slice(0, 84)}…` : m;
  }

  return 'Done';
}

export function formatDurationMs(ms?: number): string | undefined {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return undefined;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

/** Detect an AI SDK v7 tool UI part without importing client-only modules. */
export function isTraceToolPart(part: any): boolean {
  if (!part || typeof part !== 'object') return false;
  if (part.type === 'dynamic-tool') return true;
  if (typeof part.type === 'string' && part.type.startsWith('tool-')) return true;
  return false;
}

export function extractToolNameFromPart(part: any): string {
  if (typeof part?.toolName === 'string' && part.toolName) return part.toolName;
  if (typeof part?.type === 'string' && part.type.startsWith('tool-')) {
    return part.type.slice(5);
  }
  return 'tool';
}

/**
 * Convert AI SDK v7 `message.parts` into ordered `AgentTraceStep[]` for display
 * inside `<AgentTrace />`.
 */
export function extractTraceSteps(
  parts: readonly any[] | undefined,
  timingMap?: ReadonlyMap<string, StepTimingRecord>,
  currencySymbol = '₦',
): AgentTraceStep[] {
  if (!Array.isArray(parts) || parts.length === 0) return [];
  const steps: AgentTraceStep[] = [];

  parts.forEach((part, idx) => {
    if (!isTraceToolPart(part)) return;
    const toolName = extractToolNameFromPart(part);
    const id = String(part.toolCallId || part.id || `${toolName}-${idx}`);
    const runningLabel = getTraceRunningLabel(toolName);
    const doneLabel = toPastTenseLabel(runningLabel);
    const state = String(part.state || '');

    const hasError =
      state === 'output-error' ||
      Boolean(part.errorText) ||
      Boolean(part.output && typeof part.output === 'object' && typeof part.output.error === 'string');

    let status: TraceStepStatus;
    if (hasError) {
      status = 'error';
    } else if (state === 'output-available' || part.output !== undefined) {
      status = 'done';
    } else {
      status = 'running';
    }

    const timing = timingMap?.get(id);
    const durationMs =
      timing && timing.finishedAt != null
        ? Math.max(0, timing.finishedAt - timing.startedAt)
        : undefined;

    const params = sanitizeToolParams(part.input ?? part.args);
    const error = hasError
      ? String(part.errorText || part.output?.error || 'Step could not complete')
      : undefined;
    const summary =
      status === 'done'
        ? summarizeToolOutput(toolName, part.output, currencySymbol)
        : undefined;

    steps.push({
      id,
      toolName,
      runningLabel,
      doneLabel,
      category: classifyToolCategory(toolName),
      status,
      params,
      summary,
      error,
      durationMs,
    });
  });

  return steps;
}

