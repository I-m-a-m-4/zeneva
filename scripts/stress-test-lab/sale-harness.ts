import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { safeToDate } from '../../src/lib/utils';
import { deductBatchesFEFO, hasActiveBatches } from '../../src/lib/batches';
import { resolveQueuedProductUpdate } from '../../src/lib/product-write-guards';
import { loadCallback, productionSourceHash } from './source-functions';

export const LAB_PROJECT_ID = 'demo-zeneva-lab' as const;
const allowedHosts = new Set(['127.0.0.1:8080', 'localhost:8080', '127.0.0.1:18080']);

/** No defaults, URL normalization, dotenv, credentials files, or remote Firestore. */
export function assertEmulatorHost(): string {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host || !allowedHosts.has(host)) {
    throw new Error('Stress Test Lab requires FIRESTORE_EMULATOR_HOST exactly 127.0.0.1:8080, localhost:8080, or 127.0.0.1:18080; refusing absent/remote emulator.');
  }
  return host;
}

export interface SaleLine {
  productId: string;
  quantity: number;
  multiplier?: number;
  priceOverridden?: boolean;
  priceOverrideNote?: string;
}

type LabCollection = 'products' | 'customers' | 'receipts' | 'inventory_transactions';

/** Admin transactions bypass emulator.rules. This tests atomic sale logic, NOT client rules/RBAC. */
export async function createSaleHarness(caseName: string) {
  const host = assertEmulatorHost();
  // Import the SDK itself, never @/firebase or any production bootstrap module.
  const { Firestore, FieldValue, Timestamp } = await import('firebase-admin/firestore');
  assert.equal(assertEmulatorHost(), host, 'Emulator host changed during SDK import');
  const namespace = `lab_${caseName.replace(/[^a-zA-Z0-9-]/g, '-')}_${randomUUID()}`;
  const businessId = `${namespace}_business`;
  const user = Object.freeze({ uid: `${namespace}_cashier`, displayName: 'Synthetic Lab Cashier' });
  const denyAuth = async (): Promise<never> => {
    throw new Error('Stress Test Lab forbids token acquisition and Application Default Credentials');
  };
  // Emulator transport needs no credentials; prevent google-gax from constructing ADC.
  const firestore = new Firestore({
    projectId: LAB_PROJECT_ID,
    host,
    ssl: false,
    preferRest: false,
    auth: {
      getClient: denyAuth,
      getAccessToken: denyAuth,
      getRequestHeaders: denyAuth,
      getCredentials: denyAuth,
      getProjectId: async () => LAB_PROJECT_ID,
      getUniverseDomain: async () => 'googleapis.com',
    },
  });
  const paths = new Set<string>();
  let closed = false;
  const check = () => {
    assert.equal(assertEmulatorHost(), host, 'Emulator host changed during a case');
    assert.equal(closed, false, 'Sale harness is closed');
  };
  const id = (label: string) => {
    assert.match(label, /^[a-zA-Z0-9-]+$/, 'Fixture labels must be simple path segments');
    return `${namespace}_${label}`;
  };
  const ownPath = (collection: LabCollection, documentId: string) => {
    assert.ok(['products', 'customers', 'receipts', 'inventory_transactions'].includes(collection));
    assert.ok(!documentId.includes('/'), 'Nested fixture paths are forbidden');
    const validTxPrefix =
      documentId.startsWith(`sale_${namespace}_`) ||
      documentId.startsWith(`adjust_${namespace}_`) ||
      documentId.startsWith(`inv_auto_${namespace}_`);
    assert.ok(
      collection === 'inventory_transactions' ? validTxPrefix : documentId.startsWith(`${namespace}_`),
      'Only this case\'s synthetic UUID IDs are permitted',
    );
    return `${collection}/${documentId}`;
  };
  const reference = (collection: LabCollection, documentId: string) => {
    check();
    const path = ownPath(collection, documentId);
    assert.ok(paths.has(path), `Unregistered fixture access: ${path}`);
    return firestore.doc(path);
  };
  // Expose only an opaque token to the callback; doc validates every reference.
  const firestoreToken = Object.freeze({ projectId: LAB_PROJECT_ID });

  return {
    namespace, businessId, user, id, productionSourceHash,
    async seed(collection: 'products' | 'customers', documentId: string, data: Record<string, unknown>) {
      check();
      const path = ownPath(collection, documentId);
      assert.ok(!paths.has(path), `Fixture already registered: ${path}`);
      await firestore.doc(path).create({ ...data, id: documentId, businessId });
      paths.add(path);
    },
    /** Production calls this queue action complete-sale (not add-sale). */
    sale(label: string, lines: SaleLine[], options: { customerId?: string; createdAt?: string; initialStock?: number } = {}): any {
      check();
      assert.ok(lines.length > 0);
      const receiptId = id(`receipt-${label}`);
      const createdAt = options.createdAt ?? new Date(Date.now() - 86_400_000).toISOString();
      const total = lines.reduce((sum, line) => sum + line.quantity * (line.multiplier ?? 1) * 10, 0);
      for (const line of lines) {
        reference('products', line.productId);
        assert.ok(Number.isFinite(line.quantity) && line.quantity > 0);
        assert.ok(Number.isFinite(line.multiplier ?? 1) && (line.multiplier ?? 1) > 0);
        paths.add(ownPath('inventory_transactions', `sale_${receiptId}_${line.productId}`));
      }
      if (options.customerId) reference('customers', options.customerId);
      paths.add(ownPath('receipts', receiptId));
      return {
        id: id(`queue-${label}`), type: 'complete-sale', status: 'pending',
        description: `Synthetic stress lab sale ${label}`, timestamp: Date.parse(createdAt),
        payload: {
          receiptData: {
            id: receiptId, businessId, branchId: id('branch'),
            receiptNumber: `LAB-${label}`, createdAt, createdBy: user.uid,
            cashierName: user.displayName, total, subtotal: total, paymentMethod: 'cash',
            isOffline: true, isBackdated: false,
            items: lines.map(line => ({
              ...line, name: `Synthetic SKU ${line.productId}`, multiplier: line.multiplier ?? 1, price: 10,
            })),
          },
          productUpdates: lines.map(line => ({
            id: line.productId, quantitySold: line.quantity * (line.multiplier ?? 1),
            // Deliberately stale till-side value, as in the production review page.
            newStock: (options.initialStock ?? 0) - line.quantity * (line.multiplier ?? 1),
          })),
          customerUpdate: options.customerId ? { id: options.customerId, totalSpent: total, loyaltyPoints: 7 } : null,
        },
      };
    },
    async transact(actions: any[]) {
      check();
      for (const action of actions) {
        assert.equal(action.type, 'complete-sale');
        assert.equal(action.payload.receiptData.businessId, businessId);
        reference('receipts', action.payload.receiptData.id);
      }
      const callback = loadCallback('saleTransaction', {
        chunk: actions, businessId, user, firestore: firestoreToken,
        doc: (database: unknown, collection: LabCollection, documentId: string) => {
          assert.equal(database, firestoreToken);
          return reference(collection, documentId);
        },
        increment: FieldValue.increment, serverTimestamp: FieldValue.serverTimestamp,
        Timestamp, safeToDate, hasActiveBatches, deductBatchesFEFO,
      });
      let attempts = 0;
      const result = await firestore.runTransaction(async transaction => {
        check();
        attempts += 1;
        // Web SDK exists() is a method; Admin's exists is a boolean.
        return callback({
          get: async (ref: FirebaseFirestore.DocumentReference) => {
            const snapshot = await transaction.get(ref);
            return { exists: () => snapshot.exists, data: () => snapshot.data(), id: snapshot.id };
          },
          set: (ref: FirebaseFirestore.DocumentReference, data: FirebaseFirestore.DocumentData) => { transaction.set(ref, data); },
          update: (ref: FirebaseFirestore.DocumentReference, data: FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>) => { transaction.update(ref, data); },
        });
      }, { maxAttempts: 10 });
      return { ...result, attempts };
    },
    /** Executes the exact atomic `adjust-stock` transaction from pos-context.tsx. */
    async adjustStock(actionId: string, productId: string, delta: number, description = 'Synthetic restock') {
      check();
      reference('products', productId);
      const journalId = `adjust_${actionId}`;
      const journalPath = ownPath('inventory_transactions', journalId);
      paths.add(journalPath);
      return firestore.runTransaction(async (transaction) => {
        check();
        const journalRef = firestore.doc(journalPath);
        const productRef = reference('products', productId);
        const [journalSnap, productSnap] = await Promise.all([
          transaction.get(journalRef),
          transaction.get(productRef),
        ]);
        if (journalSnap.exists) return { applied: false, idempotentSkip: true };
        const liveStock = productSnap.exists ? Number(productSnap.data()?.stock) || 0 : 0;
        transaction.update(productRef, {
          stock: FieldValue.increment(delta),
          updatedAt: FieldValue.serverTimestamp(),
        });
        transaction.set(journalRef, {
          businessId,
          productId,
          productName: String(productSnap.data()?.name || 'Product'),
          type: delta > 0 ? 'in' : 'out',
          quantity: Math.abs(delta),
          previousStock: liveStock,
          closingStock: liveStock + delta,
          date: FieldValue.serverTimestamp(),
          recordedAt: FieldValue.serverTimestamp(),
          notes: description,
          referenceId: actionId,
          createdBy: user.displayName,
        });
        return { applied: true, previousStock: liveStock, closingStock: liveStock + delta };
      }, { maxAttempts: 10 });
    },
    /** Executes the exact guarded `update-product` transaction using resolveQueuedProductUpdate. */
    async updateProduct(
      actionId: string,
      productId: string,
      values: Record<string, any>,
      options: { actionTimestampMs?: number; forceAbsoluteStock?: boolean; description?: string } = {},
    ) {
      check();
      reference('products', productId);
      const invId = `inv_auto_${actionId}`;
      const invPath = ownPath('inventory_transactions', invId);
      paths.add(invPath);
      return firestore.runTransaction(async (transaction) => {
        check();
        const productRef = reference('products', productId);
        const invRef = firestore.doc(invPath);
        const [productSnap, invSnap] = await Promise.all([
          transaction.get(productRef),
          transaction.get(invRef),
        ]);
        if (!productSnap.exists) {
          return {
            written: false,
            fieldsToWrite: {} as Record<string, any>,
            droppedStaleStock: false,
            appliedStock: undefined as number | undefined,
            ledgerDiff: 0,
            liveStock: 0,
          };
        }
        const serverData = productSnap.data() || {};
        const resolution = resolveQueuedProductUpdate({
          actionValues: values,
          actionTimestampMs: options.actionTimestampMs,
          serverProduct: serverData,
          forceAbsoluteStock: options.forceAbsoluteStock,
        });
        if (Object.keys(resolution.fieldsToWrite).length > 0) {
          transaction.update(productRef, {
            ...resolution.fieldsToWrite,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        if (!invSnap.exists && resolution.ledgerDiff !== 0 && resolution.appliedStock !== undefined) {
          const diff = resolution.ledgerDiff;
          transaction.set(invRef, {
            businessId,
            productId,
            productName: String(serverData.name || 'Product'),
            type: diff > 0 ? 'in' : 'out',
            quantity: Math.abs(diff),
            previousStock: resolution.liveStock,
            closingStock: resolution.appliedStock,
            date: FieldValue.serverTimestamp(),
            recordedAt: FieldValue.serverTimestamp(),
            notes: options.description || `Stock update (${diff > 0 ? '+' : ''}${diff})`,
            referenceId: actionId,
            createdBy: user.displayName,
          });
        }
        return { written: Object.keys(resolution.fieldsToWrite).length > 0, ...resolution };
      }, { maxAttempts: 10 });
    },
    async read(collection: LabCollection, documentId: string) {
      return (await reference(collection, documentId).get()).data();
    },
    async list(collection: LabCollection) {
      check();
      assert.ok(['products', 'customers', 'receipts', 'inventory_transactions'].includes(collection));
      const snapshot = await firestore.collection(collection).where('businessId', '==', businessId).get();
      return snapshot.docs.map(document => ({ id: document.id, data: document.data() }));
    },
    async close() {
      if (closed) return;
      try {
        check();
        // Never delete by collection or business query, and never clear the emulator.
        const owned = [...paths];
        for (let offset = 0; offset < owned.length; offset += 400) {
          const batch = firestore.batch();
          for (const path of owned.slice(offset, offset + 400)) batch.delete(firestore.doc(path));
          await batch.commit();
        }
      } finally {
        closed = true;
        await firestore.terminate();
      }
    },
  };
}

export type SaleHarness = Awaited<ReturnType<typeof createSaleHarness>>;
