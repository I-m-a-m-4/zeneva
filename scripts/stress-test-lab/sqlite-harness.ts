import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { projectRoot, type LabSession } from './session';

const require = createRequire(import.meta.url);
export const SQLite = require('node:sqlite').DatabaseSync as new (path: string) => {
  exec(sql: string): void;
  prepare(sql: string): { run(...values: any[]): { changes: number; lastInsertRowid: number }; all(...values: any[]): any[] };
  close(): void;
};
export type SqliteHandle = InstanceType<typeof SQLite>;

const source = readFileSync(join(projectRoot, 'src/lib/sqlite-sync.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

export async function openStore(session: LabSession, name: string) {
  const path = session.file(`${name}.db`);
  for (const suffix of ['-wal', '-shm', '-journal']) session.file(`${name}.db${suffix}`);
  const db = new SQLite(path);
  const logs: string[] = [];
  const storage = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  };
  const driver = {
    async execute(sql: string, values: any[] = []) {
      if (!values.length) {
        db.exec(sql);
        return { rowsAffected: 0, lastInsertId: 0 };
      }
      const args: any[] = [];
      const statement = sql.replace(/\$(\d+)/g, (_, n) => { args.push(values[Number(n) - 1]); return '?'; });
      const result = db.prepare(statement).run(...args);
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    },
    async select(sql: string, values: any[] = []) {
      const args: any[] = [];
      const statement = sql.replace(/\$(\d+)/g, (_, n) => { args.push(values[Number(n) - 1]); return '?'; });
      return db.prepare(statement).all(...args);
    },
    async close() {
      // In the lab harness, close is a safe no-op or closes the underlying handle
    },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(compiled, {
    exports,
    require(id: string) {
      if (id !== '@tauri-apps/plugin-sql') throw new Error(`Unexpected storage dependency: ${id}`);
      return { __esModule: true, default: { load: async (uri: string) => {
        if (uri !== 'sqlite:zeneva.db') throw new Error('Unexpected database URI.');
        return driver;
      } } };
    },
    window: { __TAURI_INTERNALS__: {}, localStorage },
    localStorage,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console: Object.fromEntries(['log', 'warn', 'error', 'info', 'debug'].map(key => [key, (...args: any[]) => logs.push(args.map(String).join(' '))])),
  }, { filename: 'sqlite-sync.lab.cjs', timeout: 5000 });
  await exports.getOfflineDb();
  let closed = false;
  return { api: exports, db, path, logs, localStorage, close() { if (!closed) { db.close(); closed = true; } } };
}

export type LabStore = Awaited<ReturnType<typeof openStore>>;

export function createContext(session: LabSession) {
  const stores: LabStore[] = [];
  return {
    ...session,
    session,
    async openStore(name: string) {
      const store = await openStore(session, name);
      stores.push(store);
      return store;
    },
    close() { for (const store of stores) store.close(); },
  };
}
export type LabContext = ReturnType<typeof createContext>;
