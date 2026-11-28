/**
 * Verification harness for Invoice & Historical Sales Smart Import,
 * OpenRouter + Groq hybrid provider routing, and Zen AI active tool pruning.
 *
 * Run via: `npx tsx scripts/check-sales-import.ts`
 */

import {
  mapSalesColumns,
  buildSalesDrafts,
  aiSalesToDrafts,
  stageSaleDrafts,
  planSalesCommit,
  buildSaleWrites,
} from '../src/lib/import/sales';
import { selectActiveTools } from '../src/app/api/chat/tool-selection';
import {
  getChatModelCandidates,
  getFastJsonCandidates,
  getOpenRouterVisionChain,
  extractJsonFromText,
} from '../src/ai/provider';
import { ZEN_TOOL_NAMES } from '../src/components/ai-insights/zen-status';
import type { Customer, Product, Receipt } from '../src/types';

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed++;
  } else {
    failures.push(`${name}${detail === undefined ? '' : ` — got ${JSON.stringify(detail)}`}`);
  }
}

// ── 1. Multi-row itemized QuickBooks / Zoho invoice CSV grouping ─────────────
{
  const table = {
    label: 'quickbooks-invoices.csv',
    hasHeaderRow: true,
    headers: ['Invoice No', 'Invoice Date', 'Bill To', 'Phone', 'Item Description', 'Qty', 'Unit Rate', 'Tax', 'Status'],
    rows: [
      ['INV-1001', '2026-08-10', 'Musa Traders', '08031234567', 'Indomie Chicken Carton', '2', '₦12,000', '0', 'Unpaid'],
      ['INV-1001', '2026-08-10', 'Musa Traders', '08031234567', 'Peak Milk 400g', '5', '₦4,500', '0', 'Unpaid'],
      ['INV-1002', '15/08/2026', 'Ada Ventures', '', 'Coca-Cola 50cl', '10', '500', '375', 'Paid'],
      ['', '', 'Grand Total', '', '', '', '', '', ''],
    ],
  };

  const mapped = mapSalesColumns(table);
  const byField = new Map(mapped.columns.filter((c) => c.field).map((c) => [c.field!, c.index]));
  check('1a: maps reference', byField.get('reference') === 0, byField);
  check('1b: maps date', byField.get('date') === 1);
  check('1c: maps customerName', byField.get('customerName') === 2);
  check('1d: maps itemName', byField.get('itemName') === 4);
  check('1e: maps unitPrice', byField.get('unitPrice') === 6);
  check('1f: maps status', byField.get('status') === 8);

  const { drafts, skippedRows } = buildSalesDrafts(table, mapped, 'invoice', '2026-11-24');
  check('1g: drops Grand Total footer row', skippedRows === 1, skippedRows);
  check('1h: groups INV-1001 into 1 invoice + INV-1002 = 2 total', drafts.length === 2, drafts.length);

  const inv1 = drafts[0];
  check('1i: INV-1001 has 2 line items', inv1.items.length === 2, inv1.items);
  check('1j: INV-1001 total = 2*12000 + 5*4500 = 46500', inv1.total === 46500, inv1.total);
  check('1k: INV-1001 forced paymentMethod=Invoice & status=unpaid', inv1.paymentMethod === 'Invoice' && inv1.status === 'unpaid');

  const inv2 = drafts[1];
  check('1l: INV-1002 parses DD/MM/YYYY date', inv2.dateIso === '2026-08-15', inv2.dateIso);
  check('1m: INV-1002 total includes tax (5000 + 375 = 5375)', inv2.total === 5375, inv2.total);
  check('1n: INV-1002 status=paid', inv2.status === 'paid', inv2.status);
}

// ── 2. Historical Sales summary CSV (1 row per sale, no items column) ────────
{
  const table = {
    label: 'loyverse-sales.csv',
    hasHeaderRow: true,
    headers: ['Receipt Number', 'Date', 'Customer', 'Payment Type', 'Net Sales', 'Status'],
    rows: [
      ['REC-501', '2026-09-01', 'Walk-in', 'Transfer', '₦15,500', 'Completed'],
      ['REC-502', '2026-09-02', 'Chidi Okafor', 'POS Card', '8,000', 'Completed'],
    ],
  };

  const mapped = mapSalesColumns(table);
  const { drafts } = buildSalesDrafts(table, mapped, 'sale', '2026-11-24');
  check('2a: summary CSV creates 2 sales', drafts.length === 2);
  check('2b: normalizes Transfer → Bank Transfer', drafts[0].paymentMethod === 'Bank Transfer', drafts[0].paymentMethod);
  check('2c: normalizes POS Card → Card', drafts[1].paymentMethod === 'Card', drafts[1].paymentMethod);
  check('2d: summary row creates fallback visible line item', drafts[0].items.length === 1 && drafts[0].items[0].price === 15500, drafts[0].items);
}

// ── 3. Deduplication, Customer/Product Linking & Safe Stock Protection ───────
{
  const existingProducts: Product[] = [
    { id: 'p-milk', businessId: 'b1', name: 'Peak Milk 400g', sku: 'PM400', category: 'Dairy', price: 4500, costPrice: 3600, stock: 25 },
  ];
  const existingCustomers: Customer[] = [
    { id: 'c-musa', businessId: 'b1', name: 'Musa Traders', email: 'musa@example.com', phone: '+2348031234567' },
  ];
  const existingReceipts: Receipt[] = [
    {
      id: 'r-old',
      businessId: 'b1',
      receiptNumber: 'INV-1001',
      items: [{ productId: 'p-milk', name: 'Peak Milk 400g', quantity: 2, price: 4500 }],
      subtotal: 9000,
      tax: 0,
      discount: 0,
      total: 9000,
      paymentMethod: 'Invoice',
      status: 'unpaid',
      createdAt: '2026-08-10T12:00:00.000Z',
    },
  ];

  const aiDrafts = aiSalesToDrafts(
    [
      {
        reference: 'INV-1001',
        date: '2026-08-10',
        customerName: 'Musa Traders',
        total: '9,000',
        status: 'unpaid',
      },
      {
        reference: 'INV-2002',
        date: '2026-09-14',
        customerName: 'Musa Traders',
        customerPhone: '0803 123 4567',
        status: 'unpaid',
        items: [
          { name: 'Peak Milk 400g', quantity: '3', unitPrice: '4,500' },
          { name: 'Legacy Discontinued Item', quantity: '1', unitPrice: '2,000' },
        ],
      },
      {
        reference: 'INV-2003',
        date: '2026-09-15',
        customerName: 'New Wholesale Client',
        customerPhone: '08090001111',
        total: '50,000',
        status: 'unpaid',
      },
    ],
    'invoice',
    '2026-11-24',
  );

  const staged = stageSaleDrafts(aiDrafts, existingReceipts, existingCustomers, existingProducts);
  check('3a: INV-1001 flagged as duplicate & auto-skipped', staged[0].verdict.kind === 'duplicate' && staged[0].decision.action === 'skip', staged[0].verdict);
  check('3b: INV-2002 linked to existing customer by phone', staged[1].matchedCustomer?.id === 'c-musa', staged[1].matchedCustomer);
  check('3c: INV-2002 linked Peak Milk to catalog product & costPrice', staged[1].draft.items[0].productId === 'p-milk' && staged[1].draft.items[0].costPrice === 3600, staged[1].draft.items[0]);
  check('3d: INV-2002 leaves discontinued item unlinked (empty productId)', !staged[1].draft.items[1].productId);

  const plan = planSalesCommit(staged, true);
  check('3e: plan imports 2 invoices and creates 1 missing customer', plan.toImport.length === 2 && plan.newCustomerNames.length === 1, plan);

  let idSeq = 0;
  const bundleSafe = buildSaleWrites(plan, existingProducts, {
    businessId: 'b1',
    actorName: 'Admin',
    deductStock: false,
    createMissingCustomers: true,
    updateCustomerTotals: false,
    newId: () => `gen-${++idSeq}`,
  });

  const saleWrites = bundleSafe.writes.filter((w) => w.type === 'complete-sale');
  const custWrites = bundleSafe.writes.filter((w) => w.type === 'add-customer');
  check('3f: emits 1 add-customer + 2 complete-sale writes', custWrites.length === 1 && saleWrites.length === 2);
  check('3g: never fabricates placeholder email on new customer', custWrites[0].payload.email === '');
  check('3h: historical migration sets stockDeducted=false & productUpdates=[]', saleWrites.every((w) => w.payload.receiptData.stockDeducted === false && w.payload.productUpdates.length === 0));
  check('3i: historical migration preserves backdated date & isImported=true', saleWrites[0].payload.receiptData.isBackdated === true && saleWrites[0].payload.receiptData.isImported === true && saleWrites[0].payload.receiptData.createdAt === '2026-09-14T12:00:00.000Z');
  check('3j: calculates profit from linked catalog costPrice', saleWrites[0].payload.receiptData.totalCost === 10800 && saleWrites[0].payload.receiptData.profit === 4700, saleWrites[0].payload.receiptData);

  const bundleLive = buildSaleWrites(plan, existingProducts, {
    businessId: 'b1',
    actorName: 'Admin',
    deductStock: true,
    createMissingCustomers: false,
    updateCustomerTotals: true,
    newId: () => `live-${++idSeq}`,
  });
  const liveSale = bundleLive.writes.find((w) => w.type === 'complete-sale')!;
  check('3k: live mode deducts stock for matched items only', liveSale.payload.receiptData.stockDeducted === true && liveSale.payload.productUpdates.length === 1 && liveSale.payload.productUpdates[0].quantitySold === 3);
}

// ── 4. Active Tool Pruning for Zen AI Context Efficiency ─────────────────────
{
  const salesTools = selectActiveTools('How much revenue and unpaid invoices did I have today?', '', '/invoices', ZEN_TOOL_NAMES);
  const invTools = selectActiveTools('Which products are low on stock and need restock?', '', '/inventory', ZEN_TOOL_NAMES);
  const hiTools = selectActiveTools('hello', '', '/dashboard', ZEN_TOOL_NAMES);

  check('4a: sales query includes getUnpaidInvoices & getDailyReport', salesTools.includes('getUnpaidInvoices') && salesTools.includes('getDailyReport'));
  check('4b: sales query prunes at least 40% of tools', salesTools.length <= Math.floor(ZEN_TOOL_NAMES.length * 0.6), { active: salesTools.length, total: ZEN_TOOL_NAMES.length });
  check('4c: inventory query includes getLowStockAlerts & proposeRestock', invTools.includes('getLowStockAlerts') && invTools.includes('proposeRestock'));
  check('4d: conversational greeting stays compact', hiTools.length < ZEN_TOOL_NAMES.length);
  check('4e: respects ratingEnabled=false exclusion', !selectActiveTools('what is my business rating', '', '/reports', ZEN_TOOL_NAMES.filter((n) => n !== 'getBusinessRating')).includes('getBusinessRating'));
}

// ── 5. Hybrid OpenRouter + Groq Provider Routing & JSON Extraction ───────────
{
  const prevOR = process.env.OPENROUTER_API_KEY;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevFree = process.env.OPENROUTER_FREE_FIRST;

  process.env.OPENROUTER_API_KEY = 'test-or-key';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.OPENROUTER_FREE_FIRST = 'false';

  const chatCands = getChatModelCandidates();
  const fastCands = getFastJsonCandidates();
  const visionChain = getOpenRouterVisionChain();

  check('5a: chat puts OpenRouter first (zero TPM cap) with Groq fallback', chatCands[0]?.provider === 'openrouter' && chatCands.some((c) => c.provider === 'groq'), chatCands.map((c) => `${c.provider}/${c.modelId}`));
  check('5b: fast-json puts Groq first (free 1000 RPD speed) with OpenRouter fallback', fastCands[0]?.provider === 'groq' && fastCands.some((c) => c.provider === 'openrouter'), fastCands.map((c) => `${c.provider}/${c.modelId}`));
  check('5c: vision chain starts with cheap flash-lite and includes :free fallbacks (no gpt-4o)', visionChain[0]?.modelId === 'google/gemini-2.5-flash-lite' && visionChain.some((v) => v.isFree) && !visionChain.some((v) => v.modelId === 'openai/gpt-4o'), visionChain);

  process.env.OPENROUTER_FREE_FIRST = 'true';
  const freeVisionChain = getOpenRouterVisionChain();
  check('5d: OPENROUTER_FREE_FIRST puts :free models first', freeVisionChain[0]?.isFree === true, freeVisionChain);

  // Restore env
  if (prevOR === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = prevOR;
  if (prevGroq === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prevGroq;
  if (prevFree === undefined) delete process.env.OPENROUTER_FREE_FIRST; else process.env.OPENROUTER_FREE_FIRST = prevFree;

  const parsedFenced = extractJsonFromText('Here is the result:\n```json\n{"records":[{"reference":"INV-9"}]}\n```');
  check('5e: extractJsonFromText strips prose and markdown fences', parsedFenced.records?.[0]?.reference === 'INV-9', parsedFenced);
}

console.log(`\nSales Import & AI Hybrid Routing Checks: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  failures.forEach((f) => console.log(`  ✗ ${f}`));
  process.exit(1);
}

