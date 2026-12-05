import type { UserProfile, UserRole } from '@/types';

export type PermissionId =
  | 'record_sales'
  | 'view_reports'
  | 'manage_inventory'
  | 'view_customers'
  | 'apply_discounts'
  | 'override_prices'
  | 'void_sales'
  | 'view_audit_logs'
  | 'manage_online_orders'
  | 'export_data';

export const ALL_PERMISSION_IDS: readonly PermissionId[] = [
  'record_sales',
  'view_reports',
  'manage_inventory',
  'view_customers',
  'apply_discounts',
  'override_prices',
  'void_sales',
  'view_audit_logs',
  'manage_online_orders',
  'export_data',
] as const;

const SUPER_ADMIN_EMAIL = 'belloimam431@gmail.com';

/**
 * Baseline role defaults mirrored in `firestore.rules` (`rolePermits`).
 * Explicit booleans on `user.permissions[id]` override these defaults for
 * non-owner staff in both directions (granting to a lower role or revoking
 * from a manager).
 */
export const ROLE_DEFAULT_PERMISSIONS: Record<PermissionId, readonly string[]> = {
  record_sales: ['admin', 'owner', 'super-admin', 'manager', 'vendor_operator', 'operator', 'staff'],
  view_reports: ['admin', 'owner', 'super-admin'],
  manage_inventory: ['admin', 'owner', 'super-admin', 'manager'],
  view_customers: ['admin', 'owner', 'super-admin', 'manager', 'vendor_operator', 'operator', 'staff'],
  apply_discounts: ['admin', 'owner', 'super-admin', 'manager'],
  override_prices: ['admin', 'owner', 'super-admin', 'manager'],
  void_sales: ['admin', 'owner', 'super-admin', 'manager'],
  view_audit_logs: ['admin', 'owner', 'super-admin'],
  manage_online_orders: ['admin', 'owner', 'super-admin', 'manager'],
  export_data: ['admin', 'owner', 'super-admin'],
};

type PermissionSubject = Pick<UserProfile, 'id' | 'role' | 'permissions' | 'email'> | null | undefined;

export function isBusinessOwner(
  profile: PermissionSubject,
  businessOwnerId?: string | null,
): boolean {
  if (!profile) return false;
  if (profile.email === SUPER_ADMIN_EMAIL) return true;
  if ((profile.role as string) === 'owner' || (profile.role as string) === 'super-admin') return true;
  if (businessOwnerId && profile.id === businessOwnerId) return true;
  return false;
}

export function isBusinessAdminOrOwner(
  profile: PermissionSubject,
  businessOwnerId?: string | null,
): boolean {
  if (!profile) return false;
  return profile.role === 'admin' || isBusinessOwner(profile, businessOwnerId);
}

export function getDefaultPermissionForRole(
  permissionId: PermissionId,
  role?: UserRole | string | null,
): boolean {
  if (!role) return false;
  return ROLE_DEFAULT_PERMISSIONS[permissionId].includes(role);
}

export function buildDefaultPermissionsForRole(
  role?: UserRole | string | null,
): Record<PermissionId, boolean> {
  const result = {} as Record<PermissionId, boolean>;
  for (const id of ALL_PERMISSION_IDS) {
    result[id] = getDefaultPermissionForRole(id, role);
  }
  return result;
}

/**
 * Canonical tri-state permission evaluator used across the UI, `addToQueue`,
 * and mirrored in `firestore.rules`:
 * 1. The store owner / super-admin always retains authority (cannot lock themselves out).
 * 2. An explicit boolean on `profile.permissions[permissionId]` wins (both grants & revokes).
 * 3. When unset, falls back to the role baseline (plus optional store-wide fallback,
 *    e.g. `settings.allowPosPriceOverride` for `override_prices`).
 */
export function hasUserPermission(
  profile: PermissionSubject,
  permissionId: PermissionId,
  options?: {
    businessOwnerId?: string | null;
    storeSettingFallback?: boolean;
  },
): boolean {
  if (!profile) return false;
  if (isBusinessOwner(profile, options?.businessOwnerId)) return true;

  const explicit = profile.permissions?.[permissionId];
  if (typeof explicit === 'boolean') {
    return explicit;
  }

  return (
    getDefaultPermissionForRole(permissionId, profile.role) ||
    Boolean(options?.storeSettingFallback)
  );
}

export function countCustomPermissions(profile: PermissionSubject): number {
  if (!profile?.permissions) return 0;
  let count = 0;
  for (const id of ALL_PERMISSION_IDS) {
    const val = profile.permissions[id];
    if (typeof val === 'boolean' && val !== getDefaultPermissionForRole(id, profile.role)) {
      count += 1;
    }
  }
  return count;
}
