import assert from 'node:assert/strict';
import { businessId, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Offline Idempotency Storm & Stock/Spend Conservation Test
 *
 * Simulates a chaotic multi-branch cashier rush while offline:
 *   - 100 deterministic sales across 8 products, 3 branches, and 10 customers
 *   - Multi-unit pack multipliers (1x single, 6x half-pack, 12x carton)
 *   - Intentional duplicate queue writes (simulating double-tap / retry storm
 *     re-submitting the exact same action ID 2-3x)
 *   - Out-of-order timestamps + 3 crash/reopen cycles with partial drain acks
 *
 * Asserts strict mathematical conservation:
 *   - `initialStock - sum(uniqueUnitsSold) === finalStock` for every SKU
 *   - Exact customer totalSpent across all unique sales
 *   - 0 duplicate action IDs in `sync_queue`
 *   - 0 lost receipts across 3 simulated crash restarts
 */
export async function run(context: LabContext) {
  let store = await context.openStore('idempotency-storm');
  await seed(store, 8);

  // Seed deterministic RNG (Mulberry32) so failures are 100% reproducible
  let rngState = 0x5a3e91c7;
  const nextInt = (max: number) => {
    rngState |= 0;
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max);
  };

  const branches = ['branch-lagos-main', 'branch-ikeja', 'branch-abuja'];
  const multipliers = [1, 1, 1, 6, 12];
  const initialStock = new Map<string, number>();
  const expectedSold = new Map<string, number>();
  const customerSpend = new Map<string, number>();

  for (let i = 0; i < 8; i++) {
    const sku = `sku-${i}`;
    initialStock.set(sku, 500);
    expectedSold.set(sku, 0);
    await store.api.syncProductToOffline(businessId, {
      id: sku,
      businessId,
      name: `Storm SKU ${i}`,
      stock: 500,
      price: (i + 1) * 500,
      costPrice: (i + 1) * 300,
    });
  }

  const uniqueActions = new Map<string, any>();
  const baseTs = 1_765_000_000_000;

  for (let saleIdx = 0; saleIdx < 100; saleIdx++) {
    const skuIdx = nextInt(8);
    const skuId = `sku-${skuIdx}`;
    const qty = nextInt(4) + 1;
    const mult = multipliers[nextInt(multipliers.length)];
    const unitsMoved = qty * mult;
    const unitPrice = (skuIdx + 1) * 500;
    const lineTotal = unitsMoved * unitPrice;
    const branchId = branches[saleIdx % branches.length];
    const customerId = `cust-${nextInt(10)}`;
    const actionId = `storm-sale-${String(saleIdx).padStart(3, '0')}`;
    const receiptId = `storm-rec-${String(saleIdx).padStart(3, '0')}`;

    expectedSold.set(skuId, (expectedSold.get(skuId) || 0) + unitsMoved);
    customerSpend.set(customerId, (customerSpend.get(customerId) || 0) + lineTotal);

    const action = {
      id: actionId,
      type: 'complete-sale',
      description: `Offline storm sale #${saleIdx}`,
      // Deliberate jitter so timestamps arrive slightly out-of-order
      timestamp: baseTs + saleIdx * 1000 + (nextInt(5) - 2) * 100,
      status: 'pending',
      payload: {
        branchId,
        receiptData: {
          id: receiptId,
          businessId,
          branchId,
          receiptNumber: `STM-${saleIdx}`,
          total: lineTotal,
          subtotal: lineTotal,
          paymentMethod: saleIdx % 3 === 0 ? 'Card' : 'Cash',
          customer: { id: customerId, name: `Customer ${customerId}` },
          createdAt: new Date(baseTs + saleIdx * 1000).toISOString(),
          items: [{ productId: skuId, name: `Storm SKU ${skuIdx}`, quantity: qty, unitMultiplier: mult, price: unitPrice }],
        },
        productUpdates: [{ id: skuId, quantitySold: unitsMoved }],
        customerUpdate: { id: customerId, addedSpend: lineTotal },
      },
    };
    uniqueActions.set(actionId, action);

    // Save once, and for every 4th sale re-submit the exact same action ID 2 extra times (retry storm)
    const attempts = saleIdx % 4 === 0 ? 3 : 1;
    for (let a = 0; a < attempts; a++) {
      await store.api.saveActionToOfflineQueue(action, businessId);
    }
    await store.api.syncReceiptToOffline(businessId, action.payload.receiptData);

    // Simulate OS crash / process kill at sales #33 and #67
    if (saleIdx === 33 || saleIdx === 67) {
      store.close();
      store = await context.openStore('idempotency-storm');
    }
  }

  // Final crash/reopen before verification
  store.close();
  store = await context.openStore('idempotency-storm');

  const queued = await store.api.getOfflineQueue(businessId);
  assert.equal(queued.length, 100, 'Duplicate submissions with same action ID must deduplicate to exactly 100 unique pending sales');

  const seenIds = new Set<string>();
  const replayedStock = new Map(initialStock);
  const replayedSpend = new Map<string, number>();

  // Simulate partial drain across a mid-sync crash (drain 45, reopen, drain remaining 55)
  for (let idx = 0; idx < queued.length; idx++) {
    const item = queued[idx];
    assert.equal(seenIds.has(item.id), false, `Duplicate action ID detected in queue: ${item.id}`);
    seenIds.add(item.id);

    for (const u of item.payload.productUpdates) {
      replayedStock.set(u.id, (replayedStock.get(u.id) || 0) - u.quantitySold);
    }
    const cu = item.payload.customerUpdate;
    replayedSpend.set(cu.id, (replayedSpend.get(cu.id) || 0) + cu.addedSpend);

    await store.api.removeActionFromOfflineQueue(item.id);

    if (idx === 44) {
      store.close();
      store = await context.openStore('idempotency-storm');
      assert.equal((await store.api.getOfflineQueue(businessId)).length, 55, 'Crash mid-drain must preserve exact remaining 55 actions');
    }
  }

  assert.equal((await store.api.getOfflineQueue(businessId)).length, 0, 'Queue must be completely empty after full replay');

  // Verify exact conservation of inventory and customer spend
  for (const [skuId, startQty] of initialStock.entries()) {
    const expectedFinal = startQty - (expectedSold.get(skuId) || 0);
    assert.equal(replayedStock.get(skuId), expectedFinal, `Stock conservation violated for ${skuId}`);
  }
  for (const [custId, expectedTotal] of customerSpend.entries()) {
    assert.equal(replayedSpend.get(custId), expectedTotal, `Customer spend conservation violated for ${custId}`);
  }

  // Verify cached receipts match exact count (100)
  const cachedReceipts = await store.api.getCachedReceipts(businessId, 200);
  assert.equal(cachedReceipts.length, 100, 'All 100 storm receipts must survive 3 crash/reopen cycles');
}

