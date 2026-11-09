/**
 * One-time migration: `admin_leads` + `discovered_leads` → `leads`.
 *
 * The growth studio used to write saved leads to one collection and point the
 * dispatch queue and enrichment at another. Nothing ever wrote the second one,
 * so saved leads could not be queued and enrichment updates landed on missing
 * documents. This copies both into the domain-keyed `leads` collection.
 *
 * Dry run by default — prints what it would write. Pass `--apply` to commit.
 *
 *   npx tsx scripts/migrate-leads.ts
 *   npx tsx scripts/migrate-leads.ts --apply
 *
 * Safe to re-run: ids are deterministic (the normalised domain) and documents
 * are merged, with status only ever moving forward.
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { computeLeadScore } from '../src/lib/server/lead-score';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

let privateKey = process.env.FIREBASE_PRIVATE_KEY;
if (privateKey && privateKey.includes('\\n')) {
  privateKey = privateKey.replace(/\\n/g, '\n');
}

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }),
  });
}

const db = getFirestore();
const APPLY = process.argv.includes('--apply');

const TARGET = 'leads';

type Status =
  | 'discovered'
  | 'saved'
  | 'queued'
  | 'contacted'
  | 'replied'
  | 'demo'
  | 'converted'
  | 'lost'
  | 'invalid';

/** Legacy statuses from the studio dropdown and the old dispatch route. */
const STATUS_MAP: Record<string, Status> = {
  new: 'saved',
  discovered: 'discovered',
  saved: 'saved',
  queued: 'queued',
  contacted: 'contacted',
  replied: 'replied',
  demo: 'demo',
  demo_scheduled: 'demo',
  converted: 'converted',
  lost: 'lost',
  not_interested: 'lost',
  invalid: 'invalid',
  invalid_email: 'invalid',
};

/** Further along this ladder wins when the two collections disagree. */
const RANK: Record<Status, number> = {
  discovered: 0,
  invalid: 1,
  saved: 1,
  lost: 2,
  queued: 3,
  contacted: 4,
  replied: 5,
  demo: 6,
  converted: 7,
};

function normaliseDomain(input: string | undefined | null): string {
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

function docIdFor(data: any): string {
  const domain = normaliseDomain(data?.domain || data?.url);
  if (domain) return domain;
  const seed = `${data?.url || ''}|${data?.title || ''}`.trim() || 'unknown-lead';
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return `lead-${hash.toString(36)}`;
}

function toStatus(value: unknown): Status {
  return STATUS_MAP[String(value || '').trim().toLowerCase()] || 'saved';
}

async function readCollection(name: string): Promise<any[]> {
  try {
    const snapshot = await db.collection(name).get();
    console.log(`${name}: ${snapshot.size} document(s)`);
    return snapshot.docs.map((doc) => ({ _legacyId: doc.id, _legacyCollection: name, ...doc.data() }));
  } catch (error: any) {
    console.warn(`${name}: read failed (${error?.message || error}) — skipping`);
    return [];
  }
}

function mergeInto(map: Map<string, any>, row: any) {
  const id = docIdFor(row);
  const existing = map.get(id);
  if (!existing) {
    map.set(id, { ...row, _id: id });
    return;
  }

  const merged = { ...existing };
  for (const [key, value] of Object.entries(row)) {
    if (value === undefined || value === null || value === '') continue;
    if (key.startsWith('_legacy')) continue;
    if (!merged[key]) merged[key] = value;
  }

  // Timestamps: keep the earliest createdAt and the latest updatedAt.
  const created = [existing.createdAt, row.createdAt].filter(Boolean);
  if (created.length) merged.createdAt = created[0];

  const nextStatus = toStatus(row.status);
  const currentStatus = toStatus(existing.status);
  if (RANK[nextStatus] > RANK[currentStatus]) {
    merged.status = nextStatus;
    merged._statusSource = row._legacyCollection;
  }

  // Contact details prefer the row that actually has them, verified first.
  if (!existing.email && row.email) merged.email = row.email;
  if (row.emailStatus === 'VERIFIED') merged.emailStatus = 'VERIFIED';
  if (!existing.phone && row.phone) merged.phone = row.phone;
  if (!existing.decisionMaker && row.decisionMaker) merged.decisionMaker = row.decisionMaker;
  if (!existing.notes && row.notes) merged.notes = row.notes;
  if (!existing.lastContactedAt && row.lastContactedAt) merged.lastContactedAt = row.lastContactedAt;
  if (!existing.lastTrackId && row.lastTrackId) merged.lastTrackId = row.lastTrackId;
  if (!existing.lastOutreachSubject && row.lastOutreachSubject) {
    merged.lastOutreachSubject = row.lastOutreachSubject;
  }
  const counts = [Number(existing.outreachCount) || 0, Number(row.outreachCount) || 0];
  merged.outreachCount = Math.max(...counts);

  map.set(id, merged);
}

async function migrate() {
  console.log(`--- Lead migration → ${TARGET} (${APPLY ? 'APPLY' : 'dry run'}) ---`);

  const map = new Map<string, any>();
  for (const row of await readCollection('admin_leads')) mergeInto(map, row);
  for (const row of await readCollection('discovered_leads')) mergeInto(map, row);

  console.log(`Merged into ${map.size} unique lead(s).`);

  let written = 0;
  let skipped = 0;

  for (const [id, row] of Array.from(map.entries())) {
    const status = toStatus(row.status);
    const domain = normaliseDomain(row.domain || row.url);

    const payload: Record<string, any> = {
      id,
      title: String(row.title || row.businessName || domain || 'Untitled lead').slice(0, 300),
      url: row.url || (domain ? `https://${domain}` : ''),
      domain,
      status,
      category: row.category || 'General Retail',
      location: row.location || 'Nigeria',
      source: row.source || 'migration',
      outreachCount: Number(row.outreachCount) || 0,
      migratedFrom: row._legacyCollection || null,
      migratedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (row.email) {
      payload.email = String(row.email).toLowerCase();
      const emailStatus = row.emailStatus || row.emailValidationStatus;
      if (emailStatus) payload.emailStatus = emailStatus;
    }
    for (const key of [
      'phone',
      'decisionMaker',
      'jobTitle',
      'linkedinUrl',
      'summary',
      'highlights',
      'persona',
      'notes',
      'lastContactedAt',
      'lastTrackId',
      'lastOutreachSubject',
      'lastSeenAt',
      'discoveredAt',
      'savedAt',
      'queuedAt',
      'contactedAt',
      'repliedAt',
      'demoAt',
      'convertedAt',
      'lostAt',
      'invalidAt',
      'emailValidationReason',
    ]) {
      if (row[key] !== undefined && row[key] !== null && row[key] !== '') payload[key] = row[key];
    }

    // The CRM lists by createdAt, and Firestore's orderBy silently drops
    // documents that lack the field. Always carry the legacy timestamp across.
    payload.createdAt = row.createdAt || FieldValue.serverTimestamp();
    payload.score =
      typeof row.score === 'number'
        ? row.score
        : computeLeadScore({
            email: payload.email,
            emailStatus: payload.emailStatus,
            phone: payload.phone,
            decisionMaker: payload.decisionMaker,
            domain,
            highlights: payload.highlights,
          });

    // Never downgrade a lead that a previous run (or the live app) already
    // moved further along.
    const ref = db.collection(TARGET).doc(id);
    const existing = await ref.get();
    if (existing.exists) {
      const current = toStatus(existing.data()?.status);
      if (RANK[current] > RANK[status]) {
        console.log(`  skip ${id}: already ${current}, migration says ${status}`);
        skipped++;
        continue;
      }
    }

    console.log(`  ${APPLY ? 'write' : 'would write'} ${id} ← ${row._legacyCollection} (${status})`);
    if (APPLY) {
      await ref.set(payload, { merge: true });
    }
    written++;
  }

  console.log(
    `--- Done: ${APPLY ? `wrote ${written}` : `would write ${written}`}, skipped ${skipped}. ---`,
  );
  if (!APPLY) console.log('Re-run with --apply to commit these changes.');
}

migrate()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Migration failed:', error);
    process.exit(1);
  });
