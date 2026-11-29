import assert from 'node:assert/strict';
import { createSaleHarness } from '../sale-harness';

/**
 * Live Firestore Emulator Race: Concurrent Sales + Atomic Restocks + Stale Edit Replay
 *
 * Races real Firestore transactions on the same SKU:
 *   - 3 concurrent POS sales (-1, -2, -1 = -4 units)
 *   - 2 concurrent `adjust-stock` restocks (+6, +3 = +9 units)
 *   - 1 price-only Quick Edit (price 1 -> 5500)
 *   - 1 delayed 5-hour-old legacy full-form `update-product` carrying stale `stock: 6` + `imageUrl`
 *
 * Proves on real Firestore transaction retry semantics:
 *   - Final stock === 6 + 9 - 4 === 11 (zero lost sales, zero stale stock clobber)
 *   - Final price === 5500 & imageUrl saved cleanly
 *   - Every ledger row's `previousStock -> closingStock` deltas sum cleanly to `11 - 6 = +5`
 *   - Replaying the same `adjust-stock` action ID is strictly idempotent (no double restock)
 */
export async function run(_context: any): Promise<void> {
  const lab = await createSaleHarness('concurrent-edit-sale-race');
  try {
    const productId = lab.id('sweetsense-sku');
    await lab.seed('products', productId, {
      name: 'SWEETSENSE COTTON PADS 120PCS',
      stock: 6,
      price: 1,
      imageUrl: '',
    });

    // Establish initial server updatedAt via price update (1 -> 5500)
    const priceRes = await lab.updateProduct(lab.id('price-edit'), productId, { price: 5500 });
    assert.equal(priceRes.written, true);
    assert.equal((await lab.read('products', productId))?.price, 5500);

    const sale1 = lab.sale('race-s1', [{ productId, quantity: 1 }], { initialStock: 6 });
    const sale2 = lab.sale('race-s2', [{ productId, quantity: 2 }], { initialStock: 6 });
    const sale3 = lab.sale('race-s3', [{ productId, quantity: 1 }], { initialStock: 6 });
    const restockId1 = lab.id('restock-1');
    const restockId2 = lab.id('restock-2');
    const staleId = lab.id('stale-photo-form');

    // Race all 6 concurrent writers + a 5-hour-old stale multi-field form flush simultaneously!
    const fiveHoursAgoMs = Date.now() - 5 * 3600 * 1000;
    const outcomes = await Promise.allSettled([
      lab.transact([sale1]),
      lab.transact([sale2]),
      lab.transact([sale3]),
      lab.adjustStock(restockId1, productId, 6, 'Full Edit Page restock (+6)'),
      lab.adjustStock(restockId2, productId, 3, 'PO restock (+3)'),
      lab.updateProduct(
        staleId,
        productId,
        { stock: 6, imageUrl: 'https://ik.imagekit.io/zeneva/sweetsense.jpg' },
        { actionTimestampMs: fiveHoursAgoMs, description: 'Stale morning Edit Product flush' },
      ),
    ]);

    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') throw outcome.reason;
    }

    const finalDoc = await lab.read('products', productId);
    assert.equal(finalDoc?.stock, 11, 'Stock must equal 6 + (6 + 3) - (1 + 2 + 1) = 11 with zero stale overwrite');
    assert.equal(finalDoc?.price, 5500, 'Price must stay 5500');
    assert.equal(
      finalDoc?.imageUrl,
      'https://ik.imagekit.io/zeneva/sweetsense.jpg',
      'Non-stock field (imageUrl) from the update must still apply cleanly',
    );

    // Replay the exact same adjust-stock action ID: must be a strict no-op (idempotent!)
    const replayRes = await lab.adjustStock(restockId1, productId, 6, 'Duplicate replay');
    assert.equal(replayRes.applied, false);
    assert.equal((await lab.read('products', productId))?.stock, 11, 'Replayed adjust-stock must never double-add');

    // Verify every stock movement was logged in inventory_transactions with exact net delta (+5)
    const journals = await lab.list('inventory_transactions');
    assert.equal(journals.length, 5, 'Expected 3 sale rows + 2 adjust-stock rows (0 stale stock rows)');
    const netDelta = journals.reduce((sum, row) => {
      const sign = row.data.type === 'in' ? 1 : -1;
      assert.equal(row.data.closingStock - row.data.previousStock, sign * row.data.quantity);
      return sum + sign * row.data.quantity;
    }, 0);
    assert.equal(netDelta, 5, 'Ledger net delta must equal finalStock - initialStock (11 - 6 = +5)');

    // Verify intentional Stock Take (stock-only) computes exact live delta (15 - 11 = +4)
    const stockTakeRes = await lab.updateProduct(
      lab.id('stock-take-final'),
      productId,
      { stock: 15 },
      { actionTimestampMs: fiveHoursAgoMs, description: 'Visual Stock Take' },
    );
    assert.equal(stockTakeRes.droppedStaleStock, false);
    assert.equal(stockTakeRes.ledgerDiff, 4);
    assert.equal((await lab.read('products', productId))?.stock, 15);
    assert.equal((await lab.list('inventory_transactions')).length, 6, 'Stock Take must append its exact +4 ledger row');
  } finally {
    await lab.close();
  }
}

