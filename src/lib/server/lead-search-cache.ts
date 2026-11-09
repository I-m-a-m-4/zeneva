import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';

/**
 * 24-hour search cache.
 *
 * Discovery calls are billed per request. Re-running the same persona five
 * minutes later returns the same shops and burns the same credits, so the
 * payload is cached by the full request signature. `refresh: true` bypasses it.
 */

export const SEARCH_CACHE_COLLECTION = 'lead_search_cache';
const TTL_MS = 24 * 60 * 60 * 1000;

export function searchCacheKey(input: Record<string, unknown>): string {
  const normalized = JSON.stringify(input, Object.keys(input).sort());
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export async function readSearchCache(key: string): Promise<any | null> {
  if (!adminFirestore) return null;
  try {
    const snap = await adminFirestore.collection(SEARCH_CACHE_COLLECTION).doc(key).get();
    if (!snap.exists) return null;
    const data = snap.data() as any;
    if (!data?.payload) return null;
    if (typeof data.expiresAt !== 'number' || data.expiresAt < Date.now()) return null;
    return data.payload;
  } catch (error) {
    console.warn('[lead-search-cache] read failed:', (error as Error)?.message);
    return null;
  }
}

export async function writeSearchCache(key: string, payload: unknown): Promise<void> {
  if (!adminFirestore) return;
  try {
    await adminFirestore
      .collection(SEARCH_CACHE_COLLECTION)
      .doc(key)
      .set({
        payload,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: Date.now() + TTL_MS,
      });
  } catch (error) {
    console.warn('[lead-search-cache] write failed:', (error as Error)?.message);
  }
}
