import assert from 'node:assert/strict';
import { businessId, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Poison-Pill Sync Queue & Multi-Tenant Isolation Chaos Test
 *
 * Models real-world failure modes on shared retail terminals after power cuts,
 * schema upgrades, or operator account switches:
 *   1. Truncated/malformed JSON payload injected into `sync_queue`
 *   2. NULL payload row and empty-object payload row
 *   3. Cross-tenant rows belonging to Tenant B alongside Tenant A's 60 sales
 *   4. Legacy pre-migration row (NULL `business_id` column, tenant inside payload)
 *   5. Already-`synced` tombstones mixed into the table
 *
 * Asserts:
 *   - No poison row crashes `getOfflineQueue` or wedges valid pending sales.
 *   - Strict tenant isolation: Tenant A NEVER sees Tenant B's queued sales and
 *     Tenant B NEVER sees Tenant A's queued sales (Law 2).
 *   - Strict FIFO timestamp ordering preserved across crash/reopen cycles.
 *   - `purgeForeignRows` repairs misfiled catalog rows without destroying data.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('poison-queue');
  const tenantA = businessId;
  const tenantB = 'stress-lab-tenant-bravo';
  await seed(store, 20, tenantA);
  await seed(store, 15, tenantB);

  const baseTs = 1_760_000_000_000;

  // 1. Enqueue 60 valid sales for Tenant A and 40 for Tenant B interleaved out of order
  for (let i = 0; i < 60; i++) {
    await store.api.saveActionToOfflineQueue(
      {
        id: `a-sale-${String(i).padStart(3, '0')}`,
        type: 'complete-sale',
        description: `Tenant A offline sale #${i}`,
        timestamp: baseTs + (59 - i) * 1000, // reverse insert order to verify ORDER BY timestamp ASC
        status: 'pending',
        payload: {
          receiptData: { id: `rec-a-${i}`, businessId: tenantA, total: (i + 1) * 250 },
          productUpdates: [{ id: `sku-${i % 20}`, quantitySold: 1 }],
        },
      },
      tenantA,
    );
  }
  for (let i = 0; i < 40; i++) {
    await store.api.saveActionToOfflineQueue(
      {
        id: `b-sale-${String(i).padStart(3, '0')}`,
        type: 'complete-sale',
        description: `Tenant B offline sale #${i}`,
        timestamp: baseTs + i * 1000 + 500,
        status: 'pending',
        payload: {
          receiptData: { id: `rec-b-${i}`, businessId: tenantB, total: (i + 1) * 500 },
          productUpdates: [{ id: `sku-${i % 15}`, quantitySold: 2 }],
        },
      },
      tenantB,
    );
  }

  // 2. Inject hostile poison-pill rows directly into SQLite `sync_queue`
  const insertRaw = store.db.prepare(
    'INSERT OR REPLACE INTO sync_queue (id, action_type, payload, description, timestamp, status, business_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  // Truncated JSON from crash mid-write
  insertRaw.run('poison-truncated-json', 'complete-sale', '{"receiptData":{"id":"bad","total":', 'Truncated crash row', baseTs - 5000, 'pending', tenantA);
  // Raw binary / garbage string
  insertRaw.run('poison-garbage', 'update-product', '<<<CORRUPT_WAL_FRAME>>>', 'Corrupt payload', baseTs - 4000, 'pending', tenantA);
  // NULL payload
  insertRaw.run('poison-null-payload', 'update-product', null, 'Null payload', baseTs - 3000, 'pending', tenantA);
  // Synced tombstone that MUST be excluded from active queue
  insertRaw.run('tombstone-already-synced', 'complete-sale', JSON.stringify({ receiptData: { id: 'old', businessId: tenantA } }), 'Synced row', baseTs - 2000, 'synced', tenantA);
  // Legacy row with NULL business_id column whose payload attributes it to Tenant A
  insertRaw.run(
    'legacy-attributed-a',
    'complete-sale',
    JSON.stringify({ receiptData: { id: 'rec-legacy-a', businessId: tenantA, total: 9900 } }),
    'Legacy Tenant A sale',
    baseTs - 1000,
    'pending',
    null,
  );
  // Legacy row with NULL business_id column whose payload attributes it to Tenant B
  insertRaw.run(
    'legacy-attributed-b',
    'complete-sale',
    JSON.stringify({ receiptData: { id: 'rec-legacy-b', businessId: tenantB, total: 4200 } }),
    'Legacy Tenant B sale',
    baseTs - 900,
    'pending',
    null,
  );

  // 3. Verify Tenant A queue resilience, isolation, and strict FIFO ordering
  const queueA = await store.api.getOfflineQueue(tenantA);
  assert.equal(queueA.length, 61, 'Tenant A must retrieve all 60 valid sales + 1 legacy A sale while skipping poison/tombstone/Tenant B rows');
  assert.equal(queueA[0].id, 'legacy-attributed-a', 'Oldest timestamp must dequeue first (FIFO)');
  for (let i = 1; i < queueA.length; i++) {
    assert.ok(queueA[i].timestamp >= queueA[i - 1].timestamp, 'Queue must remain strictly sorted by ascending timestamp');
  }
  assert.ok(
    queueA.every((item: any) => item.payload?.receiptData?.businessId === tenantA),
    'Zero foreign-tenant actions may ever leak into Tenant A queue',
  );

  // 4. Verify Tenant B queue isolation
  const queueB = await store.api.getOfflineQueue(tenantB);
  assert.equal(queueB.length, 41, 'Tenant B must retrieve all 40 valid sales + 1 legacy B sale');
  assert.ok(
    queueB.every((item: any) => item.payload?.receiptData?.businessId === tenantB),
    'Zero Tenant A or poison actions may leak into Tenant B queue',
  );

  // 5. Simulate misfiled catalog rows (Tenant B product filed under Tenant A column) and verify `purgeForeignRows`
  store.db
    .prepare('INSERT OR REPLACE INTO products (id, business_id, data, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)')
    .run('misfiled-b-sku', tenantA, JSON.stringify({ id: 'misfiled-b-sku', businessId: tenantB, name: 'Misfiled Item', stock: 7, price: 100 }));
  const repaired = await store.api.purgeForeignRows(tenantA);
  assert.ok(repaired >= 1, 'purgeForeignRows must detect and re-file misfiled cross-tenant rows');
  const postRepairA = await store.api.getCachedProductsResult(tenantA);
  const postRepairB = await store.api.getCachedProductsResult(tenantB);
  assert.equal(postRepairA.rows.some((r: any) => r.id === 'misfiled-b-sku'), false, 'Misfiled row must no longer appear under Tenant A');
  assert.equal(postRepairB.rows.some((r: any) => r.id === 'misfiled-b-sku'), true, 'Misfiled row must be preserved and re-filed under its true owner Tenant B');

  // 6. Crash / reopen durability + batch partial drain + status quarantine + stale 'processing' recovery
  store.db
    .prepare('INSERT OR REPLACE INTO sync_queue (id, action_type, payload, description, timestamp, status, business_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('crashed-in-flight-sale', 'complete-sale', JSON.stringify({ receiptData: { id: 'rec-crash', businessId: tenantA, total: 1500 } }), 'Interrupted upload', baseTs + 999_000, 'processing', tenantA);
  store.close();
  const reopened = await context.openStore('poison-queue');
  const reopenedA = await reopened.api.getOfflineQueue(tenantA);
  assert.equal(reopenedA.length, 62, 'All 61 Tenant A pending actions + 1 recovered processing action must survive restart intact');
  const recoveredCrashRow = reopenedA.find((a: any) => a.id === 'crashed-in-flight-sale');
  assert.equal(recoveredCrashRow?.status, 'pending', 'Stale processing row from a crash must normalize back to pending on boot');

  // Batch delete 20 committed rows in minimal SQLite round-trips
  await reopened.api.removeActionsFromOfflineQueue(reopenedA.slice(0, 20).map((a: any) => a.id));
  assert.equal((await reopened.api.getOfflineQueue(tenantA)).length, 42, 'Batch draining 20 actions must leave exactly 42');
  assert.equal((await reopened.api.getOfflineQueue(tenantB)).length, 41, 'Draining Tenant A must never disturb Tenant B queue');

  // Persist quarantined 'failed' status so poison items never block remaining pending items across restarts
  const poisonTargetId = reopenedA[20].id;
  await reopened.api.updateOfflineQueueActionStatus(poisonTargetId, 'failed');
  const afterFail = await reopened.api.getOfflineQueue(tenantA);
  assert.equal(afterFail.find((a: any) => a.id === poisonTargetId)?.status, 'failed', 'Quarantined action status must persist in SQLite');
  await reopened.api.updateOfflineQueueActionStatus(poisonTargetId, 'pending');
  const afterRetryReset = await reopened.api.getOfflineQueue(tenantA);
  assert.equal(afterRetryReset.find((a: any) => a.id === poisonTargetId)?.status, 'pending', 'Retry reset must restore status to pending');
}

