/**
 * Pure predicates used across admin dashboards so Total Users, Total Businesses,
 * and drill-down modals always agree and never count incomplete/phantom stub documents.
 */

export interface AdminUserLike {
  id?: string;
  email?: string | null;
  name?: string | null;
  phone?: string | null;
  role?: string | null;
  status?: string | null;
  businessId?: string | null;
}

export interface AdminBusinessLike {
  id?: string;
  name?: string | null;
  ownerId?: string | null;
  status?: string | null;
  plan?: string | null;
}

/**
 * True when a `users/{id}` document represents a genuine registered account rather
 * than an abandoned empty stub or a stray phone-only enrichment fragment.
 */
export function isRegisteredUserAccount(u: AdminUserLike | null | undefined): boolean {
  if (!u) return false;
  const email = typeof u.email === 'string' ? u.email.trim() : '';
  if (email.length > 0) return true;
  const name = typeof u.name === 'string' ? u.name.trim() : '';
  if (name.length > 0) return true;
  const phone = typeof u.phone === 'string' ? u.phone.trim() : '';
  if (phone.length > 0) {
    const hasAccountLink = Boolean(
      (typeof u.businessId === 'string' && u.businessId.trim()) ||
      (typeof u.role === 'string' && u.role.trim()) ||
      (typeof u.status === 'string' && u.status.trim()),
    );
    return hasAccountLink;
  }
  return false;
}

/**
 * True when a `businessInstances/{id}` document represents an active registered
 * business (not deleted, and carrying at least an ownerId, name, plan, or status).
 */
export function isActiveRegisteredBusiness(b: AdminBusinessLike | null | undefined): boolean {
  if (!b) return false;
  if (b.status === 'deleted') return false;
  return Boolean(
    (typeof b.ownerId === 'string' && b.ownerId.trim()) ||
    (typeof b.name === 'string' && b.name.trim()) ||
    (typeof b.plan === 'string' && b.plan.trim()) ||
    (typeof b.status === 'string' && b.status.trim()),
  );
}
