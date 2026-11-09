import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';
import { sendEmail, MarketingOptOutError } from './resend';
import { validateEmailWithZeroBounce } from './zerobounce';
import { generateRetailOutreachHtml } from './retail-outreach-email';
import { plainTextToHtml, sanitizeSubject } from './outreach-copy';
import { isEmailSuppressed, normalizeEmail } from './suppression';
import {
  findLeadsByEmail,
  getLead,
  listDispatchable,
  markContacted,
  markInvalid,
  toMillis,
  updateLeadStatus,
  upsertDiscoveredLead,
  type LeadRecord,
} from './leads-store';

/**
 * One dispatch path for both manual sends and the scheduled batch.
 *
 * The route handlers used to duplicate this logic, which is how the single-send
 * branch ended up without the daily cap while the batch branch used a different
 * collection. Everything now goes through here, so a rule added to one cannot
 * be missing from the other.
 */

const COUNTERS_COLLECTION = 'lead_dispatch_counters';
const DAY_MS = 24 * 60 * 60 * 1000;

export const DAILY_CAP = Math.max(
  1,
  Number.parseInt(process.env.OUTREACH_DAILY_CAP || '20', 10) || 20,
);
export const DOMAIN_COOLDOWN_DAYS = 30;

/** Cold outreach must not share a sending domain with receipts and password resets. */
export const OUTREACH_FROM =
  process.env.OUTREACH_FROM_EMAIL || 'Zeneva Growth <growth@outreach.zeneva.space>';

function db() {
  if (!adminFirestore) throw new Error('Database unavailable.');
  return adminFirestore;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getSentToday(): Promise<number> {
  try {
    const snap = await db().collection(COUNTERS_COLLECTION).doc(todayKey()).get();
    const count = (snap.data() as any)?.count;
    return typeof count === 'number' ? count : 0;
  } catch {
    return 0;
  }
}

/**
 * Claim one slot from today's allowance. A transaction, not a read-then-write,
 * because two clicks (or a cron run overlapping a manual batch) must not both
 * see the same last slot.
 */
async function reserveSlot(): Promise<boolean> {
  const ref = db().collection(COUNTERS_COLLECTION).doc(todayKey());
  return db().runTransaction(async (tx: Transaction) => {
    const snap: any = await tx.get(ref);
    const count = typeof snap.data()?.count === 'number' ? snap.data().count : 0;
    if (count >= DAILY_CAP) return false;
    tx.set(
      ref,
      { count: count + 1, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    return true;
  });
}

async function releaseSlot(): Promise<void> {
  try {
    const ref = db().collection(COUNTERS_COLLECTION).doc(todayKey());
    await db().runTransaction(async (tx: Transaction) => {
      const snap: any = await tx.get(ref);
      const count = typeof snap.data()?.count === 'number' ? snap.data().count : 0;
      tx.set(ref, { count: Math.max(0, count - 1) }, { merge: true });
    });
  } catch {
    // A stuck counter costs one send tomorrow; not worth failing the request.
  }
}

export interface DispatchParams {
  leadId?: string;
  email: string;
  businessName?: string;
  category?: string;
  recipientName?: string;
  location?: string;
  customSubject?: string;
  customBody?: string;
  /** Bypass the 30-day per-domain cooldown. Never bypasses suppression or the cap. */
  force?: boolean;
}

export interface DispatchResult {
  ok: boolean;
  code?:
    | 'validation'
    | 'suppressed'
    | 'recently_contacted'
    | 'inactive_lead'
    | 'undeliverable'
    | 'daily_cap'
    | 'send_failed';
  status?: number;
  error?: string;
  trackId?: string;
  skipped?: boolean;
}

async function resolveLead(params: DispatchParams): Promise<LeadRecord | null> {
  if (params.leadId) {
    const byId = await getLead(params.leadId);
    if (byId) return byId;
  }
  const byEmail = await findLeadsByEmail(params.email);
  return byEmail[0] || null;
}

export async function dispatchSingle(params: DispatchParams): Promise<DispatchResult> {
  const email = normalizeEmail(params.email);
  if (!email.includes('@')) {
    return { ok: false, code: 'validation', status: 400, error: 'A valid recipient email address is required.' };
  }

  const lead = await resolveLead(params);

  if (await isEmailSuppressed(email)) {
    if (lead && !['lost', 'invalid', 'converted'].includes(lead.status)) {
      await updateLeadStatus(lead.id, 'lost', { lostReason: 'unsubscribed' }).catch(() => {});
    }
    return {
      ok: false,
      code: 'suppressed',
      status: 409,
      skipped: true,
      error: 'This address has opted out of marketing email.',
    };
  }

  // A converted, lost or invalid lead is a closed record. Sending anyway would
  // let markContacted drag it back to `contacted` and erase the outcome.
  if (lead && ['converted', 'lost', 'invalid'].includes(lead.status)) {
    return {
      ok: false,
      code: 'inactive_lead',
      status: 409,
      skipped: true,
      error: `This lead is marked ${lead.status}. Reopen it from the CRM before emailing.`,
    };
  }

  if (lead && !params.force) {
    const last = toMillis(lead.lastContactedAt);
    if (last) {
      const elapsedDays = Math.floor((Date.now() - last) / DAY_MS);
      if (elapsedDays < DOMAIN_COOLDOWN_DAYS) {
        return {
          ok: false,
          code: 'recently_contacted',
          status: 409,
          skipped: true,
          error: `Already contacted ${elapsedDays} day(s) ago. Wait ${DOMAIN_COOLDOWN_DAYS} days between emails to the same business.`,
        };
      }
    }
  }

  const verification = await validateEmailWithZeroBounce(email);
  if (!verification.canSend) {
    if (lead) await markInvalid(lead.id, verification.reason || verification.status).catch(() => {});
    return {
      ok: false,
      code: 'undeliverable',
      status: 422,
      error: `Email deliverability blocked: ${verification.reason || verification.status}`,
    };
  }

  if (!(await reserveSlot())) {
    return {
      ok: false,
      code: 'daily_cap',
      status: 429,
      skipped: true,
      error: `Daily outreach cap of ${DAILY_CAP} reached. Remaining sends resume tomorrow.`,
    };
  }

  const businessName = params.businessName || lead?.title || 'Retail Partner';
  const category = params.category || lead?.category || 'General Retail';
  const generated = generateRetailOutreachHtml({
    businessName,
    category,
    recipientEmail: email,
    recipientName: params.recipientName || lead?.decisionMaker,
    location: params.location || lead?.location,
  });

  const subject = sanitizeSubject(params.customSubject || generated.subject);
  const htmlBody = params.customBody ? plainTextToHtml(params.customBody) : generated.html;
  const textBody = params.customBody || generated.text;

  try {
    const trackId = await sendEmail({
      to: email,
      name: params.recipientName || lead?.decisionMaker || businessName,
      subject,
      body: htmlBody,
      text: textBody,
      type: 'marketing',
      from: OUTREACH_FROM,
      wrap: false,
      segment: `cold-lead-${category.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
      behaviorContext: {
        leadId: lead?.id || params.leadId || 'untracked',
        businessName,
        category,
        source: 'lead-studio',
      },
    });

    let leadId = lead?.id;
    if (!leadId) {
      // `params.leadId` is a Firestore document id here, not a domain, so using
      // it as one created a lead keyed by a random string. Derive the domain
      // from the address instead, and skip generic mailbox providers.
      const emailDomain = email.split('@')[1] || '';
      const isFreeMail =
        /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|aol|proton|protonmail|yandex|gmx|mail)\./i.test(
          emailDomain,
        );
      const created = await upsertDiscoveredLead({
        domain: isFreeMail ? undefined : emailDomain,
        title: businessName,
        email,
        category,
        location: params.location,
      });
      leadId = created.id;
    }
    await markContacted(leadId, { subject, trackId });

    return { ok: true, trackId };
  } catch (error) {
    await releaseSlot();
    if (error instanceof MarketingOptOutError) {
      return { ok: false, code: 'suppressed', status: 409, skipped: true, error: error.message };
    }
    return {
      ok: false,
      code: 'send_failed',
      status: 502,
      error: (error as Error)?.message || 'Failed to dispatch outreach email.',
    };
  }
}

export interface BatchParams {
  limit?: number;
  trigger?: string;
}

export async function dispatchBatch({ limit, trigger = 'manual' }: BatchParams = {}) {
  const sentToday = await getSentToday();
  const remaining = Math.max(0, DAILY_CAP - sentToday);
  const requested = Math.min(
    Math.max(Number.parseInt(String(limit ?? 5), 10) || 5, 1),
    DAILY_CAP,
  );
  const maxThisRun = Math.min(requested, remaining);

  if (maxThisRun === 0) {
    return {
      ok: true,
      sentCount: 0,
      totalAttempted: 0,
      results: [] as any[],
      dailyCap: DAILY_CAP,
      sentToday,
      remaining: 0,
      trigger,
      message: `Daily outreach cap of ${DAILY_CAP} reached. Sending resumes tomorrow.`,
    };
  }

  const queue = await listDispatchable(Math.min(maxThisRun * 4, 100));
  if (queue.length === 0) {
    return {
      ok: true,
      sentCount: 0,
      totalAttempted: 0,
      results: [] as any[],
      dailyCap: DAILY_CAP,
      sentToday,
      remaining,
      trigger,
      message: 'No leads are in the queued state with an email address.',
    };
  }

  const results: {
    leadId: string;
    email: string;
    success: boolean;
    skipped?: boolean;
    error?: string;
  }[] = [];
  let sent = 0;

  for (const lead of queue) {
    if (sent >= maxThisRun) break;

    const result = await dispatchSingle({
      leadId: lead.id,
      email: String(lead.email),
      businessName: lead.title,
      category: lead.category,
      recipientName: lead.decisionMaker,
      location: lead.location,
    });

    results.push({
      leadId: lead.id,
      email: String(lead.email),
      success: result.ok,
      skipped: result.skipped,
      error: result.error,
    });

    if (result.ok) sent += 1;
    if (result.code === 'daily_cap') break;
  }

  const after = await getSentToday();

  return {
    ok: true,
    sentCount: sent,
    totalAttempted: results.length,
    skippedCount: results.filter((r) => r.skipped).length,
    results,
    dailyCap: DAILY_CAP,
    sentToday: after,
    remaining: Math.max(0, DAILY_CAP - after),
    trigger,
    message:
      sent === 0
        ? 'Nothing was sent. See per-lead reasons below.'
        : `Sent ${sent} of ${maxThisRun} allowed this run.`,
  };
}
