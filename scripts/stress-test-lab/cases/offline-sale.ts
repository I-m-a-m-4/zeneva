import assert from 'node:assert/strict';
import { createSaleHarness } from '../sale-harness';

/** Requires the runner's real SQLite bridge; never substitutes an in-memory queue. */
export async function run(context: any): Promise<void> {
  assert.equal(typeof context?.openStore, 'function', 'offline-sale requires context.openStore(name) returning the production sqlite-sync API and a reopenable SQLite file');
  const lab = await createSaleHarness('offline-sale');
  const storeName = lab.id('offline-till').replaceAll('_', '-');
  let store: any;
  let originalPath: string | undefined;
  const reopen = async () => {
    if (store) {
      await store.close();
      store = undefined;
    }
    store = await context.openStore(storeName);
    assert.ok(store?.db, 'The storage harness must provide a real SQLite database');
    assert.equal(typeof store?.path, 'string');
    if (originalPath) assert.equal(store.path, originalPath, 'Reopen must use the same SQLite file');
    originalPath = store.path;
    for (const name of ['saveActionToOfflineQueue', 'getOfflineQueue', 'removeActionFromOfflineQueue']) {
      assert.equal(typeof store.api?.[name], 'function', `Missing production SQLite API: ${name}`);
    }
  };
  try {
    const productId = lab.id('sku');
    const customerId = lab.id('customer');
    await lab.seed('products', productId, { name: 'Synthetic offline SKU', stock: 20, price: 10 });
    await lab.seed('customers', customerId, { name: 'Synthetic customer', totalSpent: 0, loyaltyPoints: 0 });
    const createdAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const action = lab.sale('offline', [
      { productId, quantity: 2 },
      { productId, quantity: 1, multiplier: 3, priceOverridden: true, priceOverrideNote: 'Synthetic override' },
    ], { customerId, createdAt, initialStock: 20 });
    // Different queue entries can represent the same receipt after recovery.
    const duplicate = { ...action, id: lab.id('queue-duplicate') };
    await reopen();
    await store.api.saveActionToOfflineQueue(action, lab.businessId);
    await store.api.saveActionToOfflineQueue(duplicate, lab.businessId);
    assert.equal((await store.api.getOfflineQueue(lab.businessId)).length, 2, 'Queue writes must not silently fail');
    await reopen();
    const pending = await store.api.getOfflineQueue(lab.businessId);
    assert.equal(pending.length, 2, 'Pending sales must survive close/reopen');
    assert.deepEqual(JSON.parse(JSON.stringify(pending)).sort((a: any, b: any) => a.id.localeCompare(b.id)),
      [action, duplicate].sort((a, b) => a.id.localeCompare(b.id)), 'SQLite must preserve the actual sale payload');
    assert.equal((await lab.read('products', productId))?.stock, 20, 'No sync occurs while disconnected');
    assert.equal(await lab.read('receipts', action.payload.receiptData.id), undefined);

    // Discard acknowledgement after a real commit, before removing the durable queue entry.
    await assert.rejects(async () => {
      const result = await lab.transact(pending);
      assert.equal(result.processed.length, 1, 'Duplicate receipt actions must collapse');
      assert.equal(result.sales, 1);
      assert.equal(result.rev, 50);
      assert.equal(result.units, 3);
      assert.equal(result.sold.get(productId), 5);
      throw new Error('Synthetic lost response after committed sale');
    }, /Synthetic lost response after committed sale/);

    const receiptId = action.payload.receiptData.id;
    const journalId = `sale_${receiptId}_${productId}`;
    const committed = {
      product: await lab.read('products', productId),
      customer: await lab.read('customers', customerId),
      receipt: await lab.read('receipts', receiptId),
      journal: await lab.read('inventory_transactions', journalId),
    };
    assert.equal(committed.product?.stock, 15);
    assert.equal(committed.receipt?.businessId, lab.businessId);
    assert.equal(committed.receipt?.total, 50);
    assert.equal(committed.receipt?.items.length, 2, 'Receipt retains original lines');
    assert.equal(committed.receipt?.createdAt.toMillis(), Date.parse(createdAt), 'Offline sale keeps its original date');
    assert.equal(committed.customer?.totalSpent, 50);
    assert.equal(committed.customer?.loyaltyPoints, 7);
    assert.equal(committed.customer?.lastPurchaseDate.toMillis(), Date.parse(createdAt));
    assert.equal(committed.journal?.quantity, 3, 'Journal collapses duplicate SKU quantities');
    assert.equal(committed.journal?.unitsMoved, 5, 'Journal accounts for unit multipliers');
    assert.equal(committed.journal?.previousStock, 20);
    assert.equal(committed.journal?.closingStock, 15);
    assert.equal(committed.journal?.referenceId, receiptId);
    assert.equal(committed.journal?.priceOverridden, true);
    assert.equal(committed.journal?.priceOverrideNote, 'Synthetic override');
    assert.equal(committed.journal?.date.toMillis(), Date.parse(createdAt));
    assert.ok(committed.journal?.recordedAt.toMillis() > Date.parse(createdAt));
    assert.deepEqual((await lab.list('inventory_transactions')).map(row => row.id), [journalId]);
    assert.deepEqual((await lab.list('receipts')).map(row => row.id), [receiptId]);

    await reopen();
    const replayQueue = await store.api.getOfflineQueue(lab.businessId);
    assert.equal(replayQueue.length, 2, 'Lost acknowledgement leaves durable pending actions');
    const replay = await lab.transact(replayQueue);
    assert.equal(replay.processed.length, 0);
    assert.equal(replay.sales, 0);
    assert.equal(replay.rev, 0);
    assert.equal(replay.units, 0);
    assert.equal(replay.sold.size, 0);
    assert.equal(replay.cust.size, 0);
    assert.deepEqual({
      product: await lab.read('products', productId),
      customer: await lab.read('customers', customerId),
      receipt: await lab.read('receipts', receiptId),
      journal: await lab.read('inventory_transactions', journalId),
    }, committed, 'Replay must change neither values nor server timestamps');
    for (const queued of replayQueue) await store.api.removeActionFromOfflineQueue(queued.id);
    assert.equal((await store.api.getOfflineQueue(lab.businessId)).length, 0);
    await reopen();
    assert.equal((await store.api.getOfflineQueue(lab.businessId)).length, 0, 'Acknowledged queue removal is durable');
  } finally {
    try { await store?.close(); } finally { await lab.close(); }
  }
}
