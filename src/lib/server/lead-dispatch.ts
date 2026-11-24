import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';
import { sendEmail, MarketingOptOutError } from './resend';
import { isGmailConfigured } from './gmail';
import { validateEmailWithZeroBounce } from './zerobounce';
import { generateRetailOutreachHtml, renderAuthoredOutreachHtml } from './retail-outreach-email';
import { draftOutreachEmail } from './outreach-writer';
import { plainTextToHtml, sanitizeSubject } from './outreach-copy';
import { isEmailSuppressed, normalizeEmail } from './suppression';
import {
  findLeadsByEmail,
  getLead,
  listDispatchable,
  listDueFollowUps,
  markInvalid,
  recordOutreach,
  stopSequence,
  toMillis,
  updateLeadStatus,
  upsertDiscoveredLead,
  type LeadRecord,
} from './leads-store';
import { getGtmConfig } from './gtm-config';
import { nextSequenceTouch, type SequenceConfig } from './gtm-sequence';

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

/** Resend identity for cold outreach. Must not share a domain with receipts and password resets. */
export const OUTREACH_FROM =
  process.env.OUTREACH_FROM_EMAIL || 'Zeneva Growth <growth@outreach.zeneva.space>';

/**
 * Channel that carries cold outreach.
 *
 * Gmail is used whenever its OAuth credentials are present, because prospects
 * are mailed from a dedicated mailbox rather than from the domain that sends
 * receipts and password resets. `OUTREACH_TRANSPORT=resend` forces Resend even
 * when Gmail is configured, and a half-configured Gmail setup falls back instead
 * of failing every send.
 */
export const OUTREACH_TRANSPORT: 'gmail' | 'resend' =
  String(process.env.OUTREACH_TRANSPORT || '').trim().toLowerCase() === 'resend'
    ? 'resend'
    : isGmailConfigured()
      ? 'gmail'
      : 'resend';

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
  /** Zero-based sequence touch. Defaults to the lead's stored next step. */
  step?: number;
  /**
   * A scheduled follow-up. The sequence schedule replaces the 30-day cooldown,
   * but suppression, the daily cap and the closed-lead guard still apply.
   */
  scheduled?: boolean;
  /** Provenance carried into the first-touch email. */
  sourceUrl?: string;
  evidence?: string;
  /** Read once per batch so every send in a run schedules against the same rule. */
  sequence?: SequenceConfig;
  /**
   * Unix ms after which no new AI draft may start. The cron request also has to
   * discover, sync replies and send, so a slow model must not push it past the
   * function limit.
   */
  deadlineAt?: number;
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
  transport?: 'gmail' | 'resend';
  /** Who wrote the message, so the API and UI can show it honestly. */
  writer?: 'groq' | 'gemini' | 'template' | 'custom';
  /** Touch that was sent, and the next one now scheduled (null when done). */
  step?: number;
  nextTouchAt?: number | null;
}

async function resolveLead(params: DispatchParams): Promise<LeadRecord | null> {
  if (params.leadId) {
    const byId = await getLead(params.leadId);
    if (byId) return byId;
  }
  const byEmail = await findLeadsByEmail(params.email);
  return byEmail[0] || null;
}

interface OutreachContext {
  businessName: string;
  category: string;
  recipientName?: string;
  location?: string;
  step: number;
  sourceUrl?: string;
  evidence?: string;
  summary?: string;
}

function outreachContext(params: DispatchParams, lead: LeadRecord | null): OutreachContext {
  return {
    businessName: params.businessName || lead?.title || 'Retail Partner',
    category: params.category || lead?.category || 'General Retail',
    recipientName: params.recipientName || lead?.decisionMaker,
    location: params.location || lead?.location,
    step: Math.max(0, Math.floor(Number(params.step ?? lead?.sequenceStep ?? 0) || 0)),
    sourceUrl: params.sourceUrl || lead?.sourceUrl || lead?.url,
    evidence: params.evidence || lead?.evidence,
    summary: lead?.summary,
  };
}

/**
 * Compose one touch, preferring the configured model and falling back to the
 * deterministic template. An operator-edited body wins over both.
 */
async function composeOutreach(
  params: DispatchParams,
  lead: LeadRecord | null,
): Promise<{
  subject: string;
  html: string;
  text: string;
  /** Readable body without the unsubscribe footer, for operator previews. */
  body: string;
  writer: 'groq' | 'gemini' | 'template' | 'custom';
  step: number;
}> {
  const context = outreachContext(params, lead);

  if (params.customBody) {
    return {
      subject: params.customSubject || '',
      html: plainTextToHtml(params.customBody),
      text: params.customBody,
      body: params.customBody,
      writer: 'custom',
      step: context.step,
    };
  }

  const draft =
    !params.customBody &&
    (!params.deadlineAt || Date.now() < params.deadlineAt)
      ? await draftOutreachEmail(context)
      : null;
  if (draft) {
    const rendered = renderAuthoredOutreachHtml({
      ...context,
      subject: draft.subject,
      headline: draft.headline,
      paragraphs: draft.paragraphs,
      recipientEmail: normalizeEmail(params.email),
    });
    return { ...rendered, body: rendered.bodyText, writer: draft.writer, step: context.step };
  }

  const template = generateRetailOutreachHtml({
    businessName: context.businessName,
    category: context.category,
    recipientEmail: normalizeEmail(params.email),
    recipientName: context.recipientName,
    location: context.location,
    step: context.step,
    sourceUrl: context.sourceUrl,
    evidence: context.evidence,
  });
  return { ...template, body: template.bodyText, writer: 'template', step: context.step };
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

  // A converted, lost or invalid lead is a closed record. A lead that already
  // replied is closed for cold email too: the next message should be a human
  // response, not another scheduled touch.
  if (lead && ['converted', 'lost', 'invalid', 'replied'].includes(lead.status)) {
    return {
      ok: false,
      code: 'inactive_lead',
      status: 409,
      skipped: true,
      error: `This lead is marked ${lead.status}. Reopen it from the CRM before emailing.`,
    };
  }

  if (lead && !params.force && !params.scheduled) {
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

  // A follow-up goes to an address that already passed validation, so spending
  // another verification credit on every touch would be wasteful.
  const verification =
    params.scheduled && lead?.status === 'contacted'
      ? { canSend: true, reason: '', status: 'previously_verified' }
      : await validateEmailWithZeroBounce(email);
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
  const generated = await composeOutreach(params, lead);
  const step = generated.step;

  const subject = sanitizeSubject(params.customSubject || generated.subject || 'Quick question');
  const htmlBody = generated.html;
  const textBody = generated.text;

  try {
    const trackId = await sendEmail({
      to: email,
      name: params.recipientName || lead?.decisionMaker || businessName,
      subject,
      body: htmlBody,
      text: textBody,
      type: 'marketing',
      transport: OUTREACH_TRANSPORT,
      // Gmail ignores this and sends as the authenticated mailbox; only Resend
      // should receive a domain alias it controls.
      from: OUTREACH_TRANSPORT === 'resend' ? OUTREACH_FROM : undefined,
      fromName: 'Zeneva Growth',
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
    // Schedule the next touch. A sequence that cannot be scheduled still counts
    // as successfully sent; the lead simply has no follow-up.
    const sequence =
      params.sequence ??
      (await getGtmConfig()
        .then((config) => config.sequence)
        .catch(() => ({ enabled: false, delaysDays: [] as number[] })));
    const touch = sequence.enabled
      ? nextSequenceTouch(step, sequence.delaysDays)
      : { nextStep: step + 1, nextTouchAt: null, completed: true };
    const recorded = await recordOutreach(leadId, {
      subject,
      trackId,
      step,
      nextTouchAt: touch.nextTouchAt,
    }).catch(() => false);

    return {
      ok: true,
      trackId,
      transport: OUTREACH_TRANSPORT,
      writer: generated.writer,
      step,
      nextTouchAt: recorded ? touch.nextTouchAt : null,
    };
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

export interface PreviewResult {
  ok: true;
  subject: string;
  /** Editable plain text: body and signature, no unsubscribe footer. */
  body: string;
  text: string;
  html: string;
  writer: 'groq' | 'gemini' | 'template' | 'custom';
  step: number;
}

/**
 * Draft a touch without sending it, so the studio can show exactly what the
 * writer would produce before an operator commits it.
 */
export async function previewOutreach(params: DispatchParams): Promise<PreviewResult> {
  const lead = await resolveLead(params);
  const composed = await composeOutreach(params, lead);
  return {
    ok: true,
    subject: sanitizeSubject(params.customSubject || composed.subject || 'Quick question'),
    body: composed.body,
    text: composed.text,
    html: composed.html,
    writer: composed.writer,
    step: composed.step,
  };
}

export interface BatchParams {
  limit?: number;
  trigger?: string;
  /** Stop starting AI drafts after this Unix ms so the request stays under its limit. */
  deadlineAt?: number;
}

export async function dispatchBatch({ limit, trigger = 'manual', deadlineAt }: BatchParams = {}) {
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
      transport: OUTREACH_TRANSPORT,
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
      transport: OUTREACH_TRANSPORT,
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
  const sequence = await getGtmConfig()
    .then((config) => config.sequence)
    .catch(() => ({ enabled: false, delaysDays: [] as number[] }));

  for (const lead of queue) {
    if (sent >= maxThisRun) break;

    const result = await dispatchSingle({
      leadId: lead.id,
      email: String(lead.email),
      businessName: lead.title,
      category: lead.category,
      recipientName: lead.decisionMaker,
      location: lead.location,
      sourceUrl: lead.sourceUrl,
      evidence: lead.evidence,
      step: Number(lead.sequenceStep ?? 0),
      sequence,
      deadlineAt,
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
    transport: OUTREACH_TRANSPORT,
    trigger,
    message:
      sent === 0
        ? 'Nothing was sent. See per-lead reasons below.'
        : `Sent ${sent} of ${maxThisRun} allowed this run.`,
  };
}

/**
 * Send the sequence touches that are due right now.
 *
 * Separate from `dispatchBatch` because the two queues answer different
 * questions. The batch drains leads that have never been emailed; this drains
 * leads that were emailed earlier and whose scheduled follow-up has arrived.
 * Both share the same daily allowance, so a busy first-touch day cannot be
 * doubled by follow-ups.
 */
export async function dispatchFollowUps({ limit, trigger = 'cron', deadlineAt }: BatchParams = {}) {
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
      transport: OUTREACH_TRANSPORT,
      trigger,
      message: `Daily outreach cap of ${DAILY_CAP} reached. Follow-ups resume tomorrow.`,
    };
  }

  const queue = await listDueFollowUps(Date.now(), Math.min(maxThisRun * 4, 100));
  if (queue.length === 0) {
    return {
      ok: true,
      sentCount: 0,
      totalAttempted: 0,
      results: [] as any[],
      dailyCap: DAILY_CAP,
      sentToday,
      remaining,
      transport: OUTREACH_TRANSPORT,
      trigger,
      message: 'No sequence follow-ups are due.',
    };
  }

  const sequence = await getGtmConfig()
    .then((config) => config.sequence)
    .catch(() => ({ enabled: false, delaysDays: [] as number[] }));

  const results: {
    leadId: string;
    email: string;
    success: boolean;
    skipped?: boolean;
    error?: string;
    step?: number;
  }[] = [];
  let sent = 0;

  for (const lead of queue) {
    if (sent >= maxThisRun) break;

    const step = Math.max(1, Number(lead.sequenceStep ?? 1));
    const result = await dispatchSingle({
      leadId: lead.id,
      email: String(lead.email),
      businessName: lead.title,
      category: lead.category,
      recipientName: lead.decisionMaker,
      location: lead.location,
      sourceUrl: lead.sourceUrl,
      evidence: lead.evidence,
      step,
      scheduled: true,
      sequence,
      deadlineAt,
    });

    results.push({
      leadId: lead.id,
      email: String(lead.email),
      success: result.ok,
      skipped: result.skipped,
      error: result.error,
      step,
    });

    if (result.ok) sent += 1;
    if (result.code === 'daily_cap') break;
    if (result.code === 'undeliverable' || result.code === 'inactive_lead') {
      // These two will never succeed on a retry, so stop scheduling this lead.
      await stopSequence(lead.id, result.code).catch(() => {});
    }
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
    transport: OUTREACH_TRANSPORT,
    trigger,
    message:
      sent === 0
        ? 'No follow-up was sent. See per-lead reasons below.'
        : `Sent ${sent} of ${maxThisRun} allowed follow-ups.`,
  };
}
