import assert from 'node:assert/strict';
import { businessId, products } from '../seed-catalog';
import { catalogHarness } from '../catalog-harness';
import { NetworkChaos } from '../network-chaos';
import { PRODUCT_SYNC_RETRY_POLICY } from '../../../src/lib/product-catalog-state';
import type { LabContext } from '../sqlite-harness';

export async function run(context: LabContext) {
  const store = await context.openStore('network');
  const network = new NetworkChaos([{ call: 2, code: 'unavailable' }]);
  const harness = await catalogHarness(store, products(4500), { network });
  await harness.fetch();
  assert.equal(harness.state.full, false);
  assert.equal(harness.state.empty, false);
  assert.equal(harness.state.syncing, false);
  assert.equal(harness.state.retry, true);
  assert.equal(harness.state.products.length, 2000);
  assert.equal(await store.api.getLastSyncMetadata(businessId, 'full_products_sync'), 0);
  assert.equal(await harness.retryNext(), PRODUCT_SYNC_RETRY_POLICY.network.baseDelayMs);
  assert.equal(harness.state.full, true);
  assert.equal(harness.state.products.length, 4500);

  const retryStore = await context.openStore('retry-exhaustion');
  const offline = new NetworkChaos();
  offline.online = false;
  const retries = await catalogHarness(retryStore, [], { expected: 221, network: offline });
  const max = PRODUCT_SYNC_RETRY_POLICY.network.maxRetries;
  await retries.fetch();
  for (let i = 1; i <= max; i++) {
    assert.equal(await retries.retryNext(), PRODUCT_SYNC_RETRY_POLICY.network.baseDelayMs * i);
  }
  assert.equal(retries.state.empty, false);
  assert.equal(retries.state.full, false);
  assert.equal(retries.state.retry, false);
  assert.equal(retries.timers.size, 0);
  assert.ok(retries.anomalies.includes('product_sync_failed'));

  const deniedStore = await context.openStore('access-retry');
  const accessMax = PRODUCT_SYNC_RETRY_POLICY.access.maxRetries;
  const deniedNetwork = new NetworkChaos(Array.from({ length: accessMax + 1 }, (_, i) => ({ call: i + 1, code: 'permission-denied' })));
  const denied = await catalogHarness(deniedStore, [], { expected: 221, network: deniedNetwork });
  await denied.fetch();
  for (let i = 1; i <= accessMax; i++) {
    assert.equal(await denied.retryNext(), PRODUCT_SYNC_RETRY_POLICY.access.baseDelayMs * i);
  }
  assert.equal(denied.state.empty, false);
  assert.equal(denied.state.error, 'access');
  assert.equal(denied.state.retry, false);
  assert.ok(denied.anomalies.includes('product_sync_permission_denied'));

  const emptyStore = await context.openStore('confirmed-empty');
  const empty = await catalogHarness(emptyStore, []);
  await empty.fetch();
  assert.equal(empty.state.full, true);
  assert.equal(empty.state.empty, true);

  const forcedStore = await context.openStore('manual-retry');
  const forced = await catalogHarness(forcedStore, products(1), { online: false });
  await forced.fetch();
  assert.equal(forced.network.calls, 0);
  await forced.fetch({ force: true });
  assert.equal(forced.state.products.length, 1);
}
