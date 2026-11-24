import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createSession, integerOption } from './session';
import { openStore, type LabStore } from './sqlite-harness';

export const businessId = 'stress-lab-tenant-a';
export function products(count: number, tenant = businessId) {
  if (!Number.isInteger(count) || count < 0 || count > 50000) throw new Error('Synthetic catalogue must contain 0–50000 products.');
  return Array.from({ length: count }, (_, i) => ({
    id: `${tenant}-product-${String(i + 1).padStart(6, '0')}`,
    businessId: tenant,
    name: `Synthetic product ${String(i + 1).padStart(6, '0')}`,
    stock: 100,
    price: 25,
    costPrice: 10,
    createdAt: '2020-01-01T00:00:00.000Z',
    updatedAt: '2020-01-01T00:00:00.000Z',
  }));
}

export async function seed(store: LabStore, count: number, tenant = businessId) {
  const rows = products(count, tenant);
  assert.equal(await store.api.syncProductsToOffline(tenant, rows), true, 'Synthetic seed must persist.');
  await store.api.syncStatsToOffline(tenant, { totalProducts: count });
  await store.api.setLastSyncMetadata(tenant, 'full_products_sync', Date.now());
  assert.equal((await store.api.getCachedProductsResult(tenant)).rows.length, count);
  return rows;
}

async function main() {
  const { values } = parseArgs({ options: { products: { type: 'string' } }, strict: true });
  const count = integerOption(values.products, 1000, 50000);
  const session = createSession();
  const store = await openStore(session, 'catalog');
  try {
    await seed(store, count);
    console.log(`Seeded ${count} synthetic products. Run ID: ${session.id}\nDatabase: ${store.path}`);
  } finally { store.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
