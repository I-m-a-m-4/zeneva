import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyQueuedProductActions,
  diffChangedProductFields,
  resolveQueuedProductUpdate,
} from '../../../src/lib/product-write-guards';
import { businessId, seed } from '../seed-catalog';
import { projectRoot } from '../session';
import type { LabContext } from '../sqlite-harness';

/**
 * Stale Multi-Device Edit Overwrite & Atomic Stock Conservation Guard
 *
 * Models the exact production incident from 27 Nov 2026 (`SWEETSENSE COTTON PADS 120PCS`):
 *   - 10:58: Product created (price ₦1, stock 6).
 *   - 11:24: Device A adds a web photo on Edit Product and saves (queued offline).
 *   - 15:43: Device B updates price ₦1 -> ₦5,500.
 *   - 15:44: Cashier Device C rings up 1 unit (stock 6 -> 5).
 *   - 16:45: Device A wakes up and flushes its 5-hour-old queued action.
 *
 * Verifies:
 *   1. Modern forms (`diffChangedProductFields`) emit ONLY modified fields and NEVER carry
 *      stale `price` or `stock`, so delayed flushes preserve later price edits and sales.
 *   2. Legacy un-updated clients flushing a stale full-form snapshot (`price` + `stock`)
 *      cannot clobber newer live Firestore stock (`resolveQueuedProductUpdate`).
 *   3. Legitimate absolute stock writes (Visual Stock Take, Smart Import Overwrite) still
 *      apply cleanly even under slow client clocks and compute true ledger diffs against
 *      Firestore's LIVE stock (never a stale device cache).
 *   4. Offline `adjust-stock` composes optimistically with `complete-sale` and `update-product`
 *      inside `applyQueuedProductActions` and across SQLite crash/reopen cycles.
 *   5. Permanent source-code invariants guarantee Edit Product, Quick Edit, Bulk Edit, PO
 *      Orders, and POSContext never regress back to blind absolute stock overwrites.
 */
export async function run(context: LabContext) {
  // ── 1. Exact SWEETSENSE COTTON PADS 120PCS Replay (Modern Dirty-Diff Path) ──
  const t1058 = Date.parse('2026-11-27T09:58:24.348Z');
  const t1124 = Date.parse('2026-11-27T10:24:40.269Z');
  const t1543 = Date.parse('2026-11-27T14:43:39.912Z');
  const t1544 = Date.parse('2026-11-27T14:44:47.554Z');

  const morningProduct = {
    id: 'prod-sweetsense',
    businessId,
    name: 'SWEETSENSE COTTON PADS 120PCS',
    description: '',
    sku: '',
    category: '',
    price: 1,
    costPrice: 0,
    stock: 6,
    imageUrl: '',
    isSerializable: false,
    serialNumbers: [],
    uomConversions: [],
    components: [],
    createdAt: { toMillis: () => t1058 },
    updatedAt: { toMillis: () => t1058 },
  };

  // Device A at 11:24 only changes imageUrl and hits Save Changes on Edit Product
  const deviceADirty = diffChangedProductFields(morningProduct, {
    ...morningProduct,
    imageUrl: 'https://ik.imagekit.io/zeneva/sweetsense.jpg',
    stock: 6, // even if passed, diffChangedProductFields must ALWAYS strip stock
  });
  assert.deepEqual(
    deviceADirty,
    { imageUrl: 'https://ik.imagekit.io/zeneva/sweetsense.jpg' },
    'Photo-only edit must queue ONLY imageUrl — never stale price or stock',
  );

  // Server state at 15:44 after Ayinla quick-edit (price -> 5500) + Fadipe sale (stock 6 -> 5)
  const serverAt1544 = {
    ...morningProduct,
    price: 5500,
    stock: 5,
    updatedAt: { toMillis: () => t1544 },
  };

  // Device A flushes at 16:45
  const modernFlush = resolveQueuedProductUpdate({
    actionValues: deviceADirty,
    actionTimestampMs: t1124,
    serverProduct: serverAt1544,
  });
  assert.equal(modernFlush.droppedStaleStock, false);
  assert.equal(modernFlush.appliedStock, undefined);
  assert.equal(modernFlush.ledgerDiff, 0);
  assert.deepEqual(modernFlush.fieldsToWrite, {
    imageUrl: 'https://ik.imagekit.io/zeneva/sweetsense.jpg',
  });
  const serverAfterModernFlush = { ...serverAt1544, ...modernFlush.fieldsToWrite };
  assert.equal(serverAfterModernFlush.price, 5500, 'Later price update (5500) must survive');
  assert.equal(serverAfterModernFlush.stock, 5, 'Later sale deduction (6 -> 5) must survive');
  assert.equal(serverAfterModernFlush.imageUrl, 'https://ik.imagekit.io/zeneva/sweetsense.jpg');

  // ── 2. Legacy Un-Updated Client (v3.5.10) Stale Full-Form Snapshot Guard ────
  const legacyFlush = resolveQueuedProductUpdate({
    actionValues: {
      name: 'SWEETSENSE COTTON PADS 120PCS',
      price: 1,
      stock: 6,
      imageUrl: 'https://ik.imagekit.io/zeneva/sweetsense.jpg',
    },
    actionTimestampMs: t1124,
    serverProduct: serverAt1544,
  });
  assert.equal(legacyFlush.droppedStaleStock, true, 'Stale multi-field flush must drop stale stock');
  assert.equal('stock' in legacyFlush.fieldsToWrite, false, 'Stale stock must be stripped from Firestore write');
  assert.equal(legacyFlush.appliedStock, undefined);
  assert.equal(legacyFlush.ledgerDiff, 0);

  // ── 3. Intentional Visual Stock Take Under 10-Min Slow Laptop Clock ────────
  const stockTakeFlush = resolveQueuedProductUpdate({
    actionValues: { stock: 12 }, // stock-only write (nonStockKeys.length === 0)
    actionTimestampMs: t1544 - 10 * 60 * 1000, // laptop clock 10m behind server
    serverProduct: serverAt1544,
  });
  assert.equal(stockTakeFlush.droppedStaleStock, false, 'Dedicated stock-take write must never be dropped');
  assert.equal(stockTakeFlush.appliedStock, 12);
  assert.equal(stockTakeFlush.liveStock, 5);
  assert.equal(stockTakeFlush.ledgerDiff, 7, 'Ledger diff must be computed against LIVE server stock (12 - 5 = +7)');

  // ── 4. Intentional Smart Import Overwrite (forceAbsoluteStock: true) ───────
  const importOverwrite = resolveQueuedProductUpdate({
    actionValues: { stock: 20, price: 6000 },
    actionTimestampMs: t1543 - 60_000,
    serverProduct: serverAt1544,
    forceAbsoluteStock: true,
  });
  assert.equal(importOverwrite.droppedStaleStock, false);
  assert.equal(importOverwrite.appliedStock, 20);
  assert.equal(importOverwrite.fieldsToWrite.price, 6000);
  assert.equal(importOverwrite.ledgerDiff, 15, 'Forced import diff must reflect live server stock (20 - 5 = +15)');

  // ── 5. No-Op Form Save Precision (Timestamp/Date, Empty Arrays, Booleans) ──
  const expiryMs = Date.parse('2027-06-15T00:00:00.000Z');
  const noopDiff = diffChangedProductFields(
    {
      name: 'Vitamin C Serum',
      price: 8500,
      description: undefined,
      isSerializable: undefined,
      serialNumbers: undefined,
      uomConversions: [],
      expiryDate: { toMillis: () => expiryMs, toDate: () => new Date(expiryMs), seconds: expiryMs / 1000, nanoseconds: 0 },
      stock: 14,
    },
    {
      name: 'Vitamin C Serum',
      price: 8500,
      description: '',
      isSerializable: false,
      serialNumbers: [],
      uomConversions: [],
      expiryDate: new Date(expiryMs),
      stock: 999, // must always be stripped by diffChangedProductFields
    },
  );
  assert.deepEqual(noopDiff, {}, 'Untouched form with Timestamp/Date/empty defaults must produce zero field writes');

  // ── 6. Offline Optimistic Composition (adjust-stock + complete-sale + edit) ─
  const optimistic = applyQueuedProductActions(
    [
      { id: 'sku-a', name: 'Cotton Pads', price: 1, stock: 6 },
      { id: 'sku-b', name: 'Delete Me', price: 500, stock: 4 },
    ],
    [
      { type: 'adjust-stock', payload: { productId: 'sku-a', delta: 10 } },
      {
        type: 'complete-sale',
        payload: {
          receiptData: {
            stockDeducted: true,
            items: [{ productId: 'sku-a', quantity: 3, multiplier: 2 }], // -6 units
          },
        },
      },
      { type: 'update-product', payload: { productId: 'sku-a', values: { price: 5500 } } },
      { type: 'delete-product', payload: { productIds: ['sku-b'] } },
      { type: 'add-product', payload: { id: 'sku-c', name: 'New Item', price: 1200, stock: 8 } },
    ],
  );
  assert.equal(optimistic.length, 2);
  const skuA = optimistic.find((p) => p.id === 'sku-a');
  assert.equal(skuA?.stock, 10, 'Offline optimistic stock must compose adjust-stock (+10) and 2x3 sale (-6) -> 10');
  assert.equal(skuA?.price, 5500, 'Offline optimistic price edit must apply cleanly');
  assert.equal(optimistic.some((p) => p.id === 'sku-b'), false, 'Deleted product must vanish optimistically');
  assert.equal(optimistic.some((p) => p.id === 'sku-c'), true, 'Added product must appear optimistically');

  // ── 7. Multi-Device Out-Of-Order Chaos Storm Across SQLite Crash/Reopen ────
  let store = await context.openStore('stale-edit-storm');
  await seed(store, 5);

  const serverCatalog = new Map<string, { id: string; name: string; price: number; stock: number; imageUrl: string; updatedAt: { toMillis: () => number } }>();
  const expectedStock = new Map<string, number>();
  const expectedPrice = new Map<string, number>();

  for (let i = 0; i < 5; i++) {
    const id = `race-sku-${i}`;
    const base = { id, name: `Race SKU ${i}`, price: 1000 * (i + 1), stock: 50, imageUrl: '', updatedAt: { toMillis: () => t1058 } };
    serverCatalog.set(id, base);
    expectedStock.set(id, 50);
    expectedPrice.set(id, base.price);
    await store.api.syncProductToOffline(businessId, { ...base, businessId });
  }

  let rng = 0x19a4f3b1;
  const nextInt = (max: number) => {
    rng |= 0;
    rng = (rng + 0x6d2b79f5) | 0;
    let t = Math.imul(rng ^ (rng >>> 15), 1 | rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max);
  };

  for (let step = 0; step < 50; step++) {
    const skuIdx = nextInt(5);
    const skuId = `race-sku-${skuIdx}`;
    const kind = step % 5;
    const ts = t1543 + step * 5000;

    if (kind === 0) {
      // Dirty-only photo edit queued hours earlier
      const patch = diffChangedProductFields(serverCatalog.get(skuId), {
        ...serverCatalog.get(skuId),
        imageUrl: `https://cdn.example/img-${step}.jpg`,
        stock: 9999, // stripped
      });
      await store.api.saveActionToOfflineQueue(
        { id: `act-${step}`, type: 'update-product', description: 'Photo edit', timestamp: t1124 + step * 100, status: 'pending', payload: { productId: skuId, values: patch } },
        businessId,
      );
    } else if (kind === 1) {
      // Atomic adjust-stock restock
      const delta = nextInt(7) + 1;
      expectedStock.set(skuId, (expectedStock.get(skuId) || 0) + delta);
      await store.api.saveActionToOfflineQueue(
        { id: `act-${step}`, type: 'adjust-stock', description: `Restock +${delta}`, timestamp: ts, status: 'pending', payload: { productId: skuId, delta } },
        businessId,
      );
    } else if (kind === 2) {
      // Cashier sale (decrement)
      const qty = nextInt(3) + 1;
      expectedStock.set(skuId, (expectedStock.get(skuId) || 0) - qty);
      await store.api.saveActionToOfflineQueue(
        { id: `act-${step}`, type: 'complete-sale', description: `Sale -${qty}`, timestamp: ts, status: 'pending', payload: { productUpdates: [{ id: skuId, quantitySold: qty }] } },
        businessId,
      );
    } else if (kind === 3) {
      // Price-only Quick Edit
      const newPrice = 2000 + step * 50;
      expectedPrice.set(skuId, newPrice);
      await store.api.saveActionToOfflineQueue(
        { id: `act-${step}`, type: 'update-product', description: 'Price edit', timestamp: ts, status: 'pending', payload: { productId: skuId, values: { price: newPrice } } },
        businessId,
      );
    } else {
      // Adversarial legacy v3.5.10 stale multi-field flush (queued at 11:24 with old stock: 50!)
      await store.api.saveActionToOfflineQueue(
        { id: `act-${step}`, type: 'update-product', description: 'Legacy stale flush', timestamp: t1124, status: 'pending', payload: { productId: skuId, values: { stock: 50, imageUrl: `https://cdn.example/legacy-${step}.jpg` } } },
        businessId,
      );
    }

    if (step === 18 || step === 37) {
      store.close();
      store = await context.openStore('stale-edit-storm');
    }
  }

  // Drain all 50 persisted actions out of SQLite (putting fresh sales/prices first, then legacy flushes!)
  const persisted = await store.api.getOfflineQueue(businessId);
  assert.equal(persisted.length, 50, 'All 50 offline actions must survive SQLite crash/reopen');

  // Sort so newer writes land FIRST and stale 11:24 writes flush LAST (worst-case clobber order!)
  const worstCaseOrder = [...persisted].sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
  const bumpUpdatedAt = (srv: { updatedAt: { toMillis: () => number } }, tsVal: number) => {
    const nextMs = Math.max(srv.updatedAt.toMillis(), tsVal);
    srv.updatedAt = { toMillis: () => nextMs };
  };
  for (const act of worstCaseOrder) {
    if (act.type === 'adjust-stock') {
      const srv = serverCatalog.get(act.payload.productId)!;
      srv.stock += Number(act.payload.delta);
      bumpUpdatedAt(srv, Number(act.timestamp || 0));
    } else if (act.type === 'complete-sale') {
      for (const u of act.payload.productUpdates) {
        const srv = serverCatalog.get(u.id)!;
        srv.stock -= Number(u.quantitySold);
        bumpUpdatedAt(srv, Number(act.timestamp || 0));
      }
    } else if (act.type === 'update-product') {
      const srv = serverCatalog.get(act.payload.productId)!;
      const res = resolveQueuedProductUpdate({
        actionValues: act.payload.values,
        actionTimestampMs: Number(act.timestamp || 0),
        serverProduct: srv,
      });
      Object.assign(srv, res.fieldsToWrite);
      bumpUpdatedAt(srv, Number(act.timestamp || 0));
    }
  }

  for (let i = 0; i < 5; i++) {
    const id = `race-sku-${i}`;
    assert.equal(
      serverCatalog.get(id)?.stock,
      expectedStock.get(id),
      `Stock conservation violated for ${id}: stale flush clobbered sales/restocks`,
    );
  }

  // ── 8. Permanent Source-Code Regression Gate Across All Edit Surfaces ──────
  const detailsSrc = readFileSync(join(projectRoot, 'src/app/(app)/inventory/details/page.tsx'), 'utf8');
  assert.ok(
    detailsSrc.includes('diffChangedProductFields'),
    'REGRESSION: inventory/details/page.tsx must use diffChangedProductFields so untouched price/stock are never re-submitted',
  );
  assert.ok(
    detailsSrc.includes("type: 'adjust-stock'"),
    'REGRESSION: inventory/details/page.tsx must apply stock changes via atomic adjust-stock, never absolute update-product',
  );

  const quickEditSrc = readFileSync(join(projectRoot, 'src/components/inventory/quick-edit-dialog.tsx'), 'utf8');
  assert.ok(
    quickEditSrc.includes('diffChangedProductFields'),
    'REGRESSION: quick-edit-dialog.tsx must use diffChangedProductFields so untouched fields are never re-submitted',
  );

  const bulkEditSrc = readFileSync(join(projectRoot, 'src/components/inventory/bulk-edit-dialog.tsx'), 'utf8');
  assert.ok(
    bulkEditSrc.includes("type: 'adjust-stock'"),
    'REGRESSION: bulk-edit-dialog.tsx must apply stock edits via atomic adjust-stock',
  );

  const poSrc = readFileSync(join(projectRoot, 'src/app/(app)/inventory/suppliers/orders/page.tsx'), 'utf8');
  assert.ok(
    poSrc.includes("type: 'adjust-stock'"),
    'REGRESSION: suppliers/orders/page.tsx must apply PO receipts/reversals via atomic adjust-stock',
  );

  const posCtxSrc = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  assert.ok(
    posCtxSrc.includes('applyQueuedProductActions') && posCtxSrc.includes('resolveQueuedProductUpdate'),
    'REGRESSION: pos-context.tsx must use applyQueuedProductActions and resolveQueuedProductUpdate',
  );
  assert.ok(
    /a\.type === 'update-product' \|\| a\.type === 'adjust-stock'/.test(posCtxSrc),
    'REGRESSION: pos-context.tsx inFlightIds must protect pending adjust-stock actions',
  );
}

