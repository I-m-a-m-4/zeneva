import assert from 'node:assert/strict';
import { runForensicScan } from '../../../src/lib/forensics';
import { computeBusinessRating } from '../../../src/lib/business-rating';
import { parseMoney } from '../../../src/lib/import/normalize';
import type { LabContext } from '../sqlite-harness';

function assertNoNonFiniteNumbers(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `Non-finite number (${value}) detected at ${path}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoNonFiniteNumbers(entry, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const [k, v] of Object.entries(value)) {
      assertNoNonFiniteNumbers(v, `${path}.${k}`);
    }
  }
}

/**
 * Deterministic Property-Based Financial, Forensics & Import Math Fuzz Suite (Law 4 & Law 6)
 *
 * Exercises real production pure-math engines (`forensics.ts`, `business-rating.ts`,
 * `import/normalize.ts`) against hostile edge cases and randomized retail shifts:
 *   1. Empty store, 1-person shop (must emit PEER coverage gap, never false-accuse),
 *      and 100%-voided shifts.
 *   2. Malformed/hostile numeric values: NaN, Infinity, -0, negative totals,
 *      missing costPrice, huge Naira totals (₦999,999,999.99), future timestamps.
 *   3. `customers: null` vs `customers: []` distinction (Law 6).
 *   4. Currency & separator fuzzing in `parseMoney` (₦, #, /=, (500), 12k, 12 kg, N95, EU vs US).
 *   5. Determinism proof: identical inputs + fixed `now` must produce byte-identical verdicts.
 */
export async function run(_context: LabContext) {
  const fixedNowMs = Date.UTC(2026, 5, 15, 14, 30, 0);
  const fixedNow = new Date(fixedNowMs);

  // ── 1. Currency & Smart Import Money Parser Fuzzing ────────────────────────
  const moneyExpectations: Array<[unknown, number | null]> = [
    ['₦12,500', 12500],
    ['#12,000', 12000],
    ['N12000', 12000],
    ['1,200/=', 1200],
    ['1,200/-', 1200],
    ['(500)', -500],
    ['12k', 12000],
    ['1.5m', 1500000],
    ['12 kg', 12], // weight must NOT become 12,000
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1.500', 1500],
    ['0', 0],
    ['', null],
    [null, null],
    [undefined, null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [Number.NEGATIVE_INFINITY, null],
    ['N95 Mask', 95], // N glued to 95 parses 95 cleanly, never NaN
    ['free', null],
  ];
  for (const [raw, expected] of moneyExpectations) {
    const actual = parseMoney(raw);
    assert.equal(actual, expected, `parseMoney(${JSON.stringify(raw)}) expected ${expected}, got ${actual}`);
  }

  // ── 2. Empty Store & Solo-Shop Forensics Invariants ────────────────────────
  const emptyScan = runForensicScan({
    receipts: [],
    auditLogs: [],
    products: [],
    users: [],
    now: fixedNowMs,
  });
  assertNoNonFiniteNumbers(emptyScan, 'emptyScan');
  assert.ok(emptyScan.score >= 0 && emptyScan.score <= 100);
  assert.equal(emptyScan.findings.length, 0);

  const soloReceipts = Array.from({ length: 12 }, (_, i) => ({
    id: `solo-rec-${i}`,
    receiptNumber: `SOLO-${i}`,
    total: 5000 + i * 250,
    subtotal: 5000 + i * 250,
    discount: 0,
    status: 'paid',
    paymentMethod: 'Cash',
    createdBy: 'solo-staff-1',
    createdByName: 'Solo Clerk',
    createdAt: new Date(fixedNowMs - (i + 1) * 3_600_000).toISOString(),
    items: [{ productId: 'p1', name: 'Soap', quantity: 2, price: 2500, costPrice: 1500 }],
  }));
  const soloScan = runForensicScan({
    receipts: soloReceipts,
    auditLogs: [],
    products: [{ id: 'p1', name: 'Soap', price: 2500, costPrice: 1500, stock: 50 }],
    users: [{ id: 'solo-staff-1', name: 'Solo Clerk', role: 'vendor_operator' }],
    now: fixedNowMs,
  });
  assertNoNonFiniteNumbers(soloScan, 'soloScan');
  assert.ok(
    soloScan.coverage.some(g => g.code === 'PEER'),
    'Solo shop with <3 staff MUST disclose PEER coverage gap instead of guessing',
  );

  // ── 3. Hostile NaN / Infinity / 100%-Voided / Future-Date Forensics Fuzz ───
  const hostileReceipts = [
    {
      id: 'hostile-nan',
      total: Number.NaN,
      subtotal: Number.POSITIVE_INFINITY,
      discount: -500,
      status: 'paid',
      paymentMethod: 'Cash',
      createdBy: 'u1',
      createdAt: new Date(fixedNowMs + 86_400_000 * 10).toISOString(), // future-dated!
      items: [{ productId: 'p1', name: 'Glitch', quantity: Number.NaN, price: Number.POSITIVE_INFINITY, costPrice: -10 }],
    },
    {
      id: 'hostile-void-only',
      total: 0,
      subtotal: 0,
      status: 'voided',
      paymentMethod: 'Cash',
      createdBy: 'u2',
      createdAt: 'not-a-real-date',
      items: [],
    },
    {
      id: 'hostile-huge',
      total: 999_999_999.99,
      subtotal: 999_999_999.99,
      status: 'paid',
      paymentMethod: 'Transfer',
      createdBy: 'u3',
      createdAt: { seconds: Math.floor(fixedNowMs / 1000) - 3600 },
      items: [{ productId: 'p2', name: 'Bulk', quantity: 1000, price: 999_999.999, costPrice: 500_000 }],
    },
  ];
  const hostileScanA = runForensicScan({
    receipts: hostileReceipts,
    auditLogs: [
      { id: 'l1', action: 'sale.void', userId: 'u2', userName: 'Void Clerk', createdAt: new Date(fixedNowMs - 1000).toISOString(), details: { total: Number.NaN } },
      { id: 'l2', action: 'product.update', userId: 'u1', userName: 'Price Clerk', createdAt: null, details: { changes: { price: { from: 5000, to: 1 } } } },
    ],
    products: [
      { id: 'p1', name: 'Glitch', price: Number.NaN, costPrice: Number.NEGATIVE_INFINITY, stock: -999 },
      { id: 'p2', name: 'Bulk', price: 999_999.999, costPrice: 500_000, stock: 0 },
    ],
    users: [
      { id: 'u1', name: 'Price Clerk', role: 'vendor_operator' },
      { id: 'u2', name: 'Void Clerk', role: 'vendor_operator' },
      { id: 'u3', name: 'Bulk Clerk', role: 'manager' },
    ],
    now: fixedNowMs,
  });
  const hostileScanB = runForensicScan({
    receipts: hostileReceipts,
    auditLogs: [
      { id: 'l1', action: 'sale.void', userId: 'u2', userName: 'Void Clerk', createdAt: new Date(fixedNowMs - 1000).toISOString(), details: { total: Number.NaN } },
      { id: 'l2', action: 'product.update', userId: 'u1', userName: 'Price Clerk', createdAt: null, details: { changes: { price: { from: 5000, to: 1 } } } },
    ],
    products: [
      { id: 'p1', name: 'Glitch', price: Number.NaN, costPrice: Number.NEGATIVE_INFINITY, stock: -999 },
      { id: 'p2', name: 'Bulk', price: 999_999.999, costPrice: 500_000, stock: 0 },
    ],
    users: [
      { id: 'u1', name: 'Price Clerk', role: 'vendor_operator' },
      { id: 'u2', name: 'Void Clerk', role: 'vendor_operator' },
      { id: 'u3', name: 'Bulk Clerk', role: 'manager' },
    ],
    now: fixedNowMs,
  });
  assertNoNonFiniteNumbers(hostileScanA, 'hostileScan');
  assert.ok(hostileScanA.score >= 0 && hostileScanA.score <= 100);
  assert.deepEqual(
    { score: hostileScanA.score, exposure: hostileScanA.exposure, ids: hostileScanA.findings.map(f => f.id) },
    { score: hostileScanB.score, exposure: hostileScanB.exposure, ids: hostileScanB.findings.map(f => f.id) },
    'Forensic scans with identical input and fixed `now` MUST be 100% deterministic (Law 4)',
  );

  // ── 4. Randomized 120-Iteration Business Rating Property Fuzzing ───────────
  let seed = 0x13579bdf;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Law 6 null vs [] check
  const nullCustomersRating = computeBusinessRating({
    products: [{ id: 'p1', name: 'A', price: 1000, costPrice: 600, stock: 10 } as any],
    receipts: [
      {
        id: 'r1',
        total: 1000,
        subtotal: 1000,
        discount: 0,
        createdAt: new Date(fixedNowMs - 86_400_000).toISOString(),
        items: [{ productId: 'p1', name: 'A', quantity: 1, price: 1000, costPrice: 600 }],
      } as any,
    ],
    customers: null,
    now: fixedNow,
  });
  assertNoNonFiniteNumbers(nullCustomersRating, 'nullCustomersRating');
  assert.equal(nullCustomersRating.facts.customersKnown, false, 'customers: null must keep customersKnown = false (Law 6)');

  for (let iter = 0; iter < 120; iter++) {
    const productCount = Math.floor(rand() * 12);
    const products = Array.from({ length: productCount }, (_, i) => {
      const price = iter % 11 === 0 ? 0 : Math.round(rand() * 50_000 * 100) / 100;
      const costPrice = iter % 7 === 0 ? undefined : Math.round(price * (0.3 + rand() * 0.9) * 100) / 100;
      return { id: `fp-${i}`, name: `Fuzz Product ${i}`, price, costPrice, stock: Math.floor(rand() * 100) - 5 } as any;
    });
    const receiptCount = Math.floor(rand() * 25);
    const receipts = Array.from({ length: receiptCount }, (_, r) => {
      const daysAgo = Math.floor(rand() * 65);
      const itemCount = Math.floor(rand() * 4) + 1;
      const items = Array.from({ length: itemCount }, () => {
        const p = products[Math.floor(rand() * Math.max(1, products.length))];
        const price = p ? p.price : Math.round(rand() * 5000);
        return {
          productId: p?.id || 'orphan',
          name: p?.name || 'Orphan',
          quantity: Math.floor(rand() * 5) + 1,
          price,
          costPrice: p?.costPrice,
        };
      });
      const subtotal = items.reduce((s, it) => s + it.price * it.quantity, 0);
      const discount = rand() < 0.25 ? Math.round(subtotal * rand() * 0.4 * 100) / 100 : 0;
      return {
        id: `fr-${iter}-${r}`,
        total: Math.max(0, subtotal - discount),
        subtotal,
        discount,
        customer: rand() < 0.6 ? { id: `fc-${Math.floor(rand() * 6)}`, name: 'Buyer' } : undefined,
        createdAt: new Date(fixedNowMs - daysAgo * 86_400_000).toISOString(),
        items,
      } as any;
    });
    const customers =
      iter % 3 === 0
        ? null
        : Array.from({ length: Math.floor(rand() * 10) }, (_, c) => ({ id: `fc-${c}`, name: `Cust ${c}` } as any));

    const rating = computeBusinessRating({ products, receipts, customers, now: fixedNow });
    assertNoNonFiniteNumbers(rating, `rating[iter=${iter}]`);
    if (rating.score !== null) {
      assert.ok(rating.score >= 0 && rating.score <= 100, `Rating score out of bounds: ${rating.score}`);
    }
    for (const pillar of rating.pillars) {
      assert.ok(pillar.score >= 0 && pillar.score <= 100, `Pillar ${pillar.key} score out of bounds: ${pillar.score}`);
      assert.ok(pillar.headroom >= 0 && pillar.headroom <= 100, `Pillar ${pillar.key} headroom out of bounds: ${pillar.headroom}`);
    }
  }
}

