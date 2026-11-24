import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { ROOT, regularSource, childEnvironment } from './native.mjs';

export const PROJECT = 'demo-zeneva-lab';
export const AUTH_HOST = '127.0.0.1:19099';
export const FIRESTORE_HOST = '127.0.0.1:18080';
export const APP_CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost http://127.0.0.1:19099 http://127.0.0.1:18080; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'self'; form-action 'self'";

export function appEnvironment(workspace) {
  return {
    ...childEnvironment(workspace),
    IS_TAURI: 'true', NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_STRESS_TEST_LAB: '1', NEXT_PUBLIC_FIREBASE_PROJECT_ID: PROJECT,
    NEXT_PUBLIC_BASE_URL: 'http://127.0.0.1:1',
    GCLOUD_PROJECT: PROJECT, GOOGLE_CLOUD_PROJECT: PROJECT,
    FIREBASE_CLI_DISABLE_TELEMETRY: '1',
  };
}

export function command(executable, args, { cwd, env, timeout = 600_000, log } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, shell: false, timeout, stdio: log ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    if (log) {
      child.stdout.on('data', chunk => log.write(chunk));
      child.stderr.on('data', chunk => log.write(chunk));
    }
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${args[0] ?? executable} exited ${code ?? signal}`)));
  });
}

export async function prepareRealApp(session) {
  const workspace = join(session.root, 'app');
  await mkdir(workspace);
  await mkdir(join(workspace, 'tmp'));
  const hashes = {};
  async function copy(name) {
    const source = await regularSource(ROOT, name);
    const contents = await readFile(source);
    hashes[name] = createHash('sha256').update(contents).digest('hex');
    const target = join(workspace, name);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
  }
  async function walk(name, accept) {
    for (const entry of await readdir(join(ROOT, name), { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const child = `${name}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Linked application source refused: ${child}`);
      if (entry.isDirectory()) await walk(child, accept);
      else if (accept(child)) await copy(child);
    }
  }
  await walk('src', name => /\.(?:tsx?|mjs|cjs|js|json|css|svg|png|ico|woff2?|ttf)$/.test(name));
  await walk('public', name => /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf|mp4|webm|json)$/.test(name));
  for (const name of ['package.json', 'tsconfig.json', 'next-env.d.ts', 'next.config.ts', 'tailwind.config.ts', 'postcss.config.mjs', 'scripts/prepare-tauri.mjs', 'firestore.rules']) await copy(name);
  const manifest = JSON.parse(await readFile(join(workspace, 'package.json'), 'utf8'));
  manifest.scripts = {};
  await writeFile(join(workspace, 'package.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(workspace, 'source-hashes.json'), JSON.stringify(hashes, null, 2));
  await copyFile(join(workspace, 'firestore.rules'), join(session.root, 'firestore.rules'));
  await writeFile(join(session.root, 'firebase-app.json'), JSON.stringify({
    firestore: { rules: join(session.root, 'firestore.rules') },
    emulators: { auth: { host: '127.0.0.1', port: 19099 }, firestore: { host: '127.0.0.1', port: 18080 }, ui: { enabled: false }, singleProjectMode: true },
  }, null, 2));
  return { workspace, hashes, version: manifest.version };
}

export async function buildRealApp(prepared, log) {
  const { workspace } = prepared;
  const env = appEnvironment(workspace);
  // The release preparer is destructive, so it runs only against our fresh copy.
  const marker = JSON.parse(await readFile(join(dirname(workspace), 'manifest.json'), 'utf8'));
  if (marker.marker !== 'zeneva-synthetic-stress-test-lab-v1' || !prepared.hashes['scripts/prepare-tauri.mjs']) throw new Error('Missing isolated build marker.');
  await command(process.execPath, [join(workspace, 'scripts/prepare-tauri.mjs')], { cwd: workspace, env, log });
  await command(process.execPath, [join(ROOT, 'node_modules/next/dist/bin/next'), 'build', workspace], { cwd: workspace, env, log });
  return join(workspace, 'out');
}

export async function sourceUnchanged(hashes) {
  for (const [name, hash] of Object.entries(hashes)) {
    if (createHash('sha256').update(await readFile(await regularSource(ROOT, name))).digest('hex') !== hash) return false;
  }
  return true;
}
