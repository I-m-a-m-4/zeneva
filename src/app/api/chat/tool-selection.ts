/**
 * Intent- and route-aware tool subset selector for Zen AI (`/api/chat`).
 *
 * Sending all 53 tool schemas on every turn adds ~4,500 fixed input tokens per
 * step — needlessly inflating OpenRouter input spend on multi-step tool loops
 * and risking Groq's 8K TPM cap when Groq acts as fallback.
 *
 * Design rules:
 * 1. Keep read-only turns lean (~10–22 tools) by gating write/proposal tools
 *    behind explicit action/mutation verbs on the current or recent prompt.
 * 2. Keep image-audit/search tools out of ordinary inventory/sales questions
 *    unless the user asks about photos/images or a full data health audit.
 * 3. Only let `pathname` pull in extra page-domain tools when the user refers
 *    to the current page ("this page", "here", "filter") or no topic matched,
 *    so visiting `/invoices` does not bloat a pure stock question.
 *
 * Keeping this pure lets `npm run test:zen-cost` verify `createZenTools` untouched
 * while `streamText` only serializes the active subset via `activeTools`.
 */

const CORE_TOOLS = [
  'getBusinessOverview',
  'getDailyReport',
  'getSalesMetrics',
  'queryProducts',
  'queryCustomer',
  'linkToPage',
  'explainHowTo',
  'reportUnanswered',
] as const;

const SALES_READ_TOOLS = [
  'getSalesTrend',
  'comparePeriods',
  'getTopSellingProducts',
  'getWorstSellingProducts',
  'getPeakHours',
  'forecastRevenue',
  'getGrowthRate',
  'getRecentTransactions',
  'getRefundSummary',
  'getUnpaidInvoices',
  'queryExpenses',
  'queryPurchases',
  'getMarginAnalysis',
] as const;

const INVENTORY_STOCK_TOOLS = [
  'findSimilarProducts',
  'getProductDetails',
  'getLowStockAlerts',
  'getInventoryValuation',
  'getDeadStock',
  'getExpiringProducts',
  'getCategoryBreakdown',
  'getStockCoverage',
  'getReorderSuggestions',
  'forecastStockout',
  'getDataHealthCheck',
  'getProductStockHistory',
  'getMarginAnalysis',
] as const;

const IMAGE_TOOLS = [
  'showProductImage',
  'findMissingProductImages',
  'searchWebForImages',
] as const;

const WEB_INTEL_TOOLS = [
  'lookupProductSpecs',
  'checkLiveMarketPrices',
  'scanNafdacSafetyAlerts',
  'findInStockAlternatives',
  'findWholesaleSuppliers',
] as const;

const CUSTOMER_READ_TOOLS = [
  'getTopCustomers',
  'getCustomerPurchaseHistory',
  'getAtRiskCustomers',
  'getUnpaidInvoices',
] as const;

const AUDIT_STAFF_TOOLS = [
  'getBranchPerformance',
  'getStaffPerformance',
  'getAuditTrail',
  'getRefundSummary',
  'runLossPreventionScan',
  'getBusinessRating',
] as const;

const PROPOSE_INVENTORY_TOOLS = [
  'findSimilarProducts',
  'getProductDetails',
  'proposeStockAdjustment',
  'proposeRestock',
  'proposePriceChange',
  'proposeCostPrices',
  'proposeCostEstimate',
  'proposeLowStockThreshold',
] as const;

const PROPOSE_SALE_TOOLS = [
  'findSimilarProducts',
  'getRecentTransactions',
  'proposeSale',
  'proposeRefund',
  'proposeRecordPayment',
  'proposeMarkInvoicePaid',
] as const;

const PROPOSE_FINANCE_TOOLS = [
  'getRecentTransactions',
  'getUnpaidInvoices',
  'proposeRefund',
  'proposeRecordPayment',
  'proposeMarkInvoicePaid',
  'proposeRecordExpense',
] as const;

const PROPOSE_CUSTOMER_TOOLS = [
  'proposeLoyaltyAdjustment',
] as const;

const UI_ACTION_TOOLS = ['setPageTimeRange', 'executePageAction'] as const;

const GENERAL_EXECUTIVE_TOOLS = [
  'getBusinessRating',
  'getLowStockAlerts',
  'getTopSellingProducts',
  'getRecentTransactions',
  'getUnpaidInvoices',
  'getTopCustomers',
  'queryExpenses',
  'findSimilarProducts',
] as const;

const WRITE_ACTION_RE =
  /\b(add|set|update|change|adjust|raise|increase|lower|decrease|drop|discount|mark\s?up|mark\b.{0,40}\bpaid|settle|clear\s+(?:debt|invoice|balance)|part[- ]?pay|partial\s+payment|installment|deposit|balance\s+payment|pay\s+\d|paid\s+\d|restock|re-?stock|top\s?up|ring\s?up|record\s+(?:an?\s+)?(?:sale|expense|refund|payment)|log\s+(?:an?\s+)?(?:sale|expense|refund|payment)|spent|paid\s+for|refund|return(?:ed)?|reimburse|credit\s*note|sell|sold\s+\d|propose|estimate\s+cost|fill\s+cost|cost\s+price|wholesale\s+price|award|deduct|give\s+\d*\s*points?|remove\s+\d*\s*points?|loyalty\s+points?|threshold|reorder\s+level|minimum\s+stock|new\s+price)\b/i;

export function selectActiveTools(
  promptText: string,
  recentUserText: string,
  pathname: string | undefined,
  availableNames: string[],
): string[] {
  const available = new Set(availableNames);
  const current = (promptText || '').toLowerCase();
  const combined = `${promptText} ${recentUserText}`.toLowerCase();
  const route = (pathname || '').toLowerCase();

  const chosen = new Set<string>(CORE_TOOLS);
  let matchedGroup = false;

  const add = (names: readonly string[]) => {
    matchedGroup = true;
    for (const n of names) chosen.add(n);
  };

  // 1. Sales, Profit, Refunds, Expenses, Invoices & Forecasting (read)
  const wantsSales =
    /\b(sale|sales|sold|refund|refunds|refunded|return|returns|returned|revenue|profit|loss|margin|expense|expenses|invoice|invoices|receipt|receipts|unpaid|owed|owing|credit|debt|today|yesterday|week|month|quarter|year|trend|compare|peak|hour|forecast|growth|report|purchase|purchases|supplier|taking|takings|cash|card|transfer|split\s*tender|split\s*payment\w*|backdat\w*|reprint\w*|terminal|chime\w*|best\s*sell|top\s*sell|worst\s*sell|slow\s*mov|earning|earnings|income|net|gross|p&l|wholesale)\b/.test(
      current,
    ) ||
    /\b(revenue|profit|refund|return|expense|invoice|unpaid|trend|forecast|sales|reprint|terminal|split\s*tender|wholesale)\b/.test(combined);

  if (wantsSales) {
    add(SALES_READ_TOOLS);
  }

  // 2. Inventory, Stock Levels, Valuation, Data Health (read)
  const wantsInventory =
    /\b(stock|stockout|inventory|product|products|item|items|sku|barcode|price|prices|grouped|group\s*pric\w*|uom|multi[- ]?unit\w*|pack\w*|carton\w*|dozen\w*|tier\w*|cost|costs|restock|reorder|low\s*stock|out\s*of\s*stock|expir|dead\s*stock|categor|shelf|count|threshold|markup|margin|missing|valu|worth|cover|coverage|history|wholesale|catalog|catalogue|health|serial\w*|imei\w*|archive\w*|deleted\s*product\w*|auto[- ]?fill|shadow)\b/.test(
      current,
    ) ||
    /\b(stock|inventory|product|restock|cost\s*price|low\s*stock|grouped|uom|wholesale|pack\s*pric|carton\s*pric)\b/.test(combined);

  if (wantsInventory) {
    add(INVENTORY_STOCK_TOOLS);
  }

  // 3. Product Photos / Images (only when images or missing-media audit are mentioned)
  if (/\b(photo|photos|image|images|picture|pictures|pic|pics|visual|thumbnail|gallery|search\s+web)\b/.test(combined)) {
    add(IMAGE_TOOLS);
  }

  // 3b. Live Web & Pharmacy Intelligence (market prices, NAFDAC recalls, drug specs, alternatives, suppliers)
  if (
    /\b(market\s*prices?|competitors?|underpric\w*|overpric\w*|benchmarks?|nafdac|recalls?|recalled|counterfeits?|falsified|fake\s*drugs?|safety\s*alerts?|banned\s*drugs?|alternatives?|generics?|substitutes?|equivalents?|active\s*ingredients?|suppliers?|distributors?|wholesalers?|auto[- ]?fill|product\s*specs?|drug\s*specs?|manufacturers?|dosages?)\b/.test(
      combined,
    )
  ) {
    add(WEB_INTEL_TOOLS);
    // Allow immediate price-update proposal chaining after a live market price check
    if (/\b(market\s*prices?|competitors?|underpric\w*|overpric\w*|benchmarks?)\b/.test(combined)) {
      chosen.add('proposePriceChange');
    }
  }

  // 4. Customers, Credit/Debt & Loyalty (read)
  if (
    /\b(customer|customers|client|clients|buyer|buyers|debt|owe|owes|owed|unpaid|invoice|invoices|loyal|loyalty|point|points|vip|regular|regulars|lapsed|at[- ]?risk|return\s*rate|phone|email|who\s+bought)\b/.test(
      current,
    ) ||
    /\b(customer|client|buyer|unpaid|owe|loyalty)\b/.test(combined)
  ) {
    add(CUSTOMER_READ_TOOLS);
  }

  // 5. Staff, Branches, Loss Prevention, Audit & Business Rating
  if (
    /\b(staff|cashier|cashiers|employee|employees|worker|branch|branches|store|location|audit|void|voids|steal|theft|fraud|shrink|suspicious|log|logs|performance|security|who\s+sold|rating|score|grade|health\s*score|how\s+am\s+i|how\s+is\s+my|how\s+are\s+we|doing)\b/.test(
      combined,
    )
  ) {
    add(AUDIT_STAFF_TOOLS);
  }

  // 6. Write / Proposal tools — gated strictly by action/mutation verbs!
  const wantsWrite = WRITE_ACTION_RE.test(current) || WRITE_ACTION_RE.test(combined);
  if (wantsWrite) {
    if (
      /\b(stock|unit|units|qty|quantity|carton|pack|box|bag|restock|price|cost|markup|margin|discount|threshold|minimum|reorder|inventory|product|item|sku)\b/.test(
        combined,
      )
    ) {
      add(PROPOSE_INVENTORY_TOOLS);
    }
    if (/\b(sell|sold|sale|ring\s?up|record\s+a?\s*sale|checkout|order|receipt|paid|cash|transfer|pos|wholesale|pack|carton)\b/.test(combined)) {
      add(PROPOSE_SALE_TOOLS);
    }
    if (/\b(refund|return|returned|reimburse|credit\s*note|expense|spent|fuel|rent|diesel|logistics|utilities|salary|salaries|invoice|balance|part[- ]?pay|partial|installment|deposit|owing|owes|debt|debtor|mark\s+(?:as\s+)?paid|settle|paid\s+for|payment)\b/.test(combined)) {
      add(PROPOSE_FINANCE_TOOLS);
    }
    if (/\b(loyalty|point|points|reward|customer|vip)\b/.test(combined)) {
      add(PROPOSE_CUSTOMER_TOOLS);
    }
    // If write intent was clear (e.g. "add 20 to indomie") without an explicit domain noun,
    // include inventory write proposals + fuzzy product lookup.
    if (
      !chosen.has('proposeStockAdjustment') &&
      !chosen.has('proposeSale') &&
      !chosen.has('proposeRefund') &&
      !chosen.has('proposeRecordExpense') &&
      !chosen.has('proposeRecordPayment') &&
      !chosen.has('proposeMarkInvoicePaid') &&
      !chosen.has('proposeLoyaltyAdjustment')
    ) {
      add(PROPOSE_INVENTORY_TOOLS);
    }
  }

  // 7. Page UI / Navigation / Filter controls
  const refersToCurrentPage =
    /\b(this\s+page|current\s+page|here|filter|range|switch|open|go\s+to|navigate|export|import|migrate|shadow|help|how\s+do\s+i|how\s+to|where\s+is|where\s+do|setting|settings|toggle|enable|turn\s+on)\b/.test(
      current,
    );
  if (refersToCurrentPage) {
    add(UI_ACTION_TOOLS);
  }

  // 8. Route-aware tie-breaker only when the prompt refers to the page or matched nothing
  if (refersToCurrentPage || !matchedGroup) {
    if (/\/(invoices|receipts|reports|sales|expenses|purchases|dashboard)/.test(route)) {
      add(SALES_READ_TOOLS);
    }
    if (/\/(inventory|product-items)/.test(route)) {
      add(INVENTORY_STOCK_TOOLS);
    }
    if (/\/(customers|invoices)/.test(route)) {
      add(CUSTOMER_READ_TOOLS);
    }
    if (/\/(audit-log|users|settings)/.test(route)) {
      add(AUDIT_STAFF_TOOLS);
    }
  }

  if (!matchedGroup) {
    add(GENERAL_EXECUTIVE_TOOLS);
  }

  return Array.from(chosen).filter((name) => available.has(name));
}
