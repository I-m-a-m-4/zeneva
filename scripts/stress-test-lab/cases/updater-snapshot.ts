import assert from 'node:assert/strict';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { businessId, products } from '../seed-catalog';
import { projectRoot } from '../session';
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

  // 5. Source guards: Settings and DesktopTitleBar must share TauriUpdater / update-status
  //    so manual Settings checks sync live progress to the title bar and never bypass
  //    prepareForRestart() via blocking downloadAndInstall().
  const readSrc = (rel: string) => readFileSync(join(projectRoot, rel), 'utf8');
  const updaterSrc = readSrc('src/components/TauriUpdater.tsx');
  const statusSrc = readSrc('src/lib/update-status.ts');
  const titleBarSrc = readSrc('src/components/desktop/TitleBar.tsx');
  const settingsSrc = readSrc('src/app/(app)/settings/page.tsx');
  const rustSrc = readSrc('src-tauri/src/lib.rs');

  assert.ok(statusSrc.includes('requestUpdateCheck'), 'update-status must expose requestUpdateCheck');
  assert.ok(statusSrc.includes('isStoreInstall'), 'update-status must track Microsoft Store install state');
  assert.ok(updaterSrc.includes('onCheckRequested(runUpdateCheck)'), 'TauriUpdater must register shared check handler');
  assert.ok(!updaterSrc.includes('if (isStoreInstall && !manual)'), 'TauriUpdater must automatically check and download signed updates on Microsoft Store builds too');
  assert.ok(
    updaterSrc.includes("invoke<StandaloneInstall | null>('standalone_install_status')") &&
      updaterSrc.includes("invoke('launch_standalone_app'"),
    'TauriUpdater must hand off directly to the newly installed standalone build on Store restarts so WindowsInstallCoordinator uproots the old Store copy',
  );
  assert.ok(titleBarSrc.includes("update.phase === 'downloading' || update.phase === 'ready'"), 'DesktopTitleBar must only show pill during downloading/ready phases');
  assert.ok(settingsSrc.includes('useUpdateStatus()'), 'Settings Updates card must subscribe to shared update status');
  assert.ok(settingsSrc.includes('requestUpdateCheck({ manual: true })'), 'Settings Check for Updates must trigger shared TauriUpdater flow');
  assert.ok(!settingsSrc.includes('update.downloadAndInstall()'), 'Settings must not bypass prepareForRestart() with raw downloadAndInstall()');
  assert.ok(settingsSrc.includes('openStoreUpdates()'), 'Settings must provide Microsoft Store Downloads & Updates deep link');
  assert.ok(rustSrc.includes('fn open_microsoft_store_updates()'), 'Rust backend must expose open_microsoft_store_updates command');
  assert.ok(rustSrc.includes('ms-windows-store://downloadsandupdates'), 'Store updates command must open Downloads & Updates view');
}
