import assert from 'node:assert/strict';
import { businessId, products, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Simulates a mid-batch power cut or process crash while writing a large transaction batch (e.g. 50 items).
 * Asserts SQLite transaction atomicity: either all items commit, or 0 commit, leaving zero dangling records.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('batch-power-cut');
  await seed(store, 20);

  // Initial state check
  const initialCache = await store.api.getCachedProductsResult(businessId);
  assert.equal(initialCache.rows.length, 20);

  // Simulate an interrupted transaction using raw SQLite statements
  // Start transaction, write 15 items, then simulate crash/abort (ROLLBACK)
  store.db.exec('BEGIN TRANSACTION');
  try {
    for (let i = 0; i < 15; i++) {
      store.db.prepare('INSERT OR REPLACE INTO products (id, business_id, data, updated_at) VALUES (?, ?, ?, ?)').run(
        `partial-sku-${i}`,
        businessId,
        JSON.stringify({ id: `partial-sku-${i}`, name: `Partial SKU ${i}`, price: 10 }),
        Date.now()
      );
    }
    // Simulate sudden power failure / unhandled crash before COMMIT
    throw new Error('Simulated power cut / OS process kill');
  } catch {
    store.db.exec('ROLLBACK');
  }

  // Verify that ROLLBACK left 0 partial items in the database
  const postRollbackCache = await store.api.getCachedProductsResult(businessId);
  assert.equal(postRollbackCache.rows.length, 20, 'Failed mid-batch transaction must leave zero partial items (atomicity)');

  // Verify PRAGMA integrity_check is ok
  const integrity: any = store.db.prepare('PRAGMA integrity_check').all();
  assert.equal(integrity[0]?.integrity_check, 'ok', 'Database must remain 100% integral after rollback');

  // Close and reopen the database (simulating restart after power loss)
  store.close();
  const reopened = await context.openStore('batch-power-cut');
  const reopenedCache = await reopened.api.getCachedProductsResult(businessId);
  assert.equal(reopenedCache.rows.length, 20, 'Post-restart state must match clean pre-crash state');

  // Perform clean complete 50-item sync now that power/app has recovered
  const newBatch = products(50);
  const syncOk = await reopened.api.syncProductsToOffline(businessId, newBatch);
  assert.equal(syncOk, true, 'Retry after crash recovery must commit completely');

  const finalCache = await reopened.api.getCachedProductsResult(businessId);
  assert.equal(finalCache.rows.length, 50, 'All 50 products must now be present');
}
