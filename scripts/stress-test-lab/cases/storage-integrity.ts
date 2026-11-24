import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { businessId, products } from '../seed-catalog';
import { SQLite, type LabContext } from '../sqlite-harness';
import { openSession } from '../session';

export async function run(context: LabContext) {
  assert.throws(() => openSession('../../zeneva.db'));
  assert.throws(() => context.file('../zeneva.db'));
  const legacy = new SQLite(context.file('legacy.db'));
  legacy.exec('CREATE TABLE sync_queue (id TEXT PRIMARY KEY, action_type TEXT, payload TEXT, description TEXT, timestamp INTEGER, status TEXT)');
  legacy.prepare('INSERT INTO sync_queue VALUES (?, ?, ?, ?, ?, ?)').run('legacy-sale', 'add-sale', JSON.stringify({ receiptData: { id: 'synthetic-receipt', businessId } }), 'Synthetic legacy sale', 1, 'pending');
  legacy.close();
  const migrated = await context.openStore('legacy');
  assert.ok(migrated.db.prepare('PRAGMA table_info(sync_queue)').all().some(row => row.name === 'business_id'));
  assert.equal((await migrated.api.getOfflineQueue(businessId)).length, 1);
  migrated.close();
  const reopened = await context.openStore('legacy');
  assert.equal((await reopened.api.getOfflineQueue(businessId)).length, 1, 'Repeated migration must preserve pending actions.');

  writeFileSync(context.file('damaged.db'), 'This is synthetic invalid SQLite content.', { flag: 'wx' });
  const damaged = await context.openStore('damaged');
  assert.equal(damaged.api.offlineDbUsable(), false);
  assert.equal((await damaged.api.getCachedProductsResult(businessId)).ok, false);
  assert.equal(await damaged.api.syncProductsToOffline(businessId, products(1)), false);

  const readonly = await context.openStore('readonly');
  readonly.db.exec('PRAGMA query_only = ON');
  assert.equal(await readonly.api.syncProductsToOffline(businessId, products(1)), false);
  readonly.db.exec('PRAGMA query_only = OFF');
  assert.equal(await readonly.api.syncProductsToOffline(businessId, products(1)), true);
}
