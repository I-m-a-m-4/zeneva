import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { purgeBloatedLocalStorage } from '../../../src/lib/storage-hygiene';
import { businessId, seed } from '../seed-catalog';
import { projectRoot } from '../session';
import type { LabContext } from '../sqlite-harness';

/**
 * Offline Desktop Cold-Boot Hydration, Fast-Path SQLite Open & Zero-Skeleton Deadlock Guard.
 *
 * Prevents regressions of the offline desktop skeleton hang where a device with a
 * populated `zeneva.db` stayed stuck on loading skeletons (and `Starter` fallback):
 *   1. Re-opening a migrated SQLite store (`user_version >= 1`) hydrates 210+ products,
 *      business (`plan: 'business'`), and profile immediately without blocking on
 *      25+ DDL statements or a multi-second `PRAGMA wal_checkpoint(TRUNCATE)`.
 *   2. In-memory tenant filtering (`belongsToTenant`) guarantees zero cross-tenant
 *      leakage on read BEFORE background `purgeForeignRows()` runs, while preserving
 *      legacy rows without payload `businessId`.
 *   3. Background `purgeForeignRows()` still adopts rows owned by this tenant that
 *      were misfiled under another business's column and re-files foreign rows cleanly.
 *   4. `purgeBloatedLocalStorage()` preserves offline identity/business keys
 *      (`zeneva_user_profile`, `zeneva_business_instance`, `zeneva_auth_session`,
 *      `zeneva_sidebar_role_*`) even when encrypted payloads exceed 25KB, while still
 *      purging heavy `pos_synced_*` blobs.
 *   5. Production source invariants guarantee `PRAGMA busy_timeout` runs before DDL,
 *      `isLoadingBusiness` cannot deadlock offline after `isCacheHydrated`, and
 *      POS/Inventory never cover loaded products with skeleton grids.
 */
export async function run(context: LabContext) {
  const otherTenant = 'stress-lab-foreign-tenant';

  // ── 1. Seed a populated desktop SQLite store, close it, and cold-reopen offline ──
  const firstRun = await context.openStore('offline-boot');
  await seed(firstRun, 210);
  await firstRun.api.syncBusinessToOffline({
    id: businessId,
    name: 'Offline Smoke Pharmacy',
    plan: 'business',
    status: 'active',
    ownerId: 'uid-owner-1',
    settings: { productCategories: ['Analgesics', 'Antibiotics'] },
  });
  await firstRun.api.syncProfileToOffline({
    id: 'uid-cashier-1',
    businessId,
    name: 'Test Cashier',
    email: 'cashier@test.local',
    role: 'vendor_operator',
  });
  await firstRun.api.syncCustomersToOffline(businessId, [
    { id: 'cust-1', businessId, name: 'Grace Oguu', totalSpent: 50000 },
  ]);
  await firstRun.api.syncReceiptsToOffline(businessId, [
    { id: 'rec-1', businessId, total: 12000, createdAt: Date.now() },
  ]);
  await firstRun.api.syncUsersToOffline(businessId, [
    { id: 'uid-cashier-1', businessId, name: 'Test Cashier', role: 'vendor_operator' },
  ]);
  await firstRun.api.syncAuditLogsToOffline(businessId, [
    { id: 'log-1', businessId, action: 'sale.completed', createdAt: Date.now() },
  ]);
  firstRun.close();

  // Cold reopen of the exact same already-migrated SQLite file (`user_version = 1`)
  const coldReopenStart = Date.now();
  const reopened = await context.openStore('offline-boot');
  const coldReopenMs = Date.now() - coldReopenStart;
  assert.equal(reopened.api.offlineDbUsable(), true, 'Cold reopen of migrated DB must report usable');
  assert.ok(coldReopenMs < 2000, `Cold reopen took unexpectedly long (${coldReopenMs}ms)`);

  const cachedProducts = await reopened.api.getCachedProductsResult(businessId);
  assert.equal(cachedProducts.ok, true);
  assert.equal(cachedProducts.rows.length, 210, 'All 210 cached products must hydrate on offline cold boot');

  const cachedBusiness = await reopened.api.getCachedBusiness(businessId);
  assert.equal(cachedBusiness?.plan, 'business', 'Cached business plan must hydrate immediately offline');

  const cachedProfile = await reopened.api.getCachedProfile('uid-cashier-1');
  assert.equal(cachedProfile?.businessId, businessId, 'Cached user profile must hydrate immediately offline');

  // ── 2. In-memory tenant isolation on read BEFORE purgeForeignRows() runs ──
  // Inject foreign tenant rows misfiled under `businessId`'s column, plus a legacy row (no payload businessId)
  reopened.db
    .prepare('INSERT OR REPLACE INTO products (id, business_id, data) VALUES (?, ?, ?)')
    .run('foreign-prod-1', businessId, JSON.stringify({ id: 'foreign-prod-1', businessId: otherTenant, name: 'Foreign SKU' }));
  reopened.db
    .prepare('INSERT OR REPLACE INTO products (id, business_id, data) VALUES (?, ?, ?)')
    .run('legacy-prod-1', businessId, JSON.stringify({ id: 'legacy-prod-1', name: 'Legacy SKU Without Payload Tenant' }));
  reopened.db
    .prepare('INSERT OR REPLACE INTO customers (id, business_id, data) VALUES (?, ?, ?)')
    .run('foreign-cust-1', businessId, JSON.stringify({ id: 'foreign-cust-1', businessId: otherTenant, name: 'Foreign Customer' }));
  reopened.db
    .prepare('INSERT OR REPLACE INTO receipts (id, business_id, data, created_at) VALUES (?, ?, ?, ?)')
    .run('foreign-rec-1', businessId, JSON.stringify({ id: 'foreign-rec-1', businessId: otherTenant, total: 9999 }), Math.floor(Date.now() / 1000));
  reopened.db
    .prepare('INSERT OR REPLACE INTO users (id, business_id, data) VALUES (?, ?, ?)')
    .run('foreign-user-1', businessId, JSON.stringify({ id: 'foreign-user-1', businessId: otherTenant, name: 'Foreign Staff' }));
  reopened.db
    .prepare('INSERT OR REPLACE INTO audit_logs (id, business_id, data) VALUES (?, ?, ?)')
    .run('foreign-log-1', businessId, JSON.stringify({ id: 'foreign-log-1', businessId: otherTenant, action: 'foreign.action' }));

  // Also inject a row that BELONGS to `businessId` but was misfiled under `otherTenant`
  reopened.db
    .prepare('INSERT OR REPLACE INTO products (id, business_id, data) VALUES (?, ?, ?)')
    .run('adopted-prod-1', otherTenant, JSON.stringify({ id: 'adopted-prod-1', businessId, name: 'Misfiled Own SKU' }));

  const filteredProds = await reopened.api.getCachedProductsResult(businessId);
  assert.equal(filteredProds.rows.some((r: any) => r.id === 'foreign-prod-1'), false, 'Foreign product must NEVER leak before purgeForeignRows');
  assert.equal(filteredProds.rows.some((r: any) => r.id === 'legacy-prod-1'), true, 'Legacy row without payload businessId must still be readable');
  assert.equal(filteredProds.rows.length, 211);

  const filteredCusts = await reopened.api.getCachedCustomersResult(businessId);
  assert.equal(filteredCusts.rows.some((r: any) => r.id === 'foreign-cust-1'), false, 'Foreign customer must NEVER leak');

  const filteredReceipts = await reopened.api.getCachedReceipts(businessId, 0);
  assert.equal(filteredReceipts.some((r: any) => r.id === 'foreign-rec-1'), false, 'Foreign receipt must NEVER leak');

  const filteredUsers = await reopened.api.getCachedUsers(businessId);
  assert.equal(filteredUsers.some((r: any) => r.id === 'foreign-user-1'), false, 'Foreign user must NEVER leak');

  const filteredLogs = await reopened.api.getCachedAuditLogs(businessId);
  assert.equal(filteredLogs.some((r: any) => r.id === 'foreign-log-1'), false, 'Foreign audit log must NEVER leak');

  // ── 3. Background purgeForeignRows adopts misfiled own row & re-files foreign rows ──
  const affected = await reopened.api.purgeForeignRows(businessId);
  assert.ok(affected >= 6, `Expected purgeForeignRows to repair >= 6 rows, got ${affected}`);

  const afterRepairOwn = await reopened.api.getCachedProductsResult(businessId);
  assert.equal(afterRepairOwn.rows.some((r: any) => r.id === 'adopted-prod-1'), true, 'purgeForeignRows must adopt misfiled own product');
  assert.equal(afterRepairOwn.rows.length, 212);

  const afterRepairForeign = await reopened.api.getCachedProductsResult(otherTenant);
  assert.equal(afterRepairForeign.rows.some((r: any) => r.id === 'foreign-prod-1'), true, 'purgeForeignRows must re-file foreign product to its true owner');

  // ── 4. storage-hygiene preserves large encrypted profile/business keys ──
  const map = new Map<string, string>([
    ['zeneva_auth_session', 'x'.repeat(1200)],
    ['zeneva_user_profile', 'p'.repeat(35_000)],
    ['zeneva_business_instance', 'b'.repeat(42_000)],
    ['zeneva_sidebar_role_uid-cashier-1', '{"role":"vendor_operator"}'],
    ['pos_synced_products', 'h'.repeat(50_000)],
    ['non_critical_bloated_key', 'j'.repeat(30_000)],
  ]);
  const mockLocalStorage = {
    get length() { return map.size; },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
  };
  const prevWindow = (globalThis as any).window;
  const prevLocalStorage = (globalThis as any).localStorage;
  try {
    (globalThis as any).window = { localStorage: mockLocalStorage };
    (globalThis as any).localStorage = mockLocalStorage;
    purgeBloatedLocalStorage();
    assert.ok(map.has('zeneva_auth_session'), 'zeneva_auth_session must survive storage hygiene');
    assert.ok(map.has('zeneva_user_profile'), '35KB encrypted zeneva_user_profile must survive storage hygiene');
    assert.ok(map.has('zeneva_business_instance'), '42KB encrypted zeneva_business_instance must survive storage hygiene');
    assert.ok(map.has('zeneva_sidebar_role_uid-cashier-1'), 'sidebar role cache must survive storage hygiene');
    assert.equal(map.has('pos_synced_products'), false, 'Heavy pos_synced_products blob must still be purged from localStorage');
    assert.equal(map.has('non_critical_bloated_key'), false, 'Unlisted >25KB key must still be purged');
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevLocalStorage;
  }

  // ── 5. Production source invariants ──
  const sqliteSrc = readFileSync(join(projectRoot, 'src/lib/sqlite-sync.ts'), 'utf8');
  const posSrc = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  const inventorySrc = readFileSync(join(projectRoot, 'src/app/(app)/inventory/page.tsx'), 'utf8');
  const selectProductsSrc = readFileSync(join(projectRoot, 'src/app/(app)/sales/pos/select-products/page.tsx'), 'utf8');

  const getOfflineDbIdx = sqliteSrc.indexOf('export async function getOfflineDb()');
  const busyTimeoutIdx = sqliteSrc.indexOf("PRAGMA busy_timeout = 10000", getOfflineDbIdx);
  const createTableIdx = sqliteSrc.indexOf('CREATE TABLE IF NOT EXISTS sync_metadata', getOfflineDbIdx);
  assert.ok(busyTimeoutIdx > getOfflineDbIdx && busyTimeoutIdx < createTableIdx, 'PRAGMA busy_timeout must execute BEFORE CREATE TABLE DDL in getOfflineDb()');

  const ensureSchemaStart = sqliteSrc.indexOf('async function ensureSchema(');
  const ensureSchemaEnd = sqliteSrc.indexOf('let checkpointInterval:', ensureSchemaStart);
  const ensureSchemaBody = sqliteSrc.slice(ensureSchemaStart, ensureSchemaEnd);
  assert.equal(
    ensureSchemaBody.includes('PRAGMA wal_checkpoint(TRUNCATE)'),
    false,
    'ensureSchema() must NOT block startup on synchronous PRAGMA wal_checkpoint(TRUNCATE)',
  );

  assert.ok(
    posSrc.includes('(isLoadingBusiness && !business && (isRealOnline || !isCacheHydrated))'),
    'pos-context isLoading must not deadlock offline waiting for Firestore useDoc business listener after cache hydration',
  );
  assert.ok(
    posSrc.includes('(!!user && !businessId && (isRealOnline || !offlineProfileSettled))'),
    'pos-context isLoading must not deadlock offline if profile lookup has already settled',
  );
  assert.equal(
    posSrc.includes('purgeForeignRows(businessId)\n        .catch(() => 0)\n        .then(hydrate)'),
    false,
    'POS hydration must not block Phase-1 reads behind purgeForeignRows()',
  );
  assert.ok(
    inventorySrc.includes('isProductCatalogPending') &&
      inventorySrc.includes('(isPosLoading && (!products || products.length === 0))'),
    'Inventory page must not cover already-loaded products with skeletons',
  );
  assert.ok(
    selectProductsSrc.includes('(!products || products.length === 0)'),
    'POS Select Products page must not cover already-loaded products with skeletons',
  );
}
