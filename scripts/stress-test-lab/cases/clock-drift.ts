import assert from 'node:assert/strict';
import { businessId, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Simulates cashier computer system clock jumps (dead RTC CMOS battery, user timezone switch,
 * or backdated receipts from 7 days ago and forward 30 days) and verifies sync metadata & queue integrity.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('clock-drift');
  await seed(store, 20);

  const pastTimestamp = Date.now() - 7 * 86_400_000; // 7 days in the past
  const futureTimestamp = Date.now() + 30 * 86_400_000; // 30 days in the future
  const currentTimestamp = Date.now();

  const pastAction = {
    id: 'drift-past-sale',
    type: 'complete-sale' as const,
    description: 'Backdated sale 7 days ago',
    timestamp: pastTimestamp,
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-past-1',
        businessId,
        receiptNumber: 'REC-PAST-001',
        createdAt: new Date(pastTimestamp).toISOString(),
        total: 100,
        subtotal: 100,
        items: [{ productId: 'sku-1', quantity: 2, price: 50, name: 'Backdated Item' }],
      },
      productUpdates: [{ id: 'sku-1', quantitySold: 2, newStock: 18 }],
      customerUpdate: null,
    },
  };

  const futureAction = {
    id: 'drift-future-sale',
    type: 'complete-sale' as const,
    description: 'Sale with future RTC clock jump',
    timestamp: futureTimestamp,
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-future-1',
        businessId,
        receiptNumber: 'REC-FUTURE-001',
        createdAt: new Date(futureTimestamp).toISOString(),
        total: 200,
        subtotal: 200,
        items: [{ productId: 'sku-2', quantity: 1, price: 200, name: 'Future Clock Item' }],
      },
      productUpdates: [{ id: 'sku-2', quantitySold: 1, newStock: 19 }],
      customerUpdate: null,
    },
  };

  await store.api.saveActionToOfflineQueue(pastAction, businessId);
  await store.api.saveActionToOfflineQueue(futureAction, businessId);

  const queue = await store.api.getOfflineQueue(businessId);
  assert.equal(queue.length, 2, 'Queue must accept actions regardless of clock skew');

  const retrievedPast = queue.find((q: any) => q.id === 'drift-past-sale');
  const retrievedFuture = queue.find((q: any) => q.id === 'drift-future-sale');
  assert.equal(retrievedPast?.timestamp, pastTimestamp, 'Past timestamp must be preserved verbatim');
  assert.equal(retrievedFuture?.timestamp, futureTimestamp, 'Future timestamp must be preserved verbatim');

  // Verify sync metadata timestamps handle non-monotonic updates safely
  await store.api.setLastSyncMetadata(businessId, 'test_sync', pastTimestamp);
  assert.equal(await store.api.getLastSyncMetadata(businessId, 'test_sync'), pastTimestamp);

  await store.api.setLastSyncMetadata(businessId, 'test_sync', currentTimestamp);
  assert.equal(await store.api.getLastSyncMetadata(businessId, 'test_sync'), currentTimestamp);

  // Even if clock jumps backward after being set forward, explicit set must succeed
  await store.api.setLastSyncMetadata(businessId, 'test_sync', pastTimestamp);
  assert.equal(await store.api.getLastSyncMetadata(businessId, 'test_sync'), pastTimestamp);
}

