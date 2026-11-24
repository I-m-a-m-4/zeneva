import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROOT } from './native.mjs';
import {
  DESKTOP_ID, DESKTOP_CSP, DESKTOP_PERMISSIONS, desktopConfig, validateDesktopConfig,
  extractCalculations, prepareDesktopShell, checkDesktopShell, buildDesktopShell,
  launchDesktopShell, closeDesktopShell, desktopEnvironment, reserveDesktopPort,
} from './desktop-shell.mjs';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'zeneva-desktop-shell-test-'));
  await mkdir(join(root, 'out'));
  await writeFile(join(root, 'out/index.html'), '<!doctype html><html><head><title>Desktop shell fixture</title></head><body>Static fixture; not a POS journey.</body></html>');
  return root;
}

async function fakeCheckout() {
  const root = await fixture();
  for (const dir of ['src-tauri/src', 'src-tauri/icons']) await mkdir(join(root, dir), { recursive: true });
  for (const file of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'src/lib.rs', 'icons/icon.ico', 'icons/32x32.png']) {
    await writeFile(join(root, 'src-tauri', file), await readFile(join(ROOT, 'src-tauri', file)));
  }
  return root;
}

const rust = await readFile(join(ROOT, 'scripts/stress-test-lab/desktop-shell.rs'), 'utf8');

test('desktop configuration is standalone, embedded and tightly scoped', () => {
  const config = desktopConfig('3.5.12');
  validateDesktopConfig(config);
  assert.equal(config.identifier, DESKTOP_ID);
  assert.equal(config.build.frontendDist, '../out');
  assert.deepEqual(config.app.windows, []);
  assert.deepEqual(config.plugins, { sql: { preload: [] } });
  assert.deepEqual(config.app.security.capabilities[0].permissions, [...DESKTOP_PERMISSIONS]);
  for (const change of [
    (c) => { c.identifier = 'com.zeneva.app'; },
    (c) => { c.app.windows.push({ label: 'main' }); },
    (c) => { c.build.devUrl = 'http://127.0.0.1:9007'; },
    (c) => { c.build.beforeBuildCommand = 'npm run build'; },
    (c) => { c.plugins.sql.preload = ['sqlite:../com.zeneva.app/zeneva.db']; },
    (c) => { c.app.security.capabilities[0].remote = { urls: ['https://*'] }; },
    (c) => { c.app.security.capabilities[0].permissions.push('shell:default'); },
    (c) => { c.app.security.dangerousDisableAssetCspModification = false; },
    (c) => { c.app.security.csp += '; connect-src https:'; },
    (c) => { c.bundle.active = true; },
  ]) {
    const altered = structuredClone(config);
    change(altered);
    assert.throws(() => validateDesktopConfig(altered));
  }
  assert.doesNotMatch(DESKTOP_CSP, /https:\s|wss:|unsafe-eval|blob:|\*/);
  assert.match(DESKTOP_CSP, /http:\/\/127\.0\.0\.1:19099 http:\/\/127\.0\.0\.1:18080/);
  assert.match(DESKTOP_CSP, /worker-src 'none'/);
});

test('preparation copies original Cargo pins and only replaces the disposable native entrypoints', async () => {
  const root = await fakeCheckout();
  const shell = await prepareDesktopShell({ root, frontendDist: join(root, 'out') });
  assert.deepEqual(await readFile(shell.manifest), await readFile(join(root, 'src-tauri/Cargo.toml')));
  assert.deepEqual(await readFile(join(shell.workspace, 'src-tauri/Cargo.lock')), await readFile(join(root, 'src-tauri/Cargo.lock')));
  validateDesktopConfig(JSON.parse(await readFile(join(shell.workspace, 'src-tauri/tauri.conf.json'), 'utf8')));
  assert.deepEqual((await readdir(join(shell.workspace, 'src-tauri/src'))).sort(), ['lib.rs', 'main.rs']);
  const generated = await readFile(join(shell.workspace, 'src-tauri/src/lib.rs'), 'utf8');
  assert.doesNotMatch(generated, /\/\* LAB_|mod win_grid|store_app_status|remove_store_app|launch_standalone_app/);
  assert.match(generated, /fn calculate_secure_loyalty/);
  assert.equal(shell.calculations.available.length, 3);
  assert.equal(shell.calculations.unavailable.length, 0);
  assert.ok(shell.targetDir.includes('.stress-test-lab'));
  assert.ok(!shell.targetDir.startsWith(join(root, 'src-tauri')));
  // Verify fails before spawning any Cargo when an input or authority changes.
  await writeFile(join(shell.workspace, 'out/index.html'), 'changed');
  await assert.rejects(() => buildDesktopShell(shell), /Prepared source changed/);
  await assert.rejects(() => buildDesktopShell({ ...shell }), /original object/);
  await assert.rejects(() => closeDesktopShell({ child: { pid: process.pid } }), /Not an owned/);
});

test('unexpected config files cannot be introduced after preparation', async () => {
  const root = await fakeCheckout();
  const shell = await prepareDesktopShell({ root, frontendDist: join(root, 'out') });
  await writeFile(join(shell.workspace, 'src-tauri/tauri.windows.conf.json'), '{}');
  await assert.rejects(() => buildDesktopShell(shell), /Unexpected prepared source/);
});

test('frontend copier rejects links, directory junctions and missing exports', async (t) => {
  const root = await fakeCheckout();
  await assert.rejects(() => prepareDesktopShell({ root, frontendDist: 'relative/out' }), /absolute/);
  await assert.rejects(() => prepareDesktopShell({ root, frontendDist: join(root, 'missing') }), /ENOENT/);
  try {
    await symlink(join(root, 'out'), join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('OS does not permit creation of test links.');
    throw error;
  }
  await assert.rejects(() => prepareDesktopShell({ root, frontendDist: join(root, 'linked') }), /Linked/);
  await symlink(join(root, 'src-tauri'), join(root, 'out', 'nested'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(() => prepareDesktopShell({ root, frontendDist: join(root, 'out') }), /Linked/);
});

test('calculation extraction cannot import production native effects', async () => {
  const source = await readFile(join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
  const extracted = extractCalculations(source);
  assert.equal(extracted.available.length, 3);
  assert.doesNotMatch(extracted.source, /AppHandle|Command::new|plugin|std::fs/);
  const unsafe = extractCalculations(source.replace('(amount / 1000.0).floor() as u32', 'std::process::exit(1)'));
  assert.deepEqual(unsafe.unavailable, ['calculate_secure_loyalty']);
  assert.doesNotMatch(unsafe.source, /process::exit/);
});

test('native identity guard precedes effects and SQL uses the pinned real pool', () => {
  assert.ok(rust.indexOf('let identity = environment_identity()') < rust.indexOf('.plugin(sql)'));
  assert.match(rust, /cfg!\(all\(windows, debug_assertions\)\)/);
  assert.match(rust, /self\.inner\.extend_api\(invoke\)/);
  assert.match(rust, /self\.inner\.on_event\(app, event\)/);
  assert.match(rust, /NewWindowResponse::Deny/);
  assert.match(rust, /\.on_download\(\|_, _\| false\)/);
  assert.match(rust, /remote-debugging-address=127\.0\.0\.1/);
  assert.doesNotMatch(rust, /tauri_plugin_(?:shell|http|fs|dialog|updater|process|single_instance)|Command::new|remote-allow-origins/);
});

test('supported JSON IPC transport maps only the production SQLite name and preserves real IPC', () => {
  const script = rust.match(/r#"(;\(function \(\) \{[\s\S]+?)"#\.replace/)[1];
  const calls = [], errors = [];
  const context = { window: { __TAURI_INTERNALS__: { runCallback: (...args) => errors.push(args) },
    ipc: { postMessage: (body) => calls.push(JSON.parse(body)) } } };
  const sqlUrl = 'sqlite:C:\\lab path\\zeneva.db';
  vm.runInNewContext(script.replace('__INVOKE_KEY__', '"test-key"').replace('__LAB_SQL_URL__', JSON.stringify(sqlUrl)), context);
  for (const cmd of ['load', 'select', 'execute', 'close']) {
    context.window.__TAURI_INTERNALS__.postMessage({ cmd: `plugin:sql|${cmd}`, callback: 1, error: 2,
      payload: { db: 'sqlite:zeneva.db', query: 'SELECT 1', values: [] } });
    assert.equal(calls.at(-1).payload.db, sqlUrl);
    assert.equal(calls.at(-1).__TAURI_INVOKE_KEY__, 'test-key');
  }
  context.window.__TAURI_INTERNALS__.postMessage({ cmd: 'plugin:sql|load', payload: { db: 'sqlite:../other.db' } });
  assert.equal(calls.at(-1).payload.db, 'sqlite:../other.db', 'native guard, not JS, rejects alternate DB paths');
  context.window.__TAURI_INTERNALS__.postMessage({ cmd: 'lab_identity', callback: 3, error: 4, payload: {} });
  assert.equal(calls.at(-1).cmd, 'lab_identity');
  assert.equal(errors.length, 0);
});

test('environment drops secrets, hooks, endpoint/browser overrides and host profiles', () => {
  const shell = { workspace: join(tmpdir(), 'desktop-env'), targetDir: join(tmpdir(), 'desktop-target') };
  const env = desktopEnvironment(shell, join(shell.workspace, 'profiles', 'test'), {
    PATH: 'tools', SystemRoot: 'Windows', USERPROFILE: 'forbidden', APPDATA: 'forbidden',
    localappdata: 'forbidden', NEXT_PUBLIC_API_URL: 'forbidden', FIREBASE_CONFIG: 'forbidden',
    GOOGLE_APPLICATION_CREDENTIALS: 'forbidden', NODE_OPTIONS: 'forbidden',
    RUSTC_WRAPPER: 'forbidden', RUSTFLAGS: 'forbidden', CARGO_TARGET_DIR: 'forbidden',
    TAURI_CONFIG: 'forbidden', TAURI_SIGNING_PRIVATE_KEY: 'forbidden',
    WEBVIEW2_USER_DATA_FOLDER: 'forbidden', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: 'forbidden',
    HTTP_PROXY: 'forbidden', ZENEVA_LAB_CDP_PORT: 'forbidden',
  });
  assert.ok(!Object.values(env).includes('forbidden'));
  assert.equal(env.PATH, 'tools');
  assert.equal(env.CARGO_NET_OFFLINE, 'true');
  assert.ok(env.APPDATA.startsWith(shell.workspace));
  assert.ok(env.LOCALAPPDATA.startsWith(shell.workspace));
  assert.ok(env.USERPROFILE.startsWith(shell.workspace));
});

test('CDP ports are exclusively loopback-owned; occupied listeners are never killed', async () => {
  const lease = await reserveDesktopPort();
  try {
    assert.ok(lease.port >= 1024);
    await assert.rejects(() => reserveDesktopPort(lease.port), /EADDRINUSE/);
    for (const port of [9007, 18080, 19099, -1, 1.5, 65536]) await assert.rejects(() => reserveDesktopPort(port));
  } finally { await lease.release(); }
  await lease.release();
  const server = createServer();
  await new Promise((done) => server.listen(lease.port, '127.0.0.1', done));
  await new Promise((done) => server.close(done));
});

test('optional locked/offline Cargo check and native unit tests with static fixture', {
  skip: process.env.ZENEVA_DESKTOP_CARGO_CHECK !== '1', timeout: 600_000,
}, async () => {
  const root = await fixture();
  const shell = await prepareDesktopShell({ frontendDist: join(root, 'out') });
  console.log(`Desktop shell Cargo fixture: ${shell.workspace}`);
  await checkDesktopShell(shell);
  // Opt-in smoke builds a real WebView2 shell but never runs POS/auth journeys.
  if (process.env.ZENEVA_DESKTOP_NATIVE_SMOKE === '1') {
    await buildDesktopShell(shell);
    const launch = await launchDesktopShell(shell);
    console.log(`Desktop shell smoke CDP: ${launch.cdpUrl}`);
    try {
      // Runner owns readiness/attestation; ensure the native child stays alive long
      // enough to create its window without assuming a fixed startup sleep.
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const result = await fetch(`${launch.cdpUrl}/json/list`).then((r) => r.json()).catch(() => null);
        if (result?.some((page) => page.url.startsWith('http://tauri.localhost'))) return;
        const exited = await Promise.race([launch.exited, new Promise((done) => setTimeout(() => done(null), 100))]);
        if (exited) assert.fail(`Native child exited: ${JSON.stringify(exited)}`);
      }
      assert.fail('CDP was not ready within 30 seconds');
    } finally { await launch.close(); }
  }
});
