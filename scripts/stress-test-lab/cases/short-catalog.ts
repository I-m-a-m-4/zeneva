import assert from 'node:assert/strict';
import { businessId, products, seed } from '../seed-catalog';
import { corruptJson, truncateCatalog } from '../corrupt-db';
import { catalogEffect, catalogHarness, catalogNeedsRepair } from '../catalog-harness';
import type { LabContext } from '../sqlite-harness';

export async function run(context: LabContext) {
  const expectedProductCountRef = { current: 221 };
  let expectedState = 221;
  const witnesses = {
    expectedProductCountRef, setExpectedProductCount: (count: number) => { expectedState = count; },
    syncedProducts: [], syncedProductCountRef: { current: 0 }, syncedProductsRef: { current: [] },
  };
  catalogEffect('setExpectedProductCount(known)', { ...witnesses, stats: null });
  assert.equal(expectedProductCountRef.current, 221, 'Missing stats are not evidence of zero.');
  catalogEffect('setExpectedProductCount(known)', { ...witnesses, stats: { totalProducts: 0 } });
  assert.equal(expectedProductCountRef.current, 0, 'A genuine zero must replace an older positive count.');
  assert.equal(expectedState, 0);
  expectedProductCountRef.current = 221;
  catalogEffect('setCatalogConfirmedEmpty(false)', {
    ...witnesses, setCatalogConfirmedEmpty: () => {}, setHasFullSyncedProducts: () => {},
    refusalProbedRef: { current: true }, forcedProductResyncRef: { current: true }, forcedCustomerResyncRef: { current: true },
  });
  assert.equal(expectedProductCountRef.current, 0, 'Changing tenant must discard the previous count witness.');

  for (const [name, damage] of [['missing', truncateCatalog], ['malformed', corruptJson]] as const) {
    const store = await context.openStore(`short-${name}`);
    const server = await seed(store, 221);
    damage(store, 24);
    const cache = await store.api.getCachedProductsResult(businessId);
    assert.equal(cache.rows.length, 24);
    assert.ok(await store.api.getLastSyncMetadata(businessId, 'full_products_sync'));
    assert.equal(catalogNeedsRepair('productCacheShort', 24, 221), true);
    const harness = await catalogHarness(store, server);
    await harness.fetch();
    assert.equal(harness.state.full, true);
    assert.equal(harness.state.products.length, 221);
    assert.equal((await store.api.getCachedProductsResult(businessId)).rows.length, 221);
    assert.equal(catalogNeedsRepair('productCacheShort', 221, 221), false);
  }
  const peek = await context.openStore('impersonation');
  await seed(peek, 1);
  await peek.api.setLastSyncMetadata(businessId, 'full_products_sync', 0);
  const server = products(12000);
  assert.equal(catalogNeedsRepair('impersonatedCatalogShort', 1, 12000), true);
  const harness = await catalogHarness(peek, server, { impersonating: true });
  await harness.fetch();
  assert.equal(harness.state.products.length, 500);
  assert.equal(harness.network.calls, 1);
  assert.equal(await peek.api.getLastSyncMetadata(businessId, 'full_products_sync'), 0);
  assert.ok(await peek.api.getLastSyncMetadata(businessId, 'impersonation_products_peek'));
  assert.equal(catalogNeedsRepair('impersonatedCatalogShort', 500, 12000), false);

  const protectedStore = await context.openStore('short-server');
  const original = await seed(protectedStore, 221);
  await protectedStore.api.setLastSyncMetadata(businessId, 'full_products_sync', 0);
  const short = await catalogHarness(protectedStore, original.slice(0, 24), { expected: 221 });
  await short.fetch();
  assert.equal((await protectedStore.api.getCachedProductsResult(businessId)).rows.length, 221, 'A short server response must not prune the mirror.');
  assert.ok(short.anomalies.includes('product_prune_skipped_short_catalog'));
  assert.equal(await protectedStore.api.getLastSyncMetadata(businessId, 'full_products_sync'), 0, 'A known short server answer must not buy a fresh complete-sync stamp.');
  assert.equal(short.state.full, false);
  assert.equal(short.state.retry, true);

  const emptyStore = await context.openStore('contradictory-empty');
  const empty = await catalogHarness(emptyStore, [], { expected: 221 });
  await empty.fetch();
  assert.equal(empty.state.empty, false, 'An empty answer contradicted by the aggregate is not a confirmed empty shop.');
  assert.equal(empty.state.full, false);

  const shortPeekStore = await context.openStore('short-server-peek');
  const shortPeek = await catalogHarness(shortPeekStore, products(1), { expected: 12000, impersonating: true });
  await shortPeek.fetch();
  assert.equal(await shortPeekStore.api.getLastSyncMetadata(businessId, 'impersonation_products_peek'), 0);
  assert.ok(shortPeek.anomalies.includes('product_peek_truncated'));
  assert.equal(shortPeek.state.retry, true);
}
