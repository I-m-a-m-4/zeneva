import assert from 'node:assert/strict';
import {
  computeCartSubtotal,
  parseFiniteNumber,
  resolveHeldSaleTotal,
  safeFiniteNumber,
  safeNonNegativeNumber,
  sanitizeCartItems,
  sanitizeHeldSales,
} from '../src/lib/pos-sanitization';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('Running POS held-sales & cart sanitization regression checks...');

check('JSON.stringify(NaN) -> null reproduction recovers real subtotal from items', () => {
  // Exact production failure mode: total was NaN when parked, JSON.stringify wrote null,
  // and on reload HeldSalesDrawer crashed calling sale.total.toLocaleString().
  const serialized = JSON.stringify([
    {
      id: 'held-innolight-1',
      items: [
        { product: { id: 'p1', name: 'Amoxil 500mg', price: 2500 }, quantity: 2 },
        { product: { id: 'p2', name: 'Paracetamol', price: 300 }, quantity: 3 },
      ],
      customer: null,
      timestamp: 1797038128755,
      total: Number.NaN,
    },
  ]);

  const hydrated = JSON.parse(serialized);
  assert.equal(hydrated[0].total, null, 'sanity: JSON round-trip turns NaN into null');

  const cleaned = sanitizeHeldSales(hydrated);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].total, 5900);
  assert.equal(typeof cleaned[0].total.toLocaleString(), 'string');
  assert.equal(resolveHeldSaleTotal(hydrated[0]), 5900);
});

check('Corrupted held sales with null/undefined/NaN total and missing items never crash', () => {
  const dirty: unknown[] = [
    null,
    undefined,
    'not-an-object',
    { id: 'h1', items: null, total: null, timestamp: null },
    { id: 'h2', items: [{ product: { id: 'p1', price: null }, quantity: 'abc' }], total: undefined, timestamp: 'bad' },
    { id: '', items: [{ product: null, quantity: 2 }], total: Number.POSITIVE_INFINITY, timestamp: -10 },
  ];

  const cleaned = sanitizeHeldSales(dirty, () => 1700000000000);
  assert.equal(cleaned.length, 3);

  for (const sale of cleaned) {
    assert.ok(sale.id.length > 0);
    assert.ok(Array.isArray(sale.items));
    assert.ok(Number.isFinite(sale.total));
    assert.ok(Number.isFinite(sale.timestamp) && sale.timestamp > 0);
    // Must never throw on render
    assert.equal(typeof sale.total.toLocaleString(), 'string');
  }

  // Round-trip back through JSON must never produce null totals
  const roundTripped = JSON.parse(JSON.stringify(cleaned));
  for (const sale of roundTripped) {
    assert.equal(typeof sale.total, 'number');
  }
});

check('Explicit zero total is preserved (e.g. 100% discounted parked sale)', () => {
  const cleaned = sanitizeHeldSales([
    {
      id: 'h-zero',
      items: [{ product: { id: 'p1', name: 'Sample', price: 1000 }, quantity: 1 }],
      total: 0,
      timestamp: 1797000000000,
    },
  ]);
  assert.equal(cleaned[0].total, 0);
});

check('sanitizeCartItems drops null/product-less entries and repairs NaN price & quantity', () => {
  const dirty = [
    null,
    { product: null, quantity: 1 },
    { product: { id: 'p1', name: 'A', price: null }, quantity: Number.NaN, originalPrice: Number.NaN },
    { product: { id: 'p2', name: 'B', price: '1500' }, quantity: '3' },
  ];

  const cleaned = sanitizeCartItems(dirty);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].product.price, 0);
  assert.equal(cleaned[0].quantity, 1);
  assert.equal(cleaned[0].originalPrice, undefined);
  assert.equal(cleaned[1].product.price, 1500);
  assert.equal(cleaned[1].quantity, 3);
  assert.equal(computeCartSubtotal(cleaned), 4500);
});

check('Numeric helpers reject null, empty string, NaN, Infinity, and negatives where required', () => {
  assert.equal(parseFiniteNumber(null), null);
  assert.equal(parseFiniteNumber(undefined), null);
  assert.equal(parseFiniteNumber(''), null);
  assert.equal(parseFiniteNumber(Number.NaN), null);
  assert.equal(parseFiniteNumber(Number.POSITIVE_INFINITY), null);
  assert.equal(parseFiniteNumber(0), 0);
  assert.equal(safeFiniteNumber(null, 5), 5);
  assert.equal(safeNonNegativeNumber(-50, 0), 0);
  assert.equal(safeNonNegativeNumber(Number.NaN, 0), 0);
  assert.equal(safeNonNegativeNumber(125.5, 0), 125.5);
});

console.log(`\nAll ${passed} POS sanitization checks passed.`);
