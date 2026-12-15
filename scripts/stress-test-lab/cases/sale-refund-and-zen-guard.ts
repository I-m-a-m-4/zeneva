import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectRoot } from '../session';
import {
  buildRefundPlan,
  isReceiptFullyRefunded,
  isRevenueReceipt,
  receiptNetLineQty,
  receiptNetProfit,
  receiptNetTotal,
  receiptRefundedAmount,
  receiptRefundStatus,
} from '../../../src/lib/refunds';
import { applyQueuedProductActions } from '../../../src/lib/product-write-guards';
import {
  aggregateItems,
  aggregateStaff,
  aggregateWholesaleInsights,
  summarisePeriod,
} from '../../../src/lib/reports-aggregates';
import {
  buildExpenseFromProposal,
  buildRefundFromProposal,
  buildSaleFromProposal,
  validateProposal,
} from '../../../src/components/ai-insights/proposal-guard';
import { selectActiveTools } from '../../../src/app/api/chat/tool-selection';
import { ZEN_TOOL_NAMES } from '../../../src/components/ai-insights/zen-status';
import type { Product, Receipt } from '../../../src/types';

export async function run() {
  const products: Product[] = [
    {
      id: 'prod-milk',
      businessId: 'biz-test',
      name: 'Peak Milk Tin',
      sku: 'PM-01',
      category: 'Dairy',
      price: 1000,
      wholesalePrice: 900,
      costPrice: 700,
      stock: 50,
      baseUnit: 'Tin',
      uomConversions: [
        { unitName: 'Carton', multiplier: 12, price: 11400, wholesalePrice: 10800 },
      ],
    } as any,
    {
      id: 'prod-oil',
      businessId: 'biz-test',
      name: 'Kings Oil 1L',
      sku: 'KO-01',
      category: 'Cooking',
      price: 3000,
      wholesalePrice: 2700,
      costPrice: 2200,
      stock: 20,
      baseUnit: 'Bottle',
    } as any,
  ];

  // 1. Partial refund + UoM pack multiplier restock + double-refund prevention
  const baseReceipt: Receipt = {
    id: 'rec-refund-1',
    businessId: 'biz-test',
    receiptNumber: 'REC-1001',
    items: [
      {
        productId: 'prod-milk',
        name: 'Peak Milk Tin',
        quantity: 2,
        unit: 'Carton',
        multiplier: 12,
        price: 11400,
        costPrice: 8400,
        unitCostIncludesMultiplier: true,
      },
      {
        productId: 'prod-oil',
        name: 'Kings Oil 1L',
        quantity: 3,
        unit: 'Bottle',
        multiplier: 1,
        price: 3000,
        costPrice: 2200,
        unitCostIncludesMultiplier: true,
      },
    ],
    customer: { id: 'cust-1', name: 'Ada Ventures', email: 'ada@example.com' },
    subtotal: 31800,
    tax: 0,
    discount: 1800,
    total: 30000,
    totalCost: 23400,
    profit: 6600,
    paymentMethod: 'Cash',
    status: 'paid',
    createdAt: new Date('2026-12-07T10:00:00Z'),
    createdBy: 'staff-1',
  };

  // Partial return of 1 Carton of Peak Milk (multiplier 12 -> 12 base units restocked)
  const partial1 = buildRefundPlan({
    receipt: baseReceipt,
    items: [{ lineIndex: 0, quantity: 1 }],
    method: 'Cash',
    reason: 'Customer returned unopened carton',
    restock: true,
    refundId: 'ref-p1',
    actor: { id: 'mgr-1', name: 'Manager' },
    products,
    now: new Date('2026-12-07T11:00:00Z'),
  });
  assert.equal(partial1.ok, true, 'Partial refund #1 must succeed');
  if (!partial1.ok) return;

  assert.equal(partial1.isFullRefund, false);
  assert.equal(partial1.nextStatus, 'partially_refunded');
  assert.equal(partial1.restockByProduct.length, 1);
  assert.equal(partial1.restockByProduct[0].productId, 'prod-milk');
  assert.equal(partial1.restockByProduct[0].baseUnits, 12, 'Must restock qty × UoM multiplier (1 × 12 = 12)');
  // Pro-rata with discount ratio (30000 / 31800) * 11400 = 10754.72
  assert.equal(partial1.refundRecord.amount, 10754.72);
  assert.equal(receiptRefundStatus(partial1.updatedReceipt), 'partially_refunded');
  assert.equal(receiptNetLineQty(partial1.updatedReceipt, 0), 1);
  assert.equal(receiptNetLineQty(partial1.updatedReceipt, 1), 3);
  assert.equal(isRevenueReceipt(partial1.updatedReceipt), true);

  // Double-refund guard: trying to refund 2 cartons when only 1 remains MUST fail
  const overRefund = buildRefundPlan({
    receipt: partial1.updatedReceipt,
    items: [{ lineIndex: 0, quantity: 2 }],
    method: 'Cash',
    reason: 'Duplicate attempt',
    restock: true,
    refundId: 'ref-bad',
    products,
  });
  assert.equal(overRefund.ok, false, 'Exceeding remaining refundable quantity must be blocked');

  // Second refund returns ALL remaining items (1 carton + 3 bottles) -> exact remaining total with ZERO penny drift
  const remainingFull = buildRefundPlan({
    receipt: partial1.updatedReceipt,
    items: 'full',
    method: 'Bank Transfer',
    reason: 'Damaged batch',
    restock: false, // Damaged goods: DO NOT restock!
    refundId: 'ref-p2',
    products,
    now: new Date('2026-12-07T12:00:00Z'),
  });
  assert.equal(remainingFull.ok, true, 'Remaining full refund must succeed');
  if (!remainingFull.ok) return;

  assert.equal(remainingFull.isFullRefund, true);
  assert.equal(remainingFull.nextStatus, 'refunded');
  assert.equal(remainingFull.remainingAfter, 0);
  assert.equal(remainingFull.nextRefundedAmount, 30000, 'Full refund must equal exact receipt total');
  assert.equal(remainingFull.restockByProduct.length, 0, 'restock: false must NOT restock damaged items');
  assert.equal(receiptNetTotal(remainingFull.updatedReceipt), 0);
  assert.equal(receiptNetProfit(remainingFull.updatedReceipt), 0);
  assert.equal(isReceiptFullyRefunded(remainingFull.updatedReceipt), true);
  assert.equal(isRevenueReceipt(remainingFull.updatedReceipt), false);

  // Third refund on fully refunded receipt MUST fail
  const thirdTry = buildRefundPlan({
    receipt: remainingFull.updatedReceipt,
    items: 'full',
    method: 'Cash',
    reason: 'Again',
    refundId: 'ref-p3',
    products,
  });
  assert.equal(thirdTry.ok, false, 'Refunding an already fully refunded receipt must fail');

  // 2. Historical migrated sale (`stockDeducted: false`) never restocks phantom inventory
  const importedReceipt: Receipt = { ...baseReceipt, id: 'rec-imp', stockDeducted: false };
  const importedPlan = buildRefundPlan({
    receipt: importedReceipt,
    items: 'full',
    method: 'Cash',
    reason: 'Historical return',
    restock: true,
    refundId: 'ref-imp',
    products,
  });
  assert.equal(importedPlan.ok, true);
  if (importedPlan.ok) {
    assert.equal(importedPlan.restockByProduct.length, 0, 'stockDeducted: false must suppress phantom restock');
  }

  // 3. Unpaid invoice cannot be physically cash-refunded, BUT CAN be returned with `deduct_debt` to reduce customer debt
  const unpaidInvoice: Receipt = { ...baseReceipt, id: 'inv-1', paymentMethod: 'Invoice', status: 'unpaid', amountPaid: 0, balanceDue: 30000 };
  const unpaidPlan = buildRefundPlan({
    receipt: unpaidInvoice,
    items: 'full',
    method: 'Cash',
    reason: 'Cancel',
    refundId: 'ref-inv',
    products,
  });
  assert.equal(unpaidPlan.ok, false, 'Unpaid invoices cannot be physically refunded as cash');

  // 3b. Returning 1 Carton on unpaid ₦30,000 invoice via `deduct_debt` reduces debt & restocks without handing out cash
  const unpaidDebtReturn = buildRefundPlan({
    receipt: unpaidInvoice,
    items: [{ lineIndex: 0, quantity: 1 }],
    method: 'Debt Credit',
    settlementMode: 'deduct_debt',
    reason: 'Customer returned unopened carton from credit bill',
    restock: true,
    refundId: 'ref-inv-debt-1',
    products,
    now: new Date('2026-12-07T11:30:00Z'),
  });
  assert.equal(unpaidDebtReturn.ok, true, 'Unpaid invoice return with deduct_debt must succeed');
  if (unpaidDebtReturn.ok) {
    assert.equal(unpaidDebtReturn.debtReduced, 10754.72);
    assert.equal(unpaidDebtReturn.cashReturned, 0, 'Unpaid debt-credit return must hand out ₦0 physical cash');
    assert.equal(unpaidDebtReturn.nextBalanceDue, 19245.28, 'Remaining debt must drop from ₦30,000 by exact returned value');
    assert.equal(unpaidDebtReturn.nextStatus, 'unpaid');
    assert.equal(unpaidDebtReturn.restockByProduct[0]?.baseUnits, 12);
    assert.equal(unpaidDebtReturn.refundRecord.method, 'Debt Credit');
  }

  // 3c. Returning ALL remaining items on unpaid invoice via `deduct_debt` clears debt to ₦0 and marks refunded
  if (unpaidDebtReturn.ok) {
    const unpaidFullReturn = buildRefundPlan({
      receipt: unpaidDebtReturn.updatedReceipt,
      items: 'full',
      method: 'Debt Credit',
      settlementMode: 'deduct_debt',
      reason: 'Customer returned rest of order',
      restock: true,
      refundId: 'ref-inv-debt-2',
      products,
      now: new Date('2026-12-07T12:30:00Z'),
    });
    assert.equal(unpaidFullReturn.ok, true);
    if (unpaidFullReturn.ok) {
      assert.equal(unpaidFullReturn.nextBalanceDue, 0);
      assert.equal(unpaidFullReturn.cashReturned, 0);
      assert.equal(unpaidFullReturn.nextStatus, 'refunded');
    }
  }

  // 4. Optimistic product stock overlay applies pending refund-receipt restocks
  const overlayed = applyQueuedProductActions(products, [
    { type: 'refund-receipt', payload: { restockByProduct: partial1.restockByProduct } },
  ]);
  assert.equal(overlayed.find((p) => p.id === 'prod-milk')?.stock, 62, '50 + 12 optimistic restock');
  assert.equal(overlayed.find((p) => p.id === 'prod-oil')?.stock, 20);

  // 5. Reports aggregates reflect net revenue & net units after refunds
  const summaryPartial = summarisePeriod([partial1.updatedReceipt], products);
  assert.equal(summaryPartial.revenue, receiptNetTotal(partial1.updatedReceipt));
  assert.equal(summaryPartial.refundedAmount, receiptRefundedAmount(partial1.updatedReceipt));
  assert.equal(summaryPartial.refundedSales, 1);
  // 1 remaining carton (12 base units) + 3 bottles (3 base units) = 15 base units
  assert.equal(summaryPartial.units, 15);

  const summaryFull = summarisePeriod([remainingFull.updatedReceipt], products);
  assert.equal(summaryFull.revenue, 0);
  assert.equal(summaryFull.units, 0);

  const itemsAgg = aggregateItems([partial1.updatedReceipt], products);
  assert.equal(itemsAgg.items.find((i) => i.productId === 'prod-milk')?.units, 12);
  const staffAgg = aggregateStaff([remainingFull.updatedReceipt], []);
  assert.equal(staffAgg[0].revenue, 0);
  const wsAgg = aggregateWholesaleInsights([remainingFull.updatedReceipt], products, []);
  assert.equal(wsAgg.retail.revenue, 0);

  // 6. Zen AI proposal-guard: UoM + Wholesale sale, Refund proposal, Wholesale price, Invoice paid, Expense
  const saleBuilt = buildSaleFromProposal(
    {
      type: 'PROPOSAL',
      action: 'RECORD_SALE',
      paymentMethod: 'Bank Transfer',
      priceTier: 'wholesale',
      items: [{ productId: 'prod-milk', quantity: 2, unit: 'Carton', multiplier: 12, priceTier: 'wholesale' }],
      total: 21600,
    },
    { products, customers: [], business: { settings: { defaultTaxRate: 0 } }, businessId: 'biz-test', userId: 'u1', isAdmin: true },
  );
  assert.equal(saleBuilt.ok, true, 'Wholesale UoM sale must build cleanly');
  if (saleBuilt.ok) {
    assert.equal(saleBuilt.payload.receiptData.total, 21600, '2 cartons × ₦10,800 wholesale');
    assert.equal(saleBuilt.payload.receiptData.priceTier, 'wholesale');
    assert.equal(saleBuilt.payload.receiptData.items[0].multiplier, 12);
    assert.equal(saleBuilt.payload.receiptData.items[0].costPrice, 8400, '700 × 12 scaled unit cost');
    assert.equal(saleBuilt.payload.productUpdates[0].quantitySold, 24, '2 × 12 = 24 base units deducted');
  }

  // Wholesale price change validation
  const wsPriceOk = validateProposal(
    {
      type: 'PROPOSAL',
      action: 'PRICE_CHANGE',
      priceType: 'wholesale',
      productId: 'prod-milk',
      currentValue: 900,
      newValue: 950,
    },
    { products, customers: [] },
  );
  assert.equal(wsPriceOk.ok, true, 'Wholesale price change above cost must pass');

  // Refund proposal live re-validation
  const refundProposal = {
    type: 'PROPOSAL',
    action: 'REFUND_SALE',
    receiptId: baseReceipt.id,
    receiptNumber: baseReceipt.receiptNumber,
    isFullRefund: false,
    items: partial1.refundRecord.items,
    refundAmount: partial1.refundRecord.amount,
    refundMethod: 'Cash',
    restock: true,
    reason: 'Returned carton',
  };
  assert.equal(validateProposal(refundProposal, { products, customers: [], receipts: [baseReceipt] }).ok, true);
  const builtRefund = buildRefundFromProposal(refundProposal, {
    receipts: [baseReceipt],
    products,
    business: { settings: {} },
    businessId: 'biz-test',
    userId: 'u1',
    userName: 'Owner',
  });
  assert.equal(builtRefund.ok, true);
  // Stale check: if receipt is already fully refunded live, guard MUST reject!
  const staleRefund = buildRefundFromProposal(refundProposal, {
    receipts: [remainingFull.updatedReceipt],
    products,
    business: { settings: {} },
    businessId: 'biz-test',
    userId: 'u1',
    userName: 'Owner',
  });
  assert.equal(staleRefund.ok, false, 'Stale refund proposal against already-refunded receipt must be rejected');

  // Mark invoice paid guard
  assert.equal(
    validateProposal(
      { type: 'PROPOSAL', action: 'MARK_INVOICE_PAID', receiptId: unpaidInvoice.id, receiptNumber: 'REC-1001' },
      { products, customers: [], receipts: [unpaidInvoice] },
    ).ok,
    true,
  );
  assert.equal(
    validateProposal(
      { type: 'PROPOSAL', action: 'MARK_INVOICE_PAID', receiptId: baseReceipt.id, receiptNumber: 'REC-1001' },
      { products, customers: [], receipts: [baseReceipt] },
    ).ok,
    false,
    'Already-paid receipt cannot be marked paid again',
  );

  // Record expense guard + payload builder
  const expProp = {
    type: 'PROPOSAL',
    action: 'RECORD_EXPENSE',
    amount: 15000,
    category: 'utilities',
    description: 'Generator diesel',
    paymentMethod: 'cash',
    deductionSource: 'revenue',
  };
  assert.equal(validateProposal(expProp, { products, customers: [] }).ok, true);
  const expBuilt = buildExpenseFromProposal(expProp, { businessId: 'biz-test', userId: 'u1', userName: 'Owner' });
  assert.equal(expBuilt.ok, true);
  if (expBuilt.ok) {
    assert.equal(expBuilt.payload.amount, 15000);
    assert.equal(expBuilt.payload.deductFromCashDrawer, true);
  }

  // 7. Zen AI tool-selection routing includes all new tools on matching user intents
  const refundTools = selectActiveTools('refund receipt #REC-1001 for customer', '', '/receipts', ZEN_TOOL_NAMES);
  assert.ok(refundTools.includes('proposeRefund'), 'Refund intent must expose proposeRefund');
  assert.ok(refundTools.includes('getRefundSummary'), 'Refund intent must expose getRefundSummary');

  const expenseTools = selectActiveTools('log an expense of 15000 for generator fuel', '', '/expenses', ZEN_TOOL_NAMES);
  assert.ok(expenseTools.includes('proposeRecordExpense'), 'Expense intent must expose proposeRecordExpense');

  const invoiceTools = selectActiveTools('mark invoice #INV-22 as paid', '', '/invoices', ZEN_TOOL_NAMES);
  assert.ok(invoiceTools.includes('proposeMarkInvoicePaid'), 'Invoice paid intent must expose proposeMarkInvoicePaid');

  // 8. Firestore security rules guard: receipt refund updates require void_sales and keep core fields immutable
  const rulesSrc = readFileSync(join(projectRoot, 'firestore.rules'), 'utf8');
  const receiptRuleStart = rulesSrc.indexOf('match /receipts/{receiptId}');
  assert.ok(receiptRuleStart !== -1, 'firestore.rules must define match /receipts/{receiptId}');
  const nextRuleStart = rulesSrc.indexOf('match /customers/{customerId}', receiptRuleStart);
  const receiptRuleBlock = rulesSrc.slice(receiptRuleStart, nextRuleStart > receiptRuleStart ? nextRuleStart : receiptRuleStart + 3000);
  assert.ok(
    receiptRuleBlock.includes("hasPermission('void_sales')") &&
      receiptRuleBlock.includes("hasOnly(['status', 'refundedAmount', 'refunds', 'lastRefundedAt', 'balanceDue', 'amountPaid', 'updatedAt'])"),
    'Receipt refund rule must require void_sales and strictly limit mutable keys to refund & balance fields',
  );
  assert.ok(
    !receiptRuleBlock.includes("hasOnly(['status', 'total'"),
    'Receipt update rule must never allow mutating total or items',
  );
}
