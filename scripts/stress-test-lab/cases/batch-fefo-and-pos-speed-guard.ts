import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectRoot } from '../session';
import { loadCallback } from '../source-functions';
import type { Product } from '../../../src/types';
import {
  addBatchToProduct,
  buildManualBatchesUpdate,
  deductBatchesFEFO,
  earliestBatchExpiryDate,
  hasActiveBatches,
  restoreBatchesOnReturn,
} from '../../../src/lib/batches';
import { safeToDate } from '../../../src/lib/utils';
import { parseExpiryDate, summarizeInventoryExpiry } from '../../../src/lib/expiry';
import { applyQueuedProductActions } from '../../../src/lib/product-write-guards';
import {
  buildProductSearchIndex,
  matchesIndexedProduct,
  prepareSearchQuery,
} from '../../../src/lib/product-search';
import {
  buildBulkProductUpdates,
  createInitialBulkRowDraft,
  extractAvailableCategories,
  extractAvailableUnits,
  productMatchesUnitFilter,
  UNSET_UNIT_FILTER,
} from '../../../src/lib/inventory-filters';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-artemether',
    businessId: 'biz-test',
    name: 'ARTEMETHER / LUMEFANTRINE 80/480',
    sku: 'ART-80',
    category: 'Antimalarials',
    price: 2000,
    costPrice: 1400,
    stock: 10,
    baseUnit: 'pack',
    expiryDate: '2027-01-31',
    ...overrides,
  };
}

export async function run() {
  let checks = 0;

  // 1. Exact Innolight Global Ltd scenario: legacy product with 10 packs expiring Jan 2027,
  //    then restocking +50 packs expiring Dec 2029.
  const legacyProduct = makeProduct({ stock: 10, expiryDate: '2027-01-31', batches: undefined });
  const afterRestock = addBatchToProduct({
    product: legacyProduct,
    quantity: 50,
    expiryDate: '2029-12-31',
    batchNumber: 'LOT-2029-A',
    batchId: 'batch-2029',
    now: new Date('2026-12-10T10:00:00Z'),
  });
  assert.equal(afterRestock.nextStock, 60, 'Total stock should be 10 + 50 = 60');
  assert.equal(afterRestock.nextBatches.length, 2, 'Should preserve existing 10 as Batch 1 and append 50 as Batch 2');
  assert.equal(afterRestock.nextBatches[0].quantity, 10);
  assert.equal(afterRestock.nextBatches[0].expiryDate, '2027-01-31');
  assert.equal(afterRestock.nextBatches[1].quantity, 50);
  assert.equal(afterRestock.nextBatches[1].expiryDate, '2029-12-31');
  assert.equal(afterRestock.nextBatches[1].batchNumber, 'LOT-2029-A');
  assert.equal(afterRestock.nextExpiryDate, '2027-01-31', 'Product top-level expiryDate stays synced to earliest active batch');
  checks++;

  // 2. Per-batch Expiry Alerts: MUST count ONLY the 10 expiring packs as critical, NOT all 60!
  const multiBatchProduct: Product = {
    ...legacyProduct,
    stock: afterRestock.nextStock,
    batches: afterRestock.nextBatches,
    expiryDate: afterRestock.nextExpiryDate,
  };
  const nowJan10 = new Date(2027, 0, 10);
  const summary = summarizeInventoryExpiry([multiBatchProduct], nowJan10);
  assert.equal(summary.critical30Count, 1, 'Only the Jan 2027 batch is critical <= 30d');
  assert.equal(summary.safeCount, 1, 'The Dec 2029 batch is safe (> 90d)');
  assert.equal(summary.urgentCount, 1);
  assert.equal(summary.urgentRetailValue, 10 * 2000, 'Urgent value at risk must be 10 packs, NOT 60 packs');
  assert.equal(summary.urgentCostValue, 10 * 1400, 'Urgent cost at risk must be 10 packs');
  const urgentEntry = summary.entries.find((e) => e.bucket === 'critical_30');
  assert.ok(urgentEntry, 'Should produce a critical_30 entry for Batch 1');
  assert.equal(urgentEntry.stock, 10);
  assert.equal(urgentEntry.otherBatchesCount, 1);
  assert.equal(urgentEntry.otherBatchesStock, 50);
  assert.ok(urgentEntry.nextLaterBatchExpiryDate, 'Should expose next later batch expiry date for UI pill');
  checks++;

  // 3. POS FEFO sale of 5 packs: Batch 1 drops 10 -> 5, Batch 2 stays 50, expiry stays 2027-01-31
  const afterSale1 = deductBatchesFEFO({ product: multiBatchProduct, quantitySold: 5 });
  assert.equal(afterSale1.nextStock, 55);
  assert.equal(afterSale1.nextBatches.length, 2);
  assert.equal(afterSale1.nextBatches[0].quantity, 5);
  assert.equal(afterSale1.nextBatches[0].expiryDate, '2027-01-31');
  assert.equal(afterSale1.nextBatches[1].quantity, 50);
  assert.equal(afterSale1.nextExpiryDate, '2027-01-31');
  checks++;

  // 4. POS FEFO sale of next 5 packs: Batch 1 exhausted & removed, expiry AUTOMATICALLY advances to 2029-12-31!
  const midProduct: Product = {
    ...multiBatchProduct,
    stock: afterSale1.nextStock,
    batches: afterSale1.nextBatches,
    expiryDate: afterSale1.nextExpiryDate,
  };
  const afterSale2 = deductBatchesFEFO({ product: midProduct, quantitySold: 5 });
  assert.equal(afterSale2.nextStock, 50);
  assert.equal(afterSale2.nextBatches.length, 1, 'Exhausted earliest batch must be removed');
  assert.equal(afterSale2.nextBatches[0].quantity, 50);
  assert.equal(afterSale2.nextBatches[0].expiryDate, '2029-12-31');
  assert.equal(afterSale2.nextExpiryDate, '2029-12-31', 'expiryDate must auto-advance to next batch once earliest hits 0');
  const summaryAfterSale2 = summarizeInventoryExpiry(
    [{ ...midProduct, stock: afterSale2.nextStock, batches: afterSale2.nextBatches, expiryDate: afterSale2.nextExpiryDate }],
    nowJan10,
  );
  assert.equal(summaryAfterSale2.urgentCount, 0, 'Once old batch is sold out, urgent expiry alert clears automatically');
  assert.equal(summaryAfterSale2.safeCount, 1);
  checks++;

  // 5. Cross-batch FEFO deduction (selling 7 when Batch 1 has 4 and Batch 2 has 50 -> 47 left in Batch 2)
  const crossProduct = makeProduct({
    stock: 54,
    expiryDate: '2027-01-31',
    batches: [
      { id: 'b1', quantity: 4, expiryDate: '2027-01-31' },
      { id: 'b2', quantity: 50, expiryDate: '2029-12-31' },
    ],
  });
  const afterCross = deductBatchesFEFO({ product: crossProduct, quantitySold: 7 });
  assert.equal(afterCross.nextStock, 47);
  assert.equal(afterCross.nextBatches.length, 1);
  assert.equal(afterCross.nextBatches[0].quantity, 47);
  assert.equal(afterCross.nextExpiryDate, '2029-12-31');
  checks++;

  // 6. Same-date same-lot restock merges cleanly; different lot # stays separate
  const sameDateMerged = addBatchToProduct({
    product: multiBatchProduct,
    quantity: 15,
    expiryDate: '2029-12-31',
    batchNumber: 'LOT-2029-A',
  });
  assert.equal(sameDateMerged.nextBatches.length, 2, 'Matching expiry + lot # should merge instead of duplicating');
  assert.equal(sameDateMerged.nextBatches[1].quantity, 65);
  const diffLotSeparate = addBatchToProduct({
    product: multiBatchProduct,
    quantity: 15,
    expiryDate: '2029-12-31',
    batchNumber: 'LOT-2029-B',
  });
  assert.equal(diffLotSeparate.nextBatches.length, 3, 'Distinct lot # on same date stays a separate batch');
  checks++;

  // 7. Void / Refund return restores cleanly into earliest active batch
  const afterReturn = restoreBatchesOnReturn({
    product: { ...midProduct, stock: 50, batches: afterSale2.nextBatches, expiryDate: afterSale2.nextExpiryDate },
    quantityRestored: 3,
  });
  assert.equal(afterReturn.nextStock, 53);
  assert.equal(afterReturn.nextBatches[0].quantity, 53);
  assert.equal(earliestBatchExpiryDate(afterReturn.nextBatches), '2029-12-31');
  checks++;

  // 8. Manual batch list update recomputes exact stock & earliest expiry
  const manual = buildManualBatchesUpdate([
    { id: 'x1', quantity: 0, expiryDate: '2026-01-01' },
    { id: 'x2', quantity: 25, expiryDate: '2028-06-30' },
    { id: 'x3', quantity: 12, expiryDate: '2027-09-15' },
  ]);
  assert.equal(manual.nextStock, 37);
  assert.equal(manual.nextBatches.length, 2);
  assert.equal(manual.nextExpiryDate, '2027-09-15');
  checks++;

  // 9. Local-midnight bare ISO parsing never shifts date backward across timezones
  const parsedIso = parseExpiryDate('2027-01-31');
  assert.ok(parsedIso);
  assert.equal(parsedIso.getFullYear(), 2027);
  assert.equal(parsedIso.getMonth(), 0);
  assert.equal(parsedIso.getDate(), 31);
  checks++;

  // 10. Optimistic offline queue composition (`applyQueuedProductActions`)
  const optimistic = applyQueuedProductActions(
    [legacyProduct],
    [
      {
        type: 'adjust-stock',
        payload: { productId: legacyProduct.id, delta: 50, batchExpiryDate: '2029-12-31', batchNumber: 'LOT-2029-A' },
      },
      {
        type: 'complete-sale',
        payload: { receiptData: { stockDeducted: true, items: [{ productId: legacyProduct.id, quantity: 10, multiplier: 1 }] } },
      },
      {
        type: 'refund-receipt',
        payload: { restockByProduct: [{ productId: legacyProduct.id, baseUnits: 2 }] },
      },
    ],
  );
  assert.equal(optimistic[0].stock, 52);
  assert.equal(optimistic[0].batches?.length, 1);
  assert.equal(optimistic[0].batches?.[0].quantity, 52);
  assert.equal(optimistic[0].expiryDate, '2029-12-31');
  checks++;

  // 11. Pre-indexed POS/Inventory search benchmark & match parity on 2,000 synthetic pharmacy SKUs
  const syntheticCatalog: Product[] = Array.from({ length: 2000 }, (_, i) =>
    makeProduct({
      id: `sku-${i}`,
      name:
        i === 42
          ? 'PARACETAMOL 500MG EXTRA (PACK)'
          : i === 108
            ? 'DICLOFENAC-50 SODIUM TABS'
            : i === 777
              ? 'ARTEMETHER / LUMEFANTRINE 80/480'
              : `PHARMA ITEM ${i} TABLETS`,
      sku: `SKU-${1000 + i}`,
      barcode: `61500000${String(i).padStart(4, '0')}`,
      category: i % 5 === 0 ? 'Analgesics' : 'General',
      batches: i === 108 ? [{ id: 'lot1', quantity: 20, expiryDate: '2028-05-01', batchNumber: 'BATCH-DF50' }] : undefined,
    }),
  );
  const index = buildProductSearchIndex(syntheticCatalog);
  assert.equal(index.size, 2000);

  const keystrokes = ['p', 'pa', 'par', 'para', 'par', 'pa', 'p', 'diclo 50', 'diclofenac50', 'diclo50', 'para500', 'batch df50'];
  const t0 = performance.now();
  let lastCount = 0;
  for (const k of keystrokes) {
    const pq = prepareSearchQuery(k)!;
    const matches = syntheticCatalog.filter((p) => matchesIndexedProduct(index, p, pq));
    lastCount = matches.length;
    if (k === 'para' || k === 'para500') assert.ok(matches.some((m) => m.id === 'sku-42'), 'Should match PARACETAMOL 500MG');
    if (k === 'diclo 50' || k === 'diclofenac50' || k === 'diclo50') assert.ok(matches.some((m) => m.id === 'sku-108'), 'Should be hyphen/space & dosage-shorthand tolerant');
    if (k === 'batch df50') assert.ok(matches.some((m) => m.id === 'sku-108'), 'Should match batchNumber');
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(lastCount >= 1);
  assert.ok(elapsedMs < 200, `10 full-catalog keystroke sweeps over 2,000 SKUs took ${elapsedMs.toFixed(1)}ms (expected < 200ms)`);
  checks++;

  // 12. Source guards verifying POS & Inventory anti-lag architecture and Firestore rules
  const posPage = readFileSync(join(projectRoot, 'src/app/(app)/sales/pos/select-products/page.tsx'), 'utf8');
  assert.ok(posPage.includes('useDeferredValue(searchTerm)'), 'POS must defer search term so Backspace/typing never blocks input');
  assert.ok(posPage.includes('buildProductSearchIndex'), 'POS must use pre-computed search index');
  assert.ok(posPage.includes('EMPTY_VARIANTS'), 'POS must use stable EMPTY_VARIANTS to preserve React.memo');
  assert.ok(!posPage.includes('handleAddToCart={() => handleAddToCart(product)}'), 'POS must not pass inline arrow breaker to ProductItem');
  assert.ok(posPage.includes('visibleProducts.map('), 'POS must incrementally slice visible cards instead of mounting 1,600+ at once');

  const invPage = readFileSync(join(projectRoot, 'src/app/(app)/inventory/page.tsx'), 'utf8');
  assert.ok(invPage.includes('useDeferredValue(searchTerm)'), 'Inventory must defer search term');
  assert.ok(invPage.includes('buildProductSearchIndex'), 'Inventory must use pre-computed search index');
  assert.ok(invPage.includes('visibleProducts.map('), 'Inventory must incrementally slice rows/cards');

  const rules = readFileSync(join(projectRoot, 'firestore.rules'), 'utf8');
  assert.ok(
    rules.includes("affectedKeys().hasOnly(['stock', 'batches', 'expiryDate', 'updatedAt'])"),
    'firestore.rules must permit cashier FEFO batch deduction on stock, batches, expiryDate, updatedAt only',
  );
  checks++;

  // 13. Unit filter (Card, Pack, Sachet, Carton...) & merged Category filter extraction
  const pharmacyMix: Product[] = [
    makeProduct({ id: 'u1', name: 'Paracetamol', category: 'Analgesic', baseUnit: 'Card', uomConversions: [{ unitName: 'Pack', multiplier: 10 }, { unitName: 'Carton', multiplier: 100 }] }),
    makeProduct({ id: 'u2', name: 'Amoxicillin', category: 'Antibiotics', baseUnit: 'Sachet' }),
    makeProduct({ id: 'u3', name: 'Artemether', category: 'Antimalaria', baseUnit: 'pack' }),
    makeProduct({ id: 'u4', name: 'Undesignated Syrup', category: 'Cough', baseUnit: '' }),
  ];
  const cats = extractAvailableCategories(pharmacyMix, ['Analgesic', 'Vitamins']);
  assert.ok(cats.includes('Analgesic') && cats.includes('Antibiotics') && cats.includes('Antimalaria') && cats.includes('Vitamins'));
  assert.equal(cats.filter((c) => c.toLowerCase() === 'analgesic').length, 1, 'Should deduplicate categories case-insensitively');

  const units = extractAvailableUnits(pharmacyMix);
  assert.ok(units.some((u) => u.toLowerCase() === 'card'));
  assert.ok(units.some((u) => u.toLowerCase() === 'pack'));
  assert.ok(units.some((u) => u.toLowerCase() === 'sachet'));
  assert.ok(units.some((u) => u.toLowerCase() === 'carton'));
  assert.equal(units.filter((u) => u.toLowerCase() === 'pack').length, 1, 'Should deduplicate units case-insensitively');

  const packMatches = pharmacyMix.filter((p) => productMatchesUnitFilter(p, 'Pack'));
  assert.deepEqual(packMatches.map((p) => p.id), ['u1', 'u3'], 'Pack filter matches both baseUnit=pack and UoM conversion=Pack');
  const sachetMatches = pharmacyMix.filter((p) => productMatchesUnitFilter(p, 'Sachet'));
  assert.deepEqual(sachetMatches.map((p) => p.id), ['u2']);
  const unsetMatches = pharmacyMix.filter((p) => productMatchesUnitFilter(p, UNSET_UNIT_FILTER));
  assert.deepEqual(unsetMatches.map((p) => p.id), ['u4']);
  checks++;

  // 14. Group Edit diff builder (category, unit, prices, relative stock delta, FEFO batch protection)
  const drafts = Object.fromEntries(pharmacyMix.map((p) => [p.id, createInitialBulkRowDraft(p)]));
  // Edit u1: change category & unit, keep stock unchanged
  drafts['u1'].category = 'Pain Relief';
  drafts['u1'].baseUnit = 'Sachet';
  // Edit u2: bump price and restock +25 with a new expiry date (should produce FEFO batchExpiryDate!)
  drafts['u2'].price = 2500;
  drafts['u2'].wholesalePrice = '2200';
  drafts['u2'].stock = 35; // was 10 -> +25
  drafts['u2'].expiryDate = '2029-06-30'; // was 2027-01-31 -> FEFO batch!
  // u3 untouched -> must NOT appear in plan
  const bulkPlan = buildBulkProductUpdates(pharmacyMix, drafts, { isWholesaleEnabled: true, canViewCostPrice: true });
  assert.equal(bulkPlan.length, 2, 'Only modified products should be queued');
  const planU1 = bulkPlan.find((x) => x.productId === 'u1')!;
  assert.equal(planU1.nonStockChanges.category, 'Pain Relief');
  assert.equal(planU1.nonStockChanges.baseUnit, 'Sachet');
  assert.equal(planU1.stockDelta, 0);
  const planU2 = bulkPlan.find((x) => x.productId === 'u2')!;
  assert.equal(planU2.nonStockChanges.price, 2500);
  assert.equal(planU2.nonStockChanges.wholesalePrice, 2200);
  assert.equal(planU2.stockDelta, 25);
  assert.equal(planU2.batchExpiryDate, '2029-06-30', 'Restocking with a later expiry date in Group Edit preserves old stock via FEFO batch');
  assert.equal(planU2.nonStockChanges.expiryDate, undefined, 'Must not overwrite old expiryDate when routing to FEFO batch');

  const bulkDialogSrc = readFileSync(join(projectRoot, 'src/components/inventory/bulk-edit-dialog.tsx'), 'utf8');
  assert.ok(bulkDialogSrc.includes('Apply to All') && bulkDialogSrc.includes('Export Selected CSV') && bulkDialogSrc.includes('buildBulkProductUpdates'));
  assert.ok(invPage.includes('productMatchesUnitFilter') && invPage.includes('Group Edit ('));
  assert.ok(posPage.includes('productMatchesUnitFilter') && posPage.includes('<span>Unit</span>'));
  checks++;

  // 15. Cross-app performance guards: unified auto-scroll rendering, O(1) maps, lazy analytics, and POSCatalogContext isolation
  assert.ok(invPage.includes('variantsByParentId') && invPage.includes("activeTab !== 'analytics'"), 'Inventory must use O(1) variant Map and lazy-compute analyticsData');
  assert.ok(invPage.includes('useIncrementalList(') && posPage.includes('useIncrementalList('), 'POS and Inventory must use shared useIncrementalList auto-scroll');
  const customersPage = readFileSync(join(projectRoot, 'src/app/(app)/customers/page.tsx'), 'utf8');
  assert.ok(customersPage.includes('useIncrementalList(') && !customersPage.includes('aria-label="Previous page"'), 'Customers must use smooth auto-scroll instead of arrow-button pagination');
  const receiptsPage = readFileSync(join(projectRoot, 'src/app/(app)/receipts/page.tsx'), 'utf8');
  assert.ok(receiptsPage.includes('useIncrementalList('), 'Receipts must use incremental auto-scroll rendering');
  const invoicesPage = readFileSync(join(projectRoot, 'src/app/(app)/invoices/page.tsx'), 'utf8');
  assert.ok(invoicesPage.includes('useIncrementalList('), 'Invoices must use incremental auto-scroll rendering');
  const expiryTab = readFileSync(join(projectRoot, 'src/components/inventory/expiry-tracker-tab.tsx'), 'utf8');
  assert.ok(expiryTab.includes('useIncrementalList('), 'Expiry Tracker must use incremental auto-scroll rendering');
  const layoutSrc = readFileSync(join(projectRoot, 'src/app/(app)/layout.tsx'), 'utf8');
  const posContextSrc = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  assert.ok(posContextSrc.includes('export const usePOSCatalog') && layoutSrc.includes('usePOSCatalog()'), 'AppLayout must subscribe to POSCatalogContext so cart edits do not re-render the shell');

  // 16. Bulletproof infinite auto-scroll hook & sentinel guards across all 6 list surfaces
  const incHookSrc = readFileSync(join(projectRoot, 'src/hooks/use-incremental-list.ts'), 'utf8');
  assert.ok(incHookSrc.includes('React.RefCallback<HTMLDivElement>') && incHookSrc.includes('setSentinelEl'), 'useIncrementalList must use a callback ref so post-skeleton/tab mounts attach immediately');
  assert.ok(incHookSrc.includes('findVerticalScrollContainer') && incHookSrc.includes('app-main-content'), 'useIncrementalList must observe the real vertical scroll container (#app-main-content / inner grid)');
  assert.ok(incHookSrc.includes('rect.width === 0 && rect.height === 0'), 'useIncrementalList must ignore hidden tabs');
  assert.ok(incHookSrc.includes('collectScrollTargets'), 'useIncrementalList must attach passive scroll fallback alongside IntersectionObserver');
  assert.ok(invPage.includes('IncrementalListSentinel'), 'Inventory must use seamless IncrementalListSentinel');
  assert.ok(receiptsPage.includes('IncrementalListSentinel') && !receiptsPage.includes('fetchMoreReceipts'), 'Receipts must use IncrementalListSentinel with dead legacy Load More removed');
  assert.ok(customersPage.includes('IncrementalListSentinel'), 'Customers must use IncrementalListSentinel');
  assert.ok(invoicesPage.includes('IncrementalListSentinel'), 'Invoices must use IncrementalListSentinel');
  assert.ok(posPage.includes('IncrementalListSentinel'), 'POS must use IncrementalListSentinel');
  assert.ok(expiryTab.includes('IncrementalListSentinel'), 'Expiry Tracker must use IncrementalListSentinel');

  // 17. Fontshare CSP, dead image 404 skip & dropdown cursor guards
  const nextCfgSrc = readFileSync(join(projectRoot, 'next.config.ts'), 'utf8');
  assert.ok(nextCfgSrc.includes('https://api.fontshare.com'), 'next.config.ts CSP must allow Fontshare stylesheets');
  const cachedImgSrc = readFileSync(join(projectRoot, 'src/components/shared/cached-image.tsx'), 'utf8');
  assert.ok(cachedImgSrc.includes('markUnreachable') && cachedImgSrc.includes('isKnownUnreachable'), 'CachedImage must skip known dead remote URLs instead of looping 404s');
  const dropdownSrc = readFileSync(join(projectRoot, 'src/components/ui/dropdown-menu.tsx'), 'utf8');
  assert.ok(dropdownSrc.includes('cursor-pointer'), 'DropdownMenu triggers/items must use cursor-pointer');

  // 18. Execute the real extracted `saleTransaction` VM callback locally (without requiring emulator)
  //     to prove all free variables (including hasActiveBatches & deductBatchesFEFO) are bound in sale-harness.ts
  const saleHarnessSrc = readFileSync(join(projectRoot, 'scripts/stress-test-lab/sale-harness.ts'), 'utf8');
  assert.ok(
    saleHarnessSrc.includes('hasActiveBatches') && saleHarnessSrc.includes('deductBatchesFEFO'),
    'sale-harness.ts must bind hasActiveBatches and deductBatchesFEFO into saleTransaction VM sandbox',
  );
  const vmUpdates = new Map<string, any>();
  const mockDocs = new Map<string, any>([
    ['products/prod-vm-fefo', {
      stock: 60,
      expiryDate: '2027-01-31',
      batches: [
        { id: 'b1', quantity: 10, expiryDate: '2027-01-31' },
        { id: 'b2', quantity: 50, expiryDate: '2029-12-31' },
      ],
    }],
  ]);
  class MockTimestamp {
    private ms: number;
    constructor(ms: number) { this.ms = ms; }
    static fromDate(d: Date) { return new MockTimestamp(d.getTime()); }
    toMillis() { return this.ms; }
  }
  const vmSaleAction = {
    id: 'q-vm-1',
    type: 'complete-sale',
    payload: {
      receiptData: {
        id: 'rec-vm-1',
        businessId: 'biz-vm',
        receiptNumber: 'VM-001',
        createdAt: new Date().toISOString(),
        createdBy: 'u-vm',
        cashierName: 'Cashier',
        total: 20000,
        subtotal: 20000,
        paymentMethod: 'Cash',
        items: [{ productId: 'prod-vm-fefo', name: 'Artemether', quantity: 10, multiplier: 1, price: 2000 }],
      },
      productUpdates: [{ id: 'prod-vm-fefo', quantitySold: 10, newStock: 50 }],
      customerUpdate: null,
    },
  };
  const saleTxCb = loadCallback('saleTransaction', {
    chunk: [vmSaleAction],
    businessId: 'biz-vm',
    user: { uid: 'u-vm', displayName: 'Cashier' },
    firestore: {},
    doc: (_db: unknown, col: string, id: string) => `${col}/${id}`,
    increment: (n: number) => ({ __inc: n }),
    serverTimestamp: () => ({ __ts: true }),
    Timestamp: MockTimestamp,
    safeToDate,
    hasActiveBatches,
    deductBatchesFEFO,
  });
  const vmTxResult = await saleTxCb({
    get: async (ref: string) => ({
      exists: () => mockDocs.has(ref),
      data: () => mockDocs.get(ref),
      id: ref.split('/')[1],
    }),
    set: (ref: string, data: any) => { vmUpdates.set(ref, data); },
    update: (ref: string, data: any) => { vmUpdates.set(ref, data); },
  });
  assert.equal(vmTxResult.processed.length, 1, 'Extracted saleTransaction must process cleanly in VM');
  const prodPatch = vmUpdates.get('products/prod-vm-fefo');
  assert.ok(prodPatch, 'saleTransaction must update product document');
  assert.equal(prodPatch.expiryDate, '2029-12-31', 'saleTransaction must advance expiryDate via FEFO once earliest batch depletes');
  assert.equal(prodPatch.batches.length, 1, 'saleTransaction must drop depleted earliest batch');
  assert.equal(prodPatch.batches[0].quantity, 50);
  checks++;

  // 19. Guard against "Expected date, received string" Zod trap on Product Details / Add Product
  //     when a product's expiryDate is stored as an ISO string (e.g. '2028-06-30') or synced via FEFO batches.
  const detailsSrc = readFileSync(join(projectRoot, 'src/app/(app)/inventory/details/page.tsx'), 'utf8');
  const addSrc = readFileSync(join(projectRoot, 'src/app/(app)/inventory/add/page.tsx'), 'utf8');
  assert.ok(
    !detailsSrc.includes('expiryDate: z.date().optional()') &&
      detailsSrc.includes('parseExpiryDate(val)') &&
      detailsSrc.includes('expiryDate: parseExpiryDate(product.expiryDate) ?? undefined'),
    'Inventory Details must preprocess string/Timestamp expiryDate and normalize it in form.reset so multi-batch & imported products never fail Zod validation',
  );
  assert.ok(
    !addSrc.includes('expiryDate: z.date().optional()') && addSrc.includes('parseExpiryDate(val)'),
    'Inventory Add must preprocess expiryDate instead of strict z.date().optional()',
  );
  const { diffChangedProductFields } = await import('../../../src/lib/product-write-guards');
  const noDiff = diffChangedProductFields(
    { name: 'Drug A', price: 2700, expiryDate: '2028-06-30' },
    { name: 'Drug A', price: 2700, expiryDate: new Date(2028, 5, 30) },
  );
  assert.equal(
    noDiff.expiryDate,
    undefined,
    'diffChangedProductFields must treat equivalent ISO string and Date expiryDate values as unchanged',
  );
  checks++;

  // 20. Guard against decimal-stock, IEEE-754 float glitch, datetime-local entry date, and silent save traps
  //     reported on imported products (e.g. SUDREX stock: 370.4 + 830 -> 1200.4 cleanly, not +830.0000000000001).
  const quickRestockSrc = readFileSync(join(projectRoot, 'src/components/inventory/quick-restock-modal.tsx'), 'utf8');
  assert.ok(
    !detailsSrc.includes(".int(t('inventory.valStockWhole'))") &&
      detailsSrc.includes('roundStockQty') &&
      detailsSrc.includes('step="any"') &&
      detailsSrc.includes('handleInvalidSubmit') &&
      detailsSrc.includes('noValidate'),
    'Inventory Details must allow decimal stock, round IEEE-754 floats, use step="any", and surface validation errors clearly',
  );
  assert.ok(
    !addSrc.includes(".int(t('inventory.valStockWhole'))") &&
      !addSrc.includes('type="datetime-local"') &&
      addSrc.includes('step="any"') &&
      addSrc.includes('handleInvalidSubmit') &&
      addSrc.includes('noValidate'),
    'Inventory Add must allow decimal stock, use plain type="date" for Entry Date (no datetime-local trap), and surface validation errors',
  );
  assert.ok(
    !quickRestockSrc.includes('type="datetime-local"') &&
      !quickRestockSrc.includes('parseInt(quantityToAdd') &&
      quickRestockSrc.includes('step="any"'),
    'QuickRestockModal must parse decimal stock with parseFloat + step="any" and use plain type="date" for Entry Date',
  );
  checks++;

  return {
    passed: true,
    details: {
      checks,
      searchSweep2000SkusMs: Number(elapsedMs.toFixed(2)),
    },
  };
}
