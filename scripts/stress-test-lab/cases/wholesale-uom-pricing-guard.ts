import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CartItem, Product, Receipt } from '../../../src/types';
import {
  findProductByScanCode,
  formatStockBreakdown,
  getCartItemId,
  getProductCartBaseUnits,
  hasWholesalePrice,
  isWholesaleCustomer,
  normalizeMultiplier,
  repriceCartForTier,
  resolveCatalogUnitPrice,
  resolveReceiptLineUnitCost,
  resolveUomCost,
  resolveUomPrice,
  resolveVariantUomConversions,
  sanitizeUomConversions,
} from '../../../src/lib/uom';
import {
  applyQueuedProductActions,
  diffChangedProductFields,
} from '../../../src/lib/product-write-guards';
import {
  aggregateItems,
  aggregateWholesaleInsights,
  filterReceiptsByTier,
  findMarginLeaks,
  summarisePeriod,
} from '../../../src/lib/reports-aggregates';
import { computeBusinessRating } from '../../../src/lib/business-rating';
import { calculateProductDemandForecast } from '../../../src/lib/demand-forecasting';
import { runForensicScan } from '../../../src/lib/forensics';
import { mapColumns } from '../../../src/lib/import/column-map';
import { buildDrafts } from '../../../src/lib/import/build';
import { buildCommitPlan, buildWrites } from '../../../src/lib/import/commit';
import { businessId } from '../seed-catalog';
import { projectRoot } from '../session';
import type { LabContext } from '../sqlite-harness';

function assertAllFinite(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `Non-finite number (${value}) at ${path}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, idx) => assertAllFinite(v, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const [k, v] of Object.entries(value)) {
      assertAllFinite(v, `${path}.${k}`);
    }
  }
}

/**
 * Pharmacy UoM (Sachet-in-Pack), Variant+UoM & Retail <-> Wholesale Chaos Guard
 *
 * Stress-tests the complete pharmacy & wholesale/retail pricing lifecycle:
 *   1. SQLite offline persistence round-trip for wholesalePrice + UoM packs + pack barcodes.
 *   2. 50× rapid Retail <-> Wholesale cart toggle stability (preserves manual overrides, zero drift).
 *   3. Hostile / legacy corrupted values (0, '', NaN, Infinity, negative) never create ₦0 free packs.
 *   4. Mixed Retail Sachet + Wholesale Pack + Carton offline stock conservation & diff guards.
 *   5. Smart Import 3-tier money mapping (Retail Price + Wholesale Price + Cost Price).
 *   6. Reports, Business Rating, Demand Forecast & Forensics D3/D4 accuracy on Wholesale + Pack sales.
 *   7. Permanent source-code guards protecting production POS, Inventory, and Forensics invariants.
 */
export async function run(context: LabContext) {
  const fixedNowMs = Date.UTC(2026, 11, 3, 10, 0, 0);
  const fixedNow = new Date(fixedNowMs);

  const paracetamol: Product = {
    id: 'pharm-pcm-500',
    businessId,
    name: 'Paracetamol 500mg',
    sku: 'PCM-500-SACH',
    barcode: '615100000001',
    category: 'Analgesics',
    price: 200,
    wholesalePrice: 175,
    costPrice: 150,
    stock: 250,
    type: 'single',
    baseUnit: 'Sachet',
    uomConversions: [
      { unitName: 'Pack', multiplier: 10, price: 1800, wholesalePrice: 1650, barcode: '615100000010' },
      { unitName: 'Carton', multiplier: 100 }, // blank prices -> Retail 20,000, Wholesale 17,500
    ],
  };

  const bandageNoWholesale: Product = {
    id: 'pharm-bandage',
    businessId,
    name: 'Sterile Bandage Roll',
    sku: 'BND-01',
    category: 'First Aid',
    price: 500,
    costPrice: 300,
    stock: 40,
    type: 'single',
    baseUnit: 'Roll',
  };

  const amoxParent: Product = {
    id: 'pharm-amox-parent',
    businessId,
    name: 'Amoxicillin Capsules',
    sku: 'AMOX-BASE',
    category: 'Antibiotics',
    price: 200,
    wholesalePrice: 180,
    costPrice: 140,
    stock: 0,
    type: 'variant',
    baseUnit: 'Sachet',
    uomConversions: [
      { unitName: 'Pack', multiplier: 10, price: 1850, wholesalePrice: 1650, barcode: '615200000010' },
    ],
  };

  const amox500: Product = {
    ...amoxParent,
    id: 'pharm-amox-500',
    name: 'Amoxicillin Capsules - 500mg',
    type: 'single',
    parentId: amoxParent.id,
    variantName: 'Dosage',
    variantValue: '500mg',
    sku: 'AMOX-500',
    price: 350,
    wholesalePrice: 310,
    costPrice: 250,
    stock: 85,
    uomConversions: resolveVariantUomConversions(amoxParent.price, 350, amoxParent.uomConversions),
  };

  const catalog = [paracetamol, bandageNoWholesale, amoxParent, amox500];

  // ── 1. SQLite Offline Persistence Round-Trip ──────────────────────────────
  const store = await context.openStore('wholesale-uom-pharmacy');
  await store.api.syncProductsToOffline(businessId, catalog);
  store.close();
  const reopened = await context.openStore('wholesale-uom-pharmacy');
  const hydrated = await reopened.api.getCachedProductsResult(businessId);
  assert.equal(hydrated.ok, true, 'SQLite catalog hydration must succeed');
  const hydratedPcm = hydrated.rows.find((p: any) => p.id === paracetamol.id);
  assert.ok(hydratedPcm, 'Paracetamol must survive SQLite crash/reopen');
  assert.equal(hydratedPcm.wholesalePrice, 175);
  assert.equal(hydratedPcm.uomConversions?.[0]?.wholesalePrice, 1650);
  assert.equal(hydratedPcm.uomConversions?.[0]?.barcode, '615100000010');

  // Verify higher-dosage variant did NOT inherit parent's hardcoded ₦1,850/₦1,650 Pack prices
  const hydratedAmox500 = hydrated.rows.find((p: any) => p.id === amox500.id);
  assert.equal(hydratedAmox500.uomConversions?.[0]?.price, undefined);
  assert.equal(hydratedAmox500.uomConversions?.[0]?.wholesalePrice, undefined);
  assert.equal(hydratedAmox500.uomConversions?.[0]?.barcode, undefined);
  assert.equal(resolveCatalogUnitPrice(hydratedAmox500, 'Pack', 10, 'retail'), 3500);
  assert.equal(resolveCatalogUnitPrice(hydratedAmox500, 'Pack', 10, 'wholesale'), 3100);
  reopened.close();

  // ── 2. 50× Rapid Retail <-> Wholesale Cart Re-Pricing Stress ──────────────
  let cart: CartItem[] = [
    {
      product: { ...paracetamol, price: 200 },
      quantity: 3,
      multiplier: 1,
      priceTier: 'retail',
      originalPrice: 200,
      isPriceOverride: false,
    },
    {
      product: { ...paracetamol, price: 1800 },
      quantity: 2,
      unit: 'Pack',
      multiplier: 10,
      priceTier: 'retail',
      originalPrice: 1800,
      isPriceOverride: false,
    },
    {
      product: { ...paracetamol, price: 20000 },
      quantity: 1,
      unit: 'Carton',
      multiplier: 100,
      priceTier: 'retail',
      originalPrice: 20000,
      isPriceOverride: false,
    },
    {
      product: { ...bandageNoWholesale, price: 500 },
      quantity: 2,
      multiplier: 1,
      priceTier: 'retail',
      originalPrice: 500,
      isPriceOverride: false,
    },
    {
      product: { ...amox500, price: 3200 }, // Manual cashier override must survive tier flips
      quantity: 1,
      unit: 'Pack',
      multiplier: 10,
      priceTier: 'retail',
      originalPrice: 3500,
      isPriceOverride: true,
      priceOverrideNote: 'VIP Clinic Discount',
    },
  ];

  const cartSubtotal = (items: CartItem[]) =>
    items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);

  const initialRetailSubtotal = cartSubtotal(cart);
  // 3*200 (600) + 2*1800 (3600) + 1*20000 (20000) + 2*500 (1000) + 1*3200 (3200) = 28,400
  assert.equal(initialRetailSubtotal, 28400);

  for (let i = 0; i < 50; i++) {
    cart = repriceCartForTier(cart, catalog, 'wholesale');
    // 3*175 (525) + 2*1650 (3300) + 1*17500 (17500) + 2*500 (1000 fallback) + 1*3200 (override kept!) = 25,525
    assert.equal(cartSubtotal(cart), 25525, `Wholesale toggle drift on iteration ${i}`);
    assert.equal(cart[0].isPriceOverride, false);
    assert.equal(cart[1].isPriceOverride, false);
    assert.equal(cart[2].isPriceOverride, false);
    assert.equal(cart[3].isPriceOverride, false);
    assert.equal(cart[3].product.price, 500, 'Product without wholesalePrice must never become ₦0');
    assert.equal(cart[4].isPriceOverride, true, 'Manual cashier override must survive Wholesale toggle');
    assert.equal(cart[4].product.price, 3200);
    assert.equal(cart[4].originalPrice, 3100);

    cart = repriceCartForTier(cart, catalog, 'retail');
    assert.equal(cartSubtotal(cart), initialRetailSubtotal, `Retail toggle drift on iteration ${i}`);
    assert.equal(cart[4].isPriceOverride, true);
    assert.equal(cart[4].product.price, 3200);
    assert.equal(cart[4].originalPrice, 3500);
  }

  // Combined base units across Sachet (3) + Pack (20) + Carton (100) = 123 sachets
  assert.equal(getProductCartBaseUnits(cart, paracetamol.id), 123);
  assert.equal(hasWholesalePrice(paracetamol, 'Pack'), true);
  assert.equal(hasWholesalePrice(bandageNoWholesale), false);
  assert.equal(isWholesaleCustomer({ tags: ['VIP', 'Wholesale'] }), true);
  assert.equal(isWholesaleCustomer({ tags: ['walk-in'] }), false);
  assert.equal(findProductByScanCode(catalog, '615100000010')?.uom?.unitName, 'Pack');
  assert.equal(formatStockBreakdown(250, 'Sachet', paracetamol.uomConversions), '2 Carton, 5 Pack');

  // ── 3. Hostile / Legacy Corrupted Input Fuzzing ───────────────────────────
  const hostileValues: unknown[] = ['', null, undefined, 0, -99, Number.NaN, Number.POSITIVE_INFINITY];
  for (const bad of hostileValues) {
    assert.equal(resolveUomPrice(200, 10, bad), 2000, `Hostile UoM price ${String(bad)} must auto-price`);
    assert.ok(normalizeMultiplier(bad) >= 1, `Hostile multiplier ${String(bad)} must normalize >= 1`);
  }
  const legacyZeroPackProduct: Product = {
    ...paracetamol,
    wholesalePrice: 0,
    uomConversions: [{ unitName: 'Pack', multiplier: 10, price: 0, wholesalePrice: 0 }],
  };
  assert.equal(resolveCatalogUnitPrice(legacyZeroPackProduct, 'Pack', 10, 'retail'), 2000);
  assert.equal(resolveCatalogUnitPrice(legacyZeroPackProduct, 'Pack', 10, 'wholesale'), 2000);
  assert.deepEqual(
    sanitizeUomConversions([{ unitName: ' Pack ', multiplier: 10, price: 0, wholesalePrice: 0 }]),
    [{ unitName: 'Pack', multiplier: 10 }],
  );

  // ── 4. Offline Queue Multi-Unit Stock Conservation & Clear-Wholesale Diff ─
  const queuedOps: Array<{ type: string; payload: any }> = [];
  for (let i = 0; i < 20; i++) {
    queuedOps.push({
      type: 'complete-sale',
      payload: {
        receiptData: {
          priceTier: i % 2 === 0 ? 'wholesale' : 'retail',
          items: [
            { productId: paracetamol.id, quantity: 1, unit: 'Pack', multiplier: 10 }, // -10
            { productId: paracetamol.id, quantity: 2, unit: null, multiplier: 1 }, // -2
          ],
        },
      },
    });
  }
  // Total sold = 20 * 12 = 240 sachets; restock 3 Packs (+30) => 250 - 240 + 30 = 40
  queuedOps.push({
    type: 'adjust-stock',
    payload: { productId: paracetamol.id, delta: 30 },
  });
  const afterQueue = applyQueuedProductActions([paracetamol], queuedOps);
  assert.equal(afterQueue[0].stock, 40, 'Offline Pack+Sachet sales and restocks must conserve stock exactly');

  // Clearing wholesalePrice via null emits ONLY wholesalePrice: null (never clobbers price/stock)
  const clearedDiff = diffChangedProductFields(paracetamol as any, {
    ...paracetamol,
    wholesalePrice: null,
    stock: 999,
  });
  assert.deepEqual(clearedDiff, { wholesalePrice: null });

  // ── 5. Smart Import 3-Price-Column Pharmacy Spreadsheet ───────────────────
  const rawTable = {
    headers: ['Drug Name', 'Retail Price', 'Wholesale Price', 'Cost Price', 'Stock', 'Unit'],
    rows: [
      ['Paracetamol 500mg', '₦200', '₦175', '₦150', '500', 'Sachet'],
      ['Ibuprofen 400mg', '₦350', '₦300', '₦240', '200', 'Sachet'],
    ],
    hasHeaderRow: true,
  };
  const mapping = mapColumns(rawTable);
  assert.equal(mapping.columns[1].field, 'price');
  assert.equal(mapping.columns[2].field, 'wholesalePrice');
  assert.equal(mapping.columns[3].field, 'costPrice');
  const { drafts } = buildDrafts(rawTable, mapping, 'spreadsheet');
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].price, 200);
  assert.equal(drafts[0].wholesalePrice, 175);
  assert.equal(drafts[0].costPrice, 150);

  const plan = buildCommitPlan(
    drafts.map((d) => ({
      draft: d,
      verdict: { kind: 'new' as const },
      decision: { action: 'create' as const },
      decidedByUser: false,
    })),
    [],
  );
  let seq = 0;
  const bundle = buildWrites(plan, [], businessId, () => `imp-${++seq}`);
  assert.equal(bundle.created, 2);
  assert.equal((bundle.writes[0].payload as any).wholesalePrice, 175);

  // ── 6. Reports, Rating, Demand Forecast & Forensics on Wholesale Sales ────
  const honestUser = { id: 'u-honest-ws', name: 'Amina', role: 'vendor_operator' };
  const rogueUser = { id: 'u-rogue-ws', name: 'Bola', role: 'vendor_operator' };

  const wholesaleReceipts: Receipt[] = [
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `ws-ok-${i}`,
      businessId,
      receiptNumber: `WS-${i}`,
      priceTier: 'wholesale' as const,
      createdBy: honestUser.id,
      createdAt: new Date(fixedNowMs - (i + 1) * 3_600_000),
      status: 'paid' as const,
      paymentMethod: 'Cash' as const,
      subtotal: 1650,
      tax: 0,
      discount: 0,
      total: 1650,
      items: [
        {
          productId: paracetamol.id,
          name: 'Paracetamol 500mg (Pack)',
          quantity: 1,
          unit: 'Pack',
          multiplier: 10,
          priceTier: 'wholesale' as const,
          price: 1650,
          costPrice: 1500,
          unitCostIncludesMultiplier: true,
          priceOverridden: false,
          listPrice: 1650,
        },
      ],
    })),
    ...Array.from({ length: 3 }, (_, i) => ({
      id: `ws-rogue-${i}`,
      businessId,
      receiptNumber: `WS-R-${i}`,
      priceTier: 'wholesale' as const,
      createdBy: rogueUser.id,
      createdAt: new Date(fixedNowMs - (i + 10) * 3_600_000),
      status: 'paid' as const,
      paymentMethod: 'Cash' as const,
      subtotal: 1100,
      tax: 0,
      discount: 0,
      total: 1100,
      items: [
        {
          productId: paracetamol.id,
          name: 'Paracetamol 500mg (Pack)',
          quantity: 1,
          unit: 'Pack',
          multiplier: 10,
          priceTier: 'wholesale' as const,
          price: 1100, // Cut ₦550 below Wholesale list (₦1,650) and ₦400 below Pack cost (₦1,500)!
          costPrice: 1500,
          unitCostIncludesMultiplier: true,
          priceOverridden: true,
          listPrice: 1650,
        },
      ],
    })),
  ];

  const { items } = aggregateItems(wholesaleReceipts, catalog);
  assert.equal(items[0].units, 90); // 9 Packs × 10 Sachets
  assert.equal(items[0].revenue, 6 * 1650 + 3 * 1100); // 13,200
  assert.equal(items[0].cost, 9 * 1500); // 13,500
  assert.equal(items[0].profit, -300);

  const summary = summarisePeriod(wholesaleReceipts, catalog);
  assert.equal(summary.units, 90);
  const leaks = findMarginLeaks(items, wholesaleReceipts);
  assert.equal(leaks.totalOverrideGiveaway, 3 * 550); // 1,650

  const rating = computeBusinessRating({
    products: catalog,
    receipts: wholesaleReceipts.slice(0, 6), // only honest wholesale sales
    customers: [],
    now: fixedNow,
  });
  assertAllFinite(rating, 'wholesaleRating');
  assert.equal(rating.facts.revenue, 9900);
  assert.equal(rating.facts.cogs, 9000);
  assert.equal(rating.facts.grossProfit, 900);

  const recentPackSales = wholesaleReceipts.slice(0, 6).map((r) => ({
    ...r,
    createdAt: new Date(Date.now() - 2 * 86_400_000),
  }));
  const forecast = calculateProductDemandForecast(
    { ...paracetamol, stock: 30 },
    recentPackSales,
    14,
    30,
  );
  assert.equal(forecast.unitsSoldWindow, 60); // 6 Packs × 10 Sachets
  assert.equal(resolveReceiptLineUnitCost({ costPrice: 150, multiplier: 10 }, paracetamol), 1500);
  assert.equal(resolveUomCost(150, 10), 1500);

  const scan = runForensicScan({
    receipts: wholesaleReceipts,
    auditLogs: [],
    products: catalog,
    users: [honestUser, rogueUser],
    currency: '₦',
    now: fixedNowMs,
  });
  assertAllFinite(scan, 'wholesaleForensics');
  assert.equal(
    scan.findings.filter((f) => (f.code === 'D3' || f.code === 'D4') && f.suspects.some((s) => s.id === honestUser.id)).length,
    0,
    'Honest Wholesale Pack sales must NEVER trigger D3 or D4',
  );
  const rogueD3 = scan.findings.find((f) => f.code === 'D3' && f.suspects.some((s) => s.id === rogueUser.id));
  const rogueD4 = scan.findings.find((f) => f.code === 'D4' && f.suspects.some((s) => s.id === rogueUser.id));
  assert.ok(rogueD3 && rogueD3.exposure === 1200, 'Rogue below-cost Wholesale Pack cuts must trigger D3 (3 × ₦400)');
  assert.ok(rogueD4 && rogueD4.exposure === 1650, 'Rogue Wholesale Pack price overrides must trigger D4 (3 × ₦550)');

  // ── 7. Wholesale Reports Insights & Tier Filtering ────────────────────────
  const mixedReceipts: Receipt[] = [
    ...wholesaleReceipts.slice(0, 6).map((r, idx) => ({
      ...r,
      customerId: idx < 4 ? 'cust-clinic-1' : undefined,
      customer: idx < 4 ? { id: 'cust-clinic-1', name: 'Innolight Clinic', email: 'orders@innolight.com' } : undefined,
    })),
    // 4 retail loose sachet sales by honestUser (keeps honestUser's wholesale ratio realistic)
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `rt-ok-${i}`,
      businessId,
      receiptNumber: `RT-${i}`,
      priceTier: 'retail' as const,
      createdBy: honestUser.id,
      createdAt: new Date(fixedNowMs - (i + 1) * 1_800_000),
      status: 'paid' as const,
      paymentMethod: 'Cash' as const,
      subtotal: 400,
      tax: 0,
      discount: 0,
      total: 400,
      items: [
        {
          productId: paracetamol.id,
          name: 'Paracetamol 500mg',
          quantity: 2,
          multiplier: 1,
          priceTier: 'retail' as const,
          price: 200,
          costPrice: 150,
          unitCostIncludesMultiplier: true,
          priceOverridden: false,
          listPrice: 200,
        },
      ],
    })),
    // 4 unnamed cash wholesale sales by rogueUser (100% wholesale vs peer median 60% => flagged!)
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `ws-cash-anon-${i}`,
      businessId,
      receiptNumber: `WS-A-${i}`,
      priceTier: 'wholesale' as const,
      createdBy: rogueUser.id,
      createdAt: new Date(fixedNowMs - (i + 2) * 3_600_000),
      status: 'paid' as const,
      paymentMethod: 'Cash' as const,
      subtotal: 1650,
      tax: 0,
      discount: 0,
      total: 1650,
      items: [
        {
          productId: paracetamol.id,
          name: 'Paracetamol 500mg (Pack)',
          quantity: 1,
          unit: 'Pack',
          multiplier: 10,
          priceTier: 'wholesale' as const,
          price: 1650,
          costPrice: 1500,
          unitCostIncludesMultiplier: true,
          priceOverridden: false,
          listPrice: 1650,
        },
      ],
    })),
  ];

  assert.equal(filterReceiptsByTier(mixedReceipts, 'all').length, 14);
  assert.equal(filterReceiptsByTier(mixedReceipts, 'retail').length, 4);
  assert.equal(filterReceiptsByTier(mixedReceipts, 'wholesale').length, 10);

  const insights = aggregateWholesaleInsights(
    mixedReceipts,
    catalog,
    [honestUser as any, rogueUser as any],
    fixedNow,
  );
  assertAllFinite(insights, 'wholesaleInsights');
  assert.equal(insights.retail.sales, 4);
  assert.equal(insights.retail.revenue, 1600);
  assert.equal(insights.retail.profit, 400); // 1600 - 1200
  assert.equal(insights.wholesale.sales, 10);
  assert.equal(insights.wholesale.revenue, 16500);
  assert.equal(insights.wholesale.profit, 1500); // 16500 - 15000
  // Retail Pack = 1800 vs Wholesale Pack = 1650 => ₦150 below retail × 10 packs = ₦1,500
  assert.equal(insights.wholesaleDiscountValue, 1500);
  assert.equal(insights.packaging.loose.baseUnits, 8);
  assert.equal(insights.packaging.bulk.baseUnits, 100);
  assert.equal(insights.topBuyers.length, 1);
  assert.equal(insights.topBuyers[0].name, 'Innolight Clinic');
  assert.equal(insights.topBuyers[0].orders, 4);
  assert.equal(insights.walkInWholesaleSales, 6);
  const rogueWatch = insights.staffWholesale.find((s) => s.userId === rogueUser.id);
  const honestWatch = insights.staffWholesale.find((s) => s.userId === honestUser.id);
  assert.ok(rogueWatch?.flagged, 'Rogue cashier with 100% unnamed cash wholesale vs 60% peer median must flag for review');
  assert.equal(honestWatch?.flagged, false, 'Honest cashier must not be flagged');

  // ── 8. Permanent Source-Code Regression Invariants ────────────────────────
  const readSrc = (rel: string) => readFileSync(join(projectRoot, rel), 'utf8');
  const typesSrc = readSrc('src/types.ts');
  assert.ok(typesSrc.includes('wholesaleEnabled?: boolean'), 'BusinessInstance.settings must define wholesaleEnabled');

  const settingsSrc = readSrc('src/app/(app)/settings/page.tsx');
  assert.ok(settingsSrc.includes('wholesale-personalization-switch'), 'Settings Personalization must expose Wholesale Mode toggle');
  assert.ok(settingsSrc.includes("'settings.wholesaleEnabled'"), 'Settings must persist settings.wholesaleEnabled');

  const posContextSrc = readSrc('src/context/pos-context.tsx');
  assert.ok(posContextSrc.includes('repriceCartForTier'), 'pos-context.tsx must use repriceCartForTier on tier switch');
  assert.ok(posContextSrc.includes('getProductCartBaseUnits'), 'pos-context.tsx must validate combined base units across cart lines');
  assert.ok(posContextSrc.includes('resolveCatalogUnitPrice'), 'pos-context.tsx must resolve unit+tier catalog price');
  assert.ok(posContextSrc.includes("setPricingTierState('retail')"), 'resetPOS must reset pricingTier back to retail');
  assert.ok(posContextSrc.includes('isWholesaleEnabled'), 'pos-context.tsx must gate Wholesale on business.settings.wholesaleEnabled');

  const reviewSrc = readSrc('src/app/(app)/sales/pos/review/page.tsx');
  assert.ok(reviewSrc.includes('unitCostIncludesMultiplier: true'), 'review/page.tsx must stamp unitCostIncludesMultiplier: true');
  assert.ok(reviewSrc.includes('resolveUomCost'), 'review/page.tsx must scale costPrice by UoM multiplier');
  assert.ok(reviewSrc.includes('getProductCartBaseUnits'), 'review/page.tsx must check combined base-unit stock');

  const selectProductsSrc = readSrc('src/app/(app)/sales/pos/select-products/page.tsx');
  assert.ok(selectProductsSrc.includes('setPricingTier'), 'POS select-products must expose 1-click Retail/Wholesale toggle');
  assert.ok(selectProductsSrc.includes('isWholesaleEnabled'), 'POS select-products must gate Wholesale switcher on Settings toggle');
  assert.ok(selectProductsSrc.includes('getCartItemId(item)'), 'POS cart must key items using canonical getCartItemId');

  const addProductSrc = readSrc('src/app/(app)/inventory/add/page.tsx');
  assert.ok(addProductSrc.includes('sanitizeUomConversions'), 'Add Product must sanitize UoM conversions before save');
  assert.ok(addProductSrc.includes('isWholesaleEnabled'), 'Add Product must gate wholesalePrice fields while keeping UoM visible');

  const editProductSrc = readSrc('src/app/(app)/inventory/details/page.tsx');
  assert.ok(editProductSrc.includes('sanitizeUomConversions'), 'Edit Product must sanitize UoM conversions before save');
  assert.ok(editProductSrc.includes('resolveReceiptLineUnitCost'), 'Edit Product sales chart must divide Pack price by multiplier');
  assert.ok(editProductSrc.includes('preservedWs'), 'Edit Product must preserve existing UoM wholesalePrice when Wholesale Mode is off');

  const quickEditSrc = readSrc('src/components/inventory/quick-edit-dialog.tsx');
  assert.ok(quickEditSrc.includes('isWholesaleEnabled'), 'Quick Edit must gate wholesalePrice input on Settings toggle');

  const reportsSrc = readSrc('src/app/(app)/reports/page.tsx');
  assert.ok(reportsSrc.includes('WholesaleAnalyticsCard'), 'Reports must embed WholesaleAnalyticsCard inside Analytics tab');
  assert.ok(reportsSrc.includes('filterReceiptsByTier'), 'Reports must support All | Retail | Wholesale tier filtering');
  assert.ok(!reportsSrc.includes('value="wholesale"'), 'Reports must NOT bloat navigation with a 5th Wholesale tab');

  const wholesaleCardSrc = readSrc('src/components/reports/wholesale-analytics-card.tsx');
  assert.ok(
    !wholesaleCardSrc.includes('emerald-') && !wholesaleCardSrc.includes('green-') && !wholesaleCardSrc.includes('teal-'),
    'WholesaleAnalyticsCard must use Zeneva orange + slate (zero green/emerald/teal)',
  );

  const plSrc = readSrc('src/components/reports/profit-loss-statement.tsx');
  assert.ok(plSrc.includes('resolveReceiptLineUnitCost'), 'Profit & Loss Statement must use resolveReceiptLineUnitCost for Pack COGS');
  assert.ok(plSrc.includes('resolveBaseUnitsSold'), 'Profit & Loss Statement must count base units sold');

  // Live Web & Pharmacy Intelligence invariants
  const webIntelSrc = readSrc('src/lib/server/web-intelligence.ts');
  assert.ok(webIntelSrc.includes('process.env.EXA_API_KEY'), 'web-intelligence.ts must read EXA_API_KEY from env');
  assert.ok(webIntelSrc.includes('process.env.KEENABLE_API_KEY'), 'web-intelligence.ts must read KEENABLE_API_KEY from env');
  const zenUseCasesSrc = readSrc('src/app/(app)/ai-insights/use-cases/page.tsx');
  assert.ok(zenUseCasesSrc.includes('checkLiveMarketPrices'), 'Zen AI Use Cases must surface Live Market & Pharmacy Intelligence');
  const publicUseCasesSrc = readSrc('src/app/use-cases/page.tsx');
  assert.ok(publicUseCasesSrc.includes('NAFDAC'), 'Public Use Cases page must showcase NAFDAC safety scanning for pharmacies');
  const reorderModalSrc = readSrc('src/components/inventory/reorder-invoice-modal.tsx');
  assert.ok(reorderModalSrc.includes('/api/ai/find-suppliers'), 'Reorder Invoice Modal must wire live Distributor Discovery');
}
