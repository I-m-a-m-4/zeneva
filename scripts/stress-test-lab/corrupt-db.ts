import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { openSession, integerOption } from './session';
import { openStore, type LabStore } from './sqlite-harness';
import { businessId } from './seed-catalog';

export function truncateCatalog(store: LabStore, keep: number, tenant = businessId) {
  if (!Number.isInteger(keep) || keep < 0) throw new Error('Invalid retained row count.');
  store.db.prepare('DELETE FROM products WHERE business_id = ? AND id NOT IN (SELECT id FROM products WHERE business_id = ? ORDER BY id LIMIT ?)').run(tenant, tenant, keep);
}

export function corruptJson(store: LabStore, keep: number, tenant = businessId) {
  if (!Number.isInteger(keep) || keep < 0) throw new Error('Invalid retained row count.');
  store.db.prepare('UPDATE products SET data = ? WHERE business_id = ? AND id NOT IN (SELECT id FROM products WHERE business_id = ? ORDER BY id LIMIT ?)').run('{broken-json', tenant, tenant, keep);
}

async function main() {
  const { values } = parseArgs({ options: { run: { type: 'string' }, mode: { type: 'string', default: 'short' }, keep: { type: 'string' } }, strict: true });
  if (!values.run) throw new Error('Required: --run <ID printed by stress:seed>. Installed app databases are never accepted.');
  if (!['short', 'json'].includes(values.mode!)) throw new Error('Mode must be short or json.');
  const session = openSession(values.run);
  if (!existsSync(session.file('catalog.db'))) throw new Error('Run has no seeded catalogue.');
  const store = await openStore(session, 'catalog');
  try {
    const keep = integerOption(values.keep, 24, 50000);
    (values.mode === 'json' ? corruptJson : truncateCatalog)(store, keep);
    const result = await store.api.getCachedProductsResult(businessId);
    console.log(`Injected ${values.mode} fault into synthetic run ${session.id}; ${result.rows.length} readable products. Sync stamp deliberately retained.`);
  } finally { store.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
