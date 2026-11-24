import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';
import { computeLeadScore } from './lead-score';

/**
 * Canonical lead storage for the admin growth engine.
 *
 * There used to be two collections: `admin_leads` for leads saved from the
 * studio and `discovered_leads` for the dispatch queue and enrichment. Nothing
 * wrote the second one, so a saved lead could never be queued and an enrichment
 * update silently landed on a document that did not exist. One collection with
 * a deterministic domain-keyed id removes both failure modes and makes
 * "search this domain again" an upsert instead of a duplicate row.
 */

export const LEADS_COLLECTION = 'leads';

export type LeadStatus =
  | 'discovered'
  | 'saved'
  | 'queued'
  | 'contacted'
  | 'replied'
  | 'demo'
  | 'converted'
  | 'lost'
  | 'invalid';

export const LEAD_STATUSES: LeadStatus[] = [
  'discovered',
  'saved',
  'queued',
  'contacted',
  'replied',
  'demo',
  'converted',
  'lost',
  'invalid',
];

/** Statuses that belong in the CRM tab (everything except raw discovery). */
export const CRM_STATUSES: LeadStatus[] = LEAD_STATUSES.filter((status) => status !== 'discovered');

const TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  discovered: ['saved', 'queued', 'lost', 'invalid'],
  saved: ['queued', 'lost', 'invalid'],
  queued: ['saved', 'contacted', 'lost', 'invalid'],
  contacted: ['replied', 'demo', 'converted', 'lost', 'invalid'],
  replied: ['demo', 'converted', 'lost', 'invalid'],
  demo: ['converted', 'lost'],
  converted: ['lost'],
  lost: ['saved'],
  invalid: ['saved', 'queued'],
};

export function canTransition(from: LeadStatus, to: LeadStatus): boolean {
  if (from === to) return true;
  return (TRANSITIONS[from] || []).includes(to);
}

export interface LeadInput {
  title?: string;
  url?: string;
  domain?: string;
  phone?: string;
  email?: string;
  emailStatus?: string;
  decisionMaker?: string;
  jobTitle?: string;
  linkedinUrl?: string;
  summary?: string;
  highlights?: string[];
  category?: string;
  location?: string;
  persona?: string;
  source?: string;
  score?: number;
  relevance?: number;
  /** Exact page the business was discovered on. */
  sourceUrl?: string;
  /** Contact page that produced the email or phone, when one did. */
  contactSourceUrl?: string;
  /** Short, verbatim snippet used as the evidence line in outreach. */
  evidence?: string;
  fitScore?: number;
  fitBand?: string;
  fitReasons?: string[];
}

export interface LeadRecord extends LeadInput {
  id: string;
  status: LeadStatus;
  outreachCount?: number;
  lastContactedAt?: any;
  lastOutreachSubject?: string;
  lastTrackId?: string;
  notes?: string;
  discoveredAt?: any;
  savedAt?: any;
  queuedAt?: any;
  contactedAt?: any;
  repliedAt?: any;
  demoAt?: any;
  convertedAt?: any;
  lostAt?: any;
  invalidAt?: any;
  emailValidationReason?: string;
  /** Next step in the outbound sequence; 0 means the first touch has not sent. */
  sequenceStep?: number;
  /** Epoch ms of the next scheduled touch, or null when the sequence is done. */
  nextTouchAt?: number | null;
  sequenceCompletedAt?: any;
  sequenceStoppedReason?: string;
  replySubject?: string;
  replyMessageId?: string;
  replyDetectedAt?: any;
  updatedAt?: any;
  createdAt?: any;
}

function db() {
  if (!adminFirestore) throw new Error('Database unavailable.');
  return adminFirestore;
}

export function normalizeDomain(input: string | undefined | null): string {
  if (!input) return '';
  const raw = String(input).trim().toLowerCase();
  if (!raw) return '';
  try {
    const withScheme = /^https?:\/\//.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.replace(/^www\./, '');
  } catch {
    return raw.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0];
  }
}

/**
 * Deterministic document id. Domain-keyed so the same shop found by Tavily
 * today and Exa tomorrow is one row, not two. Leads without a usable domain fall
 * back to a short hash of the URL or title so they are still stable across runs.
 */
export function leadDocId(input: LeadInput): string {
  const domain = normalizeDomain(input.domain || input.url);
  if (domain) return domain;
  const seed = `${input.url || ''}|${input.title || ''}`.trim() || 'unknown-lead';
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return `lead-${hash.toString(36)}`;
}

/**
 * Lead score is defined in `lead-score.ts` so the search engines can rank
 * results without importing the Firestore-backed store.
 */
export { computeLeadScore };

function cleanInput(input: LeadInput) {
  const domain = normalizeDomain(input.domain || input.url);
  const out: Record<string, any> = {
    title: (input.title || domain || 'Untitled lead').slice(0, 300),
    url: input.url || (domain ? `https://${domain}` : ''),
    domain,
    category: input.category || 'General Retail',
    location: input.location || 'Nigeria',
    source: input.source || 'search',
  };
  if (input.phone) out.phone = input.phone;
  if (input.email) out.email = input.email.toLowerCase();
  if (input.emailStatus) out.emailStatus = input.emailStatus;
  if (input.decisionMaker) out.decisionMaker = input.decisionMaker;
  if (input.jobTitle) out.jobTitle = input.jobTitle;
  if (input.linkedinUrl) out.linkedinUrl = input.linkedinUrl;
  if (input.summary) out.summary = input.summary.slice(0, 2000);
  if (input.highlights?.length) out.highlights = input.highlights.slice(0, 10);
  if (input.persona) out.persona = input.persona;
  // Source evidence is what lets the first line of an email cite where the shop
  // was actually found. It used to be discovered and then dropped on the floor
  // because it was not on this allow-list.
  if (input.sourceUrl) out.sourceUrl = String(input.sourceUrl).slice(0, 500);
  if (input.contactSourceUrl) out.contactSourceUrl = String(input.contactSourceUrl).slice(0, 500);
  if (input.evidence) out.evidence = String(input.evidence).slice(0, 500);
  if (typeof input.fitScore === 'number') out.fitScore = Math.max(0, Math.min(100, Math.round(input.fitScore)));
  if (input.fitBand) out.fitBand = String(input.fitBand).slice(0, 1);
  if (input.fitReasons?.length) {
    out.fitReasons = input.fitReasons.slice(0, 8).map((reason) => String(reason).slice(0, 160));
  }
  out.score = typeof input.score === 'number' ? input.score : computeLeadScore(out as LeadInput);
  return out;
}

export async function getLead(id: string): Promise<LeadRecord | null> {
  if (!id) return null;
  const snap = await db().collection(LEADS_COLLECTION).doc(id).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() as any) } as LeadRecord;
}

/**
 * Create or refresh a lead from a discovery result.
 *
 * Existing contact fields are only overwritten by new *evidence*, never by an
 * empty value — a second search that fails to parse a phone number must not
 * erase the one we already had. Status is never touched here: re-running a
 * search for a converted customer must not push them back to `discovered`.
 */
export async function upsertDiscoveredLead(
  input: LeadInput,
): Promise<{ id: string; status: LeadStatus; created: boolean }> {
  const id = leadDocId(input);
  const ref = db().collection(LEADS_COLLECTION).doc(id);
  const snap = await ref.get();
  const data = cleanInput(input);

  if (!snap.exists) {
    await ref.set({
      id,
      ...data,
      status: 'discovered',
      outreachCount: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      discoveredAt: FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp(),
    });
    return { id, status: 'discovered', created: true };
  }

  const existing = snap.data() as any;
  const updates: Record<string, any> = {
    updatedAt: FieldValue.serverTimestamp(),
    lastSeenAt: FieldValue.serverTimestamp(),
  };

  for (const key of [
    'title',
    'url',
    'category',
    'location',
    'source',
    'summary',
    'highlights',
    'phone',
    'decisionMaker',
    'jobTitle',
    'linkedinUrl',
    'score',
    'sourceUrl',
    'contactSourceUrl',
    'evidence',
  ]) {
    const value = (data as any)[key];
    if (value !== undefined && value !== null && value !== '') updates[key] = value;
  }

  // A domain is one row across five personas. Keep the strongest fit it has
  // ever scored rather than letting a later, less relevant persona demote it.
  if (
    typeof data.fitScore === 'number' &&
    (typeof existing.fitScore !== 'number' || data.fitScore >= existing.fitScore)
  ) {
    updates.fitScore = data.fitScore;
    if (data.fitBand) updates.fitBand = data.fitBand;
    if (data.fitReasons) updates.fitReasons = data.fitReasons;
  }

  // A verified address outranks anything a scraper picked up later.
  if (data.email && !(existing.email && existing.emailStatus === 'VERIFIED')) {
    updates.email = data.email;
    if (data.emailStatus) updates.emailStatus = data.emailStatus;
  }

  await ref.update(updates);
  return { id, status: (existing.status as LeadStatus) || 'discovered', created: false };
}

export async function saveLead(input: LeadInput): Promise<{ id: string; status: LeadStatus }> {
  const { id, status } = await upsertDiscoveredLead(input);
  if (status === 'discovered' || status === 'invalid' || status === 'lost') {
    await db().collection(LEADS_COLLECTION).doc(id).update({
      status: 'saved',
      savedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { id, status: 'saved' };
  }
  return { id, status };
}

export async function listLeads(options: { includeDiscovered?: boolean; limit?: number } = {}) {
  const limit = Math.min(Math.max(options.limit || 200, 1), 500);
  const snapshot = await db()
    .collection(LEADS_COLLECTION)
    .orderBy('createdAt', 'desc')
    .limit(options.includeDiscovered ? limit : limit * 3)
    .get();

  const rows = snapshot.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));
  return (options.includeDiscovered ? rows : rows.filter((row: any) => row.status !== 'discovered')).slice(
    0,
    limit,
  );
}

/** Leads sitting in the operator's holding pen, newest save first. */
export async function listSavedLeads(limit = 200): Promise<LeadRecord[]> {
  const snapshot = await db()
    .collection(LEADS_COLLECTION)
    .where('status', '==', 'saved')
    .limit(Math.min(Math.max(limit, 1), 300))
    .get();

  return snapshot.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .sort((a: any, b: any) => toMillis(b.savedAt) - toMillis(a.savedAt)) as LeadRecord[];
}

export async function listDispatchable(limit = 50): Promise<LeadRecord[]> {
  const snapshot = await db()
    .collection(LEADS_COLLECTION)
    .where('status', '==', 'queued')
    .limit(Math.min(Math.max(limit, 1), 200))
    .get();

  return snapshot.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .filter((lead: any) => typeof lead.email === 'string' && lead.email.includes('@'))
    .sort((a: any, b: any) => toMillis(a.queuedAt) - toMillis(b.queuedAt)) as LeadRecord[];
}

export async function findLeadsByEmail(email: string, limit = 5): Promise<LeadRecord[]> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return [];
  const snapshot = await db()
    .collection(LEADS_COLLECTION)
    .where('email', '==', normalized)
    .limit(limit)
    .get();
  return snapshot.docs.map((doc: any) => ({ id: doc.id, ...doc.data() })) as LeadRecord[];
}

const STATUS_TIMESTAMP_FIELD: Partial<Record<LeadStatus, string>> = {
  saved: 'savedAt',
  queued: 'queuedAt',
  contacted: 'contactedAt',
  replied: 'repliedAt',
  demo: 'demoAt',
  converted: 'convertedAt',
  lost: 'lostAt',
  invalid: 'invalidAt',
};

export async function updateLeadStatus(
  id: string,
  next: LeadStatus,
  extra: Record<string, any> = {},
): Promise<{ id: string; status: LeadStatus }> {
  if (!LEAD_STATUSES.includes(next)) throw new Error(`Unknown lead status: ${next}`);
  const lead = await getLead(id);
  if (!lead) throw new Error('Lead not found.');
  const current = (lead.status || 'discovered') as LeadStatus;
  if (!canTransition(current, next)) {
    throw new Error(`A lead cannot move from ${current} to ${next}.`);
  }

  const updates: Record<string, any> = {
    status: next,
    updatedAt: FieldValue.serverTimestamp(),
    ...extra,
  };
  const stamp = STATUS_TIMESTAMP_FIELD[next];
  if (stamp) updates[stamp] = FieldValue.serverTimestamp();

  await db().collection(LEADS_COLLECTION).doc(id).update(updates);
  return { id, status: next };
}

export async function updateLeadNotes(id: string, notes: unknown): Promise<void> {
  await db().collection(LEADS_COLLECTION).doc(id).update({
    notes: typeof notes === 'string' ? notes.slice(0, 4000) : null,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

export async function markContacted(
  id: string,
  data: { subject: string; trackId: string },
): Promise<void> {
  await db().collection(LEADS_COLLECTION).doc(id).update({
    status: 'contacted',
    contactedAt: FieldValue.serverTimestamp(),
    lastContactedAt: FieldValue.serverTimestamp(),
    lastOutreachSubject: data.subject,
    lastTrackId: data.trackId,
    outreachCount: FieldValue.increment(1),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

export async function markInvalid(id: string, reason: string): Promise<void> {
  await db().collection(LEADS_COLLECTION).doc(id).update({
    status: 'invalid',
    emailValidationReason: reason,
    verifiedAt: FieldValue.serverTimestamp(),
    invalidAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Record a successful touch and schedule the next one.
 *
 * A transaction rather than a blind update because a reply can land between the
 * send and this write. If the lead is already closed, the sequence fields must
 * not be resurrected.
 */
export async function recordOutreach(
  id: string,
  data: { subject: string; trackId: string; step: number; nextTouchAt: number | null },
): Promise<boolean> {
  const ref = db().collection(LEADS_COLLECTION).doc(id);
  return db().runTransaction(async (tx: Transaction) => {
    const snap: any = await tx.get(ref);
    if (!snap.exists) return false;
    const status = snap.data()?.status as LeadStatus;
    if (['replied', 'demo', 'converted', 'lost', 'invalid'].includes(status)) return false;

    const update: Record<string, any> = {
      status: 'contacted',
      contactedAt: FieldValue.serverTimestamp(),
      lastContactedAt: FieldValue.serverTimestamp(),
      lastOutreachSubject: data.subject,
      lastTrackId: data.trackId,
      outreachCount: FieldValue.increment(1),
      sequenceStep: data.step + 1,
      nextTouchAt: data.nextTouchAt,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (data.nextTouchAt === null) {
      update.sequenceCompletedAt = FieldValue.serverTimestamp();
      update.sequenceStoppedReason = 'completed';
    } else {
      update.sequenceCompletedAt = null;
      update.sequenceStoppedReason = null;
    }

    tx.update(ref, update);
    return true;
  });
}

/** Contacted leads whose scheduled follow-up is due. */
export async function listDueFollowUps(now = Date.now(), limit = 100): Promise<LeadRecord[]> {
  const snapshot = await db()
    .collection(LEADS_COLLECTION)
    .where('status', '==', 'contacted')
    .limit(500)
    .get();

  return snapshot.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .filter((lead: any) => typeof lead.nextTouchAt === 'number' && lead.nextTouchAt <= now)
    .sort((a: any, b: any) => Number(a.nextTouchAt) - Number(b.nextTouchAt))
    .slice(0, Math.max(1, Math.min(limit, 200))) as LeadRecord[];
}

/** Contacted leads that can still receive a reply. */
export async function listReplyCandidates(limit = 500): Promise<LeadRecord[]> {
  const snapshot = await db()
    .collection(LEADS_COLLECTION)
    .where('status', '==', 'contacted')
    .limit(Math.max(1, Math.min(limit, 500)))
    .get();

  return snapshot.docs.map((doc: any) => ({ id: doc.id, ...doc.data() })) as LeadRecord[];
}

/**
 * Mark a contacted lead as replied and stop its sequence.
 *
 * Only metadata is stored. The reply body stays in the mailbox: copying a
 * prospect's message into our database adds no operational value and turns the
 * CRM into a second, unprotected copy of someone else's correspondence.
 */
export async function markReplied(
  id: string,
  data: { subject?: string; messageId?: string },
): Promise<boolean> {
  const lead = await getLead(id);
  if (!lead) return false;
  if (lead.status === 'replied') return true;
  if (lead.status !== 'contacted') return false;

  await updateLeadStatus(id, 'replied', {
    nextTouchAt: null,
    sequenceCompletedAt: FieldValue.serverTimestamp(),
    sequenceStoppedReason: 'reply',
    replySubject: data.subject ? String(data.subject).slice(0, 200) : null,
    replyMessageId: data.messageId || null,
    replyDetectedAt: FieldValue.serverTimestamp(),
  });

  return true;
}

/** Cancel future touches without changing the lead's pipeline status. */
export async function stopSequence(id: string, reason: string): Promise<void> {
  await db().collection(LEADS_COLLECTION).doc(id).update({
    nextTouchAt: null,
    sequenceStoppedReason: String(reason).slice(0, 80),
    sequenceCompletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

export function toMillis(value: any): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value?.toDate === 'function') return value.toDate().getTime();
  if (typeof value?._seconds === 'number') return value._seconds * 1000;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}
