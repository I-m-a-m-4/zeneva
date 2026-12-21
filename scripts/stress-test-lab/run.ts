import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { createSession, integerOption, projectRoot } from './session';
import { createContext } from './sqlite-harness';

const cases = [
  { name: 'short-catalog', suite: 'storage' },
  { name: 'locked-db', suite: 'storage' },
  { name: 'mid-sync-kill', suite: 'storage' },
  { name: 'network-recovery', suite: 'storage' },
  { name: 'tenant-isolation', suite: 'storage' },
  { name: 'storage-integrity', suite: 'storage' },
  { name: 'rapid-scan-gun', suite: 'storage' },
  { name: 'clock-drift', suite: 'storage' },
  { name: 'corrupt-cache', suite: 'storage' },
  { name: 'negative-stock-guard', suite: 'storage' },
  { name: 'multi-branch-isolation', suite: 'storage' },
  { name: 'batch-power-cut', suite: 'storage' },
  { name: 'updater-snapshot', suite: 'storage' },
  { name: 'poison-queue-recovery', suite: 'storage' },
  { name: 'scale-wal-pressure', suite: 'storage' },
  { name: 'offline-idempotency-storm', suite: 'storage' },
  { name: 'financial-math-fuzz', suite: 'storage' },
  { name: 'security-and-build-invariants', suite: 'storage' },
  { name: 'stale-edit-overwrite-guard', suite: 'storage' },
  { name: 'wholesale-uom-pricing-guard', suite: 'storage' },
  { name: 'permissions-rbac-guard', suite: 'storage' },
  { name: 'sale-refund-and-zen-guard', suite: 'storage' },
  { name: 'partial-payments-and-print-guard', suite: 'storage' },
  { name: 'batch-fefo-and-pos-speed-guard', suite: 'storage' },
  { name: 'purchase-restock-and-pricing-guard', suite: 'storage' },
  { name: 'offline-cold-boot-guard', suite: 'storage' },
  { name: 'client-rules-guard', suite: 'emulator' },
  { name: 'split-tender-balance', suite: 'emulator' },
  { name: 'stock-deduction-50', suite: 'emulator' },
  { name: 'offline-sale', suite: 'emulator' },
  { name: 'two-till-race', suite: 'emulator' },
  { name: 'concurrent-edit-sale-race', suite: 'emulator' },
];

function sourceHashes() {
  const files = [
    'firestore.rules',
    'src/lib/sqlite-sync.ts',
    'src/context/pos-context.tsx',
    'src/context/branch-context.tsx',
    'src/lib/branches.ts',
    'src/app/(app)/settings/branches/page.tsx',
    'src/components/layout/branch-switcher.tsx',
    'src/lib/storage-hygiene.ts',
    'src/lib/product-catalog-state.ts',
    'src/lib/product-write-guards.ts',
    'src/lib/uom.ts',
    'src/lib/refunds.ts',
    'src/lib/payments.ts',
    'src/lib/permissions.ts',
    'src/lib/expiry.ts',
    'src/lib/batches.ts',
    'src/lib/purchase-restock.ts',
    'src/lib/product-search.ts',
    'src/lib/inventory-filters.ts',
    'src/lib/forensics.ts',
    'src/lib/business-rating.ts',
    'src/lib/import/normalize.ts',
    'src/lib/geo-pricing.ts',
    'src/lib/utils.ts',
  ];
  function walk(path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|mjs|json|rules)$/.test(entry.name)) files.push(relative(projectRoot, full).replaceAll('\\', '/'));
    }
  }
  walk(join(projectRoot, 'scripts/stress-test-lab'));
  return Object.fromEntries(files.sort().map(file => [file, createHash('sha256').update(readFileSync(join(projectRoot, file))).digest('hex')]));
}

async function main() {
  const { values } = parseArgs({ options: {
    suite: { type: 'string', default: 'all' }, case: { type: 'string' }, repeat: { type: 'string' }, list: { type: 'boolean' },
  }, strict: true });
  if (values.list) { for (const test of cases) console.log(`${test.name} (${test.suite})`); return; }
  if (!['all', 'storage', 'emulator'].includes(values.suite!)) throw new Error('Suite must be all, storage, or emulator.');
  if (values.case && !cases.some(test => test.name === values.case)) throw new Error('Unknown case; use --list.');
  const selected = cases.filter(test => (values.suite === 'all' || values.suite === test.suite) && (!values.case || values.case === test.name));
  if (!selected.length) throw new Error('No cases selected.');
  const repeat = integerOption(values.repeat, 1, 20);
  if (repeat < 1) throw new Error('Repeat must be at least one.');
  const session = createSession();
  const started = Date.now();
  const hashes = sourceHashes();
  const results: any[] = [];
  console.log(`Stress Test Lab — synthetic data only\nRun: ${session.id}\nScope: ${values.suite}; no production services or installed app database.`);
  for (let iteration = 1; iteration <= repeat; iteration++) {
    for (const test of selected) {
      const childSession = createSession();
      const context = createContext(childSession);
      const start = Date.now();
      let error: string | undefined;
      try {
        const module = await import(`./cases/${test.name}.ts`);
        await module.run(context);
      } catch (failure) {
        error = failure instanceof Error ? failure.stack || failure.message : String(failure);
      } finally {
        try { context.close(); } catch (failure) { error = `${error ?? ''}\nCleanup: ${String(failure)}`; }
      }
      const result = { case: test.name, suite: test.suite, iteration, status: error ? 'failed' : 'passed', durationMs: Date.now() - start, fixtureRun: childSession.id, error };
      results.push(result);
      console.log(`${error ? 'FAIL' : 'PASS'} ${test.name} #${iteration} (${result.durationMs}ms)`);
      if (error) console.error(error);
    }
  }
  const unchanged = JSON.stringify(hashes) === JSON.stringify(sourceHashes());
  const passed = unchanged && results.every(result => result.status === 'passed');
  const report = {
    name: 'Stress Test Lab', run: session.id, status: passed ? 'passed' : 'failed',
    startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
    node: process.version, platform: process.platform, sourceHashes: hashes, sourceUnchanged: unchanged,
    limitations: ['Node SQLite adapter, not Tauri SQL connection pool or WebView2.', 'Extracted production callbacks; React scheduling and the complete POS UI are not mounted.', 'Emulator Admin transaction tests do not test Firestore security rules.', 'Process exit between pages is not an OS power-loss test.', 'Concurrent sale checks do not promise offline oversell prevention.'],
    results,
  };
  const path = session.file('report.json');
  writeFileSync(path, JSON.stringify(report, null, 2));
  if (!unchanged) console.error('Source changed during this run; rerun before trusting these results.');
  console.log(`${results.filter(result => result.status === 'passed').length}/${results.length} passed. Report: ${path}`);
  process.exit(passed ? 0 : 1);
}

main().catch(error => { console.error(error); process.exit(1); });
