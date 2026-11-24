/**
 * Reconstructs what each product's stock actually should be from the sale and
 * adjustment history, and reports where the live `stock` field disagrees.
 *
 * Why this exists: every sale has historically been journalled TWICE — once by
 * the POS transaction (`sale_<receiptId>_<productId>`) and once by the admin
 * stock-history backfill (`<businessId>_<receiptId>_<productId>_out`). Stock
 * itself only moved once, so summing the journal double-subtracts every sale and
 * makes the history screen look like products were deducted twice.
 *
 * The rule used here:
 *
 *   expected = last known closing balance
 *            + non-sale movements after it   (restocks, stock takes, voids)
 *            - units actually sold after it  (deduplicated from RECEIPTS)
 *
 * Receipt lines are the sales truth; receipt-linked journal rows are treated as
 * display records and never summed. That single change takes the disagreement
 * from ~90 products down to the handful that genuinely need a physical count.
 *
 * Read-only. Nothing is written.
 *
 *   npx tsx scripts/reconcile-stock-ledger.ts --business <businessId|owner email>
 *   npx tsx scripts/reconcile-stock-ledger.ts --business <id> --day 2026-11-05
 *   npx tsx scripts/reconcile-stock-ledger.ts --business <id> --only-mismatch
 *
 * Day mode prefers a balance written DURING that day. Restock and adjustment
 * rows store `previousStock` / `closingStock` read inside the write transaction,
 * so they record what the product actually held at that moment - unlike the
 * `stock` field, which reconciliation scripts have rewritten from stale counts.
 * Only products with no balance at all on the day fall back to carrying the last
 * earlier balance (or to "?", which means "cannot be verified" - never zero).
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

let privateKey = process.env.FIREBASE_PRIVATE_KEY;
if (privateKey && privateKey.includes('\\n')) privateKey = privateKey.replace(/\\n/g, '\n');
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

const arg = (name: string): string | null => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
};

const BUSINESS = arg('business');
const DAY = arg('day');
const ONLY_MISMATCH = process.argv.includes('--only-mismatch');

/** Payment states that represent a completed sale whose stock was deducted. */
const SOLD_STATUS = new Set(['completed', 'paid', 'active', '']);

const ms = (v: any): number => {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  if (typeof v === 'object' && typeof v.seconds === 'number') return v.seconds * 1000;
  const d = new Date(v).getTime();
  return isNaN(d) ? 0 : d;
};
const iso = (v: any): string => {
  const t = ms(v);
  return t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) : '-';
};
const num = (v: any): number => Number(v) || 0;

async function resolveBusinessId(input: string): Promise<string> {
  const direct = await db.collection('businessInstances').doc(input).get();
  if (direct.exists) return input;
  const users = await db.collection('users').where('email', '==', input).limit(1).get();
  if (users.empty) throw new Error(`No business or user matches "${input}"`);
  const businessId = users.docs[0].data().businessId;
  if (!businessId) throw new Error(`User ${input} has no businessId`);
  return businessId;
}

interface Movement {
  ts: number;
  qty: number;
  type: string;
  notes: string;
  isSale: boolean;
  receiptId: string | null;
}

async function main() {
  if (!BUSINESS) throw new Error('Pass --business <businessId|owner email>');
  const businessId = await resolveBusinessId(BUSINESS);
  const business = (await db.collection('businessInstances').doc(businessId).get()).data() || {};
  console.log(`business: ${business.name || '(unnamed)'} | ${businessId}`);

  /*
   * These collections are large and the connection is often a phone hotspot;
   * a dropped read used to abort the whole audit at Firestore's 300s deadline.
   * Each read now retries, and only the fields the report uses are fetched.
   */
  const read = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
    let lastErr: any;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await run();
      } catch (err: any) {
        lastErr = err;
        console.warn(`  ${label}: read failed (attempt ${attempt}/3): ${err?.message || err}`);
        if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 5000));
      }
    }
    throw lastErr;
  };

  const [prodSnap, jSnap, rSnap] = await Promise.all([
    read('products', () => db.collection('products')
      .where('businessId', '==', businessId)
      .select('name', 'stock', 'updatedAt')
      .get()),
    read('inventory_transactions', () => db.collection('inventory_transactions')
      .where('businessId', '==', businessId)
      .select('productId', 'productName', 'referenceId', 'notes', 'type', 'quantity',
        'date', 'recordedAt', 'closingStock', 'previousStock')
      .get()),
    read('receipts', () => db.collection('receipts')
      .where('businessId', '==', businessId)
      .select('status', 'createdAt', 'items')
      .get()),
  ]);

  const products = new Map<string, any>();
  prodSnap.forEach(d => products.set(d.id, d.data()));

  const receipts = new Map<string, any>();
  const sales = new Map<string, { ts: number; units: number; receiptId: string }[]>();
  rSnap.forEach(d => {
    const r: any = d.data();
    receipts.set(d.id, r);
    if (!SOLD_STATUS.has(String(r.status ?? '').toLowerCase())) return;
    const ts = ms(r.createdAt);
    if (!ts) return;
    (r.items || []).forEach((item: any) => {
      if (!item.productId) return;
      if (!sales.has(item.productId)) sales.set(item.productId, []);
      sales.get(item.productId)!.push({ ts, units: num(item.quantity), receiptId: d.id });
    });
  });

  const journal = new Map<string, Movement[]>();
  const anchors = new Map<string, { ts: number; closing: number; type: string; qty: number }[]>();
  const saleRowGroups = new Map<string, number>();
  jSnap.forEach(d => {
    const r: any = d.data();
    if (!r.productId) return;
    const ref = String(r.referenceId || '');
    const isSale = receipts.has(ref) || String(r.notes || '').startsWith('Sale (Receipt #');
    if (isSale) {
      const key = `${ref}::${r.productId}`;
      saleRowGroups.set(key, (saleRowGroups.get(key) || 0) + 1);
    }
    const ts = ms(r.recordedAt || r.date);
    if (!journal.has(r.productId)) journal.set(r.productId, []);
    journal.get(r.productId)!.push({
      ts,
      qty: Math.abs(num(r.quantity)),
      type: String(r.type || ''),
      notes: String(r.notes || ''),
      isSale,
      receiptId: receipts.has(ref) ? ref : null,
    });
    if (typeof r.closingStock === 'number') {
      if (!anchors.has(r.productId)) anchors.set(r.productId, []);
      anchors.get(r.productId)!.push({
        ts,
        closing: r.closingStock,
        type: String(r.type || ''),
        qty: Math.abs(num(r.quantity)),
      });
    }
  });
  journal.forEach(list => list.sort((a, b) => a.ts - b.ts));
  anchors.forEach(list => list.sort((a, b) => a.ts - b.ts));

  /*
   * Replay and backfill have written the same restock up to four times. Only one
   * of those moved stock, so movement sums must count the event once. Rows for
   * one event share type, quantity and notes and land within the same couple of
   * seconds (the details screen dedupes on a 120s bucket for the same reason).
   */
  const uniqueJournal = new Map<string, Movement[]>();
  journal.forEach((list, pid) => {
    const seen = new Set<string>();
    const unique: Movement[] = [];
    for (const m of list) {
      if (m.isSale) continue;
      const key = `${m.type}|${m.qty}|${m.notes}|${Math.floor(m.ts / 120_000)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(m);
    }
    uniqueJournal.set(pid, unique);
  });

  const duplicateGroups = [...saleRowGroups.values()].filter(c => c > 1).length;
  const duplicateRows = [...saleRowGroups.values()].reduce((sum, c) => sum + Math.max(0, c - 1), 0);
  if (!DAY) {
    console.log(`sale journal rows: ${[...saleRowGroups.values()].reduce((s, c) => s + c, 0)} across ${saleRowGroups.size} receipt+product groups`);
    console.log(`  duplicated groups: ${duplicateGroups} | extra rows: ${duplicateRows} (display records, never summed below)`);
  }

  interface Reconstructed {
    pid: string; name: string; actual: number; anchor: string; anchorClose: number;
    insAfter: number; adjOutAfter: number; soldAfter: number; expected: number; delta: number; updated: string;
  }
  const reconstructed: Reconstructed[] = [];

  for (const [pid, p] of products) {
    const list = anchors.get(pid);
    if (!list?.length) continue;
    const anchor = list[list.length - 1];
    const movements = uniqueJournal.get(pid) || [];
    const anchorTs = anchor.ts;

    let insAfter = 0, adjOutAfter = 0, soldAfter = 0;
    movements.forEach(m => {
      if (m.ts <= anchorTs) return;
      if (m.isSale) return; // receipts below are the sales truth
      if (m.type === 'in' || m.type === 'return') insAfter += m.qty;
      else adjOutAfter += m.qty;
    });
    (sales.get(pid) || []).forEach(s => { if (s.ts > anchorTs) soldAfter += s.units; });

    const expected = anchor.closing + insAfter - adjOutAfter - soldAfter;
    reconstructed.push({
      pid, name: p.name, actual: num(p.stock),
      anchor: iso(anchor.ts), anchorClose: anchor.closing,
      insAfter, adjOutAfter, soldAfter, expected, delta: num(p.stock) - expected,
      updated: iso(p.updatedAt),
    });
  }

  const mismatched = reconstructed.filter(r => r.delta !== 0);
  const surplus = mismatched.filter(r => r.delta > 0);
  const deficit = mismatched.filter(r => r.delta < 0);

  if (!DAY) {
    console.log(`products with a closing anchor: ${reconstructed.length}`);
    console.log(`stock disagrees with the reconstructed ledger: ${mismatched.length}`);
    console.log(`  higher than ledger: ${surplus.length} | lower than ledger: ${deficit.length}`);
  }

  if (ONLY_MISMATCH) {
    mismatched.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    mismatched.forEach(r => {
      console.log(`  ${r.name} | stock ${r.actual} vs expected ${r.expected} (${r.delta > 0 ? '+' : ''}${r.delta}) | anchor ${r.anchor} close ${r.anchorClose} | in ${r.insAfter} adj -${r.adjOutAfter} sold ${r.soldAfter} | updated ${r.updated}`);
    });
  }

  if (DAY) {
    // Business days run on Lagos time (UTC+1), which is how the shop reads
    // "the 5th"; a UTC window would push a late-evening sale into the next day.
    const start = Date.parse(`${DAY}T00:00:00+01:00`);
    const end = start + 86_400_000;
    if (isNaN(start)) throw new Error(`--day must be YYYY-MM-DD, got "${DAY}"`);

    console.log(`\n=== ${DAY} (Lagos) ===`);

    interface DayRow { pid: string; sold: number; inQty: number; adjOut: number; receipts: string[] }
    const byProduct = new Map<string, DayRow>();

    sales.forEach((list, pid) => {
      list.filter(s => s.ts >= start && s.ts < end).forEach(s => {
        const row = byProduct.get(pid) || { pid, sold: 0, inQty: 0, adjOut: 0, receipts: [] };
        row.sold += s.units;
        row.receipts.push(s.receiptId);
        byProduct.set(pid, row);
      });
    });
    journal.forEach((list, pid) => {
      list.filter(m => !m.isSale && m.ts >= start && m.ts < end).forEach(m => {
        const row = byProduct.get(pid) || { pid, sold: 0, inQty: 0, adjOut: 0, receipts: [] };
        if (m.type === 'in' || m.type === 'return') row.inQty += m.qty;
        else row.adjOut += m.qty;
        byProduct.set(pid, row);
      });
    });

    const rows = [...byProduct.values()].sort((a, b) => b.sold - a.sold);
    console.log(`products with movement on the day: ${rows.length}`);
    console.log('product | records open -> close | day-end recorded | delta | sold | in | adj - | now | receipts');

    /*
     * Two independent answers per product:
     *
     *  records  - the last balance before the day plus every restock, reduction
     *             and receipt sale on record. This is the figure that
     *             correlates with the sale and restock history; it is the one
     *             the books say should have been on the shelf.
     *  recorded - the last balance written during the day itself (read inside
     *             the restock transaction). This is what the system believed it
     *             had when the day closed.
     *
     * Where they differ, stock changed with no sale or restock to explain it.
     * That gap is the silent reconciliation fingerprint, and its size is
     * exactly what a correction has to account for.
     */
    let haveRecords = 0, haveRecorded = 0, agree = 0, differ = 0, recordsOnly = 0, recordedOnly = 0, neither = 0;
    const gaps: { name: string; records: number; recorded: number; live: number | null; anchor: string; tight: boolean }[] = [];

    rows.forEach(row => {
      const p = products.get(row.pid);
      const name = p?.name || `(deleted product ${row.pid})`;
      const anchorList = anchors.get(row.pid) || [];
      const before = anchorList.filter(a => a.ts < start).pop();
      const inDay = anchorList.filter(a => a.ts >= start && a.ts < end).pop();

      const netBetween = (from: number, to: number) => {
        let net = 0;
        (uniqueJournal.get(row.pid) || []).forEach(m => {
          if (m.ts <= from || m.ts >= to) return;
          net += (m.type === 'in' || m.type === 'return') ? m.qty : -m.qty;
        });
        (sales.get(row.pid) || []).forEach(s => { if (s.ts > from && s.ts < to) net -= s.units; });
        return net;
      };

      const recordsClose = before ? before.closing + netBetween(before.ts, end) : null;
      const recordedClose = inDay ? inDay.closing + netBetween(inDay.ts, end) : null;
      const dayNet = row.inQty - row.adjOut - row.sold;
      const live = p ? num(p.stock) : null;
      /*
       * A chain that starts from a balance weeks old only proves something if
       * every movement since then was journalled. Within the same week the
       * ledger is complete, so a disagreement there is a real unjournalled
       * write; older anchors get reported separately instead of being labelled
       * as a Nov-5 contradiction.
       */
      const anchorDate = before ? iso(before.ts).slice(0, 10) : '';
      const tight = !!before && (start - before.ts) <= 7 * 86_400_000;

      if (recordsClose !== null) haveRecords++;
      if (recordedClose !== null) haveRecorded++;
      let gapTxt = '';
      if (recordsClose !== null && recordedClose !== null) {
        if (recordsClose === recordedClose) {
          agree++;
        } else {
          differ++;
          gaps.push({ name, records: recordsClose, recorded: recordedClose, live, anchor: anchorDate, tight });
          gapTxt = ` ${recordedClose - recordsClose > 0 ? '+' : ''}${recordedClose - recordsClose}`;
        }
      } else if (recordsClose !== null) {
        recordsOnly++;
      } else if (recordedClose !== null) {
        recordedOnly++;
      } else {
        neither++;
      }

      const openTxt = recordsClose === null ? '?' : String(recordsClose - dayNet);
      const closeTxt = recordsClose === null ? '?' : String(recordsClose);
      const recTxt = recordedClose === null ? '?' : String(recordedClose);
      const extra = inDay ? ` | balanced ${iso(inDay.ts)} at ${inDay.closing}` : '';
      const anchorTxt = before ? ` | from ${anchorDate}` : '';
      console.log(`  ${name} | ${openTxt} -> ${closeTxt}${anchorTxt} | recorded ${recTxt}${gapTxt}${extra} | sold ${row.sold} | in ${row.inQty} | adj -${row.adjOut} | now ${live === null ? '?' : live} | ${row.receipts.length} receipt(s)`);
    });

    console.log('\nsummary');
    console.log(`  records closing available: ${haveRecords} of ${rows.length}`);
    console.log(`  day-end recorded balance available: ${haveRecorded}`);
    console.log(`  both available: ${agree + differ} (agree ${agree} | differ ${differ})`);
    console.log(`  records only: ${recordsOnly} | recorded only: ${recordedOnly} | neither: ${neither}`);

    const tightGaps = gaps.filter(g => g.tight);
    const staleGaps = gaps.filter(g => !g.tight);
    console.log(`\nunexplained stock change on the day (balance from the same week): ${tightGaps.length}`);
    tightGaps
      .sort((a, b) => Math.abs(b.recorded - b.records) - Math.abs(a.recorded - a.records))
      .forEach(g => console.log(`  ${g.name} | records ${g.records} | recorded ${g.recorded} (${g.recorded - g.records > 0 ? '+' : ''}${g.recorded - g.records}) | from ${g.anchor} | now ${g.live === null ? '?' : g.live}`));
    if (staleGaps.length) {
      console.log(`\nrecords rest on an older balance (not a Nov-5 contradiction; check the count): ${staleGaps.length}`);
      staleGaps
        .sort((a, b) => Math.abs(b.recorded - b.records) - Math.abs(a.recorded - a.records))
        .forEach(g => console.log(`  ${g.name} | records ${g.records} | recorded ${g.recorded} (${g.recorded - g.records > 0 ? '+' : ''}${g.recorded - g.records}) | from ${g.anchor} | now ${g.live === null ? '?' : g.live}`));
    }
  }

  if (!ONLY_MISMATCH && !DAY) {
    const top = [...reconstructed].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 10);
    console.log('\nlargest disagreements:');
    top.forEach(r => console.log(`  ${r.name} | stock ${r.actual} vs expected ${r.expected} (${r.delta > 0 ? '+' : ''}${r.delta})`));
  }
}

main().then(() => process.exit(0)).catch(e => { console.error('FAILED:', e?.message || e); process.exit(1); });
