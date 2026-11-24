import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { appEnvironment, APP_CSP } from './real-app.mjs';
import { ROOT } from './native.mjs';
import { releaseReport } from './coverage.mjs';

const configSource = await readFile(join(ROOT, 'src/firebase/config.ts'), 'utf8');
const configCode = ts.transpileModule(configSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function config(env) {
  const exports = {};
  vm.runInNewContext(configCode, { process: { env }, exports });
  return exports;
}

test('lab Firebase configuration requires an explicit demo project and ignores injected cloud values', () => {
  for (const project of [undefined, '', 'com.zeneva.app', 'production-project']) {
    assert.throws(() => config({ NEXT_PUBLIC_STRESS_TEST_LAB: '1', NEXT_PUBLIC_FIREBASE_PROJECT_ID: project }), /isolated demo/);
  }
  const result = config({ NEXT_PUBLIC_STRESS_TEST_LAB: '1', NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-zeneva-lab', NEXT_PUBLIC_FIREBASE_API_KEY: 'forbidden', NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'forbidden', NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'forbidden' });
  assert.equal(result.firebaseConfig.projectId, 'demo-zeneva-lab');
  assert.equal(result.firebaseConfig.authDomain, '127.0.0.1');
  assert.ok(!Object.values(result.firebaseConfig).includes('forbidden'));
  assert.equal(config({ NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'ordinary-project', NEXT_PUBLIC_FIREBASE_API_KEY: 'ordinary-key' }).firebaseConfig.apiKey, 'ordinary-key');
});

test('real-app launch environment and CSP isolate cloud services', () => {
  const env = appEnvironment(join(ROOT, '.stress-test-lab', 'synthetic'));
  assert.equal(env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'demo-zeneva-lab');
  assert.equal(env.NEXT_PUBLIC_STRESS_TEST_LAB, '1');
  assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.TAURI_CONFIG, undefined);
  assert.equal(env.NEXT_PUBLIC_BASE_URL, 'http://127.0.0.1:1');
  const connections = APP_CSP.split(';').find(value => value.trim().startsWith('connect-src'));
  assert.ok(connections.includes('http://127.0.0.1:19099'));
  assert.ok(connections.includes('http://127.0.0.1:18080'));
  assert.doesNotMatch(connections, /https:\s|\*|zeneva\.space|googleapis/);
  assert.match(APP_CSP, /worker-src 'none'/);
});

test('emulators connect before persistence and are never selected by a URL parameter', async () => {
  const instance = await readFile(join(ROOT, 'src/firebase/instance.ts'), 'utf8');
  assert.ok(instance.indexOf('connectAuthEmulator(auth,') < instance.indexOf('setPersistence(auth,'));
  assert.ok(instance.indexOf('connectFirestoreEmulator(firestore,') < instance.indexOf('// --- Exports ---'));
  assert.doesNotMatch(configSource, /searchParams|localStorage|location/);
});

test('missing, blocked or changed-source evidence never becomes a passing release report', () => {
  const passed = { name: 'sample', status: 'passed' };
  for (const [results, sourceUnchanged] of [[[], true], [[{ ...passed, status: 'blocked' }], true], [[{ ...passed, status: 'failed' }], true], [[passed], false]]) {
    assert.equal(releaseReport({ results, sourceUnchanged }).status, 'failed');
  }
  const report = releaseReport({ results: [passed], sourceUnchanged: true });
  assert.equal(report.status, 'passed');
  assert.equal(report.releaseCertified, false);
  assert.ok(report.notCovered.length > 0);
});
