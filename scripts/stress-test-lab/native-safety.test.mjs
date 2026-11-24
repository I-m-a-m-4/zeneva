import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir, mkdtemp, mkdir, writeFile, symlink } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { ROOT, LAB_ID, SOURCE_FILES, childEnvironment, prepareWorkspace, regularSource, validateConfig } from './native.mjs';
import { ASSETS, CSP, startLabServer } from './native-server.mjs';
import { LIMITS, runWorkload } from '../../src-tauri/stress-test-lab/workload.mjs';

const config = JSON.parse(await readFile(join(ROOT, 'src-tauri/tauri.staging.conf.json'), 'utf8'));
const native = await readFile(join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
const labNative = await readFile(join(ROOT, 'src-tauri/src/stress_test_lab.rs'), 'utf8');

// RFC 7396 semantics used by the Tauri CLI. Arrays replace, objects merge.
function merge(base, overlay) {
  const result = structuredClone(base);
  for (const [key, value] of Object.entries(overlay)) {
    if (value === null) delete result[key];
    else result[key] = typeof value === 'object' && !Array.isArray(value)
      ? merge(result[key] ?? {}, value) : value;
  }
  return result;
}

async function fileList(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.push(relative(root, path).replaceAll('\\', '/'));
    }
  }
  await walk(root);
  return files.sort();
}

function get(port, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('standalone config fails closed and overlay removes production defaults', async () => {
  validateConfig(config);
  const production = JSON.parse(await readFile(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
  const merged = merge(production, config);
  assert.equal(merged.identifier, LAB_ID);
  assert.equal(merged.build.beforeBuildCommand, '');
  assert.equal(merged.build.beforeDevCommand, '');
  assert.equal(merged.bundle.active, false);
  assert.equal(merged.bundle.createUpdaterArtifacts, false);
  assert.deepEqual(merged.app.windows, config.app.windows);
  assert.deepEqual(merged.app.security.capabilities, config.app.security.capabilities);
  assert.deepEqual(merged.plugins.updater.endpoints, []);
  assert.equal(merged.plugins.updater.pubkey, '');
  assert.equal(merged.app.security.csp, CSP);
  assert.equal(merged.app.security.devCsp, CSP);
  for (const change of [
    (c) => { c.identifier = 'com.zeneva.app'; },
    (c) => { c.build.beforeBuildCommand = 'npm run build'; },
    (c) => { c.build.devUrl = 'https://zeneva.space'; },
    (c) => { c.bundle.createUpdaterArtifacts = true; },
    (c) => { c.plugins.updater.endpoints = ['https://example.invalid/update']; },
    (c) => { c.app.security.capabilities = []; },
    (c) => { c.app.security.capabilities[0].permissions.push('shell:default'); },
    (c) => { c.app.security.capabilities[0].permissions.push('sql:allow-execute'); },
    (c) => { c.app.security.devCsp = null; },
    (c) => { c.app.windows[0].create = true; },
    (c) => { c.app.windows[0].dataDirectory = 'com.zeneva.app'; },
  ]) {
    const unsafe = structuredClone(config);
    change(unsafe);
    assert.throws(() => validateConfig(unsafe));
  }
});

test('all custom production install entrypoints guard native identity before effects', () => {
  for (const command of ['store_app_status', 'remove_store_app', 'standalone_install_status', 'launch_standalone_app']) {
    const start = native.indexOf(`fn ${command}(`);
    assert.ok(start >= 0);
    const body = native.slice(start, native.indexOf('\n}', start));
    assert.match(body, /app: tauri::AppHandle/);
    assert.match(body, /\{\s*if !stress_test_lab::production_install_actions_allowed\(&app.config\(\).identifier\) \{\s*return (None|Err\()/);
  }
  assert.match(native, /let context = tauri::generate_context!\(\);\s*if context.config\(\).identifier == stress_test_lab::IDENTIFIER \{\s*stress_test_lab::run\(context\);\s*return;/);
  assert.match(labNative, /identifier == "com.zeneva.app"/);
  assert.doesNotMatch(labNative, /\.plugin\(|win_grid|run_powershell|Command::new/);
  assert.match(labNative, /\.on_navigation\(/);
  assert.match(labNative, /NewWindowResponse::Deny/);
  assert.match(labNative, /\.on_download\(\|_, _\| false\)/);
  assert.match(labNative, /app_local_data_dir\(\)\?\.join\("webview"\)/);
});

test('allowlisted copy excludes secrets, production frontend, capabilities and outputs', async () => {
  const workspace = await prepareWorkspace();
  assert.deepEqual(await fileList(workspace), [...SOURCE_FILES, 'src-tauri/tauri.conf.json'].sort());
  const copied = JSON.parse(await readFile(join(workspace, 'src-tauri/tauri.conf.json'), 'utf8'));
  validateConfig(copied);
  for (const source of SOURCE_FILES) {
    assert.doesNotMatch(source, /(?:^|\/)(?:\.env[^/]*|node_modules|target|out|\.next|capabilities|gen|service-account[^/]*)\//);
    assert.ok(!source.startsWith('src/'));
  }
});

test('source copier rejects path escapes and linked source directories', async (t) => {
  await assert.rejects(() => regularSource(ROOT, '../outside'), /escaped/);
  const fixture = await mkdtemp(join(tmpdir(), 'com.zeneva.stresslab-link-test-'));
  const actual = join(fixture, 'actual');
  await mkdir(actual);
  await writeFile(join(actual, 'fixture.txt'), 'synthetic fixture only');
  try {
    await symlink(actual, join(fixture, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('OS does not permit creation of test links.');
    throw error;
  }
  await assert.rejects(() => regularSource(fixture, 'linked/fixture.txt'), /Linked source refused/);
});

test('child environment drops credentials, endpoint overrides and executable hooks', () => {
  const env = childEnvironment(join(tmpdir(), 'com.zeneva.stresslab-env-test'), {
    PATH: 'tools', SystemRoot: 'Windows', NEXT_PUBLIC_API_URL: 'forbidden',
    GOOGLE_APPLICATION_CREDENTIALS: 'forbidden', FIREBASE_CONFIG: 'forbidden',
    TAURI_CONFIG: 'forbidden', TAURI_SIGNING_PRIVATE_KEY: 'forbidden',
    NODE_OPTIONS: 'forbidden', RUSTC_WRAPPER: 'forbidden', RUSTFLAGS: 'forbidden',
    WEBVIEW2_USER_DATA_FOLDER: 'forbidden', HTTP_PROXY: 'forbidden',
  });
  assert.equal(env.PATH, 'tools');
  assert.equal(env.CARGO_NET_OFFLINE, 'true');
  assert.ok(Object.values(env).every((value) => value !== 'forbidden'));
  assert.ok(env.CARGO_TARGET_DIR.includes('com.zeneva.stresslab-env-test'));
});

test('local server has no API, traversal, proxy, redirect or external origin surface', async (t) => {
  // Ephemeral test port: never touches an existing development server on 9007.
  const server = await startLabServer(join(ROOT, 'src-tauri/stress-test-lab'), 0);
  t.after(() => new Promise((done) => server.close(done)));
  const port = server.address().port;
  const page = await get(port, '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /Stress Test Lab/);
  assert.equal(page.headers['content-security-policy'], `${CSP}; frame-ancestors 'none'`);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['access-control-allow-origin'], undefined);
  for (const asset of ASSETS) assert.equal((await get(port, `/${asset}`)).status, 200);
  for (const path of ['/api/chat', '/api/payments', '/.env', '/../tauri.conf.json', '/%2e%2e/tauri.conf.json', '/?url=https://example.invalid', '/sw.js', '//example.invalid/']) {
    assert.equal((await get(port, path)).status, 404, path);
  }
  assert.equal((await get(port, '/api/chat', { method: 'POST' })).status, 405);
  assert.equal((await get(port, '/', { headers: { Host: 'zeneva.space' } })).status, 403);
  assert.equal((await get(port, '/', { headers: { Origin: 'https://example.invalid' } })).status, 403);
  assert.equal((await get(port, '/', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await get(port, '/', { method: 'HEAD' })).body, '');
  await assert.rejects(() => startLabServer(join(ROOT, 'src-tauri/stress-test-lab'), port), /occupied/);
  assert.equal((await get(port, '/')).status, 200, 'existing listener was not stopped');
});

test('frontend imports only the local model, with no persistence or outbound clients', async () => {
  for (const asset of ASSETS) {
    const source = await readFile(join(ROOT, 'src-tauri/stress-test-lab', asset), 'utf8');
    assert.doesNotMatch(source, /firebase\/|@tauri-apps|posthog|paystack|zeneva\.space|https:\/\/(?!ipc\.localhost)/i);
    assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|Worker)\s*\(|sendBeacon|serviceWorker|localStorage|indexedDB/);
    if (asset.endsWith('.mjs')) {
      const imports = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
      assert.deepEqual(imports, asset === 'lab.mjs' ? ['./workload.mjs'] : []);
    }
  }
});

test('synthetic workload is deterministic, bounded and conserves stock', async () => {
  const a = await runWorkload({ products: 100, operations: 3000 });
  const b = await runWorkload({ products: 100, operations: 3000 });
  assert.deepEqual({ ...a, elapsedMs: 0 }, { ...b, elapsedMs: 0 });
  assert.equal(a.accepted + a.rejected, 3000);
  assert.equal(a.remaining, 10_000 + a.replenished - a.sold);
  for (const value of [0, -1, 1.5, NaN, Infinity, LIMITS.products + 1]) {
    await assert.rejects(() => runWorkload({ products: value, operations: 1 }), RangeError);
  }
  for (const value of [0, LIMITS.operations + 1, '100']) {
    await assert.rejects(() => runWorkload({ products: 1, operations: value }), RangeError);
  }
});

test('synthetic workload cancels before and between chunks', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => runWorkload({ products: 1, operations: 1, signal: controller.signal }), { name: 'AbortError' });
  const running = new AbortController();
  let chunks = 0;
  await assert.rejects(() => runWorkload({ products: 100, operations: LIMITS.operations,
    signal: running.signal, onProgress: () => { chunks++; running.abort(); },
  }), { name: 'AbortError' });
  assert.equal(chunks, 1);
});
