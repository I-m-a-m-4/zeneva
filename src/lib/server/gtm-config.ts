import { FieldValue } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';
import { DEFAULT_SEQUENCE, type SequenceConfig } from './gtm-sequence';

/**
 * Persisted GTM configuration.
 *
 * Nothing the autonomous cycle depends on lives in the admin page or in a
 * component constant. Personas, the fit floor, the per-run budget and the
 * sequence cadence are documents, so a long-running job keeps working while the
 * studio is closed and an operator can change the rules without a deployment.
 */

export const GTM_CONFIG_COLLECTION = 'gtm_config';
export const GTM_CONFIG_DOC = 'current';
export const GTM_PERSONAS_COLLECTION = 'gtm_personas';
export const GTM_RUNS_COLLECTION = 'gtm_runs';
export const LEADS_COLLECTION = 'leads';

export interface GtmPersona {
  id: string;
  name: string;
  category: string;
  location: string;
  query: string;
  keywords: string[];
  exclusions: string[];
  enabled: boolean;
  numResults: number;
  order: number;
}

export interface GtmConfig {
  autopilot: boolean;
  minFitScore: number;
  perPersonaLimit: number;
  maxPersonasPerRun: number;
  personaCursor: number;
  sequence: SequenceConfig;
  updatedAt?: any;
}

export interface GtmRunLog {
  id: string;
  trigger: 'cron' | 'manual';
  status: 'completed' | 'skipped' | 'failed';
  startedAt: any;
  completedAt?: any;
  durationMs?: number;
  personas: string[];
  discovered: number;
  queued: number;
  errors: string[];
  reason?: string;
}

export const DEFAULT_CONFIG: GtmConfig = {
  // Off by default. Discovery is autonomous; sending real cold email is not
  // something a deploy should switch on by itself.
  autopilot: false,
  minFitScore: 55,
  perPersonaLimit: 10,
  maxPersonasPerRun: 1,
  personaCursor: 0,
  sequence: { ...DEFAULT_SEQUENCE },
};

export const DEFAULT_PERSONAS: GtmPersona[] = [
  {
    id: 'top-electronics',
    name: 'Top Merchant Lookalike: Electrical & Electronics',
    category: 'Electrical & Electronics',
    location: 'Lagos & Abuja, Nigeria',
    query:
      'wholesale electrical supplies electronics gadgets lighting and appliance distributors showroom with phone',
    keywords: [
      'electrical',
      'electronics',
      'gadget',
      'appliance',
      'inverter',
      'solar',
      'lighting',
      'wholesale',
      'showroom',
    ],
    exclusions: [],
    enabled: true,
    numResults: 10,
    order: 1,
  },
  {
    id: 'top-cosmetics',
    name: 'Top Merchant Lookalike: Skincare & Cosmetics',
    category: 'Skincare & Cosmetics',
    location: 'Lagos, Nigeria',
    query:
      'premium beauty supply cosmetics skincare shops wholesale beauty distributors with contact details and address',
    keywords: [
      'skincare',
      'cosmetics',
      'beauty',
      'fragrance',
      'wholesale',
      'boutique',
    ],
    exclusions: [],
    enabled: true,
    numResults: 10,
    order: 2,
  },
  {
    id: 'fast-supermarkets',
    name: 'High-Velocity Supermarkets & Minimarts',
    category: 'Supermarkets & Groceries',
    location: 'Nigeria',
    query:
      'supermarket retail branches minimarts grocery stores showroom branches with phone contact and address',
    keywords: [
      'supermarket',
      'minimart',
      'grocery',
      'provisions',
      'branches',
    ],
    exclusions: [],
    enabled: true,
    numResults: 10,
    order: 3,
  },
  {
    id: 'pharmacies',
    name: 'Pharmacies & Healthcare Retailers',
    category: 'Pharmacies & Health',
    location: 'Abuja & Lagos, Nigeria',
    query:
      'pharmacy chemist retail branches healthcare drug stores with phone number and location',
    keywords: ['pharmacy', 'chemist', 'drug', 'healthcare', 'prescription'],
    exclusions: [],
    enabled: true,
    numResults: 10,
    order: 4,
  },
  {
    id: 'churn-revival',
    name: 'Churned Merchant Lookalikes (Low Tech Barrier)',
    category: 'General Retail',
    location: 'Nigeria',
    query:
      'commercial hub retail shops hardware boutique stores with telephone and storefront in Nigeria',
    keywords: ['hardware', 'boutique', 'retail', 'storefront', 'shop'],
    exclusions: [],
    enabled: true,
    numResults: 10,
    order: 5,
  },
];

function db() {
  if (!adminFirestore) throw new Error('Database unavailable.');
  return adminFirestore;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function sanitizeDelays(value: unknown): number[] {
  if (!Array.isArray(value)) return [...DEFAULT_SEQUENCE.delaysDays];
  const days = value
    .map((entry) => clampInt(entry, 1, 30, 0))
    .filter((entry) => entry > 0)
    .slice(0, 4);
  return days.length ? days : [...DEFAULT_SEQUENCE.delaysDays];
}

function sanitizeConfig(input: any, base: GtmConfig = DEFAULT_CONFIG): GtmConfig {
  const sequence = input?.sequence && typeof input.sequence === 'object' ? input.sequence : {};
  return {
    autopilot: typeof input?.autopilot === 'boolean' ? input.autopilot : base.autopilot,
    minFitScore:
      input?.minFitScore === undefined
        ? base.minFitScore
        : clampInt(input.minFitScore, 0, 100, base.minFitScore),
    perPersonaLimit:
      input?.perPersonaLimit === undefined
        ? base.perPersonaLimit
        : clampInt(input.perPersonaLimit, 3, 25, base.perPersonaLimit),
    maxPersonasPerRun:
      input?.maxPersonasPerRun === undefined
        ? base.maxPersonasPerRun
        : clampInt(input.maxPersonasPerRun, 1, 5, base.maxPersonasPerRun),
    personaCursor:
      input?.personaCursor === undefined
        ? base.personaCursor
        : clampInt(input.personaCursor, 0, 1000, base.personaCursor),
    sequence: {
      enabled:
        typeof sequence.enabled === 'boolean' ? sequence.enabled : base.sequence.enabled,
      delaysDays:
        sequence.delaysDays === undefined
          ? [...base.sequence.delaysDays]
          : sanitizeDelays(sequence.delaysDays),
    },
  };
}

let seedPromise: Promise<void> | null = null;

/**
 * Seed defaults once per process. Existing documents are never overwritten, so
 * an operator's edits survive a redeploy.
 */
export async function ensureGtmSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      const configRef = db().collection(GTM_CONFIG_COLLECTION).doc(GTM_CONFIG_DOC);
      const configSnap = await configRef.get();
      if (!configSnap.exists) {
        await configRef.set({
          ...DEFAULT_CONFIG,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      await Promise.all(
        DEFAULT_PERSONAS.map(async (persona) => {
          const ref = db().collection(GTM_PERSONAS_COLLECTION).doc(persona.id);
          const snap = await ref.get();
          if (!snap.exists) {
            await ref.set({
              ...persona,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }),
      );
    })().catch((error) => {
      seedPromise = null;
      throw error;
    });
  }

  return seedPromise;
}

export async function getGtmConfig(): Promise<GtmConfig> {
  const snap = await db().collection(GTM_CONFIG_COLLECTION).doc(GTM_CONFIG_DOC).get();
  if (!snap.exists) return { ...DEFAULT_CONFIG, sequence: { ...DEFAULT_CONFIG.sequence } };
  return sanitizeConfig(snap.data() || {});
}

export async function updateGtmConfig(patch: any): Promise<GtmConfig> {
  const current = await getGtmConfig();
  const next = sanitizeConfig({ ...current, ...patch }, current);

  await db()
    .collection(GTM_CONFIG_COLLECTION)
    .doc(GTM_CONFIG_DOC)
    .set(
      {
        ...next,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

  return next;
}

export async function listGtmPersonas(): Promise<GtmPersona[]> {
  const snapshot = await db().collection(GTM_PERSONAS_COLLECTION).get();
  if (snapshot.empty) return DEFAULT_PERSONAS.map((persona) => ({ ...persona }));
  return snapshot.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .sort((a: any, b: any) => Number(a.order || 0) - Number(b.order || 0)) as GtmPersona[];
}

export async function getGtmPersona(id: string): Promise<GtmPersona | null> {
  if (!id) return null;
  const snap = await db().collection(GTM_PERSONAS_COLLECTION).doc(id).get();
  if (!snap.exists) {
    const fallback = DEFAULT_PERSONAS.find((persona) => persona.id === id);
    return fallback ? { ...fallback } : null;
  }
  return { id: snap.id, ...(snap.data() as any) } as GtmPersona;
}

export async function updateGtmPersona(id: string, patch: any): Promise<GtmPersona> {
  const existing = await getGtmPersona(id);
  if (!existing) throw new Error('Persona not found.');

  const next: GtmPersona = {
    ...existing,
    name: patch.name === undefined ? existing.name : String(patch.name).slice(0, 120),
    category:
      patch.category === undefined ? existing.category : String(patch.category).slice(0, 120),
    location:
      patch.location === undefined ? existing.location : String(patch.location).slice(0, 120),
    query: patch.query === undefined ? existing.query : String(patch.query).slice(0, 400),
    keywords:
      patch.keywords === undefined
        ? existing.keywords
        : (Array.isArray(patch.keywords) ? patch.keywords : [])
            .map((entry: unknown) => String(entry).trim().toLowerCase())
            .filter(Boolean)
            .slice(0, 20),
    exclusions:
      patch.exclusions === undefined
        ? existing.exclusions
        : (Array.isArray(patch.exclusions) ? patch.exclusions : [])
            .map((entry: unknown) => String(entry).trim().toLowerCase())
            .filter(Boolean)
            .slice(0, 20),
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled,
    numResults:
      patch.numResults === undefined
        ? existing.numResults
        : clampInt(patch.numResults, 3, 25, existing.numResults || 10),
  };

  await db()
    .collection(GTM_PERSONAS_COLLECTION)
    .doc(id)
    .set({ ...next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });

  return next;
}

export async function logGtmRun(run: {
  trigger: 'cron' | 'manual';
  status: 'completed' | 'skipped' | 'failed';
  personas: string[];
  discovered: number;
  queued: number;
  errors: string[];
  reason?: string;
  durationMs: number;
  startedAt: number;
}): Promise<string> {
  const ref = db().collection(GTM_RUNS_COLLECTION).doc();
  await ref.set({
    trigger: run.trigger,
    status: run.status,
    personas: run.personas,
    discovered: run.discovered,
    queued: run.queued,
    errors: run.errors.slice(0, 5),
    reason: run.reason || null,
    durationMs: run.durationMs,
    startedAt: new Date(run.startedAt),
    completedAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

export async function listGtmRuns(limit = 20): Promise<GtmRunLog[]> {
  const snapshot = await db()
    .collection(GTM_RUNS_COLLECTION)
    .orderBy('startedAt', 'desc')
    .limit(Math.max(1, Math.min(limit, 50)))
    .get();

  return snapshot.docs.map((doc: any) => ({ id: doc.id, ...doc.data() })) as GtmRunLog[];
}

async function countStatus(status: string): Promise<number> {
  try {
    const snapshot: any = await db()
      .collection(LEADS_COLLECTION)
      .where('status', '==', status)
      .count()
      .get();
    return Number(snapshot?.data?.()?.count || 0);
  } catch {
    return 0;
  }
}

export async function getGtmStats(): Promise<{
  byStatus: Record<string, number>;
  total: number;
  queueSize: number;
  dueFollowUps: number;
  touched: number;
  positiveReplies: number;
  replyRate: number;
}> {
  const statuses = [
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

  const counts = await Promise.all(statuses.map((status) => countStatus(status)));
  const byStatus: Record<string, number> = {};
  statuses.forEach((status, index) => {
    byStatus[status] = counts[index];
  });

  let dueFollowUps = 0;
  try {
    const snapshot = await db()
      .collection(LEADS_COLLECTION)
      .where('status', '==', 'contacted')
      .limit(500)
      .get();
    const now = Date.now();
    dueFollowUps = snapshot.docs.filter((doc: any) => {
      const next = doc.data()?.nextTouchAt;
      return typeof next === 'number' && next <= now;
    }).length;
  } catch {
    dueFollowUps = 0;
  }

  const touched =
    (byStatus.contacted || 0) +
    (byStatus.replied || 0) +
    (byStatus.demo || 0) +
    (byStatus.converted || 0) +
    (byStatus.lost || 0);
  const positiveReplies =
    (byStatus.replied || 0) + (byStatus.demo || 0) + (byStatus.converted || 0);

  return {
    byStatus,
    total: counts.reduce((sum, value) => sum + value, 0),
    queueSize: byStatus.queued || 0,
    dueFollowUps,
    touched,
    positiveReplies,
    replyRate: touched > 0 ? Math.round((positiveReplies / touched) * 1000) / 10 : 0,
  };
}
