import assert from 'node:assert/strict';
import { businessId, products, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

export async function run(context: LabContext) {
  const store = await context.openStore('tenants');
  const other = 'stress-lab-tenant-b';
  await seed(store, 30);
  await seed(store, 20, other);
  await store.api.syncProductsToOffline(businessId, products(40, other));
  assert.equal((await store.api.getCachedProductsResult(businessId)).rows.length, 30);
  assert.equal((await store.api.getCachedProductsResult(other)).rows.length, 20);
  for (const tenant of [businessId, other]) {
    await store.api.saveActionToOfflineQueue({ id: `${tenant}-sale`, type: 'add-sale', payload: { receiptData: { id: `${tenant}-receipt`, businessId: tenant } }, description: 'Synthetic sale', timestamp: Date.now(), status: 'pending' }, tenant);
  }
  assert.equal((await store.api.getOfflineQueue(businessId)).length, 1);
  assert.equal((await store.api.getOfflineQueue(other)).length, 1);
  assert.equal(await store.api.clearAllTables(businessId), true);
  assert.equal((await store.api.getCachedProductsResult(businessId)).rows.length, 0);
  assert.equal((await store.api.getCachedProductsResult(other)).rows.length, 20);
  assert.equal((await store.api.getOfflineQueue(businessId)).length, 1, 'Cache reset must retain unsent sales.');
  assert.equal((await store.api.getOfflineQueue(other)).length, 1);
}
