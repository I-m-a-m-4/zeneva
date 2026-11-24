import assert from 'node:assert/strict';
import { businessId, products, seed } from '../seed-catalog';
import type { LabContext } from '../sqlite-harness';

/**
 * Tests multi-branch retail operations: verifies actions and queues tagged with Branch A (e.g. Ikeja)
 * remain segregated and never leak into Branch B (e.g. VI).
 */
export async function run(context: LabContext) {
  const store = await context.openStore('branch-isolation');
  await seed(store, 20);

  const branchA = 'branch-ikeja-001';
  const branchB = 'branch-vi-002';

  const saleBranchA = {
    id: 'action-branch-a-1',
    type: 'complete-sale' as const,
    description: 'Sale performed at Branch A',
    timestamp: Date.now(),
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-branch-a-1',
        businessId,
        branchId: branchA,
        receiptNumber: 'REC-A-001',
        total: 150,
        subtotal: 150,
        items: [{ productId: 'sku-0', quantity: 2, price: 75, name: 'Item at A' }],
      },
      productUpdates: [{ id: 'sku-0', quantitySold: 2, newStock: 18, branchId: branchA }],
      customerUpdate: null,
    },
  };

  const saleBranchB = {
    id: 'action-branch-b-1',
    type: 'complete-sale' as const,
    description: 'Sale performed at Branch B',
    timestamp: Date.now() + 1,
    status: 'pending' as const,
    payload: {
      receiptData: {
        id: 'rec-branch-b-1',
        businessId,
        branchId: branchB,
        receiptNumber: 'REC-B-001',
        total: 80,
        subtotal: 80,
        items: [{ productId: 'sku-1', quantity: 1, price: 80, name: 'Item at B' }],
      },
      productUpdates: [{ id: 'sku-1', quantitySold: 1, newStock: 19, branchId: branchB }],
      customerUpdate: null,
    },
  };

  await store.api.saveActionToOfflineQueue(saleBranchA, businessId);
  await store.api.saveActionToOfflineQueue(saleBranchB, businessId);

  const allQueue = await store.api.getOfflineQueue(businessId);
  assert.equal(allQueue.length, 2);

  // Assert branch tagging integrity
  const actionA = allQueue.find((a: any) => a.id === 'action-branch-a-1');
  const actionB = allQueue.find((a: any) => a.id === 'action-branch-b-1');

  assert.equal(actionA.payload.receiptData.branchId, branchA, 'Branch A receipt must preserve its branchId');
  assert.equal(actionB.payload.receiptData.branchId, branchB, 'Branch B receipt must preserve its branchId');

  // Verify branchId is distinct and never crossed
  assert.notEqual(actionA.payload.receiptData.branchId, actionB.payload.receiptData.branchId);

  // Remove Branch A action and verify Branch B action remains unaffected
  await store.api.removeActionFromOfflineQueue(actionA.id);
  const remaining = await store.api.getOfflineQueue(businessId);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'action-branch-b-1', 'Branch B action must remain intact when Branch A action is removed');
}

