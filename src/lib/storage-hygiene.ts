/**
 * Storage Hygiene Utility
 * 
 * Protects mobile and web browsers against DOMException: QuotaExceededError.
 * Mobile Chrome/Safari restricts localStorage to a strict ~5MB quota per domain.
 * Large collections (products, receipts, audit logs) belong exclusively in IndexedDB (idb)
 * or SQLite, never in localStorage.
 */

/**
 * Drop-in replacement for `localStorage.setItem` that cannot throw.
 *
 * Any write can hit QuotaExceededError once the ~5MB mobile quota is full —
 * even a 12-byte timestamp — and an uncaught throw from a click handler is
 * exactly what lands in the exception tracker. On quota failure, purge the
 * recoverable bloat once and retry; if the store is still full, warn and
 * drop the write. Every current caller's value is re-creatable, so a dropped
 * write degrades a preference, never data (the write-ahead queue keeps its
 * own IndexedDB fallback and is not routed through here).
 */
export function safeSetLocalStorage(key: string, value: string): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err: any) {
    const isQuota =
      err?.name === 'QuotaExceededError' || err?.code === 22 || err?.number === 0x8007000E;
    if (!isQuota) {
      console.warn(`safeSetLocalStorage: blocked write for "${key}":`, err);
      return false;
    }
    purgeBloatedLocalStorage();
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      console.warn(`safeSetLocalStorage: quota still full after purge; dropped write for "${key}"`);
      return false;
    }
  }
}

export function purgeBloatedLocalStorage(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;

  let purgedAny = false;
  try {
    // 1. Explicitly remove heavy POS cache keys that belong strictly in IndexedDB or SQLite
    const heavyKeys = [
      'pos_synced_products',
      'pos_synced_receipts',
      'pos_synced_customers',
      'pos_synced_audit_logs',
      'pos_synced_users',
      'zeneva_image_failures',
      'zeneva_image_failures_v2',
      'failed_logs',
      'pos_offline_stats'
    ];

    for (const key of heavyKeys) {
      if (localStorage.getItem(key) !== null) {
        localStorage.removeItem(key);
        purgedAny = true;
      }
    }

    // 2. Scan all remaining keys. If any single key exceeds 25KB, remove it unless
    // it is a critical auth credential or user preference.
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      // Preserve active auth keys, offline identity/store metadata, and branch lock/selection keys
      if (
        key.startsWith('firebase:authUser:') ||
        key === 'zeneva_auth_session' ||
        key === 'zeneva_active_branch' ||
        key.startsWith('zeneva_active_branch_') ||
        key.startsWith('zeneva_user_branch_id_') ||
        key.startsWith('zeneva_user_role_') ||
        key.startsWith('zeneva_sidebar_role_') ||
        key === 'zeneva_locale' ||
        key === 'pos_cache_owner_business_id' ||
        key === 'pos_queued_actions'
      ) {
        continue;
      }

      const val = localStorage.getItem(key);
      // Offline profile and business metadata can legitimately exceed 25KB once AES-encrypted
      // (e.g. stores with rich categories/settings or long page telemetry histories).
      // Keep them up to 150KB so offline relaunches paint immediately with the right plan & tenant.
      const maxBytes =
        key === 'zeneva_user_profile' || key === 'zeneva_business_instance'
          ? 150000
          : 25000;
      if (val && val.length > maxBytes) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      localStorage.removeItem(key);
      purgedAny = true;
    }

    // 3. Test if localStorage has free quota now
    const testKey = '__quota_test__';
    localStorage.setItem(testKey, '1');
    localStorage.removeItem(testKey);

    return true;
  } catch (err) {
    console.warn('Storage hygiene quota recovery triggered:', err);
    // Emergency recovery: Preserve only auth keys and clear the rest
    try {
      const preserved: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith('firebase:authUser:') ||
            key === 'zeneva_auth_session' ||
            key === 'zeneva_user_profile' ||
            key === 'zeneva_business_instance' ||
            key === 'pos_cache_owner_business_id' ||
            key === 'pos_queued_actions' ||
            key.startsWith('zeneva_active_branch_') ||
            key.startsWith('zeneva_user_branch_id_') ||
            key.startsWith('zeneva_user_role_') ||
            key.startsWith('zeneva_sidebar_role_'))
        ) {
          const val = localStorage.getItem(key);
          if (val) preserved[key] = val;
        }
      }
      localStorage.clear();
      for (const [k, v] of Object.entries(preserved)) {
        try { localStorage.setItem(k, v); } catch {}
      }
      return true;
    } catch {
      return false;
    }
  }
}
