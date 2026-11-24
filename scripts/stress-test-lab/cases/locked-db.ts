import assert from 'node:assert/strict';
import { businessId, products } from '../seed-catalog';
import { catalogHarness } from '../catalog-harness';
import { SQLite, type LabContext } from '../sqlite-harness';

export async function run(context: LabContext) {
  const store = await context.openStore('locked');
  store.db.exec('PRAGMA busy_timeout = 20');
  const locker = new SQLite(store.path);
  try {
    locker.exec('BEGIN EXCLUSIVE');
    const unreadable = await store.api.getCachedProductsResult(businessId);
    assert.equal(unreadable.ok, false, 'Locked is not a verified empty catalogue.');
    assert.equal(await store.api.syncProductsToOffline(businessId, products(221)), false);
    const harness = await catalogHarness(store, products(221));
    await harness.fetch();
    assert.equal(harness.state.products.length, 221, 'Current session can retain the downloaded products.');
    assert.equal(await store.api.getLastSyncMetadata(businessId, 'full_products_sync'), 0);
    assert.ok(harness.anomalies.includes('product_cache_write_failed'));
    assert.ok(store.logs.some(message => /locked/i.test(message)), 'Fault must be a real SQLite lock.');
  } finally {
    locker.exec('ROLLBACK');
    locker.close();
  }
  const repaired = await catalogHarness(store, products(221));
  await repaired.fetch();
  assert.equal((await store.api.getCachedProductsResult(businessId)).rows.length, 221);
  assert.ok(await store.api.getLastSyncMetadata(businessId, 'full_products_sync'));
}
