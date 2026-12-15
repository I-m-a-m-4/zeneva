'use client';

import { getAuth } from 'firebase/auth';

/**
 * Authenticated fetch wrapper for super-admin API routes (e.g. `/api/admin/seo`).
 * Attaches the signed-in Firebase ID token as `Authorization: Bearer <token>` so
 * admin endpoints can enforce `requireSuperAdmin(req)` without relying on cookies.
 */
export async function adminAuthFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Authorization')) {
    try {
      const auth = getAuth();
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    } catch {
      // Firebase client auth not initialized yet; server guard will fail closed with 401.
    }
  }
  return fetch(input, { ...init, headers });
}
