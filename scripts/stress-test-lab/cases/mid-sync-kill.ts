import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { businessId, products } from '../seed-catalog';
import { catalogHarness } from '../catalog-harness';
import { openSession, projectRoot } from '../session';
import { openStore, type LabContext } from '../sqlite-harness';

async function worker(id: string) {
  const store = await openStore(openSession(id), 'interrupted');
  const harness = await catalogHarness(store, products(4500), {
    beforeRead(call) { if (call === 2) process.exit(73); },
  });
  await harness.fetch();
  throw new Error('Worker failed to reach its interruption point.');
}

export async function run(context: LabContext) {
  const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--experimental-sqlite', '--import', 'tsx', fileURLToPath(import.meta.url), '--worker', context.id], {
      cwd: projectRoot, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000,
    });
    let output = '';
    child.stdout.on('data', data => { output += String(data); });
    child.stderr.on('data', data => { output += String(data); });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  });
  assert.equal(result.code, 73, result.output);
  const recovered = await context.openStore('interrupted');
  assert.equal((await recovered.api.getCachedProductsResult(businessId)).rows.length, 2000);
  assert.equal(await recovered.api.getLastSyncMetadata(businessId, 'full_products_sync'), 0);
  const harness = await catalogHarness(recovered, products(4500));
  await harness.fetch();
  assert.equal((await recovered.api.getCachedProductsResult(businessId)).rows.length, 4500);
  assert.equal(harness.state.products.length, 4500);
  assert.ok(await recovered.api.getLastSyncMetadata(businessId, 'full_products_sync'));
  assert.equal(recovered.db.prepare('PRAGMA integrity_check').all()[0].integrity_check, 'ok');
}

if (process.argv[1] && join(projectRoot, 'scripts/stress-test-lab/cases/mid-sync-kill.ts') === process.argv[1] && process.argv[2] === '--worker') {
  worker(process.argv[3]).catch(error => { console.error(error); process.exitCode = 1; });
}
