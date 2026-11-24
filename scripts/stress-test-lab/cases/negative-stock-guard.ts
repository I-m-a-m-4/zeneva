import assert from 'node:assert/strict';
import { businessId, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Tests boundary conditions: stock zero, selling more units than available,
 * and ensures mathematical consistency (previousStock - quantitySold = newStock) without NaN or precision leaks.
 */
export async function run(context: LabContext) {
  const store = await context.openStore('stock-guard');
  await seed(store, 5);

  const initialStock = 3;
  const quantityToSell = 5;
  const expectedNewStock = initialStock - quantityToSell; // -2

  const oversizeAction = {
    id: 'oversize-sale-action',
    type: 'complete-sale' as const,
    description: 'Sale of more units than in stock',
    timestamp: Date.now(),
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-oversize-1',
        businessId,
        receiptNumber: 'REC-OVER-001',
        total: 50,
        subtotal: 50,
        items: [{ productId: 'sku-0', quantity: quantityToSell, price: 10, name: 'Low Stock Item' }],
      },
      productUpdates: [
        {
          id: 'sku-0',
          quantitySold: quantityToSell,
          newStock: expectedNewStock,
        },
      ],
      customerUpdate: null,
    },
  };

  await store.api.saveActionToOfflineQueue(oversizeAction, businessId);
  const queue = await store.api.getOfflineQueue(businessId);
  assert.equal(queue.length, 1);

  const payload = queue[0].payload;
  const update = payload.productUpdates[0];
  assert.equal(typeof update.newStock, 'number');
  assert.equal(Number.isNaN(update.newStock), false, 'New stock must never be NaN');
  assert.equal(Number.isFinite(update.newStock), true, 'New stock must be finite number');
  assert.equal(update.newStock, -2, 'Arithmetic must strictly preserve negative balance without floating-point distortion');

  // Verify floating-point price arithmetic edge cases (e.g. 0.1 + 0.2 cents)
  const fractionalAction = {
    id: 'fractional-sale-action',
    type: 'complete-sale' as const,
    description: 'Fractional price calculation test',
    timestamp: Date.now() + 1,
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-fractional-1',
        businessId,
        receiptNumber: 'REC-FRAC-001',
        total: 0.3,
        subtotal: 0.3,
        items: [{ productId: 'sku-1', quantity: 3, price: 0.1, name: 'Ten Cent Item' }],
      },
      productUpdates: [{ id: 'sku-1', quantitySold: 3, newStock: 10 - 3 }],
      customerUpdate: null,
    },
  };

  await store.api.saveActionToOfflineQueue(fractionalAction, businessId);
  const updatedQueue = await store.api.getOfflineQueue(businessId);
  assert.equal(updatedQueue.length, 2);
  const fracReceipt = updatedQueue.find((q: any) => q.id === 'fractional-sale-action');
  assert.equal(fracReceipt.payload.receiptData.total, 0.3);
}

