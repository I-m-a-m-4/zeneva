import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { ROOT, regularSource } from './native.mjs';

// Separate from native.mjs: this shell embeds a caller-built Next static export.
// No npm hooks, dev server, production Rust builder, capabilities or config copied.
export const DESKTOP_ID = 'com.zeneva.stresslab.desktop';
export const DESKTOP_CSP = [
  "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-src 'none'",
  "form-action 'none'", "worker-src 'none'", "manifest-src 'none'",
  "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self' data:", "media-src 'none'",
  "connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost http://127.0.0.1:19099 http://127.0.0.1:18080",
].join('; ');
export const DESKTOP_PERMISSIONS = Object.freeze([
  'core:app:allow-version',
  'core:window:allow-is-maximized', 'core:window:allow-minimize',
  'core:window:allow-toggle-maximize', 'core:window:allow-close',
  'core:window:allow-start-dragging', 'core:window:allow-internal-toggle-maximize',
  'sql:allow-load', 'sql:allow-select', 'sql:allow-execute', 'sql:allow-close',
]);
const COPY_SOURCES = [
  'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/build.rs',
  'src-tauri/icons/icon.ico', 'src-tauri/icons/32x32.png',
];
const preparedShells = new WeakMap();
const ownedLaunches = new WeakMap();
const digest = (data) => createHash('sha256').update(data).digest('hex');

export function desktopConfig(version) {
  assert.match(version, /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/);
  return {
    productName: 'Zeneva Stress Lab Desktop', version, identifier: DESKTOP_ID,
    build: { frontendDist: '../out', beforeDevCommand: '', beforeBuildCommand: '' },
    app: { windows: [], withGlobalTauri: false, security: {
      csp: DESKTOP_CSP, devCsp: DESKTOP_CSP,
      // Tauri normally adds nonces to external script tags, which would allow
      // those scripts despite our host restrictions. Preserve this literal CSP;
      // Next's inline bootstrap and style attributes intentionally remain allowed.
      dangerousDisableAssetCspModification: ['script-src', 'style-src'],
      assetProtocol: { enable: false, scope: [] },
      capabilities: [{ identifier: 'desktop-lab-main', local: true,
        windows: ['main'], webviews: ['main'], permissions: [...DESKTOP_PERMISSIONS] }],
    } },
    bundle: { active: false, createUpdaterArtifacts: false, icon: ['icons/icon.ico', 'icons/32x32.png'] },
    plugins: { sql: { preload: [] } },
  };
}

export function validateDesktopConfig(config) {
  assert.deepEqual(config, desktopConfig(config.version), 'Desktop lab configuration changed.');
}

// Check the root too: regularSource rejects linked descendants, but canonicalizes
// its root. Do not let a caller supply a junction as the frontend/root directory.
async function plainDirectory(directory, create = false) {
  assert.ok(isAbsolute(directory), 'An absolute directory is required.');
  const absolute = resolve(directory);
  let current = parse(absolute).root;
  for (const part of relative(current, absolute).split(/[\\/]/).filter(Boolean)) {
    current = join(current, part);
    if (create) await mkdir(current).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    const stat = await lstat(current);
    assert.ok(!stat.isSymbolicLink() && stat.isDirectory(), `Linked/non-directory path refused: ${current}`);
  }
  return realpath(absolute);
}

async function sourceTree(directory) {
  const root = await plainDirectory(directory);
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = relative(root, join(dir, entry.name));
      assert.ok(!entry.isSymbolicLink(), `Linked frontend refused: ${name}`);
      if (entry.isDirectory()) await walk(join(dir, entry.name));
      else files.push([name, await regularSource(root, name)]);
    }
  }
  await walk(root);
  await regularSource(root, 'index.html');
  return files;
}

// Only these reviewed pure bodies may cross from the production lib. Source
// drift disables a calculation instead of accidentally copying a native effect.
const PURE_BODIES = {
  calculate_secure_loyalty: 'fn calculate_secure_loyalty(amount: f64) -> u32 { (amount / 1000.0).floor() as u32 }',
  calculate_royalty: 'fn calculate_royalty(total_sales: f64, rate: f64) -> f64 { total_sales * rate }',
  validate_subscription: `fn validate_subscription(access_level: String, trial_expires_at: i64) -> bool {
    if access_level == "lifetime" { return true; }
    let now = match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
      Ok(d) => d.as_secs() as i64, Err(_) => 0,
    };
    trial_expires_at > now
  }`,
};
const normalizeRust = (text) => text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
export function extractCalculations(source) {
  const available = [], unavailable = [], definitions = [];
  for (const [name, expected] of Object.entries(PURE_BODIES)) {
    const found = source.match(new RegExp(`^fn ${name}\\([^]*?^}`, 'm'));
    if (found && normalizeRust(found[0]) === normalizeRust(expected)) {
      available.push(name);
      definitions.push(`#[tauri::command]\n${found[0]}`);
    } else unavailable.push(name);
  }
  return { available, unavailable, source: definitions.join('\n\n') };
}

/** Prepare only; frontendDist must already be a static export with index.html.
 * Keep the returned object in this process for check/build/launch (not JSON clones).
 */
export async function prepareDesktopShell({ frontendDist, root = ROOT } = {}) {
  root = await plainDirectory(resolve(root));
  assert.ok(frontendDist && isAbsolute(frontendDist), 'frontendDist must be an absolute static-export directory.');
  const frontend = await sourceTree(frontendDist);
  const sources = await Promise.all(COPY_SOURCES.map((name) => regularSource(root, name)));
  const manifestText = await readFile(sources[0], 'utf8');
  const version = manifestText.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  const config = desktopConfig(version);
  const calculations = extractCalculations(await readFile(await regularSource(root, 'src-tauri/src/lib.rs'), 'utf8'));
  const labRoot = await plainDirectory(join(root, '.stress-test-lab', 'desktop-shell'), true);
  const targetDir = await plainDirectory(join(labRoot, 'target'), true);
  const workspace = await mkdtemp(join(labRoot, 'run-'));
  const runToken = randomBytes(24).toString('hex');
  const hashes = new Map();
  async function put(name, content) {
    const destination = join(workspace, name);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content, { flag: 'wx' });
    hashes.set(name, digest(content));
  }
  for (let i = 0; i < COPY_SOURCES.length; i++) await put(COPY_SOURCES[i], await readFile(sources[i]));
  for (const [name, source] of frontend) await put(join('out', name), await readFile(source));
  const rust = await readFile(await regularSource(ROOT, 'scripts/stress-test-lab/desktop-shell.rs'), 'utf8');
  await put('src-tauri/src/lib.rs', rust
    .replace('/* LAB_RUN_TOKEN */', JSON.stringify(runToken))
    .replace('/* LAB_CSP */', JSON.stringify(DESKTOP_CSP))
    .replace('/* LAB_CALCULATIONS */', calculations.source)
    .replace('/* LAB_HANDLERS */', calculations.available.map((name) => `${name},`).join('\n')));
  await put('src-tauri/src/main.rs', 'fn main() { app_lib::run(); }\n');
  await put('src-tauri/tauri.conf.json', `${JSON.stringify(config, null, 2)}\n`);
  await put('owner.json', JSON.stringify({ identifier: DESKTOP_ID, runToken }));
  for (const dir of ['tmp', 'profiles', 'build-home', 'bin']) await mkdir(join(workspace, dir));
  const metadata = Object.freeze({ identifier: DESKTOP_ID, workspace, targetDir,
    frontendDist: join(workspace, 'out'), manifest: join(workspace, 'src-tauri/Cargo.toml'),
    executable: join(workspace, 'bin', process.platform === 'win32' ? 'app.exe' : 'app'),
    version, calculations: Object.freeze({ available: Object.freeze(calculations.available),
      unavailable: Object.freeze(calculations.unavailable) }) });
  preparedShells.set(metadata, { root, labRoot, hashes, runToken, binaryHash: null });
  return metadata;
}

function shellState(shell) {
  const state = preparedShells.get(shell);
  assert.ok(state, 'Use the original object returned by prepareDesktopShell.');
  return state;
}

async function verifyPrepared(shell) {
  const state = shellState(shell);
  await plainDirectory(shell.workspace);
  await plainDirectory(shell.targetDir);
  for (const [name, hash] of state.hashes) {
    assert.equal(digest(await readFile(await regularSource(shell.workspace, name))), hash, `Prepared source changed: ${name}`);
  }
  // Reject newly introduced configuration, capabilities, Rust modules or assets.
  const expected = new Set([...state.hashes.keys()].filter((name) => name.startsWith('src-tauri') || name.startsWith('out')));
  for (const subtree of ['src-tauri', 'out']) {
    async function walk(dir) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name), name = relative(shell.workspace, file);
        assert.ok(!entry.isSymbolicLink(), `Linked prepared file: ${name}`);
        // tauri-build generates ACL/schema metadata here, never a source input.
        if (name.replaceAll('\\', '/') === 'src-tauri/gen') continue;
        if (entry.isDirectory()) await walk(file);
        else assert.ok(expected.has(name) || expected.has(name.replaceAll('\\', '/')), `Unexpected prepared source: ${name}`);
      }
    }
    await walk(join(shell.workspace, subtree));
  }
  return state;
}

/** Strict environment: no user-supplied environment or browser/Cargo arguments. */
export function desktopEnvironment(shell, profileRoot = join(shell.workspace, 'build-home'), source = process.env) {
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'pathext',
    'programfiles', 'programfiles(x86)', 'programdata', 'systemdrive',
    'number_of_processors', 'processor_architecture', 'lang']);
  const env = Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase())));
  return Object.assign(env, {
    HOME: profileRoot, USERPROFILE: profileRoot,
    APPDATA: join(profileRoot, 'appdata'), LOCALAPPDATA: join(profileRoot, 'localappdata'),
    TMP: join(shell.workspace, 'tmp'), TEMP: join(shell.workspace, 'tmp'), TMPDIR: join(shell.workspace, 'tmp'),
    CARGO_HOME: join(homedir(), '.cargo'), RUSTUP_HOME: join(homedir(), '.rustup'),
    CARGO_TARGET_DIR: shell.targetDir, CARGO_NET_OFFLINE: 'true',
  });
}

async function cargo(shell, mode) {
  const state = await verifyPrepared(shell);
  const lockPath = join(state.labRoot, 'build.lock');
  const lock = await open(lockPath, 'wx'); // fail rather than race another runner's target
  try {
    const args = [mode, '--locked', '--offline', '--manifest-path', shell.manifest,
      '--features', 'tauri/custom-protocol'];
    if (mode === 'test') args.push('--lib');
    else if (mode === 'build') args.push('--bin', 'app');
    await new Promise((done, reject) => {
      const child = spawn('cargo', args, { cwd: join(shell.workspace, 'src-tauri'),
        env: desktopEnvironment(shell), shell: false, stdio: 'inherit' });
      child.once('error', reject);
      child.once('exit', (code, signal) => code === 0 ? done() : reject(new Error(`cargo ${mode}: ${code ?? signal}; retained ${shell.workspace}`)));
    });
    if (mode === 'build') {
      const source = await regularSource(shell.targetDir, join('debug', process.platform === 'win32' ? 'app.exe' : 'app'));
      await plainDirectory(dirname(shell.executable));
      try { await regularSource(shell.workspace, relative(shell.workspace, shell.executable)); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      await copyFile(source, shell.executable);
      state.binaryHash = digest(await readFile(shell.executable));
    }
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
  return shell;
}

export async function checkDesktopShell(shell) {
  await cargo(shell, 'check');
  return cargo(shell, 'test');
}
export async function buildDesktopShell(shell) { return cargo(shell, 'build'); }

/** Reserve a runner-owned loopback port; release immediately before native spawn.
 * There is necessarily a bind handoff race: callers must attest via lab_identity,
 * never trust an arbitrary CDP server just because it occupies this port.
 */
export async function reserveDesktopPort(port = 0) {
  assert.ok(Number.isInteger(port) && (port === 0 || (port >= 1024 && port <= 65535)), 'Invalid CDP port.');
  assert.ok(![9007, 18080, 19099].includes(port), 'Reserved service port cannot be CDP.');
  const server = createServer();
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port, exclusive: true }, done);
  });
  let released = false;
  return { port: server.address().port, release: async () => {
    if (released) return;
    released = true;
    await new Promise((done, reject) => server.close((err) => err ? reject(err) : done()));
  } };
}

/** Launch Windows debug-only WebView2. Reuse profile to test persistence/restart;
 * distinct profile names isolate SQLite, WebView2, localStorage and IndexedDB.
 * Return immediately after spawn; the runner connects CDP and verifies expectedIdentity.
 */
export async function launchDesktopShell(shell, { profile = 'default', cdpPort = 0 } = {}) {
  assert.equal(process.platform, 'win32', 'Desktop automation currently supports Windows/WebView2 only.');
  assert.match(profile, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/);
  const state = await verifyPrepared(shell);
  assert.ok(state.binaryHash, 'buildDesktopShell must complete before launch.');
  const executable = await regularSource(shell.workspace, relative(shell.workspace, shell.executable));
  assert.equal(digest(await readFile(executable)), state.binaryHash, 'Owned binary changed.');
  const profileRoot = await plainDirectory(join(shell.workspace, 'profiles', profile), true);
  const appData = await plainDirectory(join(profileRoot, 'appdata'), true);
  const localAppData = await plainDirectory(join(profileRoot, 'localappdata'), true);
  const sqlDirectory = await plainDirectory(join(appData, DESKTOP_ID), true);
  const webviewDataDirectory = await plainDirectory(join(localAppData, DESKTOP_ID, 'webview'), true);
  const sqlPath = join(sqlDirectory, 'zeneva.db');
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { await regularSource(profileRoot, relative(profileRoot, sqlPath + suffix)); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const lockPath = join(profileRoot, 'launch.lock');
  const lock = await open(lockPath, 'wx');
  let lease;
  try {
    lease = await reserveDesktopPort(cdpPort);
    const expectedIdentity = Object.freeze({ identifier: DESKTOP_ID, runToken: state.runToken,
      runRoot: shell.workspace, profile, profileRoot, appData, localAppData, sqlPath,
      sqlUrl: `sqlite:${sqlPath}`, webviewDataDirectory, cdpPort: lease.port });
    const env = Object.assign(desktopEnvironment(shell, profileRoot), {
      ZENEVA_LAB_RUN_ROOT: shell.workspace, ZENEVA_LAB_RUN_TOKEN: state.runToken,
      ZENEVA_LAB_PROFILE: profile, ZENEVA_LAB_CDP_PORT: String(lease.port),
    });
    await lease.release();
    const child = spawn(executable, [], { cwd: shell.workspace, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    // Drain by default; callers can subscribe without a full pipe freezing Rust.
    child.stdout.resume(); child.stderr.resume();
    const exited = new Promise((done) => {
      let finished = false;
      const finish = async (result) => {
        if (finished) return;
        finished = true;
        try { await lock.close(); await unlink(lockPath); }
        catch (error) { result.cleanupError = error.message; }
        done(result);
      };
      child.once('error', (error) => { void finish({ error }); });
      child.once('exit', (code, signal) => { void finish({ code, signal }); });
    });
    await new Promise((done, reject) => { child.once('spawn', done); child.once('error', reject); });
    const handle = Object.freeze({ child, exited, expectedIdentity,
      cdpUrl: `http://127.0.0.1:${lease.port}`, profileRoot,
      close: () => closeDesktopShell(handle) });
    ownedLaunches.set(handle, { child, exited });
    return handle;
  } catch (error) {
    await lease?.release();
    await lock.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
    throw error;
  }
}

/** Only this exact ChildProcess handle is signalled. No PID lookup, taskkill,
 * process-name matching, installer operations or production process termination.
 */
export async function closeDesktopShell(handle) {
  const owned = ownedLaunches.get(handle);
  assert.ok(owned, 'Not an owned desktop shell.');
  if (owned.child.exitCode === null && owned.child.signalCode === null) owned.child.kill();
  let timer;
  try {
    return await Promise.race([owned.exited, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Owned desktop child did not exit; no other process was signalled.')), 10_000);
    })]);
  } finally { clearTimeout(timer); }
}

/** Call on the result of real invoke('lab_identity') before runner mutations.
 * A CDP response/port alone is not an attestation of the native process.
 */
export function assertDesktopIdentity(actual, handle) {
  const owned = ownedLaunches.get(handle);
  assert.ok(owned, 'Not an owned desktop shell.');
  for (const [key, expected] of Object.entries(handle.expectedIdentity)) {
    assert.equal(actual?.[key], expected, `Native desktop identity mismatch: ${key}`);
  }
  assert.equal(actual.processId, owned.child.pid, 'Native PID is not our child.');
  for (const key of ['tauriConfigDirectory', 'tauriLocalDataDirectory']) {
    assert.ok(isAbsolute(actual[key]) && parse(actual[key]).base === DESKTOP_ID, `Invalid native ${key}`);
  }
  return actual;
}
