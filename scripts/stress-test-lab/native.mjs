import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ASSETS, CSP, startLabServer } from './native-server.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const LAB_ID = 'com.zeneva.stresslab';
// Intentionally not a recursive copy. No application JS, capabilities/default.json,
// package scripts, .env, credentials, generated projects, caches or node_modules.
export const SOURCE_FILES = Object.freeze([
  'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/build.rs',
  'src-tauri/src/main.rs', 'src-tauri/src/lib.rs', 'src-tauri/src/win_grid.rs',
  'src-tauri/src/stress_test_lab.rs', 'src-tauri/icons/icon.ico', 'src-tauri/icons/32x32.png',
  'src-tauri/tauri.staging.conf.json',
  ...ASSETS.map((name) => `src-tauri/stress-test-lab/${name}`),
]);

export function validateConfig(config) {
  assert.equal(config.identifier, LAB_ID);
  assert.equal(config.productName, 'Stress Test Lab');
  assert.equal(config.build.frontendDist, 'stress-test-lab');
  assert.equal(config.build.devUrl, 'http://127.0.0.1:9007');
  assert.equal(config.build.beforeDevCommand, '');
  assert.equal(config.build.beforeBuildCommand, '');
  assert.ok(!config.build.beforeBundleCommand);
  assert.equal(config.bundle.active, false);
  assert.equal(config.bundle.createUpdaterArtifacts, false);
  assert.deepEqual(config.plugins, { updater: { endpoints: [], pubkey: '' } });
  assert.equal(config.app.withGlobalTauri, false);
  assert.equal(config.app.windows.length, 1);
  const window = config.app.windows[0];
  assert.equal(window.label, 'stress-test-lab');
  assert.equal(window.title, 'Stress Test Lab');
  assert.equal(window.url, 'index.html');
  assert.equal(window.create, false);
  assert.equal(window.dataDirectory, LAB_ID);
  assert.equal(window.devtools, false);
  assert.equal(window.dragDropEnabled, false);
  assert.equal(window.additionalBrowserArgs, undefined);
  assert.equal(window.browserExtensionsEnabled, undefined);
  assert.equal(config.app.security.csp, CSP);
  assert.equal(config.app.security.devCsp, CSP);
  assert.ok(!config.app.security.dangerousDisableAssetCspModification);
  assert.deepEqual(config.app.security.assetProtocol, { enable: false, scope: [] });
  assert.deepEqual(config.app.security.capabilities, [{
    identifier: 'stress-test-lab-only',
    description: 'Offline lab only: no SQL, filesystem, network, shell, updater or window creation access.',
    local: true, windows: ['stress-test-lab'], permissions: ['core:app:allow-version'],
  }]);
}

export async function regularSource(root, name) {
  const canonicalRoot = await realpath(root);
  const candidate = resolve(canonicalRoot, name);
  const rel = relative(canonicalRoot, candidate);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Source escaped the checkout.');
  // Reject junctions/symlinks in every component, not just the final file.
  let current = canonicalRoot;
  for (const part of rel.split(/[\\/]/)) {
    current = join(current, part);
    if ((await lstat(current)).isSymbolicLink()) throw new Error(`Linked source refused: ${name}`);
  }
  if (!(await lstat(candidate)).isFile()) throw new Error(`Non-regular source refused: ${name}`);
  return candidate;
}

export async function prepareWorkspace(root = ROOT) {
  const sources = await Promise.all(SOURCE_FILES.map((name) => regularSource(root, name)));
  const config = JSON.parse(await readFile(sources[SOURCE_FILES.indexOf('src-tauri/tauri.staging.conf.json')], 'utf8'));
  validateConfig(config);
  const workspace = await mkdtemp(join(tmpdir(), 'com.zeneva.stresslab-'));
  for (let i = 0; i < SOURCE_FILES.length; i++) {
    const target = join(workspace, SOURCE_FILES[i]);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(sources[i], target);
  }
  // Install the lab as the BASE config in the isolated copy. Never merge the
  // production config here: RFC 7396 merges can retain dangerous future defaults.
  await writeFile(join(workspace, 'src-tauri/tauri.conf.json'), `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  await mkdir(join(workspace, 'tmp'));
  return workspace;
}

export function childEnvironment(workspace, source = process.env) {
  // Do not inherit NEXT_PUBLIC_*, Firebase credentials, signing keys, preload
  // hooks (NODE_OPTIONS/RUSTC_WRAPPER), proxies, TAURI_CONFIG or custom cargo flags.
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'pathext',
    'home', 'userprofile', 'homedrive', 'homepath', 'appdata', 'localappdata',
    'programfiles', 'programfiles(x86)', 'programdata', 'systemdrive',
    'number_of_processors', 'processor_architecture', 'lang']);
  const env = Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase())));
  return Object.assign(env, {
    CARGO_NET_OFFLINE: 'true', CARGO_HOME: join(homedir(), '.cargo'),
    CARGO_TARGET_DIR: join(workspace, 'src-tauri/target'),
    TMP: join(workspace, 'tmp'), TEMP: join(workspace, 'tmp'), TMPDIR: join(workspace, 'tmp'),
  });
}

export function runChild(command, args, workspace) {
  return new Promise((resolveChild, reject) => {
    const child = spawn(command, args, {
      cwd: workspace, env: childEnvironment(workspace), stdio: 'inherit', shell: false,
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolveChild()
      : reject(new Error(`${command} exited ${code ?? signal}. Workspace retained: ${workspace}`)));
  });
}

export async function main(args = process.argv.slice(2)) {
  const [mode = 'help'] = args;
  if (mode === 'help' && args.length <= 1) {
    console.log('Stress Test Lab (offline synthetic frontend, not the full POS)\n'
      + 'node scripts/stress-test-lab/native.mjs prepare|check|build|run|dev\n'
      + 'All modes use a new allowlisted temp workspace. check uses cargo check/test;\n'
      + 'build/run embed local assets without a server or installer. dev exclusively\n'
      + 'binds 127.0.0.1:9007 and fails if occupied. Cargo is locked and offline.\n'
      + 'No arbitrary config/runner arguments accepted. Workspaces are retained.');
    return;
  }
  if (args.length !== 1 || !['prepare', 'check', 'build', 'run', 'dev'].includes(mode)) {
    throw new Error('Expected exactly one of prepare, check, build, run, dev. No passthrough arguments allowed.');
  }
  const workspace = await prepareWorkspace();
  console.log(`Stress Test Lab isolated workspace: ${workspace}`);
  if (mode === 'prepare') return;
  const manifest = join(workspace, 'src-tauri/Cargo.toml');
  if (mode === 'check') {
    await runChild('cargo', ['check', '--locked', '--offline', '--manifest-path', manifest], workspace);
    await runChild('cargo', ['test', '--locked', '--offline', '--manifest-path', manifest,
      '--lib', 'stress_test_lab::tests'], workspace);
    return;
  }
  // Read shared CLI dependencies in place; never copy/link node_modules or run npm.
  const cli = await regularSource(ROOT, 'node_modules/@tauri-apps/cli/tauri.js');
  if (mode === 'dev') {
    const server = await startLabServer(join(workspace, 'src-tauri/stress-test-lab'));
    try {
      await runChild(process.execPath, [cli, 'dev', '--no-watch', '--', '--locked', '--offline'], workspace);
    } finally {
      await new Promise((done) => server.close(done));
    }
    return;
  }
  await runChild(process.execPath, [cli, 'build', '--debug', '--no-bundle', '--', '--locked', '--offline'], workspace);
  const executable = join(workspace, 'src-tauri/target/debug', process.platform === 'win32' ? 'app.exe' : 'app');
  console.log(`Unbundled Stress Test Lab executable: ${executable}`);
  if (mode === 'run') await runChild(executable, [], workspace);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
