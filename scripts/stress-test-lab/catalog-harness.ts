import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { classifyProductSyncFailure, describeRefusal, PRODUCT_SYNC_RETRY_POLICY } from '../../src/lib/product-catalog-state';
import { safeToDate } from '../../src/lib/utils';
import { extractExpression, loadCallback } from './source-functions';
import { NetworkChaos } from './network-chaos';
import { businessId } from './seed-catalog';
import { projectRoot } from './session';
import type { LabStore } from './sqlite-harness';

export function catalogEffect(marker: string, bindings: Record<string, unknown>) {
  const expression = extractExpression(node => ts.isArrowFunction(node) &&
    ts.isCallExpression(node.parent) && ts.isIdentifier(node.parent.expression) &&
    node.parent.expression.text === 'useEffect' && node.body.getText().includes(marker));
  const code = ts.transpileModule(`(${expression})()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, bindings, { timeout: 1000 });
}

export function catalogNeedsRepair(name: 'productCacheShort' | 'impersonatedCatalogShort', loaded: number, expected: number) {
  const text = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  const source = ts.createSourceFile('pos-context.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const matches: ts.Expression[] = [];
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) matches.push(node.initializer);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(matches.length, 1, `Expected exactly one ${name} production expression.`);
  const code = ts.transpileModule(`(${matches[0].getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return vm.runInNewContext(code, {
    lastProdSync: Date.now(), isCacheHydrated: true, expectedProducts: expected, inHandProducts: loaded,
    SHORTFALL_TOLERANCE: 0.9, isImpersonating: name === 'impersonatedCatalogShort',
    impersonationTarget: Math.min(expected, 500), forcedProductResyncRef: { current: false },
  }, { timeout: 1000 });
}

export async function catalogHarness(store: LabStore, server: any[], options: {
  expected?: number; impersonating?: boolean; online?: boolean; network?: NetworkChaos; beforeRead?: (call: number) => void;
} = {}) {
  const network = options.network ?? new NetworkChaos();
  const hydrated = await store.api.getCachedProductsResult(businessId);
  const state = { products: hydrated.rows as any[], full: false, empty: false, syncing: false, error: null as string | null, retry: false };
  const anomalies: string[] = [];
  const errors: string[] = [];
  const timers = new Map<number, { fn: () => void; delay: number }>();
  const writes: Promise<unknown>[] = [];
  let timerId = 0;
  const bindings: Record<string, any> = {
    user: { uid: 'stress-lab-user' }, businessId, firestore: {}, isFullSyncingProducts: false,
    isRealOnline: options.online ?? true, isImpersonating: options.impersonating ?? false,
    IMPERSONATION_PRODUCT_CAP: 500, expectedProductCountRef: { current: options.expected ?? server.length },
    syncedProductsRef: { current: state.products }, queuedActionsRef: { current: [] },
    productSyncAttemptsRef: { current: 0 }, productRetryTimerRef: { current: null },
    fetchFullProductsRef: { current: null }, refusalProbedRef: { current: false },
    classifyProductSyncFailure, describeRefusal, PRODUCT_SYNC_RETRY_POLICY, safeToDate,
    console: { warn: (...args: any[]) => errors.push(args.map(String).join(' ')) },
    window: { __TAURI_INTERNALS__: {} }, localStorage: store.localStorage,
    safeSetLocalStorage: store.localStorage.setItem,
    toast: () => {},
    reportAnomaly: (kind: string) => anomalies.push(kind),
    setIsFullSyncingProducts: (value: boolean) => { state.syncing = value; },
    setHasFullSyncedProducts: (value: boolean) => { state.full = value; },
    setCatalogConfirmedEmpty: (value: boolean) => { state.empty = value; },
    setProductSyncError: (value: string | null) => { state.error = value; },
    setIsProductRetryScheduled: (value: boolean) => { state.retry = value; },
    setSyncedProducts: (update: any) => {
      state.products = typeof update === 'function' ? update(state.products) : update;
      bindings.syncedProductsRef.current = state.products;
    },
    syncProductsToOffline: store.api.syncProductsToOffline,
    deleteMultipleProductsFromOffline: store.api.deleteMultipleProductsFromOffline,
    setLastSyncMetadata: (...args: any[]) => { const write = store.api.setLastSyncMetadata(...args); writes.push(write); return write; },
    setTimeout: (fn: () => void, delay: number) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    clearTimeout: (id: number) => timers.delete(id),
    collection: (_: unknown, name: string) => ({ collection: name }),
    where: (field: string, operator: string, value: unknown) => ({ where: [field, operator, value] }),
    orderBy: (field: string, direction: string) => ({ orderBy: [field, direction] }),
    limit: (count: number) => ({ limit: count }),
    startAfter: (cursor: any) => ({ after: cursor.id }),
    query: (...parts: any[]) => Object.assign({}, ...parts),
    doc: (_: unknown, collection: string, id: string) => ({ collection, id }),
    getDocFromServer: async () => ({ exists: () => true, data: () => ({ businessId }) }),
    getDocs: async (query: any) => {
      options.beforeRead?.(network.calls + 1);
      return network.request(() => {
        assert.equal(query.collection, 'products');
        assert.deepEqual(query.where, ['businessId', '==', businessId]);
        assert.deepEqual(query.orderBy, ['name', 'asc']);
        assert.ok(query.limit > 0 && query.limit <= 2000);
        const start = query.after ? server.findIndex(product => product.id === query.after) + 1 : 0;
        const docs = server.slice(start, start + query.limit).map(product => ({ id: product.id, data: () => product }));
        return { empty: docs.length === 0, docs };
      });
    },
  };
  const fetch = loadCallback('fetchFullProducts', bindings);
  let retryFetch: Promise<void> | undefined;
  bindings.fetchFullProductsRef.current = () => { retryFetch = fetch(); return retryFetch; };
  return {
    state, anomalies, errors, timers, network,
    async fetch(options?: { force?: boolean }) { await fetch(options); await Promise.all(writes); },
    async retryNext() {
      const next = timers.entries().next().value;
      assert.ok(next, 'Expected a scheduled production retry.');
      const [id, timer] = next;
      timers.delete(id);
      timer.fn();
      assert.ok(retryFetch, 'Retry must invoke the production fetch callback.');
      await retryFetch;
      await Promise.all(writes);
      return timer.delay;
    },
  };
}
