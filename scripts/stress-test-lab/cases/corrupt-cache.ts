import assert from 'node:assert/strict';
import { businessId, products, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Simulates corrupted local storage strings (e.g. truncated JSON from sudden power loss or quota issues)
 * and verifies that getCachedProductsResult and sync engine gracefully reject corrupt cache without crashing.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('corrupt-cache');
  await seed(store, 10);

  // Directly tamper with SQLite data table to insert malformed JSON into a product row
  store.db.prepare('INSERT OR REPLACE INTO products (id, business_id, data, updated_at) VALUES (?, ?, ?, ?)').run(
    'corrupt-sku-1',
    businessId,
    '{"id": "corrupt-sku-1", "name": "Broken JSON Item", "price": ', // malformed truncated JSON
    Date.now()
  );

  // getCachedProductsResult must not throw an unhandled exception; it should return ok: true for valid rows
  // and skip or log corrupted individual records safely
  const result = await store.api.getCachedProductsResult(businessId);
  assert.equal(result.ok, true, 'Corrupt product row must not crash overall cache retrieval');
  assert.ok(result.rows.length >= 10, 'Valid product rows must be successfully retrieved despite corrupt row');

  // Inject invalid sync_metadata
  store.db.prepare('INSERT OR REPLACE INTO sync_metadata (id, business_id, last_sync_timestamp) VALUES (?, ?, ?)').run(
    'malformed_key',
    businessId,
    12345
  );

  // Re-syncing products should overwrite or cleanly succeed
  const freshCatalog = products(15);
  const syncSuccess = await store.api.syncProductsToOffline(businessId, freshCatalog);
  assert.equal(syncSuccess, true, 'Fresh product sync must succeed over dirty/corrupt cache state');

  const refreshed = await store.api.getCachedProductsResult(businessId);
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.rows.length, 15, 'Cache must reflect the clean 15 synced products');
}
