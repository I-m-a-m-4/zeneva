import { FieldValue } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';

/**
 * Address-level marketing suppression.
 *
 * The existing opt-out lived on documents in `users`. Cold prospects are not
 * users, so their unsubscribe was recorded on the send log and then ignored:
 * the next batch mailed them again. This collection is the authority for
 * *every* marketing send, regardless of whether the address belongs to an
 * account.
 */

export const SUPPRESSIONS_COLLECTION = 'email_suppressions';

export type SuppressionReason = 'unsubscribe' | 'bounce' | 'complaint' | 'manual';

export function normalizeEmail(email: string | undefined | null): string {
  return String(email || '').trim().toLowerCase();
}

/**
 * Fail closed: if the lookup itself fails, the caller must not send. A send we
 * suppressed by mistake costs one lead; a send we allowed by mistake after
 * someone opted out is the kind of mistake that gets a domain blacklisted.
 */
export async function isEmailSuppressed(email: string): Promise<boolean> {
  const address = normalizeEmail(email);
  if (!address) return true;
  if (!adminFirestore) return true;
  try {
    const snap = await adminFirestore.collection(SUPPRESSIONS_COLLECTION).doc(address).get();
    return snap.exists;
  } catch (error) {
    console.error('[suppression] lookup failed, refusing to send:', (error as Error)?.message);
    return true;
  }
}

export async function suppressEmail(
  email: string,
  options: { reason: SuppressionReason; source?: string; detail?: string },
): Promise<void> {
  const address = normalizeEmail(email);
  if (!address || !adminFirestore) return;

  await adminFirestore
    .collection(SUPPRESSIONS_COLLECTION)
    .doc(address)
    .set(
      {
        email: address,
        reason: options.reason,
        source: options.source || 'unknown',
        detail: options.detail || null,
        createdAt: FieldValue.serverTimestamp(),
        lastSeenAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
}
