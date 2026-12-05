import assert from 'node:assert/strict';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { businessId, products } from '../seed-catalog';
import { SQLite, type LabContext } from '../sqlite-harness';

const projectRoot = join(__dirname, '..', '..', '..');

/**
 * High-Volume Supermarket Scale, SQLite Bind-Limit Chunking & WAL Durability Test
 *
 * Stress-tests `sqlite-sync.ts` well beyond typical boutique catalog sizes:
 *   1. Upserts 3,500 SKUs in a single call (crossing 12+ chunk boundaries of
 *      `MAX_BIND_VARIABLES = 900` inside `upsertRows`).
 *   2. Upserts 400 customers and 500 receipts spanning 4 distinct calendar months
 *      using all 3 real-world `createdAt` shapes (Firestore `{seconds}`, `Date`, ISO string).
 *   3. Injects a corrupted receipt row and verifies `getCachedCustomerReceipts`
 *      and `getMonthlyRevenue` never fail with "malformed JSON" (`json_valid(data)`).
 *   4. Performs bulk deletion (`deleteMultipleProductsFromOffline` of 150 SKUs).
 *   5. Executes `prepareForRestart()` (`PRAGMA wal_checkpoint(TRUNCATE)` + `VACUUM INTO`)
 *      and opens the standalone snapshot file with `node:sqlite` to verify
 *      `PRAGMA integrity_check === 'ok'` and exact surviving row counts (3,350 SKUs).
 */
export async function run(context: LabContext) {
  const store = await context.openStore('scale-wal-pressure');

  // 1. 3,500 SKU bulk upsert across multiple SQLite parameter chunks
  const skuCount = 3500;
  const largeCatalog = products(skuCount);
  const startUpsert = Date.now();
  const skuOk = await store.api.syncProductsToOffline(businessId, largeCatalog);
  const upsertMs = Date.now() - startUpsert;
  assert.equal(skuOk, true, '3,500-SKU chunked upsert must succeed');
  assert.ok(upsertMs < 15_000, `3,500-SKU upsert took unexpectedly long (${upsertMs}ms)`);

  const cachedProducts = await store.api.getCachedProductsResult(businessId);
  assert.equal(cachedProducts.ok, true);
  assert.equal(cachedProducts.rows.length, skuCount, 'All 3,500 SKUs must round-trip intact');

  // 2. 400 customers bulk upsert
  const customers = Array.from({ length: 400 }, (_, i) => ({
    id: `scale-cust-${i}`,
    businessId,
    name: `Customer ${i}`,
    phone: `+234800000${String(i).padStart(4, '0')}`,
    totalSpent: i * 1000,
  }));
  assert.equal(await store.api.syncCustomersToOffline(businessId, customers), true);
  const cachedCustomers = await store.api.getCachedCustomersResult(businessId);
  assert.equal(cachedCustomers.ok, true);
  assert.equal(cachedCustomers.rows.length, 400);

  // 3. 500 receipts across 4 calendar months using all 3 createdAt shapes
  const monthStarts = [
    Date.UTC(2026, 0, 15, 10, 0, 0), // 2026-01
    Date.UTC(2026, 1, 15, 10, 0, 0), // 2026-02
    Date.UTC(2026, 2, 15, 10, 0, 0), // 2026-03
    Date.UTC(2026, 3, 15, 10, 0, 0), // 2026-04
  ];
  const expectedByMonth = new Map<string, number>([
    ['2026-01', 0],
    ['2026-02', 0],
    ['2026-03', 0],
    ['2026-04', 0],
  ]);
  const monthKeys = ['2026-01', '2026-02', '2026-03', '2026-04'];
  let vipReceiptCount = 0;

  const receipts = Array.from({ length: 500 }, (_, i) => {
    const mIdx = i % 4;
    const tsMs = monthStarts[mIdx] + i * 60_000;
    const total = (i % 10 + 1) * 1000;
    expectedByMonth.set(monthKeys[mIdx], (expectedByMonth.get(monthKeys[mIdx]) || 0) + total);

    const createdAt =
      i % 3 === 0
        ? { seconds: Math.floor(tsMs / 1000), nanoseconds: 0 }
        : i % 3 === 1
          ? new Date(tsMs)
          : new Date(tsMs).toISOString();

    const custId = i % 25 === 0 ? 'scale-cust-vip' : `scale-cust-${i % 400}`;
    if (custId === 'scale-cust-vip') vipReceiptCount++;

    return {
      id: `scale-rec-${i}`,
      businessId,
      receiptNumber: `SCL-${i}`,
      total,
      subtotal: total,
      customer: { id: custId, name: custId },
      createdAt,
      items: [{ productId: `sku-${i % skuCount}`, quantity: 1, price: total }],
    };
  });
  assert.equal(await store.api.syncReceiptsToOffline(businessId, receipts), true);

  // Inject a malformed receipt row to prove `json_valid(data)` protects SQLite JSON queries
  store.db
    .prepare('INSERT OR REPLACE INTO receipts (id, business_id, data, created_at) VALUES (?, ?, ?, ?)')
    .run('corrupt-receipt-row', businessId, '{"id":"corrupt-receipt-row","total":', Math.floor(monthStarts[3] / 1000));

  const vipReceipts = await store.api.getCachedCustomerReceipts(businessId, 'scale-cust-vip');
  assert.equal(vipReceipts.length, vipReceiptCount, 'Corrupt receipt row must not break json_extract customer receipt lookup');

  const monthly = await store.api.getMonthlyRevenue(businessId, 12);
  assert.equal(monthly.length, 4, 'Monthly revenue aggregation must bucket all 4 months across mixed createdAt shapes');
  for (const row of monthly) {
    assert.equal(row.revenue, expectedByMonth.get(row.month), `Exact monthly revenue mismatch for ${row.month}`);
  }

  // 4. Bulk delete 150 SKUs and verify exact remaining count (3,350)
  const idsToDelete = largeCatalog.slice(0, 150).map(p => p.id);
  assert.equal(await store.api.deleteMultipleProductsFromOffline(idsToDelete), true);
  const postDelete = await store.api.getCachedProductsResult(businessId);
  assert.equal(postDelete.rows.length, skuCount - 150);

  // 5. WAL checkpoint + standalone atomic snapshot integrity verification
  const restart = await store.api.prepareForRestart();
  assert.equal(restart.ok, true, 'prepareForRestart must succeed under 3,350-SKU / 500-receipt load');
  assert.ok(restart.backupName, 'Snapshot filename must be returned');

  const backupPath = join(process.cwd(), restart.backupName);
  assert.ok(existsSync(backupPath), `Atomic snapshot must exist at ${backupPath}`);

  let snapshotDb: InstanceType<typeof SQLite> | undefined;
  try {
    snapshotDb = new SQLite(backupPath);
    const check = snapshotDb.prepare('PRAGMA integrity_check').all();
    assert.equal(check[0]?.integrity_check, 'ok', 'Standalone VACUUM INTO snapshot must pass PRAGMA integrity_check');
    const countRow = snapshotDb.prepare('SELECT COUNT(*) as cnt FROM products WHERE business_id = ?').all(businessId);
    assert.equal(countRow[0]?.cnt, skuCount - 150, 'Snapshot must contain exact 3,350 post-delete SKUs');
  } finally {
    snapshotDb?.close();
    try {
      unlinkSync(backupPath);
    } catch {}
  }

  // 6. High-volume >5,000-sale accuracy guard (no silent 5,000-receipt truncation)
  const extraReceipts = Array.from({ length: 5200 }, (_, i) => {
    const tsMs = monthStarts[3] + (i + 600) * 1000;
    return {
      id: `scale-rec-overflow-${i}`,
      businessId,
      receiptNumber: `OVF-${i}`,
      total: 10000,
      subtotal: 10000,
      createdAt: { seconds: Math.floor(tsMs / 1000), nanoseconds: 0 },
      items: [{ productId: 'sku-0', quantity: 1, price: 10000 }],
    };
  });
  assert.equal(await store.api.syncReceiptsToOffline(businessId, extraReceipts), true);

  const allCachedReceipts = await store.api.getCachedReceipts(businessId, 0);
  assert.equal(
    allCachedReceipts.length,
    500 + 5200,
    'getCachedReceipts(businessId, 0) must return all 5,700 valid receipts without a 5,000 cap',
  );
  const rangeCachedReceipts = await store.api.getCachedReceiptsInRange(
    businessId,
    Math.floor(monthStarts[3] / 1000),
    Math.floor((monthStarts[3] + 10_000_000) / 1000),
    0,
  );
  assert.ok(
    rangeCachedReceipts.length >= 5200,
    `getCachedReceiptsInRange must return all >5,000 receipts in range (got ${rangeCachedReceipts.length})`,
  );

  // Permanent source-code guards against silent 5,000-sale / 500-sale report caps
  const posContextSrc = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  assert.ok(
    !posContextSrc.includes('limitCount: number = 5000'),
    'fetchReceiptsInRange must not default to a 5,000 receipt cap',
  );
  assert.ok(
    !posContextSrc.includes('getCachedReceipts(businessId, 10000)'),
    'SQLite receipt hydration and fallbacks must not cap at 10,000 rows',
  );
  const reportsSrc = readFileSync(join(projectRoot, 'src/app/(app)/reports/page.tsx'), 'utf8');
  assert.ok(
    reportsSrc.includes('fetchAllExpensesInWindow') && reportsSrc.includes('startAfter(cursor)'),
    'Reports expense queries must paginate via startAfter instead of hard limit(5000)/limit(2000)',
  );
  const dashboardSrc = readFileSync(join(projectRoot, 'src/app/(app)/dashboard/page.tsx'), 'utf8');
  assert.ok(
    !dashboardSrc.includes('fetchReceiptsInRange(startOfDay(parsedFrom), endOfDay(parsedTo), 500)'),
    'Dashboard must not cap range receipts at 500',
  );
}

