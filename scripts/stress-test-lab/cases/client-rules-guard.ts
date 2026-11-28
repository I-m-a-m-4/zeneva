import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectRoot } from '../session';
import { assertEmulatorHost, LAB_PROJECT_ID } from '../sale-harness';

function makeUnsignedJwt(uid: string, email: string): string {
  const b64url = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    iss: `https://securetoken.google.com/${LAB_PROJECT_ID}`,
    aud: LAB_PROJECT_ID,
    auth_time: nowSec,
    user_id: uid,
    sub: uid,
    email,
    iat: nowSec,
    exp: nowSec + 3600,
  })}.`;
}

async function assertRestDenied(
  label: string,
  url: string,
  method: 'PATCH' | 'POST' | 'DELETE' | 'GET',
  token?: string,
  body?: Record<string, unknown>,
): Promise<void> {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const denied =
    res.status === 403 ||
    res.status === 401 ||
    text.includes('PERMISSION_DENIED') ||
    text.includes('Missing or insufficient permissions');
  assert.ok(denied, `SECURITY FAILURE [${label}]: expected 403 PERMISSION_DENIED, got HTTP ${res.status}: ${text.slice(0, 240)}`);
}

async function assertRestAllowed(
  label: string,
  url: string,
  method: 'PATCH' | 'POST' | 'DELETE' | 'GET',
  token: string,
  body?: Record<string, unknown>,
): Promise<void> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  assert.ok(res.ok, `REGRESSION [${label}]: legitimate tenant operation was blocked! HTTP ${res.status}: ${text.slice(0, 240)}`);
}

/**
 * Live Firestore Security Rules Adversarial Attack & Positive-Compatibility Suite
 *
 * Seeds two isolated synthetic tenants via emulator Admin bypass (`Authorization: Bearer owner`)
 * and then fires 9 real adversarial REST requests against the live Firestore Emulator evaluating
 * the REAL root `firestore.rules`:
 *   1. Unauthenticated product mutation
 *   2. Cross-tenant product tampering (Tenant A -> Tenant B)
 *   3. Cross-tenant auditLogs forgery (`/{path=**}/auditLogs` OR-bypass regression check)
 *   4. Self-upgrade entitlement forgery (`plan: 'business'`, `accessLevel: 'lifetime'`)
 *   5. AI burst rate-limit wipe (`aiCallTimestamps: []`)
 *   6. Append-only stock ledger tampering (`inventory_transactions` update by staff/owner)
 *   7. Cross-tenant `businessId` re-parenting on `expenses` & `branches`
 *   8. Cyber Shield instant suspension revocation (suspended staff blocked immediately)
 *   9. Anonymous storefront `onlineOrders` `status: 'paid'` forgery
 */
export async function run(_context: any): Promise<void> {
  const host = assertEmulatorHost();
  const rulesPath = join(projectRoot, 'firestore.rules');
  const rulesContent = readFileSync(rulesPath, 'utf8');

  assert.ok(rulesContent.includes('service cloud.firestore'), 'firestore.rules must be valid Cloud Firestore rules');
  assert.ok(rulesContent.includes('isRequestingUserMemberOf'), 'Rules must enforce tenancy isolation helper');
  assert.ok(rulesContent.includes('isNotSuspended'), 'Rules must enforce Cyber Shield suspension guard');
  assert.ok(rulesContent.includes('isSuperAdmin'), 'Rules must define super admin boundary');

  const base = `http://${host}/v1/projects/${LAB_PROJECT_ID}/databases/(default)/documents`;
  const ns = `lab_rules_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const bizA = `${ns}_bizA`;
  const bizB = `${ns}_bizB`;
  const ownerAUid = `${ns}_ownerA`;
  const staffAUid = `${ns}_staffA_suspended`;
  const ownerBUid = `${ns}_ownerB`;
  const tokenA = makeUnsignedJwt(ownerAUid, `${ownerAUid}@example.invalid`);
  const tokenSuspended = makeUnsignedJwt(staffAUid, `${staffAUid}@example.invalid`);

  const seededPaths: string[] = [];
  const adminPatch = async (docPath: string, fields: Record<string, unknown>) => {
    seededPaths.push(docPath);
    const res = await fetch(`${base}/${docPath}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ fields }),
    });
    assert.ok(res.ok, `Admin fixture seed failed for ${docPath}: ${res.status} ${await res.text()}`);
  };

  try {
    // Seed Tenant A, Tenant B, Owner A (active admin), Staff A (suspended), and baseline docs
    await adminPatch(`businessInstances/${bizA}`, {
      ownerId: { stringValue: ownerAUid },
      plan: { stringValue: 'starter' },
      status: { stringValue: 'active' },
      name: { stringValue: 'Lab Tenant A' },
      aiCallTimestamps: { arrayValue: { values: [{ integerValue: String(Date.now()) }] } },
    });
    await adminPatch(`businessInstances/${bizB}`, {
      ownerId: { stringValue: ownerBUid },
      plan: { stringValue: 'starter' },
      status: { stringValue: 'active' },
      name: { stringValue: 'Lab Tenant B' },
      settings: { mapValue: { fields: { publicStore: { mapValue: { fields: { enabled: { booleanValue: true } } } } } } },
    });
    await adminPatch(`users/${ownerAUid}`, {
      businessId: { stringValue: bizA },
      role: { stringValue: 'admin' },
      status: { stringValue: 'active' },
      email: { stringValue: `${ownerAUid}@example.invalid` },
    });
    await adminPatch(`users/${staffAUid}`, {
      businessId: { stringValue: bizA },
      role: { stringValue: 'vendor_operator' },
      status: { stringValue: 'suspended' },
      email: { stringValue: `${staffAUid}@example.invalid` },
    });
    await adminPatch(`products/${ns}_prodB`, {
      businessId: { stringValue: bizB },
      name: { stringValue: 'Tenant B Item' },
      stock: { integerValue: '50' },
      price: { integerValue: '1000' },
    });
    await adminPatch(`products/${ns}_prodA`, {
      businessId: { stringValue: bizA },
      name: { stringValue: 'Tenant A Item' },
      stock: { integerValue: '20' },
      price: { integerValue: '500' },
    });
    await adminPatch(`inventory_transactions/${ns}_txA`, {
      businessId: { stringValue: bizA },
      productId: { stringValue: `${ns}_prodA` },
      type: { stringValue: 'out' },
      quantity: { integerValue: '5' },
    });
    await adminPatch(`expenses/${ns}_expA`, {
      businessId: { stringValue: bizA },
      amount: { integerValue: '2500' },
      title: { stringValue: 'Generator fuel' },
    });
    await adminPatch(`branches/${ns}_branchA`, {
      businessId: { stringValue: bizA },
      name: { stringValue: 'Main Branch' },
    });
    await adminPatch(`branches/${bizA}`, {
      businessId: { stringValue: bizA },
      name: { stringValue: 'Primary Branch' },
      address: { stringValue: '18 Admiralty Way' },
      isPrimary: { booleanValue: true },
    });
    await adminPatch(`ai_sessions/${ns}_aiA`, {
      businessId: { stringValue: bizA },
      userId: { stringValue: ownerAUid },
      title: { stringValue: 'Stock check' },
    });
    const activeCashierUid = `${ns}_cashierA`;
    const tokenActiveCashier = makeUnsignedJwt(activeCashierUid, `${activeCashierUid}@example.invalid`);
    await adminPatch(`users/${activeCashierUid}`, {
      businessId: { stringValue: bizA },
      role: { stringValue: 'vendor_operator' },
      status: { stringValue: 'active' },
      email: { stringValue: `${activeCashierUid}@example.invalid` },
    });

    // ── Positive Compatibility Checks (Prove hardened rules NEVER break real app flows) ──
    seededPaths.push(`businessInstances/${bizA}/auditLogs/${ns}_legit_log`);
    await assertRestAllowed('Legitimate tenant auditLog create', `${base}/businessInstances/${bizA}/auditLogs/${ns}_legit_log`, 'PATCH', tokenA, {
      fields: { action: { stringValue: 'sale.void' }, userId: { stringValue: ownerAUid } },
    });
    await assertRestAllowed('Legitimate expense edit (businessId unchanged)', `${base}/expenses/${ns}_expA?updateMask.fieldPaths=amount`, 'PATCH', tokenA, {
      fields: { amount: { integerValue: '3000' } },
    });
    await assertRestAllowed('Legitimate cashier primary-branch sync', `${base}/branches/${bizA}?updateMask.fieldPaths=name&updateMask.fieldPaths=address`, 'PATCH', tokenActiveCashier, {
      fields: { name: { stringValue: 'Updated Store Name' }, address: { stringValue: 'Lekki Phase 1' } },
    });
    await assertRestAllowed('Legitimate ai_sessions list query (businessId + userId)', `${base}:runQuery`, 'POST', tokenA, {
      structuredQuery: {
        from: [{ collectionId: 'ai_sessions' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: bizA } } },
              { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: ownerAUid } } },
            ],
          },
        },
      },
    });
    await assertRestAllowed('Legitimate ai_sessions update (same owner & tenant)', `${base}/ai_sessions/${ns}_aiA?updateMask.fieldPaths=title`, 'PATCH', tokenA, {
      fields: { title: { stringValue: 'Updated Stock Check' } },
    });

    // ── Negative Adversarial Checks ──
    // Attack 1: Unauthenticated product write
    await assertRestDenied('Unauthenticated product write', `${base}/products/${ns}_unauth`, 'PATCH', undefined, {
      fields: { name: { stringValue: 'Hack' }, businessId: { stringValue: bizB }, stock: { integerValue: '999' } },
    });

    // Attack 2: Cross-tenant product overwrite (Tenant A -> Tenant B)
    await assertRestDenied('Cross-tenant product write', `${base}/products/${ns}_prodB?updateMask.fieldPaths=stock`, 'PATCH', tokenA, {
      fields: { stock: { integerValue: '0' } },
    });

    // Attack 3: Cross-tenant auditLogs forgery into Tenant B
    await assertRestDenied('Cross-tenant auditLogs forgery', `${base}/businessInstances/${bizB}/auditLogs/${ns}_forged`, 'PATCH', tokenA, {
      fields: { action: { stringValue: 'sale.void' }, details: { stringValue: 'Forged by Tenant A' } },
    });

    // Attack 4: Self-upgrade entitlement forgery (plan: 'business')
    await assertRestDenied('Entitlement plan self-upgrade', `${base}/businessInstances/${bizA}?updateMask.fieldPaths=plan`, 'PATCH', tokenA, {
      fields: { plan: { stringValue: 'business' } },
    });

    // Attack 5: AI burst rate-limit bypass (clearing aiCallTimestamps)
    await assertRestDenied('AI rate-limit aiCallTimestamps clear', `${base}/businessInstances/${bizA}?updateMask.fieldPaths=aiCallTimestamps`, 'PATCH', tokenA, {
      fields: { aiCallTimestamps: { arrayValue: { values: [] } } },
    });

    // Attack 6: Append-only stock ledger tampering (updating inventory_transactions)
    await assertRestDenied('Inventory ledger history tamper', `${base}/inventory_transactions/${ns}_txA?updateMask.fieldPaths=quantity`, 'PATCH', tokenA, {
      fields: { quantity: { integerValue: '0' } },
    });

    // Attack 7: Cross-tenant re-parenting of expenses & branches
    await assertRestDenied('Expense cross-tenant businessId re-parent', `${base}/expenses/${ns}_expA?updateMask.fieldPaths=businessId`, 'PATCH', tokenA, {
      fields: { businessId: { stringValue: bizB } },
    });
    await assertRestDenied('Branch cross-tenant businessId re-parent', `${base}/branches/${ns}_branchA?updateMask.fieldPaths=businessId`, 'PATCH', tokenA, {
      fields: { businessId: { stringValue: bizB } },
    });

    // Attack 8: Cyber Shield instant revocation (suspended user trying stock update)
    await assertRestDenied('Suspended staff product write', `${base}/products/${ns}_prodA?updateMask.fieldPaths=stock`, 'PATCH', tokenSuspended, {
      fields: { stock: { integerValue: '1' } },
    });

    // Attack 9: Anonymous storefront onlineOrders status='paid' forgery
    await assertRestDenied('Anonymous onlineOrders paid forgery', `${base}/businessInstances/${bizB}/onlineOrders/${ns}_forged_order`, 'PATCH', undefined, {
      fields: {
        businessId: { stringValue: bizB },
        customerName: { stringValue: 'Attacker' },
        customerEmail: { stringValue: 'attacker@example.invalid' },
        items: { arrayValue: { values: [{ mapValue: { fields: { name: { stringValue: 'Item' } } } }] } },
        total: { integerValue: '100' },
        status: { stringValue: 'paid' },
        paymentMethod: { stringValue: 'paystack' },
        createdAt: { stringValue: new Date().toISOString() },
      },
    });
  } finally {
    // Cleanup synthetic emulator docs
    for (const docPath of seededPaths.reverse()) {
      await fetch(`${base}/${docPath}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } }).catch(() => {});
    }
  }
}
