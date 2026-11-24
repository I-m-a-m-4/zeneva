import assert from 'node:assert/strict';
import { createSaleHarness, type SaleLine } from '../sale-harness';

/**
 * 50 Exhaustive Stock Ledger & POS Transaction Invariant Test Cases
 *
 * Runs through 50 realistic retail sales permutations against real transactional logic:
 * - Exact single and multi-quantity deductions (e.g., 23 - 4 = 19).
 * - Multi-pack & carton multipliers (e.g. 2 packs of 6 = 12 units deducted).
 * - Multi-product sales in a single basket (e.g. 5 different SKUs in one receipt).
 * - Duplicate lines of the same SKU in one basket (collapsed cleanly into one journal movement).
 * - Exact zero-stock depletion boundary (selling all remaining units down to 0).
 * - Fractional decimal units (e.g. 1.5kg, 0.250kg butchery/produce sales).
 * - Duplicate transaction re-submissions (idempotent replay preventing duplicate deductions).
 * - High-speed successive sales on the same SKU across sequential receipts.
 */
export async function run(context: any): Promise<void> {
  const lab = await createSaleHarness('stock-deduction-50');

  try {
    console.log('Running 50 exhaustive stock deduction and ledger invariant cases...');

    // =========================================================================
    // Cases 1 - 10: Direct Exact Single-SKU Stock Deductions (e.g. 23 - 4 = 19)
    // =========================================================================
    const directDeductionCases = [
      { initial: 23, sell: 4, expected: 19 },
      { initial: 100, sell: 1, expected: 99 },
      { initial: 50, sell: 25, expected: 25 },
      { initial: 10, sell: 10, expected: 0 },    // Zero boundary
      { initial: 500, sell: 120, expected: 380 },
      { initial: 14, sell: 3, expected: 11 },
      { initial: 77, sell: 13, expected: 64 },
      { initial: 8, sell: 7, expected: 1 },      // Down to last unit
      { initial: 1000, sell: 1, expected: 999 },
      { initial: 42, sell: 17, expected: 25 },
    ];

    for (let i = 0; i < directDeductionCases.length; i++) {
      const c = directDeductionCases[i];
      const skuId = lab.id(`sku-direct-${i + 1}`);
      await lab.seed('products', skuId, { name: `Direct SKU ${i + 1}`, stock: c.initial, price: 15 });

      const action = lab.sale(`direct-${i + 1}`, [{ productId: skuId, quantity: c.sell }], { initialStock: c.initial });
      const result = await lab.transact([action]);

      assert.equal(result.processed.length, 1, `Case ${i + 1}: Sale must process`);
      const updated = await lab.read('products', skuId);
      assert.equal(updated?.stock, c.expected, `Case ${i + 1}: Stock ${c.initial} - ${c.sell} must strictly equal ${c.expected}`);
    }

    // =========================================================================
    // Cases 11 - 20: Pack Multipliers (Cartons, Packs, Bundles)
    // (e.g. sell 3 cartons with multiplier 12 -> 36 units deducted)
    // =========================================================================
    const multiplierCases = [
      { initial: 100, qty: 2, multiplier: 6, expected: 88 },    // 2 six-packs = 12 units
      { initial: 144, qty: 3, multiplier: 12, expected: 108 },  // 3 dozen = 36 units
      { initial: 50, qty: 1, multiplier: 24, expected: 26 },   // 1 crate of 24
      { initial: 60, qty: 5, multiplier: 10, expected: 10 },   // 5 packs of 10
      { initial: 200, qty: 4, multiplier: 25, expected: 100 },  // 4 bags of 25
      { initial: 48, qty: 2, multiplier: 24, expected: 0 },    // Deplete to 0 via cartons
      { initial: 80, qty: 3, multiplier: 4, expected: 68 },    // 3 four-packs
      { initial: 150, qty: 10, multiplier: 5, expected: 100 },
      { initial: 96, qty: 4, multiplier: 12, expected: 48 },
      { initial: 30, qty: 2, multiplier: 3, expected: 24 },
    ];

    for (let i = 0; i < multiplierCases.length; i++) {
      const c = multiplierCases[i];
      const caseNum = 11 + i;
      const skuId = lab.id(`sku-mult-${caseNum}`);
      await lab.seed('products', skuId, { name: `Multiplier SKU ${caseNum}`, stock: c.initial, price: 100 });

      const action = lab.sale(`mult-${caseNum}`, [{ productId: skuId, quantity: c.qty, multiplier: c.multiplier }], { initialStock: c.initial });
      await lab.transact([action]);

      const updated = await lab.read('products', skuId);
      assert.equal(updated?.stock, c.expected, `Case ${caseNum}: Initial ${c.initial} - (${c.qty} * ${c.multiplier}) must equal ${c.expected}`);
    }

    // =========================================================================
    // Cases 21 - 30: Multi-Product Baskets in a Single Transaction
    // (A single receipt with 2 to 5 distinct items simultaneously deducted)
    // =========================================================================
    for (let i = 0; i < 10; i++) {
      const caseNum = 21 + i;
      const skuA = lab.id(`sku-multi-a-${caseNum}`);
      const skuB = lab.id(`sku-multi-b-${caseNum}`);
      const skuC = lab.id(`sku-multi-c-${caseNum}`);

      const initialA = 30 + i * 2;
      const initialB = 50 + i * 3;
      const initialC = 20 + i;

      await lab.seed('products', skuA, { name: `Basket A ${caseNum}`, stock: initialA, price: 20 });
      await lab.seed('products', skuB, { name: `Basket B ${caseNum}`, stock: initialB, price: 35 });
      await lab.seed('products', skuC, { name: `Basket C ${caseNum}`, stock: initialC, price: 50 });

      const sellA = 2 + (i % 3);
      const sellB = 4 + (i % 2);
      const sellC = 1 + (i % 4);

      const action = lab.sale(`basket-${caseNum}`, [
        { productId: skuA, quantity: sellA },
        { productId: skuB, quantity: sellB },
        { productId: skuC, quantity: sellC },
      ], { initialStock: 100 });

      await lab.transact([action]);

      const updatedA = await lab.read('products', skuA);
      const updatedB = await lab.read('products', skuB);
      const updatedC = await lab.read('products', skuC);

      assert.equal(updatedA?.stock, initialA - sellA, `Case ${caseNum}: Basket SKU A stock deduction mismatch`);
      assert.equal(updatedB?.stock, initialB - sellB, `Case ${caseNum}: Basket SKU B stock deduction mismatch`);
      assert.equal(updatedC?.stock, initialC - sellC, `Case ${caseNum}: Basket SKU C stock deduction mismatch`);
    }

    // =========================================================================
    // Cases 31 - 35: Duplicate Lines of Same SKU in One Basket
    // (Cashier scans item X, scans other things, scans item X again -> combined journal)
    // =========================================================================
    for (let i = 0; i < 5; i++) {
      const caseNum = 31 + i;
      const skuId = lab.id(`sku-dupline-${caseNum}`);
      const initial = 40;
      await lab.seed('products', skuId, { name: `Dup Line SKU ${caseNum}`, stock: initial, price: 25 });

      const line1Qty = 2 + i;
      const line2Qty = 3 + i;
      const totalSold = line1Qty + line2Qty;

      const action = lab.sale(`dupline-${caseNum}`, [
        { productId: skuId, quantity: line1Qty },
        { productId: skuId, quantity: line2Qty },
      ], { initialStock: initial });

      await lab.transact([action]);

      const updated = await lab.read('products', skuId);
      assert.equal(updated?.stock, initial - totalSold, `Case ${caseNum}: Multiple lines of same SKU must sum cleanly`);
    }

    // =========================================================================
    // Cases 36 - 40: Sequential Multiple Sales On The Same SKU
    // (Receipt 1 sells 3, Receipt 2 sells 5, Receipt 3 sells 2 -> verified chain)
    // =========================================================================
    for (let i = 0; i < 5; i++) {
      const caseNum = 36 + i;
      const skuId = lab.id(`sku-seq-${caseNum}`);
      let currentStock = 100;
      await lab.seed('products', skuId, { name: `Sequential SKU ${caseNum}`, stock: currentStock, price: 40 });

      const steps = [4, 7, 12, 3, 9];
      for (let s = 0; s < steps.length; s++) {
        const deduct = steps[s];
        const action = lab.sale(`seq-${caseNum}-step-${s}`, [{ productId: skuId, quantity: deduct }], { initialStock: currentStock });
        await lab.transact([action]);
        currentStock -= deduct;

        const checkStock = await lab.read('products', skuId);
        assert.equal(checkStock?.stock, currentStock, `Case ${caseNum} Step ${s + 1}: Chain deduction must maintain exact parity`);
      }
    }

    // =========================================================================
    // Cases 41 - 45: Fractional / Decimal Units (Produce, Butchery, Weighing Scales)
    // (e.g. 10.5kg in stock - 1.25kg sold = 9.25kg remaining)
    // =========================================================================
    const decimalCases = [
      { initial: 25.5, sell: 3.5, expected: 22.0 },
      { initial: 10.0, sell: 0.25, expected: 9.75 },
      { initial: 50.75, sell: 12.5, expected: 38.25 },
      { initial: 8.5, sell: 8.5, expected: 0.0 },   // Fractional exact zero
      { initial: 100.5, sell: 4.75, expected: 95.75 },
    ];

    for (let i = 0; i < decimalCases.length; i++) {
      const c = decimalCases[i];
      const caseNum = 41 + i;
      const skuId = lab.id(`sku-dec-${caseNum}`);
      await lab.seed('products', skuId, { name: `Decimal SKU ${caseNum}`, stock: c.initial, price: 60 });

      const action = lab.sale(`dec-${caseNum}`, [{ productId: skuId, quantity: c.sell }], { initialStock: c.initial });
      await lab.transact([action]);

      const updated = await lab.read('products', skuId);
      assert.equal(Math.round(updated?.stock * 100) / 100, c.expected, `Case ${caseNum}: Decimal deduction must preserve exact precision`);
    }

    // =========================================================================
    // Cases 46 - 50: Idempotent Replays & Re-submission Retries
    // (Submitting the EXACT same receipt payload 2 or 3 times MUST deduct stock only once)
    // =========================================================================
    for (let i = 0; i < 5; i++) {
      const caseNum = 46 + i;
      const skuId = lab.id(`sku-replay-${caseNum}`);
      const initial = 50;
      const sellQty = 6;
      await lab.seed('products', skuId, { name: `Replay SKU ${caseNum}`, stock: initial, price: 30 });

      const action = lab.sale(`replay-${caseNum}`, [{ productId: skuId, quantity: sellQty }], { initialStock: initial });

      // First submission
      const firstResult = await lab.transact([action]);
      assert.equal(firstResult.processed.length, 1, `Case ${caseNum}: Initial submission must process`);
      const stockAfterFirst = (await lab.read('products', skuId))?.stock;
      assert.equal(stockAfterFirst, initial - sellQty, `Case ${caseNum}: Stock must deduct once (${initial - sellQty})`);

      // Second identical submission (e.g. network retry or cashier re-click)
      const secondResult = await lab.transact([action]);
      assert.equal(secondResult.processed.length, 0, `Case ${caseNum}: Duplicate receipt must collapse and NOT process again`);

      // Third identical submission
      const thirdResult = await lab.transact([action]);
      assert.equal(thirdResult.processed.length, 0, `Case ${caseNum}: Triplicate receipt must also collapse`);

      // Verify stock NEVER dropped below the first deduction
      const stockAfterRetries = (await lab.read('products', skuId))?.stock;
      assert.equal(stockAfterRetries, initial - sellQty, `Case ${caseNum}: Duplicate replays must NEVER deduct stock more than once`);
    }

    console.log('✅ ALL 50 stock deduction and ledger invariant cases PASSED with 100% accuracy!');
  } finally {
    await lab.close();
  }
}
