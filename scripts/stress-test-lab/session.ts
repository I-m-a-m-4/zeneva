import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const labRoot = join(projectRoot, '.stress-test-lab');
const marker = 'zeneva-synthetic-stress-test-lab-v1';
const idPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;

function directory(path: string) {
  if (!existsSync(path)) mkdirSync(path);
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) {
    throw new Error(`Lab directory must not be a symlink or file: ${path}`);
  }
}

export function createSession() {
  directory(labRoot);
  directory(join(labRoot, 'runs'));
  const id = randomUUID();
  const root = join(labRoot, 'runs', id);
  directory(root);
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ marker, id, createdAt: new Date().toISOString() }, null, 2), { flag: 'wx' });
  return openSession(id);
}

export function openSession(id: string) {
  if (!idPattern.test(id)) throw new Error('Use a lab run ID, never a database path.');
  for (const path of [labRoot, join(labRoot, 'runs'), join(labRoot, 'runs', id)]) {
    if (!existsSync(path) || lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) {
      throw new Error('Not an existing isolated lab run.');
    }
  }
  const root = join(labRoot, 'runs', id);
  const manifest = join(root, 'manifest.json');
  if (lstatSync(manifest).isSymbolicLink()) throw new Error('Lab manifest cannot be a symlink.');
  const data = JSON.parse(readFileSync(manifest, 'utf8'));
  if (data.marker !== marker || data.id !== id) throw new Error('Missing synthetic lab marker.');
  const realRoot = realpathSync(root);
  return {
    id,
    root,
    file(name: string) {
      if (!/^[a-z0-9][a-z0-9.-]{0,99}$/.test(name) || name.includes('..')) throw new Error('Invalid lab filename.');
      const path = join(root, name);
      if (existsSync(path)) {
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || dirname(realpathSync(path)) !== realRoot) {
          throw new Error('Lab files must be ordinary, unlinked files within this run.');
        }
      }
      return path;
    },
  };
}

export type LabSession = ReturnType<typeof openSession>;

export function integerOption(value: string | undefined, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new Error('Expected a non-negative integer.');
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n > max) throw new Error(`Value must be between 0 and ${max}.`);
  return n;
}
