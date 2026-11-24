import { adminFirestore } from '@/firebase/admin';
import type { Transaction } from 'firebase-admin/firestore';
import { discoverLeads } from './lead-discovery';
import { isDirectoryDomain } from './lead-discovery-config';
import { isEmailSuppressed } from './suppression';
import { listSavedLeads, updateLeadStatus, type LeadStatus } from './leads-store';
import {
  DEFAULT_CONFIG,
  GTM_CONFIG_COLLECTION,
  GTM_CONFIG_DOC,
  ensureGtmSeeded,
  getGtmConfig,
  listGtmPersonas,
  logGtmRun,
  updateGtmConfig,
  type GtmConfig,
  type GtmPersona,
} from './gtm-config';

/**
 * The autonomous discovery half of the GTM loop.
 *
 * The daily cron used to only drain a queue that a human had filled by hand.
 * This cycle is what makes the loop actually run: it picks an ICP, discovers
 * shops, scores them against the ICP, and queues only the ones that clear the
 * fit floor with a reachable address.
 *
 * It stops short of sending. Cold email is irreversible and reputation-bearing,
 * so the cycle's job is to produce a qualified queue; the dispatch step (which
 * shares the daily cap and suppression checks) is a separate, auditable action.
 *
 * The whole run is budgeted: the cron request also has to sync replies and
 * dispatch, so discovery gets a bounded slice and rotates the persona cursor
 * across days rather than trying to cover every ICP in one request.
 */

const DISCOVERY_BUDGET_MS = 35_000;
const LOCK_MS = 5 * 60 * 1000;

export interface GtmCycleResult {
  ok: boolean;
  ran: boolean;
  reason?: string;
  config: GtmConfig;
  personas: string[];
  discovered: number;
  qualified: number;
  queued: number;
  skippedLowFit: number;
  suppressed: number;
  errors: string[];
  durationMs: number;
  runId?: string;
}

function db() {
  if (!adminFirestore) throw new Error('Database unavailable.');
  return adminFirestore;
}

async function acquireLock(): Promise<boolean> {
  const ref = db().collection(GTM_CONFIG_COLLECTION).doc(GTM_CONFIG_DOC);
  return db().runTransaction(async (tx: Transaction) => {
    const snap: any = await tx.get(ref);
    const runningSince = snap.data()?.cycleRunningSince;
    if (typeof runningSince === 'number' && Date.now() - runningSince < LOCK_MS) {
      return false;
    }
    tx.set(ref, { cycleRunningSince: Date.now() }, { merge: true });
    return true;
  });
}

async function releaseLock(): Promise<void> {
  await db()
    .collection(GTM_CONFIG_COLLECTION)
    .doc(GTM_CONFIG_DOC)
    .set({ cycleRunningSince: null }, { merge: true });
}

function rotatePersonas(
  personas: GtmPersona[],
  cursor: number,
  count: number,
): { selected: GtmPersona[]; nextCursor: number } {
  if (personas.length === 0) return { selected: [], nextCursor: 0 };
  const start = ((cursor % personas.length) + personas.length) % personas.length;
  const take = Math.min(count, personas.length);
  const selected: GtmPersona[] = [];
  for (let offset = 0; offset < take; offset++) {
    selected.push(personas[(start + offset) % personas.length]);
  }
  return { selected, nextCursor: (start + take) % personas.length };
}

export interface QueueSavedResult {
  ok: boolean;
  scanned: number;
  queued: number;
  skipped: { id: string; email?: string; reason: string }[];
}

/**
 * Move saved prospects into the dispatch queue.
 *
 * `saved` is the operator's holding pen: a prospect sits there until someone
 * decides it is worth an email. This is that decision, applied to every saved
 * lead at once, behind the same gates the autonomous cycle uses — a real
 * address, a fit score above the floor, and suppression. Anything that fails a
 * gate is reported by reason rather than being quietly queued or dropped.
 *
 * Deliberately not part of the cron: flipping autopilot on must not start
 * emailing prospects a human saved weeks ago for research.
 */
export async function queueSavedLeads(options: { limit?: number } = {}): Promise<QueueSavedResult> {
  const config = await getGtmConfig();
  const saved = await listSavedLeads(options.limit ?? 200);
  const skipped: QueueSavedResult['skipped'] = [];
  let queued = 0;

  for (const lead of saved) {
    const email = String(lead.email || '').trim().toLowerCase();
    if (!email.includes('@')) {
      skipped.push({ id: lead.id, reason: 'no_email' });
      continue;
    }
    if (lead.domain && isDirectoryDomain(lead.domain)) {
      skipped.push({ id: lead.id, email, reason: 'directory_site' });
      continue;
    }
    // A manually saved lead without a score is already a human decision. Only a
    // scored lead sitting below the floor is held back.
    if (typeof lead.fitScore === 'number' && lead.fitScore < config.minFitScore) {
      skipped.push({ id: lead.id, email, reason: 'below_fit_floor' });
      continue;
    }
    if (await isEmailSuppressed(email).catch(() => true)) {
      skipped.push({ id: lead.id, email, reason: 'suppressed' });
      continue;
    }
    try {
      await updateLeadStatus(lead.id, 'queued' as LeadStatus);
      queued += 1;
    } catch (error: any) {
      skipped.push({
        id: lead.id,
        email,
        reason: String(error?.message || 'transition_failed').slice(0, 120),
      });
    }
  }

  return { ok: true, scanned: saved.length, queued, skipped };
}

function profileFor(persona: GtmPersona) {
  return {
    id: persona.id,
    category: persona.category,
    location: persona.location,
    keywords: persona.keywords,
    exclusions: persona.exclusions,
  };
}

function queueable(status: string | undefined): boolean {
  return status === 'discovered' || status === 'saved';
}

export async function runGtmCycle(
  trigger: 'cron' | 'manual',
  options: { force?: boolean } = {},
): Promise<GtmCycleResult> {
  const startedAt = Date.now();
  const errors: string[] = [];

  if (!adminFirestore) {
    return {
      ok: false,
      ran: false,
      reason: 'Database unavailable.',
      config: { ...DEFAULT_CONFIG, sequence: { ...DEFAULT_CONFIG.sequence } },
      personas: [],
      discovered: 0,
      qualified: 0,
      queued: 0,
      skippedLowFit: 0,
      suppressed: 0,
      errors,
      durationMs: 0,
    };
  }

  await ensureGtmSeeded();
  const config = await getGtmConfig();

  if (trigger === 'cron' && !config.autopilot && !options.force) {
    const durationMs = Date.now() - startedAt;
    await logGtmRun({
      trigger,
      status: 'skipped',
      personas: [],
      discovered: 0,
      queued: 0,
      errors,
      reason: 'Autopilot is off.',
      durationMs,
      startedAt,
    }).catch(() => {});
    return {
      ok: true,
      ran: false,
      reason: 'Autopilot is off. Enable it in the GTM Engine panel, or run the cycle manually.',
      config,
      personas: [],
      discovered: 0,
      qualified: 0,
      queued: 0,
      skippedLowFit: 0,
      suppressed: 0,
      errors,
      durationMs,
    };
  }

  const allPersonas = await listGtmPersonas();
  const enabled = allPersonas.filter((persona) => persona.enabled && persona.query.trim());
  if (enabled.length === 0) {
    const durationMs = Date.now() - startedAt;
    await logGtmRun({
      trigger,
      status: 'skipped',
      personas: [],
      discovered: 0,
      queued: 0,
      errors,
      reason: 'No enabled personas with a query.',
      durationMs,
      startedAt,
    }).catch(() => {});
    return {
      ok: true,
      ran: false,
      reason: 'No enabled personas with a query.',
      config,
      personas: [],
      discovered: 0,
      qualified: 0,
      queued: 0,
      skippedLowFit: 0,
      suppressed: 0,
      errors,
      durationMs,
    };
  }

  let locked = false;
  try {
    locked = await acquireLock();
  } catch (error: any) {
    errors.push(error?.message || 'Could not acquire the cycle lock.');
    locked = false;
  }

  if (!locked) {
    const durationMs = Date.now() - startedAt;
    await logGtmRun({
      trigger,
      status: 'skipped',
      personas: [],
      discovered: 0,
      queued: 0,
      errors,
      reason: 'Another GTM cycle is already running.',
      durationMs,
      startedAt,
    }).catch(() => {});
    return {
      ok: true,
      ran: false,
      reason: 'Another GTM cycle is already running.',
      config,
      personas: [],
      discovered: 0,
      qualified: 0,
      queued: 0,
      skippedLowFit: 0,
      suppressed: 0,
      errors,
      durationMs,
    };
  }

  const { selected, nextCursor } = rotatePersonas(
    enabled,
    config.personaCursor,
    config.maxPersonasPerRun,
  );

  let discovered = 0;
  let qualified = 0;
  let queued = 0;
  let skippedLowFit = 0;
  let suppressed = 0;

  try {
    for (const persona of selected) {
      if (Date.now() - startedAt > DISCOVERY_BUDGET_MS) {
        errors.push(`Time budget reached before "${persona.name}".`);
        break;
      }

      try {
        const result = await discoverLeads({
          query: persona.query,
          category: persona.category,
          location: persona.location,
          numResults: Math.min(persona.numResults || config.perPersonaLimit, config.perPersonaLimit),
          persona: persona.id,
          personaProfile: profileFor(persona),
          provider: 'hybrid',
          autoWaterfall: true,
          // A daily cycle must search, not replay yesterday's cache.
          refresh: true,
          persist: true,
          // Kept short so the whole cron request stays inside its 60s ceiling
          // after reply sync and dispatch have also run.
          maxContactLookups: 6,
          contactTimeoutMs: 4000,
        });

        if (!result.ok) {
          errors.push(`${persona.id}: ${result.error || 'discovery failed'}`);
          continue;
        }

        discovered += result.leads.length;

        for (const lead of result.leads) {
          const fit = Number(lead.fitScore ?? 0);
          if (!lead.crmId || !queueable(lead.crmStatus)) continue;
          if (!lead.email || !lead.email.includes('@')) continue;
          if (lead.domain && isDirectoryDomain(lead.domain)) continue;
          if (fit < config.minFitScore) {
            skippedLowFit += 1;
            continue;
          }

          qualified += 1;

          if (await isEmailSuppressed(lead.email).catch(() => true)) {
            suppressed += 1;
            continue;
          }

          try {
            await updateLeadStatus(lead.crmId, 'queued' as LeadStatus);
            queued += 1;
          } catch (error: any) {
            errors.push(
              `${lead.domain || lead.crmId}: ${(error?.message || 'queue failed').slice(0, 120)}`,
            );
          }
        }
      } catch (error: any) {
        errors.push(`${persona.id}: ${(error?.message || 'cycle step failed').slice(0, 160)}`);
      }
    }

    await updateGtmConfig({ personaCursor: nextCursor }).catch(() => {});
  } finally {
    await releaseLock().catch(() => {});
  }

  const durationMs = Date.now() - startedAt;
  let runId: string | undefined;
  try {
    runId = await logGtmRun({
      trigger,
      status: 'completed',
      personas: selected.map((persona) => persona.id),
      discovered,
      queued,
      errors,
      reason: errors.length ? 'Completed with errors.' : undefined,
      durationMs,
      startedAt,
    });
  } catch {
    // A missing run log must not discard the work the cycle already did.
  }

  return {
    ok: true,
    ran: true,
    config,
    personas: selected.map((persona) => persona.id),
    discovered,
    qualified,
    queued,
    skippedLowFit,
    suppressed,
    errors: errors.slice(0, 5),
    durationMs,
    runId,
  };
}
