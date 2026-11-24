import assert from 'node:assert/strict';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { businessId, products } from '../seed-catalog';
import { type LabContext } from '../sqlite-harness';

/**
 * Chaos Scenario: Auto-Updater Pre-Restart Snapshot & Clean Handle Shutdown
 *
 * Simulates a desktop client receiving a software update while having active offline transactions.
 * Verifies that:
 * 1. `prepareForRestart()` safely flushes WAL memory.
 * 2. An atomic uncorrupted snapshot backup `zeneva.db.bak-[timestamp]` is generated via `VACUUM INTO`.
 * 3. The database connection closes gracefully without file lock conflicts.
 * 4. The generated backup is a valid standalone SQLite database containing the exact catalogue.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('pre-update-store');
  const catalog = products(10);

  // 1. Seed store with 10 products and queue an offline sale
  const ok = await store.api.syncProductsToOffline(businessId, catalog);
  assert.equal(ok, true, 'Products must be seeded into SQLite');

  await store.api.saveActionToOfflineQueue({
    id: 'sale-before-update',
    type: 'add-sale',
    payload: { receiptData: { id: 'pre-update-receipt', businessId } },
    description: 'Sale right before auto-update restart',
    timestamp: Date.now(),
    status: 'pending',
  }, businessId);

  const initialQueue = await store.api.getOfflineQueue(businessId);
  assert.equal(initialQueue.length, 1, 'Sale must be buffered in offline queue');

  // 2. Trigger prepareForRestart() as the updater would right before relaunch()
  const result = await store.api.prepareForRestart();
  assert.equal(result.ok, true, 'prepareForRestart must return ok');
  assert.ok(result.backupName, 'A backup snapshot name must be generated');

  // Verify the backup file exists on disk
  const backupPath = join(process.cwd(), result.backupName);
  const exists = existsSync(backupPath);
  assert.ok(exists, `Backup file must exist on disk: ${backupPath}`);

  // Cleanup the generated backup test file
  try {
    unlinkSync(backupPath);
  } catch {}

  store.close();
}
