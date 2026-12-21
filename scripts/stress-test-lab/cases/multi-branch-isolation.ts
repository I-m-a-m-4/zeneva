import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Product, Receipt } from '../../../src/types';
import {
  BRANCH_LIMITS,
  branchCacheKeys,
  branchLimit,
  buildClonedBranchProductPayloads,
  canCreateAdditionalBranch,
  canManageBranches,
  chunkBranchClonePayloads,
  computeBranchStats,
  getLockedBranchId,
  hasMultiBranchAccess,
  recordBelongsToBranch,
  resolveActiveBranchId,
} from '../../../src/lib/branches';
import { applyQueuedProductActions } from '../../../src/lib/product-write-guards';
import { businessId, seed } from '../seed-catalog';
import { projectRoot } from '../session';
import type { LabContext } from '../sqlite-harness';

/**
 * Multi-Branch Creation, Isolation, Staff Locking & Offline Queue Guard.
 *
 * Stress-tests the full multi-branch lifecycle so branch creation, switching,
 * catalog cloning, staff scoping, and offline sales cannot regress:
 *   1. Plan entitlement caps & expired-subscription blocking (`effectivePlan`).
 *   2. Authoritative staff branch locking against poisoned `localStorage`.
 *   3. Per-user scoped cache keys (zero cross-tenant / impersonation bleed).
 *   4. Unfiltered per-branch KPI computation (never zeroes sibling branches).
 *   5. 0-stock catalog cloning into a new branch (preserves Retail/Wholesale/UoM
 *      and remaps variant `parentId` cleanly without double-counting stock).
 *   6. SQLite offline queue branch segregation across Primary, Branch A, and Branch B.
 *   7. Source-code regression guards on `settings/branches/page.tsx`,
 *      `branch-context.tsx`, `branch-switcher.tsx`, and `firestore.rules`.
 */
export async function run(context: LabContext) {
  const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const pastDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);

  // ── 1. Plan Entitlements & Expired Subscription Enforcement ──
  assert.equal(BRANCH_LIMITS.starter, 1);
  assert.equal(BRANCH_LIMITS.pro, 1);
  assert.equal(BRANCH_LIMITS.growth, 3);
  assert.equal(BRANCH_LIMITS.business, Infinity);

  const activeTrialStarter = { id: businessId, plan: 'starter', createdAt: new Date() };
  const expiredStarter = { id: businessId, plan: 'starter', createdAt: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000) };
  const legacyStarter = { id: businessId, plan: 'starter' };
  const activePro = { id: businessId, plan: 'pro', trialExpiresAt: futureDate };
  const expiredPro = { id: businessId, plan: 'pro', trialExpiresAt: pastDate };
  const activeGrowth = { id: businessId, plan: 'growth', trialExpiresAt: futureDate };
  const expiredGrowth = { id: businessId, plan: 'growth', trialExpiresAt: pastDate };
  const activeBiz = { id: businessId, plan: 'business', trialExpiresAt: futureDate };
  const expiredBiz = { id: businessId, plan: 'business', trialExpiresAt: pastDate };
  const lifetimePro = { id: businessId, plan: 'pro', accessLevel: 'lifetime', trialExpiresAt: pastDate };
  const blockedBiz = { id: businessId, plan: 'business', status: 'blocked', trialExpiresAt: futureDate };

  // Active Pro trial & paid Pro are single-location (multi-branch starts on Growth: 3 branches)
  assert.equal(hasMultiBranchAccess(activeTrialStarter), false, 'Active Pro trial stays single-branch (Growth unlocks multi-branch)');
  assert.equal(branchLimit(activeTrialStarter), 1, 'Active Pro trial gets Pro 1-branch limit');
  assert.equal(canCreateAdditionalBranch(activeTrialStarter, 1), false);

  // Expired or undated Starter stays single-branch and read-only
  assert.equal(hasMultiBranchAccess(expiredStarter), false, 'Expired Starter trial must not unlock multi-branch');
  assert.equal(canCreateAdditionalBranch(expiredStarter, 1), false);
  assert.equal(hasMultiBranchAccess(legacyStarter), false, 'Undated Starter must not unlock multi-branch');
  assert.equal(canCreateAdditionalBranch(legacyStarter, 1), false);

  assert.equal(hasMultiBranchAccess(activePro), false, 'Pro is single-location; Growth unlocks up to 3 branches');
  assert.equal(branchLimit(activePro), 1);
  assert.equal(canCreateAdditionalBranch(activePro, 1), false);
  assert.equal(hasMultiBranchAccess(expiredPro), false, 'Expired Pro must not unlock multi-branch');
  assert.equal(canCreateAdditionalBranch(expiredPro, 1), false);

  assert.equal(hasMultiBranchAccess(activeGrowth), true, 'Active Growth unlocks multi-branch');
  assert.equal(branchLimit(activeGrowth), 3);
  assert.equal(canCreateAdditionalBranch(activeGrowth, 1), true);
  assert.equal(canCreateAdditionalBranch(activeGrowth, 2), true);
  assert.equal(canCreateAdditionalBranch(activeGrowth, 3), false, 'Growth must cap at 3 branches');
  assert.equal(hasMultiBranchAccess(expiredGrowth), false, 'Expired Growth must lose multi-branch access');
  assert.equal(canCreateAdditionalBranch(expiredGrowth, 1), false, 'Expired Growth must not create branches');

  assert.equal(hasMultiBranchAccess(activeBiz), true);
  assert.equal(canCreateAdditionalBranch(activeBiz, 25), true, 'Business allows unlimited branches');
  assert.equal(canCreateAdditionalBranch(expiredBiz, 1), false, 'Expired Business must not create branches');
  assert.equal(canCreateAdditionalBranch(blockedBiz, 1), false, 'Blocked business must not create branches');
  assert.equal(canCreateAdditionalBranch(lifetimePro, 25), true, 'Lifetime access resolves to Business unlimited');

  // ── 2. Unified RBAC & Authoritative Staff Branch Locking ──
  const bizMeta = { id: businessId, ownerId: 'uid-owner' };
  const ownerUser = { id: 'uid-owner', role: 'owner', branchId: 'branch-ikeja-001' };
  const adminUser = { id: 'uid-admin', role: 'admin', branchId: 'branch-ikeja-001' };
  const branchCashier = { id: 'uid-cashier', role: 'vendor_operator', branchId: 'branch-vi-002' };
  const branchManager = { id: 'uid-mgr', role: 'manager', branchId: 'branch-ikeja-001' };
  const unassignedCashier = { id: 'uid-free-cashier', role: 'vendor_operator', branchId: 'all' };

  assert.equal(canManageBranches(ownerUser, bizMeta), true);
  assert.equal(canManageBranches(adminUser, bizMeta), true, 'Admin must have consistent branch access');
  assert.equal(canManageBranches(branchCashier, bizMeta), false);
  assert.equal(canManageBranches(branchManager, bizMeta), false);

  assert.equal(getLockedBranchId(ownerUser, bizMeta), null, 'Owner is never branch-locked');
  assert.equal(getLockedBranchId(adminUser, bizMeta), null, 'Admin is never branch-locked');
  assert.equal(getLockedBranchId(branchCashier, bizMeta), 'branch-vi-002', 'Assigned cashier must lock to assigned branch');
  assert.equal(getLockedBranchId(branchManager, bizMeta), 'branch-ikeja-001', 'Assigned manager must lock to assigned branch');
  assert.equal(getLockedBranchId(unassignedCashier, bizMeta), null);

  const tenantBranches = [
    { id: businessId, businessId },
    { id: 'branch-ikeja-001', businessId },
    { id: 'branch-vi-002', businessId },
  ];

  // Even if localStorage was poisoned with 'all' or another branch/tenant ID, locked staff stay on their branch.
  assert.equal(
    resolveActiveBranchId({
      lockedBranchId: 'branch-vi-002',
      storedBranchId: 'all',
      branches: tenantBranches,
      businessId,
    }),
    'branch-vi-002',
  );
  assert.equal(
    resolveActiveBranchId({
      lockedBranchId: 'branch-vi-002',
      storedBranchId: 'branch-ikeja-001',
      branches: tenantBranches,
      businessId,
    }),
    'branch-vi-002',
  );

  // Owners/admins reject foreign-tenant branch IDs from localStorage instead of rendering an empty store.
  assert.equal(
    resolveActiveBranchId({
      lockedBranchId: null,
      storedBranchId: 'foreign-tenant-branch-999',
      branches: tenantBranches,
      businessId,
    }),
    'all',
  );
  assert.equal(
    resolveActiveBranchId({
      lockedBranchId: null,
      storedBranchId: 'branch-ikeja-001',
      branches: tenantBranches,
      businessId,
    }),
    'branch-ikeja-001',
  );

  // ── 3. Per-User Scoped Cache Key Isolation ──
  const keysA = branchCacheKeys('user-a');
  const keysB = branchCacheKeys('user-b');
  for (const field of Object.keys(keysA) as Array<keyof typeof keysA>) {
    assert.notEqual(keysA[field], keysB[field], `Cache key ${field} must be distinct per user`);
    assert.ok(keysA[field].endsWith('_user-a'), `Cache key ${field} must include user scope`);
  }

  // ── 4. Unfiltered Per-Branch Stats Computation ──
  const nowMs = Date.UTC(2026, 11, 4, 18, 0, 0);
  const sampleProducts: Product[] = [
    { id: 'p-legacy', businessId, name: 'Legacy Primary Item', sku: 'L1', price: 1000, stock: 20, lowStockThreshold: 5, category: 'Analgesic' },
    { id: 'p-primary', businessId, branchId: businessId, name: 'Primary Low Stock', sku: 'P1', price: 500, stock: 2, lowStockThreshold: 5, category: 'Analgesic' },
    { id: 'p-service', businessId, branchId: businessId, name: 'Consultation', sku: 'S1', price: 2000, stock: 0, categoryType: 'service', category: 'Service' },
    { id: 'p-ikeja-1', businessId, branchId: 'branch-ikeja-001', name: 'Ikeja Pack', sku: 'I1', price: 3000, wholesalePrice: 2500, costPrice: 2000, stock: 40, lowStockThreshold: 10, category: 'Antibiotics' },
    { id: 'p-vi-1', businessId, branchId: 'branch-vi-002', name: 'VI Syrup', sku: 'V1', price: 1500, stock: 1, lowStockThreshold: 5, category: 'Supplement' },
  ];
  const sampleReceipts: Receipt[] = [
    { id: 'r-legacy', businessId, receiptNumber: 'R1', total: 12000, subtotal: 12000, tax: 0, discount: 0, items: [], paymentMethod: 'Cash', createdAt: new Date(nowMs) },
    { id: 'r-ikeja', businessId, branchId: 'branch-ikeja-001', receiptNumber: 'R2', total: 45000, subtotal: 45000, tax: 0, discount: 0, items: [], paymentMethod: 'Card', createdAt: new Date(nowMs) },
    { id: 'r-vi', businessId, branchId: 'branch-vi-002', receiptNumber: 'R3', total: 8000, subtotal: 8000, tax: 0, discount: 0, items: [], paymentMethod: 'Bank Transfer', createdAt: new Date(nowMs) },
  ];
  const sampleUsers = [
    { branchId: undefined, lastSeen: new Date(nowMs - 2 * 60 * 1000) },
    { branchId: 'branch-ikeja-001', lastSeen: new Date(nowMs - 5 * 60 * 1000) },
    { branchId: 'branch-ikeja-001', lastSeen: new Date(nowMs - 60 * 60 * 1000) }, // idle
    { branchId: 'branch-vi-002', lastSeen: null },
  ];

  const primaryStats = computeBranchStats(businessId, true, { users: sampleUsers, products: sampleProducts, receipts: sampleReceipts, nowMs });
  assert.equal(primaryStats.productsCount, 3);
  assert.equal(primaryStats.lowStockCount, 1, 'Service with 0 stock must not count as low stock');
  assert.equal(primaryStats.salesCount, 1);
  assert.equal(primaryStats.salesVolume, 12000);
  assert.equal(primaryStats.usersCount, 1);
  assert.equal(primaryStats.activeUsersCount, 1);

  const ikejaStats = computeBranchStats('branch-ikeja-001', false, { users: sampleUsers, products: sampleProducts, receipts: sampleReceipts, nowMs });
  assert.equal(ikejaStats.productsCount, 1);
  assert.equal(ikejaStats.lowStockCount, 0);
  assert.equal(ikejaStats.salesCount, 1);
  assert.equal(ikejaStats.salesVolume, 45000);
  assert.equal(ikejaStats.usersCount, 2);
  assert.equal(ikejaStats.activeUsersCount, 1);

  assert.equal(recordBelongsToBranch(undefined, businessId, true), true);
  assert.equal(recordBelongsToBranch(undefined, 'branch-ikeja-001', false), false);

  // ── 5. 0-Stock Catalog Cloning into New Branch (UoM + Wholesale + Variants) ──
  const sourceCatalog: Product[] = [
    {
      id: 'orig-parent',
      businessId,
      branchId: businessId,
      name: 'Amoxicillin 500mg',
      sku: 'AMX-500',
      category: 'Antibiotics',
      type: 'variant',
      price: 300,
      wholesalePrice: 240,
      costPrice: 190,
      stock: 500,
      baseUnit: 'Card',
      lowStockThreshold: 50,
      uomConversions: [
        { unitName: 'Pack', multiplier: 10, price: 2800, wholesalePrice: 2300 },
        { unitName: 'Carton', multiplier: 100, price: 26000, wholesalePrice: 22000 },
      ],
    },
    {
      id: 'orig-child',
      businessId,
      branchId: businessId,
      parentId: 'orig-parent',
      name: 'Amoxicillin 500mg - Red/Yellow',
      variantValue: 'Red/Yellow',
      sku: 'AMX-500-RY',
      category: 'Antibiotics',
      type: 'single',
      price: 320,
      wholesalePrice: 250,
      costPrice: 200,
      stock: 120,
      baseUnit: 'Card',
    },
  ];
  let seq = 0;
  const cloned = buildClonedBranchProductPayloads(sourceCatalog, 'branch-abuja-003', businessId, () => `clone-${++seq}`);
  assert.equal(cloned.length, 2);
  assert.equal(cloned[0].id, 'clone-1');
  assert.equal(cloned[0].branchId, 'branch-abuja-003');
  assert.equal(cloned[0].stock, 0, 'Cloned catalog items must always start at 0 stock');
  assert.equal(cloned[0].price, 300);
  assert.equal(cloned[0].wholesalePrice, 240);
  assert.equal(cloned[0].costPrice, 190);
  assert.equal(cloned[0].uomConversions.length, 2);
  assert.equal(cloned[0].uomConversions[1].unitName, 'Carton');
  // Ensure UoM array was deep-copied, not shared by reference
  cloned[0].uomConversions[0].price = 99999;
  assert.equal(sourceCatalog[0].uomConversions![0].price, 2800);
  // Variant child parentId must point to cloned parent, never primary parent
  assert.equal(cloned[1].id, 'clone-2');
  assert.equal(cloned[1].parentId, 'clone-1', 'Variant parentId must remap to new branch parent');
  assert.equal(cloned[1].stock, 0);

  // Batched chunking for large catalogs (e.g., 1,075 pharmacy SKUs -> 3 batches of 400/400/275)
  const bigCloneList = Array.from({ length: 1075 }, (_, i) => ({ id: `big-${i}`, branchId: 'branch-abuja-003', stock: 0 }));
  const cloneChunks = chunkBranchClonePayloads(bigCloneList, 400);
  assert.deepEqual(cloneChunks.map((c) => c.length), [400, 400, 275]);

  // Optimistic overlay must apply bulk-add-products cleanly and deduplicate repeated IDs
  const overlaid = applyQueuedProductActions(
    [{ id: 'existing-1', name: 'Existing', stock: 10 }],
    [
      {
        type: 'bulk-add-products',
        payload: {
          businessId,
          branchId: 'branch-abuja-003',
          products: [
            { id: 'existing-1', name: 'Duplicate Ignored', stock: 0 },
            ...cloned,
          ],
        },
      },
    ],
  );
  assert.equal(overlaid.length, 3, 'bulk-add-products overlay must add only new IDs');
  assert.equal(overlaid.find((p) => p.id === 'existing-1')?.stock, 10, 'Existing product must not be clobbered');
  assert.equal(overlaid.find((p) => p.id === 'clone-1')?.stock, 0);

  // ── 6. SQLite Offline Queue Branch Segregation ──
  const store = await context.openStore('branch-isolation');
  await seed(store, 20);

  const branchA = 'branch-ikeja-001';
  const branchB = 'branch-vi-002';

  const saleBranchA = {
    id: 'action-branch-a-1',
    type: 'complete-sale' as const,
    description: 'Sale performed at Branch A',
    timestamp: Date.now(),
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-branch-a-1',
        businessId,
        branchId: branchA,
        receiptNumber: 'REC-A-001',
        total: 150,
        subtotal: 150,
        items: [{ productId: 'sku-0', quantity: 2, price: 75, name: 'Item at A' }],
      },
      productUpdates: [{ id: 'sku-0', quantitySold: 2, newStock: 18, branchId: branchA }],
      customerUpdate: null,
    },
  };

  const saleBranchB = {
    id: 'action-branch-b-1',
    type: 'complete-sale' as const,
    description: 'Sale performed at Branch B',
    timestamp: Date.now() + 1,
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-branch-b-1',
        businessId,
        branchId: branchB,
        receiptNumber: 'REC-B-001',
        total: 80,
        subtotal: 80,
        items: [{ productId: 'sku-1', quantity: 1, price: 80, name: 'Item at B' }],
      },
      productUpdates: [{ id: 'sku-1', quantitySold: 1, newStock: 19, branchId: branchB }],
      customerUpdate: null,
    },
  };

  await store.api.saveActionToOfflineQueue(saleBranchA, businessId);
  await store.api.saveActionToOfflineQueue(saleBranchB, businessId);

  const allQueue = await store.api.getOfflineQueue(businessId);
  assert.equal(allQueue.length, 2);

  const actionA = allQueue.find((a: any) => a.id === 'action-branch-a-1');
  const actionB = allQueue.find((a: any) => a.id === 'action-branch-b-1');

  assert.equal(actionA.payload.receiptData.branchId, branchA, 'Branch A receipt must preserve its branchId');
  assert.equal(actionB.payload.receiptData.branchId, branchB, 'Branch B receipt must preserve its branchId');
  assert.notEqual(actionA.payload.receiptData.branchId, actionB.payload.receiptData.branchId);

  await store.api.removeActionFromOfflineQueue(actionA.id);
  const remaining = await store.api.getOfflineQueue(businessId);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'action-branch-b-1', 'Branch B action must remain intact when Branch A action is removed');

  // ── 7. Permanent Source-Code Regression Guards ──
  const branchesPageSrc = readFileSync(join(projectRoot, 'src/app/(app)/settings/branches/page.tsx'), 'utf8');
  assert.ok(!branchesPageSrc.includes("router.push('/')"), 'Create branch must never redirect to public landing "/"');
  assert.ok(branchesPageSrc.includes("router.push('/dashboard')"), 'Create branch must redirect to "/dashboard"');
  assert.ok(branchesPageSrc.includes('addBranchOptimistic('), 'Create branch must hydrate BranchProvider state synchronously');
  assert.ok(branchesPageSrc.includes('removeBranchOptimistic('), 'Delete branch must update BranchProvider state cleanly');
  assert.ok(branchesPageSrc.includes('allProductsUnfiltered') && branchesPageSrc.includes('allReceiptsUnfiltered'), 'Branch stats must read unfiltered tenant collections');
  assert.ok(branchesPageSrc.includes('canCreateAdditionalBranch('), 'Branch creation must enforce effectivePlan limits');
  assert.ok(branchesPageSrc.includes("type: 'bulk-add-products'"), 'Catalog cloning must batch via bulk-add-products');
  assert.ok(branchesPageSrc.includes('chunkBranchClonePayloads('), 'Catalog cloning must chunk batches under Firestore 500-op cap');
  // Hooks-order regression guard: first early return must come AFTER the last useState/useEffect/useMemo call
  const firstEarlyReturnIdx = branchesPageSrc.indexOf('if (!mounted) return null;');
  const lastHookIdx = Math.max(
    branchesPageSrc.lastIndexOf('useState('),
    branchesPageSrc.lastIndexOf('useState<'),
    branchesPageSrc.lastIndexOf('useEffect('),
    branchesPageSrc.lastIndexOf('useMemo('),
  );
  assert.ok(firstEarlyReturnIdx > lastHookIdx && firstEarlyReturnIdx > 0, 'All hooks in BranchesSettingsPage must run before any early return');

  const branchContextSrc = readFileSync(join(projectRoot, 'src/context/branch-context.tsx'), 'utf8');
  assert.ok(branchContextSrc.includes('branchCacheKeys('), 'BranchProvider must scope all cache keys per user');
  assert.ok(branchContextSrc.includes('getLockedBranchId('), 'BranchProvider must lock assigned staff to their branch');
  assert.ok(branchContextSrc.includes('resolveActiveBranchId('), 'BranchProvider must validate activeBranchId against tenant branches');
  assert.ok(!branchContextSrc.includes("localStorage.getItem('zeneva_cached_branches')"), 'Dead global zeneva_cached_branches key must not reappear');
  assert.ok(!branchContextSrc.includes("localStorage.getItem('zeneva_active_branch')"), 'Unscoped global zeneva_active_branch key must not reappear');

  const switcherSrc = readFileSync(join(projectRoot, 'src/components/layout/branch-switcher.tsx'), 'utf8');
  assert.ok(switcherSrc.includes('canManageBranches('), 'BranchSwitcher must use unified RBAC helper');
  assert.ok(switcherSrc.includes('hasMultiBranchAccess('), 'BranchSwitcher must gate via effectivePlan/hasMultiBranchAccess');

  const rulesSrc = readFileSync(join(projectRoot, 'firestore.rules'), 'utf8');
  const branchRuleStart = rulesSrc.indexOf('match /branches/{branchId}');
  assert.ok(branchRuleStart > 0);
  const branchRuleEnd = rulesSrc.indexOf('\n    }', branchRuleStart);
  const branchRuleBlock = rulesSrc.slice(branchRuleStart, branchRuleEnd > branchRuleStart ? branchRuleEnd + 6 : branchRuleStart + 2000);
  assert.ok(branchRuleBlock.includes('isSubscriptionActive('), 'Firestore branch rules must enforce active subscription');
  assert.ok(branchRuleBlock.includes('branchId != resource.data.businessId'), 'Firestore branch rules must forbid deleting canonical primary branch');

  const posContextSrc = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  assert.ok(posContextSrc.includes("case 'bulk-add-products':"), 'POS queue processor must support batched bulk-add-products');
  assert.ok(posContextSrc.includes('recordBelongsToBranch(p.branchId, activeBranchId'), 'Firestore search & SKU fallbacks must stay branch-scoped');

  const hygieneSrc = readFileSync(join(projectRoot, 'src/lib/storage-hygiene.ts'), 'utf8');
  assert.ok(hygieneSrc.includes("key.startsWith('zeneva_active_branch_')"), 'Storage hygiene must preserve per-user active branch key');
  assert.ok(hygieneSrc.includes("key.startsWith('zeneva_user_branch_id_')"), 'Storage hygiene must preserve locked staff branch key');
}
