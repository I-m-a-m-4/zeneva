import assert from 'node:assert/strict';
import type { CartItem, Product, Receipt } from '../src/types';
import {
  findProductByScanCode,
  formatCartItemDisplayName,
  formatStockBreakdown,
  getCartItemId,
  getProductCartBaseUnits,
  hasWholesalePrice,
  isWholesaleCustomer,
  normalizeMultiplier,
  repriceCartForTier,
  resolveBaseUnitsSold,
  resolveCatalogUnitPrice,
  resolveReceiptLineUnitCost,
  resolveUomCost,
  resolveUomPrice,
  resolveVariantUomConversions,
  sanitizeOptionalUomPrice,
  sanitizeUomConversions,
} from '../src/lib/uom';
import {
  aggregateItems,
  aggregateWholesaleInsights,
  filterReceiptsByTier,
  findMarginLeaks,
  summarisePeriod,
} from '../src/lib/reports-aggregates';
import { computeBusinessRating } from '../src/lib/business-rating';
import { calculateProductDemandForecast } from '../src/lib/demand-forecasting';
import { runForensicScan } from '../src/lib/forensics';
import { applyQueuedProductActions } from '../src/lib/product-write-guards';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err?.message || err}`);
  }
}

console.log('\nPharmacy UoM & Variant Verification Suite\n');

const paracetamol: Product = {
  id: 'prod-pcm',
  businessId: 'biz-pharm',
  name: 'Paracetamol 500mg',
  sku: 'PCM-500-SACH',
  barcode: '615000000001',
  category: 'Analgesics',
  price: 200, // per Sachet
  costPrice: 150, // per Sachet
  stock: 124, // Sachets on shelf
  type: 'single',
  baseUnit: 'Sachet',
  uomConversions: [
    { unitName: 'Pack', multiplier: 10, price: 1800, barcode: '615000000010' },
    { unitName: 'Carton', multiplier: 100 }, // blank optional price -> auto 20,000
  ],
};

// ── 1. Optional UoM Price Sanitization & Auto-Pricing ─────────────────────────

test('Blank, null, undefined, NaN, and legacy 0 UoM prices never produce ₦0 free packs', () => {
  assert.equal(sanitizeOptionalUomPrice(''), undefined);
  assert.equal(sanitizeOptionalUomPrice(null), undefined);
  assert.equal(sanitizeOptionalUomPrice(undefined), undefined);
  assert.equal(sanitizeOptionalUomPrice(Number.NaN), undefined);
  assert.equal(sanitizeOptionalUomPrice(0), undefined);
  assert.equal(sanitizeOptionalUomPrice(-50), undefined);
  assert.equal(sanitizeOptionalUomPrice(1800), 1800);

  // Legacy corrupted product saved with price: 0 must auto-price to 200 * 10 = 2000
  assert.equal(resolveUomPrice(200, 10, 0), 2000);
  assert.equal(resolveUomPrice(200, 10, undefined), 2000);
  assert.equal(resolveUomPrice(200, 10, ''), 2000);
  // Explicit bulk discount price is preserved
  assert.equal(resolveUomPrice(200, 10, 1800), 1800);
  // Carton with no explicit price auto-prices to 200 * 100 = 20,000
  assert.equal(resolveCatalogUnitPrice(paracetamol, 'Carton', 100), 20000);
  assert.equal(resolveCatalogUnitPrice(paracetamol, 'Pack', 10), 1800);
  assert.equal(resolveCatalogUnitPrice(paracetamol, undefined, 1), 200);
});

test('sanitizeUomConversions strips blank prices/barcodes, trims names, and deduplicates', () => {
  const cleaned = sanitizeUomConversions([
    { unitName: ' Pack ', multiplier: 10, price: 0, barcode: ' 615000000010 ' },
    { unitName: 'pack', multiplier: 10, price: 1900 }, // duplicate name (case-insensitive)
    { unitName: 'Carton', multiplier: 100, price: 17500, barcode: '   ' },
    { unitName: '   ', multiplier: 5 }, // empty unitName dropped
  ]);
  assert.equal(cleaned.length, 2);
  assert.deepEqual(cleaned[0], { unitName: 'Pack', multiplier: 10, barcode: '615000000010' });
  assert.equal('price' in cleaned[0], false); // Firestore-safe: no undefined key
  assert.deepEqual(cleaned[1], { unitName: 'Carton', multiplier: 100, price: 17500 });
  assert.equal('barcode' in cleaned[1], false);
});

// ── 2. Unit Cost & Legacy Receipt Repair ──────────────────────────────────────

test('resolveUomCost & resolveReceiptLineUnitCost scale cost cleanly without double-multiplying', () => {
  assert.equal(resolveUomCost(150, 10), 1500);
  assert.equal(resolveUomCost(150, 1), 150);

  // Modern Pack receipt stamped with unitCostIncludesMultiplier: true -> stays 1500
  assert.equal(
    resolveReceiptLineUnitCost(
      { costPrice: 1500, multiplier: 10, unitCostIncludesMultiplier: true },
      paracetamol,
    ),
    1500,
  );

  // Legacy corrupted Pack receipt saved pre-fix (costPrice = 150 = base cost, multiplier = 10) -> repaired to 1500
  assert.equal(
    resolveReceiptLineUnitCost({ costPrice: 150, multiplier: 10 }, paracetamol),
    1500,
  );

  // Legacy receipt missing costPrice -> falls back to product.costPrice * multiplier = 1500
  assert.equal(
    resolveReceiptLineUnitCost({ multiplier: 10 }, paracetamol),
    1500,
  );

  // Standard non-UoM receipt -> unchanged
  assert.equal(
    resolveReceiptLineUnitCost({ costPrice: 150, multiplier: 1 }, paracetamol),
    150,
  );
});

// ── 3. Reports, Margin Leaks & Business Rating Accuracy ───────────────────────

test('Reports (aggregateItems, summarisePeriod, findMarginLeaks) compute exact Pack + Sachet COGS, profit, and base units', () => {
  const now = new Date('2026-12-03T10:00:00Z');
  const receipts: Receipt[] = [
    {
      id: 'rec-1',
      businessId: 'biz-pharm',
      receiptNumber: 'REC-001',
      items: [
        {
          productId: paracetamol.id,
          name: 'Paracetamol 500mg (Pack)',
          quantity: 1,
          unit: 'Pack',
          multiplier: 10,
          price: 1800,
          costPrice: 1500,
          unitCostIncludesMultiplier: true,
          priceOverridden: false,
          listPrice: 1800,
        },
        {
          productId: paracetamol.id,
          name: 'Paracetamol 500mg',
          quantity: 2,
          unit: null,
          multiplier: 1,
          price: 200,
          costPrice: 150,
          unitCostIncludesMultiplier: true,
          priceOverridden: false,
          listPrice: 200,
        },
      ],
      subtotal: 2200,
      tax: 0,
      discount: 0,
      total: 2200,
      paymentMethod: 'Cash',
      status: 'paid',
      createdAt: now,
    },
  ];

  const { items } = aggregateItems(receipts, [paracetamol]);
  assert.equal(items.length, 1);
  assert.equal(items[0].units, 12); // 10 sachets + 2 sachets
  assert.equal(items[0].revenue, 2200);
  assert.equal(items[0].cost, 1800); // 1500 + 300 (NOT 150 + 300 = 450!)
  assert.equal(items[0].profit, 400); // NOT 1750 fake profit!
  assert.ok(Math.abs((items[0].marginPct ?? 0) - (400 / 2200) * 100) < 0.01);
  assert.equal(items[0].overriddenUnits, 0);

  const summary = summarisePeriod(receipts, [paracetamol]);
  assert.equal(summary.units, 12);
  assert.equal(summary.revenue, 2200);
  assert.equal(summary.profit, 400);

  // Business Rating margin pillar uses true Pack COGS (1800), not 150
  const rating = computeBusinessRating({
    products: [paracetamol],
    receipts,
    customers: [],
    now,
  });
  assert.equal(rating.facts.revenue, 2200);
  assert.equal(rating.facts.cogs, 1800);
  assert.equal(rating.facts.grossProfit, 400);
  assert.ok(Math.abs(rating.facts.marginPct - (400 / 2200) * 100) < 0.01);
});

test('Below-cost Pack sale is flagged in findMarginLeaks with accurate loss', () => {
  const lossReceipt: Receipt = {
    id: 'rec-loss',
    businessId: 'biz-pharm',
    items: [
      {
        productId: paracetamol.id,
        name: 'Paracetamol 500mg (Pack)',
        quantity: 2,
        unit: 'Pack',
        multiplier: 10,
        price: 1200, // ₦300 below Pack cost (₦1,500)
        costPrice: 1500,
        unitCostIncludesMultiplier: true,
        priceOverridden: true,
        listPrice: 1800,
      },
    ],
    subtotal: 2400,
    tax: 0,
    discount: 0,
    total: 2400,
    paymentMethod: 'Cash',
    status: 'paid',
    createdAt: new Date('2026-12-03T10:00:00Z'),
  };

  const { items } = aggregateItems([lossReceipt], [paracetamol]);
  const leaks = findMarginLeaks(items, [lossReceipt]);
  assert.equal(leaks.belowCost.length, 1);
  assert.equal(leaks.totalBelowCostLoss, 600); // 2 Packs × ₦300 loss
  assert.equal(leaks.overrides.length, 1);
  assert.equal(leaks.totalOverrideGiveaway, 1200); // 2 Packs × (1800 - 1200)
});

// ── 4. Demand Forecasting with Multiplier ─────────────────────────────────────

test('Demand forecast counts Pack sales in base units (10 Packs = 100 Sachets)', () => {
  const recentDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const lowStockDrug: Product = { ...paracetamol, stock: 20 }; // 20 sachets left
  const packReceipt: Receipt = {
    id: 'rec-df',
    businessId: 'biz-pharm',
    items: [
      {
        productId: paracetamol.id,
        name: 'Paracetamol 500mg (Pack)',
        quantity: 10,
        unit: 'Pack',
        multiplier: 10,
        price: 1800,
        costPrice: 1500,
        unitCostIncludesMultiplier: true,
      },
    ],
    subtotal: 18000,
    tax: 0,
    discount: 0,
    total: 18000,
    paymentMethod: 'Cash',
    status: 'paid',
    createdAt: recentDate,
  };

  const forecast = calculateProductDemandForecast(lowStockDrug, [packReceipt], 14, 30);
  assert.equal(forecast.unitsSoldWindow, 100); // NOT 10!
  assert.equal(forecast.dailyVelocity, 3.33); // 100 / 30 = 3.33 sachets/day
  assert.equal(forecast.daysRemaining, 6); // 20 / 3.33 = 6 days (NOT 60 days!)
});

// ── 5. Loss-Prevention Forensics D3 & D4 on Pack Sales ────────────────────────

test('Forensics does NOT falsely accuse cashiers on normal Pack sales, and DOES catch real Pack price cuts & below-cost Pack sales', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z');
  const honestCashier = { id: 'u-honest', name: 'Amina', role: 'vendor_operator' };
  const rogueCashier = { id: 'u-rogue', name: 'Tunde', role: 'vendor_operator' };

  const mkPackReceipt = (
    id: string,
    staffId: string,
    price: number,
    overridden: boolean,
    minutesAgo: number,
  ) => ({
    id,
    receiptNumber: id,
    createdBy: staffId,
    createdAt: nowMs - minutesAgo * 60_000,
    status: 'paid',
    total: price,
    subtotal: price,
    tax: 0,
    discount: 0,
    paymentMethod: 'Cash',
    items: [
      {
        productId: paracetamol.id,
        name: 'Paracetamol 500mg (Pack)',
        quantity: 1,
        unit: 'Pack',
        multiplier: 10,
        price,
        costPrice: 1500,
        unitCostIncludesMultiplier: true,
        priceOverridden: overridden,
        listPrice: 1800,
      },
    ],
  });

  // Honest cashier sells 8 Packs at official bulk Pack price ₦1,800 (priceOverridden: false)
  const honestReceipts = Array.from({ length: 8 }, (_, i) =>
    mkPackReceipt(`h-${i}`, honestCashier.id, 1800, false, (i + 1) * 15),
  );
  // Rogue cashier manually overrides 4 Packs down to ₦1,200 (below ₦1,500 cost AND ₦600 below ₦1,800 list!)
  const rogueReceipts = Array.from({ length: 4 }, (_, i) =>
    mkPackReceipt(`r-${i}`, rogueCashier.id, 1200, true, (i + 1) * 20),
  );

  const report = runForensicScan({
    receipts: [...honestReceipts, ...rogueReceipts],
    auditLogs: [],
    products: [paracetamol],
    users: [honestCashier, rogueCashier],
    currency: '₦',
    now: nowMs,
  });

  const honestD3 = report.findings.filter((f) => f.code === 'D3' && f.suspects.some((s) => s.id === honestCashier.id));
  const honestD4 = report.findings.filter((f) => f.code === 'D4' && f.suspects.some((s) => s.id === honestCashier.id));
  assert.equal(honestD3.length, 0);
  assert.equal(honestD4.length, 0);

  const rogueD3 = report.findings.find((f) => f.code === 'D3' && f.suspects.some((s) => s.id === rogueCashier.id));
  const rogueD4 = report.findings.find((f) => f.code === 'D4' && f.suspects.some((s) => s.id === rogueCashier.id));
  assert.ok(rogueD3, 'Expected D3 below-cost finding for rogue Pack sales');
  assert.equal(rogueD3.exposure, 1200); // 4 × (1500 - 1200)
  assert.ok(rogueD4, 'Expected D4 price-override finding for rogue Pack sales');
  assert.equal(rogueD4.exposure, 2400); // 4 × (1800 - 1200)
});

// ── 6. Mixed Pack + Sachet Cart Stock Guards & Cart IDs ───────────────────────

test('Mixed Pack + Sachet cart lines share canonical IDs and combined base-unit stock checks', () => {
  const packLine: CartItem = {
    product: { ...paracetamol, price: 1800 },
    quantity: 1,
    unit: 'Pack',
    multiplier: 10,
    originalPrice: 1800,
    isPriceOverride: false,
  };
  const sachetLine: CartItem = {
    product: paracetamol,
    quantity: 5,
    multiplier: 1,
    originalPrice: 200,
    isPriceOverride: false,
  };
  const serialLine: CartItem = {
    product: paracetamol,
    quantity: 1,
    selectedSerialNumber: 'SN-99',
  };

  assert.equal(getCartItemId(packLine), 'prod-pcm-Pack');
  assert.equal(getCartItemId(sachetLine), 'prod-pcm');
  assert.equal(getCartItemId(serialLine), 'prod-pcm-SN-99');

  const cart = [packLine, sachetLine];
  assert.equal(getProductCartBaseUnits(cart, paracetamol.id), 15); // 10 + 5 = 15 sachets
  assert.equal(getProductCartBaseUnits(cart, paracetamol.id, getCartItemId(sachetLine)), 10);
});

// ── 7. Variant + UoM Inheritance, Pack Barcode Scan & Stock Breakdown ─────────

test('Variant UoM inheritance avoids copying parent Pack price onto differently priced dosage variants', () => {
  const samePriceChild = resolveVariantUomConversions(200, 200, paracetamol.uomConversions);
  assert.equal(samePriceChild?.length, 2);
  assert.equal(samePriceChild?.[0].price, 1800); // same base price keeps Pack bulk price
  assert.equal(samePriceChild?.[0].barcode, undefined); // never clones parent barcode onto child

  const higherDosageChild = resolveVariantUomConversions(200, 350, paracetamol.uomConversions);
  assert.equal(higherDosageChild?.length, 2);
  assert.equal(higherDosageChild?.[0].price, undefined); // auto-prices 10 × 350 = 3500 instead of 1800!
  assert.equal(
    resolveCatalogUnitPrice({ price: 350, uomConversions: higherDosageChild }, 'Pack', 10),
    3500,
  );
});

test('findProductByScanCode resolves Pack box barcode directly to Pack UoM and base SKU to base unit', () => {
  const packScan = findProductByScanCode([paracetamol], '615000000010');
  assert.ok(packScan);
  assert.equal(packScan.product.id, paracetamol.id);
  assert.equal(packScan.uom?.unitName, 'Pack');
  assert.equal(packScan.uom?.multiplier, 10);

  const baseScan = findProductByScanCode([paracetamol], 'PCM-500-SACH');
  assert.ok(baseScan);
  assert.equal(baseScan.product.id, paracetamol.id);
  assert.equal(baseScan.uom, null);
});

test('formatStockBreakdown & formatCartItemDisplayName format pharmacy stock cleanly', () => {
  assert.equal(
    formatStockBreakdown(124, 'Sachet', [{ unitName: 'Pack', multiplier: 10 }]),
    '12 Pack + 4 Sachet',
  );
  assert.equal(
    formatStockBreakdown(120, 'Sachet', [{ unitName: 'Pack', multiplier: 10 }]),
    '12 Pack',
  );
  assert.equal(
    formatStockBreakdown(245, 'Sachet', paracetamol.uomConversions),
    '2 Carton, 4 Pack + 5 Sachet',
  );
  assert.equal(
    formatStockBreakdown(4, 'Sachet', [{ unitName: 'Pack', multiplier: 10 }]),
    null,
  );
  assert.equal(
    formatStockBreakdown(-5, 'Sachet', [{ unitName: 'Pack', multiplier: 10 }]),
    null,
  );
  assert.equal(formatCartItemDisplayName('Paracetamol 500mg', 'Pack'), 'Paracetamol 500mg (Pack)');
  assert.equal(formatCartItemDisplayName('Paracetamol 500mg (Pack)', 'Pack'), 'Paracetamol 500mg (Pack)');
});

// ── 8. Offline Optimistic Stock Overlay & Normalize Guards ──────────────────────

test('applyQueuedProductActions accurately composes offline Pack sales + Pack restocks', () => {
  const next = applyQueuedProductActions(
    [{ ...paracetamol, stock: 100 }],
    [
      {
        type: 'complete-sale',
        payload: {
          receiptData: {
            items: [{ productId: paracetamol.id, quantity: 2, multiplier: 10 }],
          },
        },
      },
      {
        type: 'adjust-stock',
        payload: {
          productId: paracetamol.id,
          delta: 50, // +5 Packs
        },
      },
    ],
  );
  assert.equal(next[0].stock, 130); // 100 - 20 + 50
  assert.equal(normalizeMultiplier(undefined), 1);
  assert.equal(normalizeMultiplier(0), 1);
  assert.equal(resolveBaseUnitsSold({ quantity: 3, multiplier: 10 }), 30);
});

// ── 9. Retail <-> Wholesale Pricing & Live Cart Tier Switching ────────────────

test('Retail <-> Wholesale pricing resolves Sachet, Pack, Carton, and retail fallback accurately', () => {
  const drugWithWholesale: Product = {
    ...paracetamol,
    wholesalePrice: 175,
    uomConversions: [
      { unitName: 'Pack', multiplier: 10, price: 1800, wholesalePrice: 1650, barcode: '615000000010' },
      { unitName: 'Carton', multiplier: 100 }, // blank wholesale -> 175 * 100 = 17,500
    ],
  };
  const retailOnlyItem: Product = {
    ...paracetamol,
    id: 'prod-retail-only',
    price: 500,
    wholesalePrice: undefined,
    uomConversions: [{ unitName: 'Pack', multiplier: 5, price: 2400 }],
  };

  assert.equal(resolveCatalogUnitPrice(drugWithWholesale, undefined, 1, 'retail'), 200);
  assert.equal(resolveCatalogUnitPrice(drugWithWholesale, undefined, 1, 'wholesale'), 175);
  assert.equal(resolveCatalogUnitPrice(drugWithWholesale, 'Pack', 10, 'retail'), 1800);
  assert.equal(resolveCatalogUnitPrice(drugWithWholesale, 'Pack', 10, 'wholesale'), 1650);
  assert.equal(resolveCatalogUnitPrice(drugWithWholesale, 'Carton', 100, 'retail'), 20000);
  assert.equal(resolveCatalogUnitPrice(drugWithWholesale, 'Carton', 100, 'wholesale'), 17500);

  // Items with no wholesale price cleanly fall back to retail (never ₦0!)
  assert.equal(resolveCatalogUnitPrice(retailOnlyItem, undefined, 1, 'wholesale'), 500);
  assert.equal(resolveCatalogUnitPrice(retailOnlyItem, 'Pack', 5, 'wholesale'), 2400);
  assert.equal(hasWholesalePrice(drugWithWholesale, 'Pack'), true);
  assert.equal(hasWholesalePrice(retailOnlyItem), false);
  assert.equal(isWholesaleCustomer({ tags: ['wholesale', 'pays-monthly'] }), true);
  assert.equal(isWholesaleCustomer({ tags: ['walk-in'] }), false);
});

test('repriceCartForTier switches cart between Retail and Wholesale while preserving manual overrides', () => {
  const drugWithWholesale: Product = {
    ...paracetamol,
    wholesalePrice: 175,
    uomConversions: [
      { unitName: 'Pack', multiplier: 10, price: 1800, wholesalePrice: 1650 },
    ],
  };
  const cart: CartItem[] = [
    {
      product: { ...drugWithWholesale, price: 1800 },
      quantity: 2,
      unit: 'Pack',
      multiplier: 10,
      priceTier: 'retail',
      originalPrice: 1800,
      isPriceOverride: false,
    },
    {
      product: { ...drugWithWholesale, price: 160 }, // manual cashier override
      quantity: 5,
      multiplier: 1,
      priceTier: 'retail',
      originalPrice: 200,
      isPriceOverride: true,
    },
  ];

  const wsCart = repriceCartForTier(cart, [drugWithWholesale], 'wholesale');
  assert.equal(wsCart[0].product.price, 1650);
  assert.equal(wsCart[0].originalPrice, 1650);
  assert.equal(wsCart[0].isPriceOverride, false);
  assert.equal(wsCart[0].priceTier, 'wholesale');
  // Manual override preserved!
  assert.equal(wsCart[1].product.price, 160);
  assert.equal(wsCart[1].isPriceOverride, true);
  assert.equal(wsCart[1].originalPrice, 175);

  const backToRetail = repriceCartForTier(wsCart, [drugWithWholesale], 'retail');
  assert.equal(backToRetail[0].product.price, 1800);
  assert.equal(backToRetail[0].isPriceOverride, false);
  assert.equal(backToRetail[1].product.price, 160);
  assert.equal(backToRetail[1].isPriceOverride, true);
});

test('aggregateWholesaleInsights & filterReceiptsByTier accurately split Retail/Wholesale, Packs, Buyers, and Cashier Watch', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const drug: Product = {
    ...paracetamol,
    wholesalePrice: 175,
    uomConversions: [{ unitName: 'Pack', multiplier: 10, price: 1800, wholesalePrice: 1650 }],
  };
  const retailReceipt: Receipt = {
    id: 'r-ret-1',
    businessId: 'biz-1',
    receiptNumber: 'R-1',
    priceTier: 'retail',
    createdBy: 'u-1',
    createdAt: new Date('2026-12-03T09:00:00Z'),
    status: 'paid',
    paymentMethod: 'Cash',
    subtotal: 600,
    tax: 0,
    discount: 0,
    total: 600,
    items: [
      { productId: drug.id, name: 'Paracetamol 500mg', quantity: 3, multiplier: 1, priceTier: 'retail', price: 200, costPrice: 150, unitCostIncludesMultiplier: true },
    ],
  };
  const wsReceipt: Receipt = {
    id: 'r-ws-1',
    businessId: 'biz-1',
    receiptNumber: 'W-1',
    priceTier: 'wholesale',
    createdBy: 'u-1',
    createdAt: new Date('2026-12-01T09:00:00Z'),
    status: 'paid',
    paymentMethod: 'Bank Transfer',
    customerId: 'c-1',
    customer: { id: 'c-1', name: 'Mercy Pharmacy', email: 'mercy@pharmacy.example' },
    subtotal: 3300,
    tax: 0,
    discount: 0,
    total: 3300,
    items: [
      { productId: drug.id, name: 'Paracetamol 500mg (Pack)', quantity: 2, unit: 'Pack', multiplier: 10, priceTier: 'wholesale', price: 1650, costPrice: 1500, unitCostIncludesMultiplier: true },
    ],
  };

  assert.equal(filterReceiptsByTier([retailReceipt, wsReceipt], 'retail').length, 1);
  assert.equal(filterReceiptsByTier([retailReceipt, wsReceipt], 'wholesale').length, 1);

  const insights = aggregateWholesaleInsights(
    [retailReceipt, wsReceipt],
    [drug],
    [{ id: 'u-1', name: 'Chidi', role: 'vendor_operator' } as any],
    now,
  );
  assert.equal(insights.retail.revenue, 600);
  assert.equal(insights.retail.profit, 150);
  assert.equal(insights.wholesale.revenue, 3300);
  assert.equal(insights.wholesale.profit, 300);
  assert.equal(insights.wholesaleDiscountValue, 300); // 2 × (1800 - 1650)
  assert.equal(insights.packaging.loose.baseUnits, 3);
  assert.equal(insights.packaging.bulk.baseUnits, 20);
  assert.equal(insights.topBuyers[0].name, 'Mercy Pharmacy');
  assert.equal(insights.topBuyers[0].daysSinceLastOrder, 2);
  assert.equal(insights.staffWholesale[0].flagged, false);
});

console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
