import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FirebaseApp } from 'firebase/app';
import type { Auth, User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';

const PROJECT_ID = 'demo-zeneva-lab';
const FIRESTORE_HOST = '127.0.0.1:18080';
const AUTH_HOST = '127.0.0.1:19099';
const CASE_TIMEOUT_MS = 20_000;
const SUITE_TIMEOUT_MS = 180_000;

export interface ClientRulesResult {
  name: string;
  status: 'passed' | 'failed';
  error?: string;
  durationMs: number;
}

/** Deliberately no normalization, defaults, dotenv, credentials or project overrides. */
export function assertClientRulesPreflight(): void {
  if (process.env.FIRESTORE_EMULATOR_HOST !== FIRESTORE_HOST ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== AUTH_HOST) {
    throw new Error('Client rules lab requires FIRESTORE_EMULATOR_HOST=127.0.0.1:18080 and FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:19099 exactly; refusing unsafe/missing hosts.');
  }
}

class DeadlineError extends Error {}

async function bounded<T>(work: Promise<T>, label: string, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DeadlineError(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A network failure or timeout must NEVER count as a successful permission denial. */
async function rejectsWith(work: Promise<unknown>, ...codes: string[]): Promise<void> {
  try {
    await work;
  } catch (error) {
    assert.ok(codes.includes(errorCode(error) ?? ''), `Expected ${codes.join(' or ')}, received ${errorCode(error) ?? errorText(error)}`);
    return;
  }
  assert.fail(`Operation unexpectedly succeeded; expected ${codes.join(' or ')}`);
}

interface Client {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  email: string;
  password: string;
  businessName: string;
  user?: User;
  businessId?: string;
}

/**
 * SDK integration coverage, NOT browser/UI/e2e coverage. The parent runner must
 * start Auth + Firestore for demo-zeneva-lab with the REAL root firestore.rules.
 * This module never starts emulators, loads rules, or imports app bootstrap/config.
 * Actual users.ts owns signup batching and profile polling. Admin bypass is used
 * only for fixtures and cleanup, never to make a tested operation pass.
 */
export async function runClientRules(): Promise<ClientRulesResult[]> {
  // Reject before importing/constructing SDKs, including when called as a library.
  assertClientRulesPreflight();
  const results: ClientRulesResult[] = [];
  const namespace = `lab_client_rules_${randomUUID()}`;
  const clients: Client[] = [];
  const createdApps: FirebaseApp[] = [];
  const createdDatabases: Firestore[] = [];
  const ownedPaths = new Set<string>();
  const users = new Map<string, User>();
  const pending = new Set<Promise<unknown>>();
  const deadline = Date.now() + SUITE_TIMEOUT_MS;
  let closing = false;
  let aborted = false;
  let admin: import('firebase-admin/firestore').Firestore | undefined;
  let appSdk: typeof import('firebase/app') | undefined;
  let authSdk: typeof import('firebase/auth') | undefined;
  let dbSdk: typeof import('firebase/firestore') | undefined;

  const check = () => {
    assertClientRulesPreflight();
    if (closing || aborted) throw new Error('Client rules lab is closing/aborted; no more test operations allowed');
    if (Date.now() >= deadline) throw new DeadlineError('Client rules suite deadline exceeded');
  };
  // Track underlying work, not just the timeout race. On timeout we stop testing,
  // terminate Firestore and drain late Auth/signup completions before cleanup.
  const io = <T>(operation: () => Promise<T>): Promise<T> => {
    check();
    const promise = operation();
    pending.add(promise);
    void promise.then(() => pending.delete(promise), () => pending.delete(promise));
    return promise;
  };
  const test = async (name: string, operation: () => Promise<void>): Promise<boolean> => {
    const started = Date.now();
    try {
      check();
      await bounded(operation(), name, Math.max(1, Math.min(CASE_TIMEOUT_MS, deadline - started)));
      results.push({ name, status: 'passed', durationMs: Date.now() - started });
      return true;
    } catch (error) {
      if (error instanceof DeadlineError) aborted = true;
      results.push({ name, status: 'failed', error: errorText(error), durationMs: Date.now() - started });
      return false;
    }
  };
  // All manually chosen paths carry the run UUID. Auto-generated Auth UIDs and
  // business IDs are registered separately, only after proving run ownership.
  const path = (collection: 'products' | 'invitations' | 'businessInstances', label: string) => {
    assert.match(label, /^[a-z0-9-]+$/);
    const value = `${collection}/${namespace}_${label}`;
    ownedPaths.add(value); // Include attempted forbidden writes if a rule regresses.
    return value;
  };

  try {
    const ready = await test('SDK emulator-only initialization', async () => {
      [appSdk, authSdk, dbSdk] = await io(() => Promise.all([
        import('firebase/app'), import('firebase/auth'), import('firebase/firestore'),
      ]));
      const { Firestore: AdminFirestore } = await io(() => import('firebase-admin/firestore'));
      check();
      const denyAuth = async (): Promise<never> => {
        throw new Error('Client rules lab forbids token acquisition and Application Default Credentials');
      };
      admin = new AdminFirestore({
        projectId: PROJECT_ID,
        host: FIRESTORE_HOST,
        ssl: false,
        preferRest: false,
        auth: {
          getClient: denyAuth,
          getAccessToken: denyAuth,
          getRequestHeaders: denyAuth,
          getCredentials: denyAuth,
          getProjectId: async () => PROJECT_ID,
          getUniverseDomain: async () => 'googleapis.com',
        },
      });
    });
    if (!ready) return results;
    const apps = appSdk!;
    const auth = authSdk!;
    const db = dbSdk!;
    // This file has type-only application imports besides the deliberately
    // invoked users.ts; do not replace it with @/firebase (production bootstrap).
    const { createUserProfileDocument, waitForUserProfile } = await io(() => import('../../src/firebase/users'));

    const client = (label: string): Client => {
      check();
      const app = apps.initializeApp({
        projectId: PROJECT_ID,
        apiKey: 'synthetic-client-rules-lab-key',
        appId: `synthetic-${namespace}-${label}`,
      }, `${namespace}-${label}`);
      createdApps.push(app);
      const clientAuth = auth.initializeAuth(app, { persistence: auth.inMemoryPersistence });
      // Must be the first operation after initializeAuth; no production Auth URL
      // or Firebase configuration is read, even when the parent has a default app.
      auth.connectAuthEmulator(clientAuth, `http://${AUTH_HOST}`, { disableWarnings: true });
      const firestore = db.initializeFirestore(app, { host: FIRESTORE_HOST, ssl: false });
      createdDatabases.push(firestore);
      db.connectFirestoreEmulator(firestore, '127.0.0.1', 18080);
      const entry: Client = {
        app, auth: clientAuth, db: firestore,
        email: `${namespace}.${label}@example.invalid`,
        password: `Lab-only-${randomUUID()}!`,
        businessName: `${namespace} ${label}`,
      };
      clients.push(entry);
      return entry;
    };
    const signup = async (entry: Client) => {
      // Register inside the tracked promise: even a late signup response belongs
      // to this run and must be included in finally cleanup.
      const credential = await io(async () => {
        const result = await auth.createUserWithEmailAndPassword(entry.auth, entry.email, entry.password);
        assert.equal(result.user.email, entry.email);
        users.set(result.user.uid, result.user);
        ownedPaths.add(`users/${result.user.uid}`);
        entry.user = result.user;
        return result;
      });
      return credential.user;
    };
    const read = (entry: Client, documentPath: string) => io(() => db.getDocFromServer(db.doc(entry.db, documentPath)));
    const set = (entry: Client, documentPath: string, data: Record<string, unknown>) => io(() => db.setDoc(db.doc(entry.db, documentPath), data));
    const update = (entry: Client, documentPath: string, data: Record<string, unknown>) => io(() => db.updateDoc(db.doc(entry.db, documentPath), data));
    const remove = (entry: Client, documentPath: string) => io(() => db.deleteDoc(db.doc(entry.db, documentPath)));
    const denied = (work: Promise<unknown>) => rejectsWith(work, 'permission-denied');
    const ownProfile = (entry: Client) => `users/${entry.user!.uid}`;
    const provisionOwner = async (entry: Client) => {
      const user = await signup(entry);
      assert.equal((await read(entry, ownProfile(entry))).exists(), false, 'Signup must begin without a profile');
      await io(() => createUserProfileDocument(entry.db, user, entry.businessName, undefined, undefined, entry.businessName));
      await io(() => waitForUserProfile(entry.db, user.uid, 5_000));
      const profile = (await read(entry, ownProfile(entry))).data()!;
      assert.equal(profile.role, 'admin', 'The app calls a fresh owner admin, not owner');
      assert.equal(profile.email, entry.email);
      assert.equal(profile.surveyCompleted, false);
      assert.equal(profile.authProvider, 'email');
      assert.equal(typeof profile.businessId, 'string');
      const business = (await read(entry, `businessInstances/${profile.businessId}`)).data()!;
      assert.equal(business.ownerId, user.uid);
      assert.equal(business.name, entry.businessName);
      ownedPaths.add(`businessInstances/${profile.businessId}`);
      entry.businessId = profile.businessId;
      assert.equal(business.plan, 'starter');
      assert.equal(business.status, 'active');
      assert.equal(business.accessLevel, undefined);
      assert.ok(profile.createdAt.isEqual(business.createdAt), 'Business and profile must share the batch commit timestamp');
    };

    const owner = client('owner');
    const other = client('other-owner');
    const staff = client('invited-staff');
    if (!await test('SDK fresh owner signup: real atomic business + user helper and profile wait', () => provisionOwner(owner))) return results;
    if (!await test('SDK second synthetic tenant signup', () => provisionOwner(other))) return results;

    await test('SDK email/password login rejects wrong password, then accepts correct password', async () => {
      await io(() => auth.signOut(owner.auth));
      await rejectsWith(io(() => auth.signInWithEmailAndPassword(owner.auth, owner.email, `${owner.password}-wrong`)), 'auth/wrong-password', 'auth/invalid-credential');
      assert.equal(owner.auth.currentUser, null);
      const login = await io(() => auth.signInWithEmailAndPassword(owner.auth, owner.email, owner.password));
      assert.equal(login.user.uid, owner.user!.uid);
      await io(() => waitForUserProfile(owner.db, login.user.uid, 5_000));
    });
    await test('SDK duplicate email signup is rejected', async () => {
      const duplicate = client('duplicate-attempt');
      await rejectsWith(io(async () => {
        const result = await auth.createUserWithEmailAndPassword(duplicate.auth, owner.email, owner.password);
        users.set(result.user.uid, result.user);
        ownedPaths.add(`users/${result.user.uid}`);
      }), 'auth/email-already-in-use');
    });

    const invitationPath = path('invitations', 'staff-invitation');
    const invitationCode = invitationPath.split('/')[1];
    if (!await test('SDK invited staff Auth signup + isolated invitation fixture', async () => {
      await signup(staff);
      await io(() => admin!.doc(invitationPath).create({
        email: staff.email, businessId: owner.businessId, role: 'vendor_operator',
        branchId: `${namespace}_branch`,
      }));
    })) return results;

    await test('SDK user create rejects uninvited tenant/admin claim', async () => {
      await denied(set(staff, ownProfile(staff), { email: staff.email, businessId: other.businessId, role: 'admin' }));
      assert.equal((await read(staff, ownProfile(staff))).exists(), false);
    });
    await test('SDK rejected owner batch leaves neither business nor profile', async () => {
      const businessPath = path('businessInstances', 'rejected-owner-batch');
      const batch = db.writeBatch(staff.db);
      batch.set(db.doc(staff.db, businessPath), { ownerId: staff.user!.uid, plan: 'starter', name: staff.businessName });
      batch.set(db.doc(staff.db, ownProfile(staff)), { businessId: businessPath.split('/')[1], role: 'super-admin', email: staff.email });
      await denied(io(() => batch.commit()));
      assert.equal((await read(staff, businessPath)).exists(), false);
      assert.equal((await read(staff, ownProfile(staff))).exists(), false);
    });
    for (const mismatch of ['role', 'tenant'] as const) {
      await test(`SDK invitation ${mismatch} mismatch is denied atomically`, async () => {
        const batch = db.writeBatch(staff.db);
        batch.set(db.doc(staff.db, ownProfile(staff)), {
          email: staff.email, invitationCode,
          role: mismatch === 'role' ? 'admin' : 'vendor_operator',
          businessId: mismatch === 'tenant' ? other.businessId : owner.businessId,
        });
        batch.delete(db.doc(staff.db, invitationPath));
        await denied(io(() => batch.commit()));
        assert.equal((await read(staff, ownProfile(staff))).exists(), false);
        assert.equal((await read(staff, invitationPath)).exists(), true);
      });
    }
    if (!await test('SDK real invitation helper preserves exact role, tenant and branch; consumes invitation', async () => {
      await io(() => createUserProfileDocument(staff.db, staff.user!, staff.businessName, undefined, invitationCode));
      await io(() => waitForUserProfile(staff.db, staff.user!.uid, 5_000));
      const profile = (await read(staff, ownProfile(staff))).data()!;
      assert.equal(profile.role, 'vendor_operator');
      assert.equal(profile.businessId, owner.businessId);
      assert.equal(profile.branchId, `${namespace}_branch`);
      assert.equal(profile.invitationCode, invitationCode);
      assert.equal(profile.surveyCompleted, true);
      assert.equal(profile.permissions, undefined);
      assert.equal((await read(staff, invitationPath)).exists(), false);
    })) return results;

    const product = path('products', 'owner-product');
    const foreignProduct = path('products', 'other-product');
    const productData = (entry: Client) => ({ businessId: entry.businessId, createdBy: entry.user!.uid, name: `${namespace} synthetic SKU`, stock: 10, price: 100 });
    if (!await test('SDK admin default permission creates products in each own tenant', async () => {
      await set(owner, product, productData(owner));
      await set(other, foreignProduct, productData(other));
      assert.equal((await read(staff, product)).exists(), true);
    })) return results;

    await test('SDK cross-tenant product get/query/create/update/delete are denied', async () => {
      // Use an admin with default inventory rights: membership, not a missing
      // staff permission, must be the reason these operations are denied.
      await denied(read(owner, foreignProduct));
      await denied(io(() => db.getDocsFromServer(db.query(db.collection(owner.db, 'products'), db.where('businessId', '==', other.businessId)))));
      await denied(set(owner, path('products', 'foreign-create-attempt'), productData(other)));
      await denied(update(owner, foreignProduct, { name: 'Synthetic forbidden edit' }));
      await denied(remove(owner, foreignProduct));
      await denied(update(owner, product, { businessId: other.businessId }));
      const ownList = await io(() => db.getDocsFromServer(db.query(db.collection(owner.db, 'products'), db.where('businessId', '==', owner.businessId))));
      assert.ok(ownList.docs.some(snapshot => snapshot.ref.path === product));
    });
    await test('SDK staff cannot self-escalate role, tenant or permissions', async () => {
      await denied(update(staff, ownProfile(staff), { role: 'admin' }));
      await denied(update(staff, ownProfile(staff), { businessId: other.businessId }));
      await denied(update(staff, ownProfile(staff), { permissions: { manage_inventory: true } }));
      await denied(update(owner, ownProfile(owner), { role: 'super-admin' }));
      await update(staff, ownProfile(staff), { name: `${namespace} safe profile edit` });
      assert.equal((await read(staff, ownProfile(staff))).data()!.role, 'vendor_operator');
    });
    await test('SDK staff defaults deny inventory writes but allow stock-only record_sales updates', async () => {
      await denied(set(staff, path('products', 'staff-default-create'), productData(owner)));
      await denied(update(staff, product, { price: 101 }));
      await denied(remove(staff, product));
      await update(staff, product, { stock: 9, updatedAt: db.serverTimestamp() });
      assert.equal((await read(owner, product)).data()!.stock, 9);
    });
    // Grants and role changes below go through the tenant admin CLIENT, not the
    // bypass SDK. Each case sets its own complete permission state.
    const permissions = (role: 'manager' | 'vendor_operator', value: Record<string, boolean>) =>
      update(owner, ownProfile(staff), { role, permissions: value });
    await test('SDK explicit false denies both inventory and stock-only sales writes', async () => {
      await permissions('vendor_operator', { manage_inventory: false, record_sales: false });
      await denied(set(staff, path('products', 'staff-denied-create'), productData(owner)));
      await denied(update(staff, product, { price: 102 }));
      await denied(update(staff, product, { stock: 8, updatedAt: db.serverTimestamp() }));
    });
    await test('SDK explicit inventory grant allows staff create/update, not manager-only delete', async () => {
      await permissions('vendor_operator', { manage_inventory: true, record_sales: false });
      const granted = path('products', 'staff-granted');
      await set(staff, granted, productData(owner));
      await update(staff, granted, { price: 103 });
      // manage_inventory OR record_sales permits stock updates; a sales denial
      // alone is not a stock-write denial when inventory is explicitly granted.
      await update(staff, granted, { stock: 7 });
      assert.equal((await read(owner, granted)).data()!.stock, 7);
      await denied(remove(staff, granted));
    });
    await test('SDK explicit record_sales grant allows only stock/updatedAt without inventory', async () => {
      await permissions('vendor_operator', { manage_inventory: false, record_sales: true });
      await update(staff, product, { stock: 6, updatedAt: db.serverTimestamp() });
      await denied(update(staff, product, { stock: 5, price: 104 }));
    });
    await test('SDK explicit inventory denial overrides manager default, sales fallback remains', async () => {
      await permissions('manager', { manage_inventory: false });
      await denied(set(staff, path('products', 'manager-denied-create'), productData(owner)));
      await denied(update(staff, product, { price: 105 }));
      await denied(remove(staff, product));
      await update(staff, product, { stock: 4 });
    });
    await test('SDK manager role defaults allow inventory create/update/delete', async () => {
      await permissions('manager', {});
      const managed = path('products', 'manager-default');
      await set(staff, managed, productData(owner));
      await update(staff, managed, { price: 106 });
      await remove(staff, managed);
      assert.equal((await read(owner, managed)).exists(), false);
    });
    await test('SDK entitlement lock, auditLog isolation, ledger immutability & tenant re-parenting denials', async () => {
      // Self-upgrade & AI rate-limit clear attempts on own business doc
      await denied(update(owner, `businessInstances/${owner.businessId}`, { plan: 'business' }));
      await denied(update(owner, `businessInstances/${owner.businessId}`, { accessLevel: 'lifetime' }));
      await denied(update(owner, `businessInstances/${owner.businessId}`, { aiCallTimestamps: [] }));

      // Cross-tenant auditLogs forgery attempt
      const forgedLog = `businessInstances/${other.businessId}/auditLogs/${namespace}_forged`;
      ownedPaths.add(forgedLog);
      await denied(set(owner, forgedLog, { action: 'sale.void', details: 'Cross-tenant forgery' }));

      // Append-only inventory_transactions ledger update denial
      const txPath = `inventory_transactions/${namespace}_ledger_tx`;
      ownedPaths.add(txPath);
      await set(owner, txPath, { businessId: owner.businessId, productId: product, type: 'out', quantity: 2 });
      await denied(update(owner, txPath, { quantity: 0 }));

      // Cross-tenant businessId re-parenting denial on expenses
      const expPath = `expenses/${namespace}_exp`;
      ownedPaths.add(expPath);
      await set(owner, expPath, { businessId: owner.businessId, amount: 500, title: 'Fuel' });
      await denied(update(owner, expPath, { businessId: other.businessId }));

      // AI session own query (matching real ai-insights/page.tsx) succeeds; cross-tenant read/update denied
      const aiPath = `ai_sessions/${namespace}_ai`;
      ownedPaths.add(aiPath);
      await set(owner, aiPath, { businessId: owner.businessId, userId: owner.user!.uid, title: 'Revenue check', messages: [] });
      const ownSessions = await io(() =>
        db.getDocsFromServer(
          db.query(
            db.collection(owner.db, 'ai_sessions'),
            db.where('businessId', '==', owner.businessId),
            db.where('userId', '==', owner.user!.uid),
          ),
        ),
      );
      assert.ok(ownSessions.docs.some(snap => snap.ref.path === aiPath), 'Owner must be able to list own ai_sessions');
      await denied(read(other, aiPath));
      await denied(update(owner, aiPath, { businessId: other.businessId }));

      // Cyber Shield instant suspension revocation
      await update(owner, ownProfile(staff), { status: 'suspended' });
      await denied(update(staff, product, { stock: 3 }));
      await update(owner, ownProfile(staff), { status: 'active' });
    });
  } catch (error) {
    results.push({ name: 'SDK suite setup/execution', status: 'failed', error: errorText(error), durationMs: 0 });
  } finally {
    closing = true;
    const started = Date.now();
    const errors: string[] = [];
    const cleanupStep = async (label: string, operation: () => Promise<unknown>, timeoutMs = 10_000) => {
      try {
        await bounded(operation(), label, timeoutMs);
      } catch (error) {
        errors.push(`${label}: ${errorText(error)}`);
      }
    };
    // Always release local resources, including partially initialized clients.
    // Network cleanup rechecks hosts: an env change fails closed, but must not
    // prevent local transport shutdown. Never change the parent's environment.
    // Terminate queued client writes before deleting fixtures. Keep Auth alive
    // until the exact users returned by client signup have been deleted.
    await cleanupStep('stop client Firestore', async () => {
      const settled = await Promise.allSettled(createdDatabases.map(firestore => dbSdk!.terminate(firestore)));
      for (const result of settled) if (result.status === 'rejected') throw result.reason;
    });
    await cleanupStep('drain SDK operations', () => Promise.allSettled([...pending]), 35_000);
    if (admin) {
      await cleanupStep('discover only this run\'s auto-ID businesses', async () => {
        for (const entry of clients) {
          if (!entry.user) continue;
          assertClientRulesPreflight();
          // users.ts chooses random business IDs internally. This owner-specific
          // lookup also covers a committed batch whose response timed out.
          const snapshot = await admin!.collection('businessInstances').where('ownerId', '==', entry.user.uid).get();
          for (const document of snapshot.docs) {
            assert.equal(document.data().name, entry.businessName, 'Refusing cleanup of an unowned business');
            ownedPaths.add(document.ref.path);
          }
        }
      });
      await cleanupStep('delete registered synthetic documents', async () => {
        if (!ownedPaths.size) return;
        assertClientRulesPreflight();
        assert.ok(ownedPaths.size < 100, 'Unexpectedly large fixture set');
        const batch = admin!.batch();
        for (const documentPath of ownedPaths) batch.delete(admin!.doc(documentPath));
        await batch.commit();
      });
    }
    await cleanupStep('delete only client-created synthetic Auth users', async () => {
      const settled = await Promise.allSettled([...users.values()].map(async user => {
        assertClientRulesPreflight();
        assert.ok(user.email?.startsWith(`${namespace}.`) && user.email.endsWith('@example.invalid'), 'Refusing cleanup of an unowned Auth user');
        try {
          await authSdk!.deleteUser(user);
        } catch (error) {
          // The real helper already deletes Auth users on profile-creation failure.
          if (errorCode(error) !== 'auth/user-not-found') throw error;
        }
      }));
      const failures = settled.filter(result => result.status === 'rejected');
      if (failures.length) throw new Error(failures.map(result => errorText(result.reason)).join('; '));
    }, 35_000);
    await cleanupStep('delete isolated client apps', async () => {
      const settled = await Promise.allSettled(createdApps.map(app => appSdk!.deleteApp(app)));
      for (const result of settled) if (result.status === 'rejected') throw result.reason;
    });
    if (admin) await cleanupStep('terminate isolated Admin transport', () => admin!.terminate());
    results.push({
      name: 'SDK synthetic fixture cleanup', status: errors.length ? 'failed' : 'passed',
      ...(errors.length ? { error: errors.join('; ') } : {}), durationMs: Date.now() - started,
    });
  }
  return results;
}

// Importing the module never runs the suite or changes process.env/process.exitCode.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runClientRules().then(results => {
    console.log(JSON.stringify(results, null, 2));
    if (results.some(result => result.status === 'failed')) process.exitCode = 1;
  }).catch(error => {
    console.error(errorText(error));
    process.exitCode = 1;
  });
}
