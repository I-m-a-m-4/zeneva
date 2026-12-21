import type { Branch, Product, Receipt } from '@/types';
import { featurePlan, isCoreFeatureBlocked, type PlanId } from '@/lib/plan';

/**
 * Maximum number of store locations per plan (including the primary branch).
 * Single source of truth shared by `/settings/branches`, `BranchSwitcher`,
 * and the Stress Test Lab.
 */
export const BRANCH_LIMITS: Record<PlanId, number> = {
  starter: 1,
  pro: 1,
  growth: 3,
  business: Infinity,
};

type BusinessLike = {
  id?: string | null;
  ownerId?: string | null;
  plan?: string | null;
  accessLevel?: string | null;
  status?: string | null;
  trialExpiresAt?: any;
  createdAt?: any;
} | null | undefined;

type UserLike = {
  id?: string | null;
  uid?: string | null;
  role?: string | null;
  branchId?: string | null;
} | null | undefined;

/** Maximum branch count allowed for the business's current feature tier (1 on Pro, 3 on Growth, Unlimited on Business). */
export function branchLimit(business: BusinessLike): number {
  return BRANCH_LIMITS[featurePlan(business)];
}

/**
 * True when the business has an active (non-read-only) Growth or Business plan
 * that unlocks multi-branch management (up to 3 branches on Growth, unlimited on Business).
 */
export function hasMultiBranchAccess(business: BusinessLike): boolean {
  if (!business || isCoreFeatureBlocked(business)) return false;
  const plan = featurePlan(business);
  return plan === 'growth' || plan === 'business';
}

/**
 * True when the business can create another branch right now.
 * Uses `effectivePlan` + `isCoreFeatureBlocked` so lapsed subscriptions
 * cannot bypass branch caps.
 */
export function canCreateAdditionalBranch(
  business: BusinessLike,
  existingBranchCount: number,
): boolean {
  if (!business || isCoreFeatureBlocked(business)) return false;
  const limit = branchLimit(business);
  if (limit <= 1) return false;
  return existingBranchCount < limit;
}

/**
 * Unified RBAC predicate for creating/managing/switching branches.
 * Matches both `BranchSwitcher` and `/settings/branches`.
 */
export function canManageBranches(user: UserLike, business: BusinessLike): boolean {
  if (!user) return false;
  const role = user.role;
  const userId = user.id || user.uid || null;
  return (
    role === 'owner' ||
    role === 'admin' ||
    role === 'super-admin' ||
    Boolean(business?.ownerId && userId && business.ownerId === userId)
  );
}

/**
 * Returns the branch ID a non-admin staff member is locked to, or `null` when
 * the user is allowed to operate across branches.
 */
export function getLockedBranchId(user: UserLike, business: BusinessLike): string | null {
  if (!user || canManageBranches(user, business)) return null;
  const raw = typeof user.branchId === 'string' ? user.branchId.trim() : '';
  if (!raw || raw === 'all' || raw === 'undefined' || raw === 'null') return null;
  return raw;
}

/**
 * Per-user scoped localStorage keys for branch state.
 * Scoping every key by `userId` prevents cross-account/impersonation leakage
 * and eliminates key-name drift between cache writers and offline fallbacks.
 */
export function branchCacheKeys(userId: string) {
  const safeId = String(userId || 'anon').trim() || 'anon';
  return {
    businessId: `zeneva_cached_business_id_${safeId}`,
    businessName: `zeneva_cached_business_name_${safeId}`,
    businessAddress: `zeneva_cached_business_address_${safeId}`,
    branches: `zeneva_cached_branches_${safeId}`,
    activeBranch: `zeneva_active_branch_${safeId}`,
    userBranchId: `zeneva_user_branch_id_${safeId}`,
    userRole: `zeneva_user_role_${safeId}`,
  } as const;
}

/**
 * Resolves the safe active branch ID after branches & user profile load.
 *
 * Invariants:
 * 1. A branch-locked staff member ALWAYS resolves to their assigned `lockedBranchId`,
 *    regardless of what `localStorage` contained.
 * 2. A stored branch ID from another tenant (not in `branches`) is rejected so
 *    it can never masquerade as an empty store.
 * 3. Single-branch stores resolve to their primary branch (`businessId`) or `'all'`.
 */
export function resolveActiveBranchId(params: {
  lockedBranchId: string | null;
  storedBranchId: string | null | undefined;
  branches: Array<{ id: string; businessId?: string }>;
  businessId: string | null | undefined;
}): string {
  const { lockedBranchId, storedBranchId, branches, businessId } = params;

  if (lockedBranchId) {
    return lockedBranchId;
  }

  const candidate = typeof storedBranchId === 'string' ? storedBranchId.trim() : '';
  if (candidate === 'all') {
    return 'all';
  }
  if (candidate && branches.some((b) => b.id === candidate && (!businessId || !b.businessId || b.businessId === businessId))) {
    return candidate;
  }

  if (branches.length === 1 && branches[0]?.id) {
    return branches[0].id;
  }

  return 'all';
}

/**
 * Canonical branch membership predicate used across products, receipts,
 * customers, online orders, and per-branch stats cards.
 */
export function recordBelongsToBranch(
  recordBranchId: string | null | undefined,
  targetBranchId: string,
  isPrimaryOrBusinessId: boolean,
): boolean {
  if (recordBranchId === targetBranchId) return true;
  if (isPrimaryOrBusinessId && (!recordBranchId || recordBranchId === 'all')) return true;
  return false;
}

export interface BranchStatsSnapshot {
  usersCount: number;
  activeUsersCount: number;
  productsCount: number;
  lowStockCount: number;
  salesCount: number;
  salesVolume: number;
}

/**
 * Pure per-branch KPI computation over UNFILTERED tenant collections so
 * switching `activeBranchId` never zeroes out sibling branch cards.
 */
export function computeBranchStats(
  branchId: string,
  isPrimary: boolean,
  data: {
    users: Array<{ branchId?: string | null; lastSeen?: any }>;
    products: Product[];
    receipts: Receipt[];
    nowMs?: number;
  },
): BranchStatsSnapshot {
  const nowMs = data.nowMs ?? Date.now();

  const branchUsers = data.users.filter((u) => recordBelongsToBranch(u.branchId, branchId, isPrimary));
  const activeUsersCount = branchUsers.filter((u) => {
    if (!u.lastSeen) return false;
    const date = typeof u.lastSeen?.toDate === 'function' ? u.lastSeen.toDate() : new Date(u.lastSeen);
    return !Number.isNaN(date.getTime()) && Math.abs(nowMs - date.getTime()) < 15 * 60 * 1000;
  }).length;

  const branchProducts = data.products.filter((p) => recordBelongsToBranch(p.branchId, branchId, isPrimary));
  const lowStockCount = branchProducts.filter(
    (p) => p.categoryType !== 'service' && (Number(p.stock) || 0) <= (Number(p.lowStockThreshold) || 5),
  ).length;

  const branchReceipts = data.receipts.filter((r) => recordBelongsToBranch(r.branchId, branchId, isPrimary));
  const salesVolume = branchReceipts.reduce((sum, r) => sum + (Number(r.total) || 0), 0);

  return {
    usersCount: branchUsers.length,
    activeUsersCount,
    productsCount: branchProducts.length,
    lowStockCount,
    salesCount: branchReceipts.length,
    salesVolume,
  };
}

/**
 * Builds `add-product` payloads to clone a source branch's catalog into a
 * newly created branch at `stock: 0`.
 *
 * - Generates fresh IDs for every product and remaps `parentId` on variant
 *   children so variant relationships remain intact inside the new branch.
 * - Preserves retail `price`, `wholesalePrice`, `costPrice`, `baseUnit`,
 *   `uomConversions`, `category`, `sku`, `lowStockThreshold`, and `imageUrl`.
 * - Always zeroes `stock` to `0` so physical inventory is never double-counted
 *   across locations.
 */
export function buildClonedBranchProductPayloads(
  sourceProducts: Product[],
  targetBranchId: string,
  businessId: string,
  newId: () => string,
): Array<Record<string, any>> {
  const idMap = new Map<string, string>();
  for (const p of sourceProducts) {
    if (p?.id) idMap.set(p.id, newId());
  }

  return sourceProducts
    .filter((p) => p && typeof p.name === 'string' && p.name.trim().length > 0)
    .map((p) => {
      const clonedId = idMap.get(p.id) || newId();
      const remappedParentId = p.parentId ? idMap.get(p.parentId) : undefined;
      return {
        id: clonedId,
        businessId,
        branchId: targetBranchId,
        name: p.name,
        lowercaseName: p.name.toLowerCase(),
        sku: p.sku || '',
        barcode: p.barcode || '',
        category: p.category || 'Uncategorized',
        categoryType: p.categoryType || 'product',
        type: p.type || 'single',
        ...(remappedParentId ? { parentId: remappedParentId } : {}),
        ...(p.variantValue ? { variantValue: p.variantValue } : {}),
        price: Number(p.price) || 0,
        ...(typeof p.wholesalePrice === 'number' && p.wholesalePrice > 0
          ? { wholesalePrice: p.wholesalePrice }
          : {}),
        costPrice: Number(p.costPrice) || 0,
        stock: 0,
        baseUnit: p.baseUnit || 'Piece',
        lowStockThreshold: Number(p.lowStockThreshold) || 0,
        uomConversions: Array.isArray(p.uomConversions)
          ? p.uomConversions.map((u) => ({ ...u }))
          : [],
        components: [],
        isSerializable: Boolean(p.isSerializable),
        serialNumbers: [],
        imageUrl: p.imageUrl || '',
        description: p.description || '',
      };
    });
}

/**
 * Splits cloned product payloads into Firestore-safe `writeBatch` chunks
 * (400 products + 1 `stats/overall` increment <= 500 ops limit).
 */
export function chunkBranchClonePayloads<T>(items: T[], maxPerBatch = 400): T[][] {
  const safeSize = Math.max(1, Math.min(450, Math.floor(maxPerBatch) || 400));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}
