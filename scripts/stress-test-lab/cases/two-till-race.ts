import assert from 'node:assert/strict';
import { createSaleHarness } from '../sale-harness';

export async function run(_context: any): Promise<void> {
  const lab = await createSaleHarness('two-till-race');
  try {
    const productId = lab.id('shared-sku');
    const customerId = lab.id('shared-customer');
    await lab.seed('products', productId, { name: 'Synthetic shared SKU', stock: 30, price: 10 });
    await lab.seed('customers', customerId, { name: 'Synthetic shared customer', totalSpent: 0 });
    const saleA = lab.sale('till-a', [{ productId, quantity: 2 }], { customerId, initialStock: 30 });
    const saleB = lab.sale('till-b', [{ productId, quantity: 3 }], { customerId, initialStock: 30 });

    // Stale till-side stock must not overwrite the other transaction's decrement.
    const distinct = await Promise.allSettled([lab.transact([saleA]), lab.transact([saleB])]);
    for (const outcome of distinct) {
      if (outcome.status === 'rejected') throw outcome.reason;
      assert.equal(outcome.value.processed.length, 1);
      assert.equal(outcome.value.sales, 1);
    }
    assert.equal((await lab.read('products', productId))?.stock, 25);
    assert.equal((await lab.read('customers', customerId))?.totalSpent, 50);
    assert.equal((await lab.list('receipts')).length, 2);

    const shared = lab.sale('shared-receipt', [{ productId, quantity: 4 }], { customerId, initialStock: 30 });
    const sharedDuplicate = { ...shared, id: lab.id('queue-shared-replay') };
    // Drain both writers before cleanup, including when one rejects.
    const same = await Promise.allSettled([lab.transact([shared]), lab.transact([sharedDuplicate])]);
    const results = same.map(outcome => {
      if (outcome.status === 'rejected') throw outcome.reason;
      return outcome.value;
    });
    assert.deepEqual(results.map(result => result.processed.length).sort(), [0, 1]);
    assert.equal(results.reduce((sum, result) => sum + result.sales, 0), 1);
    assert.equal((await lab.read('products', productId))?.stock, 21);
    assert.equal((await lab.read('customers', customerId))?.totalSpent, 90);

    const actions = [saleA, saleB, shared];
    const receiptIds = actions.map(action => action.payload.receiptData.id).sort();
    const journalIds = receiptIds.map(receiptId => `sale_${receiptId}_${productId}`).sort();
    const receipts = await lab.list('receipts');
    const journals = await lab.list('inventory_transactions');
    assert.deepEqual(receipts.map(row => row.id).sort(), receiptIds);
    assert.deepEqual(journals.map(row => row.id).sort(), journalIds, 'Journal IDs must be receipt/product deterministic');
    const quantities = new Map(actions.map(action => [action.payload.receiptData.id, action.payload.productUpdates[0].quantitySold]));
    for (const journal of journals) {
      const row = journal.data;
      assert.equal(row.businessId, lab.businessId);
      assert.equal(row.productId, productId);
      assert.equal(row.quantity, quantities.get(row.referenceId));
      assert.equal(row.previousStock - row.closingStock, row.quantity);
      assert.equal(journal.id, `sale_${row.referenceId}_${productId}`);
    }
    // Commit order is unspecified, but journal balances must still form one chain.
    const chain = [...journals].sort((a, b) => b.data.previousStock - a.data.previousStock);
    assert.equal(chain[0].data.previousStock, 30);
    for (let index = 1; index < chain.length; index++) {
      assert.equal(chain[index].data.previousStock, chain[index - 1].data.closingStock);
    }
    assert.equal(chain[chain.length - 1].data.closingStock, 21);

    const product = await lab.read('products', productId);
    const customer = await lab.read('customers', customerId);
    const replay = await lab.transact([...actions, sharedDuplicate]);
    assert.equal(replay.processed.length, 0);
    assert.equal(replay.sales, 0);
    assert.equal(replay.rev, 0);
    assert.equal(replay.units, 0);
    assert.equal(replay.sold.size, 0);
    assert.equal(replay.cust.size, 0);
    assert.deepEqual(await lab.read('products', productId), product);
    assert.deepEqual(await lab.read('customers', customerId), customer);
    assert.deepEqual(await lab.list('receipts'), receipts);
    assert.deepEqual(await lab.list('inventory_transactions'), journals);
    // This proves composition/idempotency, not universal offline oversell prevention.
  } finally {
    await lab.close();
  }
}
