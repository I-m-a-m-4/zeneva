import assert from 'node:assert/strict';

export async function createAppVerifier(email: string) {
  assert.match(email, /^desktop-[a-f0-9-]+@stress-lab\.invalid$/);
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18080');
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19099');
  const { Firestore } = await import('firebase-admin/firestore');
  const deny = async (): Promise<never> => { throw new Error('Cloud credentials are forbidden in the lab.'); };
  const db = new Firestore({
    projectId: 'demo-zeneva-lab', host: '127.0.0.1:18080', ssl: false,
    auth: { getClient: deny, getAccessToken: deny, getRequestHeaders: deny, getCredentials: deny,
      getProjectId: async () => 'demo-zeneva-lab', getUniverseDomain: async () => 'googleapis.com' },
  });
  let businessId = '';
  let uid = '';
  const ownedCollections = new Set(['products', 'receipts', 'invoices', 'inventory_transactions', 'customers', 'audit_logs']);
  return {
    get businessId() { return businessId; },
    get uid() { return uid; },
    async owner() {
      const users = await db.collection('users').where('email', '==', email).get();
      assert.equal(users.size, 1, 'Exactly one synthetic owner profile must exist.');
      const profile = users.docs[0].data();
      assert.equal(profile.role, 'admin');
      const business = await db.doc(`businessInstances/${profile.businessId}`).get();
      assert.equal(business.data()?.ownerId, users.docs[0].id);
      businessId = profile.businessId;
      uid = users.docs[0].id;
      return { profile, business: business.data() };
    },
    async rows(collection: string) {
      assert.ok(businessId, 'Verify synthetic ownership before reading business data.');
      assert.ok(ownedCollections.has(collection));
      const rows = await db.collection(collection).where('businessId', '==', businessId).get();
      return rows.docs.map(row => ({ ...row.data(), id: row.id })) as Record<string, any>[];
    },
    async product(name: string) {
      assert.ok(businessId);
      const rows = await db.collection('products').where('businessId', '==', businessId).where('name', '==', name).get();
      assert.equal(rows.size, 1, 'Exactly one matching product must exist.');
      return { ...rows.docs[0].data(), id: rows.docs[0].id } as Record<string, any>;
    },
    async close() { await db.terminate(); },
  };
}

export async function eventually<T>(read: () => Promise<T>, check: (value: T) => void, timeout = 30_000): Promise<T> {
  const until = Date.now() + timeout;
  let last: unknown;
  do {
    try { const value = await read(); check(value); return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 200));
  } while (Date.now() < until);
  throw last;
}
