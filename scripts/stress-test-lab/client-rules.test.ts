import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { assertClientRulesPreflight, runClientRules } from './client-rules';

const FIRESTORE_HOST = '127.0.0.1:18080';
const AUTH_HOST = '127.0.0.1:19099';

async function withHosts(firestore: string | undefined, auth: string | undefined, operation: () => void | Promise<void>) {
  const previousFirestore = process.env.FIRESTORE_EMULATOR_HOST;
  const previousAuth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const assign = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  assign('FIRESTORE_EMULATOR_HOST', firestore);
  assign('FIREBASE_AUTH_EMULATOR_HOST', auth);
  try {
    await operation();
  } finally {
    assign('FIRESTORE_EMULATOR_HOST', previousFirestore);
    assign('FIREBASE_AUTH_EMULATOR_HOST', previousAuth);
  }
}

test('preflight accepts only the exact, paired loopback emulator hosts', async () => {
  await withHosts(FIRESTORE_HOST, AUTH_HOST, () => assert.doesNotThrow(assertClientRulesPreflight));
  const invalidPairs: Array<[string | undefined, string | undefined]> = [
    [undefined, undefined], [undefined, AUTH_HOST], [FIRESTORE_HOST, undefined],
    ['', AUTH_HOST], [FIRESTORE_HOST, ''],
    ['127.0.0.1:8080', AUTH_HOST], ['localhost:18080', AUTH_HOST],
    [FIRESTORE_HOST, 'localhost:19099'], [FIRESTORE_HOST, '127.0.0.1:9099'],
    ['http://127.0.0.1:18080', AUTH_HOST], [FIRESTORE_HOST, 'http://127.0.0.1:19099'],
    [`${FIRESTORE_HOST} `, AUTH_HOST], [FIRESTORE_HOST, `${AUTH_HOST}/`],
    ['[::1]:18080', AUTH_HOST], [FIRESTORE_HOST, '0.0.0.0:19099'],
    ['firestore.googleapis.com:443', AUTH_HOST], [FIRESTORE_HOST, 'identitytoolkit.googleapis.com:443'],
  ];
  for (const [firestore, auth] of invalidPairs) {
    await withHosts(firestore, auth, async () => {
      assert.throws(assertClientRulesPreflight, /refusing unsafe\/missing hosts/);
      await assert.rejects(runClientRules(), /refusing unsafe\/missing hosts/);
      assert.equal(process.env.FIRESTORE_EMULATOR_HOST, firestore);
      assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, auth);
    });
  }
});

test('import is inert and actual profile helpers are tsx-importable without app bootstrap', async () => {
  const { getApps } = await import('firebase/app');
  const before = getApps().map(app => app.name);
  const helpers = await import('../../src/firebase/users');
  assert.equal(typeof helpers.createUserProfileDocument, 'function');
  assert.equal(typeof helpers.waitForUserProfile, 'function');
  assert.deepEqual(getApps().map(app => app.name), before);
});

test('direct CLI rejects unsafe preflight with a nonzero exit, without starting services', () => {
  const result = spawnSync(process.execPath, [
    '--import', 'tsx', fileURLToPath(new URL('./client-rules.ts', import.meta.url)),
  ], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: { ...process.env, FIRESTORE_EMULATOR_HOST: '', FIREBASE_AUTH_EMULATOR_HOST: '' },
    encoding: 'utf8', timeout: 15_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refusing unsafe\/missing hosts/);
  assert.equal(result.stdout, '');
});

// Opt-in only. The parent owns emulator startup and root firestore.rules loading.
// RUN_CLIENT_RULES_INTEGRATION=1 with both required hosts runs real CLIENT SDK
// operations on synthetic fixtures, never browser UI automation or production.
test('client SDK integration against already-running real-rules lab emulators', {
  skip: process.env.RUN_CLIENT_RULES_INTEGRATION !== '1',
  timeout: 360_000,
}, async () => {
  const results = await runClientRules();
  assert.ok(results.length >= 20, 'Expected complete client-rules coverage, not just setup/cleanup');
  for (const result of results) {
    assert.equal(typeof result.name, 'string');
    assert.ok(Number.isFinite(result.durationMs) && result.durationMs >= 0);
    assert.ok(['passed', 'failed'].includes(result.status));
  }
  assert.deepEqual(results.filter(result => result.status !== 'passed'), [], JSON.stringify(results, null, 2));
  assert.equal(results.at(-1)?.name, 'SDK synthetic fixture cleanup');
});
