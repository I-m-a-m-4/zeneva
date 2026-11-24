import assert from 'node:assert/strict';
import { businessId, products, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Simulates cashier rapidly scanning items with a 2D barcode gun (e.g. 25 scans in rapid succession)
 * and verifies SQLite sync queue handles concurrent writes, preserves all actions, and recovers cleanly.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('rapid-scan');
  await seed(store, 50);

  const cashierId = 'synthetic-cashier-1';
  const receiptId = 'synthetic-receipt-rapid-1';
  const rapidScans = Array.from({ length: 25 }, (_, i) => ({
    id: `rapid-action-${i}`,
    type: 'complete-sale' as const,
    description: `Rapid barcode scan item ${i}`,
    timestamp: Date.now() + i,
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: receiptId,
        businessId,
        receiptNumber: 'REC-RAPID-001',
        total: (i + 1) * 10,
        subtotal: (i + 1) * 10,
        isOffline: true,
        createdBy: cashierId,
        items: [{ productId: `sku-${i % 5}`, quantity: 1, price: 10, name: `Scanned Item ${i}` }],
      },
      productUpdates: [{ id: `sku-${i % 5}`, quantitySold: 1, newStock: 20 - 1 }],
      customerUpdate: null,
    },
  }));

  // Fire all 25 actions concurrently into the offline queue (simulating burst scanner events)
  const results = await Promise.allSettled(
    rapidScans.map(action => store.api.saveActionToOfflineQueue(action, businessId))
  );

  for (const res of results) {
    if (res.status === 'rejected') throw res.reason;
    assert.equal(res.status, 'fulfilled', 'Queue write must succeed under rapid burst input');
  }

  // Verify all 25 distinct actions were persisted durably
  const queue = await store.api.getOfflineQueue(businessId);
  assert.equal(queue.length, 25, 'All rapid scan queue entries must be durably stored in SQLite');

  // Verify database integrity is 100% clean
  const integrity: any = store.db.prepare('PRAGMA integrity_check').all();
  assert.equal(integrity[0]?.integrity_check, 'ok', 'SQLite database must remain integral after rapid concurrent writes');

  // Reopen the store to ensure durability survives restart
  store.close();
  const reopened = await context.openStore('rapid-scan');
  const persistedQueue = await reopened.api.getOfflineQueue(businessId);
  assert.equal(persistedQueue.length, 25, 'Persisted queue must survive store close/reopen');

  // Verify removing items in burst succeeds cleanly
  for (const action of rapidScans.slice(0, 10)) {
    await reopened.api.removeActionFromOfflineQueue(action.id);
  }
  const remaining = await reopened.api.getOfflineQueue(businessId);
  assert.equal(remaining.length, 15, 'Removed actions must be cleanly deleted from queue');
}
