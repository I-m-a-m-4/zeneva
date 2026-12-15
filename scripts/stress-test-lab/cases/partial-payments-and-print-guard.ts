import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Customer, Product, Receipt } from '../../../src/types';
import {
  allocateCustomerDepositFIFO,
  buildInitialPosPaymentState,
  buildPaymentPlan,
  computeCustomerAccountSummary,
  hasReceiptBalanceDue,
  isCreditOrInvoiceReceipt,
  isReceiptPartiallyPaid,
  receiptAmountPaid,
  receiptBalanceDue,
  receiptNetCollected,
  receiptPaymentStatus,
} from '../../../src/lib/payments';
import { buildRefundPlan } from '../../../src/lib/refunds';
import { computeCustomerSegments } from '../../../src/lib/customer-segments';
import { buildInvoiceDebtors } from '../../../src/components/invoices/invoice-analytics';
import { computeChannelTotals } from '../../../src/components/receipts/receipt-analytics';
import {
  buildPaymentFromProposal,
  validateProposal,
} from '../../../src/components/ai-insights/proposal-guard';
import { selectActiveTools } from '../../../src/app/api/chat/tool-selection';
import { ZEN_TOOL_NAMES } from '../../../src/components/ai-insights/zen-status';
import { projectRoot } from '../session';

export async function run() {
  const now = new Date('2026-12-09T10:00:00Z');
  const product: Product = {
    id: 'prod-1',
    businessId: 'biz-test',
    name: 'LED Solar Floodlight 200W',
    sku: 'LED-200W',
    category: 'Lighting',
    price: 35000,
    costPrice: 24000,
    stock: 20,
    categoryType: 'product',
  };
  const customer: Customer = {
    id: 'cust-1',
    businessId: 'biz-test',
    name: 'Chinedu Okafor',
    email: 'chinedu@example.com',
    phone: '08031234567',
  };

  // 1. Exact client scenario: ₦35,000 sale, paid ₦30,000 Cash, owes ₦5,000
  const initPartial = buildInitialPosPaymentState({
    total: 35000,
    amountPaid: 30000,
    paymentMethod: 'Cash',
    paymentIdPrefix: 'pay_init_1',
    actor: { id: 'u1', name: 'Cashier' },
    now,
  });
  assert.equal(initPartial.status, 'partially_paid');
  assert.equal(initPartial.amountPaid, 30000);
  assert.equal(initPartial.balanceDue, 5000);
  assert.equal(initPartial.payments.length, 1);
  assert.equal(initPartial.payments[0].method, 'Cash');

  const partialReceipt: Receipt = {
    id: 'rec-partial-1',
    businessId: 'biz-test',
    receiptNumber: 'REC-3500',
    items: [
      {
        productId: product.id,
        name: product.name,
        quantity: 1,
        price: 35000,
        costPrice: 24000,
      },
    ],
    customer: { id: customer.id, name: customer.name, email: customer.email },
    subtotal: 35000,
    tax: 0,
    discount: 0,
    total: 35000,
    totalCost: 24000,
    profit: 11000,
    paymentMethod: 'Cash',
    status: initPartial.status,
    amountPaid: initPartial.amountPaid,
    balanceDue: initPartial.balanceDue,
    payments: initPartial.payments,
    lastPaymentAt: initPartial.lastPaymentAt,
    createdAt: now.toISOString(),
  };

  assert.equal(receiptAmountPaid(partialReceipt), 30000);
  assert.equal(receiptBalanceDue(partialReceipt), 5000);
  assert.equal(receiptNetCollected(partialReceipt), 30000);
  assert.equal(isReceiptPartiallyPaid(partialReceipt), true);
  assert.equal(hasReceiptBalanceDue(partialReceipt), true);
  assert.equal(isCreditOrInvoiceReceipt(partialReceipt), true);
  assert.equal(receiptPaymentStatus(partialReceipt), 'partially_paid');

  // 2. Debtors, customer segments, and till channel totals must use balanceDue & collected cash
  const debtors = buildInvoiceDebtors([partialReceipt], [customer], 'Walk-in', now.getTime());
  assert.equal(debtors.length, 1);
  assert.equal(debtors[0].dueAmount, 5000, 'Debtor ledger must show ₦5,000 owed, not full ₦35,000');

  const seg = computeCustomerSegments({ customers: [customer], receipts: [partialReceipt], now });
  const cMetrics = seg.byCustomerId.get(customer.id);
  assert.ok(cMetrics, 'Customer metrics must exist');
  assert.equal(cMetrics.outstanding, 5000, 'Customer segment outstanding must be ₦5,000');
  assert.ok(cMetrics.segments.includes('owing'), 'Partially paid balance must tag customer as owing');

  const channelsBefore = computeChannelTotals([partialReceipt]);
  assert.equal(channelsBefore.cash, 30000, 'Cash till must reflect ₦30,000 collected, not ₦35,000 gross');
  assert.equal(channelsBefore.transfer, 0);

  // 3. Follow-up installment: ₦2,000 via Bank Transfer -> ₦3,000 left
  const inst1 = buildPaymentPlan({
    receipt: partialReceipt,
    amount: 2000,
    method: 'Bank Transfer',
    note: 'Part balance transfer',
    paymentId: 'pay_2',
    actor: { id: 'u1', name: 'Manager' },
    via: 'invoices',
    now: new Date('2026-12-10T10:00:00Z'),
  });
  if (!inst1.ok) throw new Error(inst1.reason);
  assert.equal(inst1.isFullSettlement, false);
  assert.equal(inst1.nextStatus, 'partially_paid');
  assert.equal(inst1.nextAmountPaid, 32000);
  assert.equal(inst1.nextBalanceDue, 3000);

  // Overpayment must be blocked
  const overpay = buildPaymentPlan({
    receipt: inst1.updatedReceipt,
    amount: 3500,
    method: 'Cash',
    paymentId: 'pay_over',
    now,
  });
  assert.equal(overpay.ok, false, 'Overpayment above remaining balance must be blocked');

  // Final installment: ₦3,000 via Bank Transfer -> fully paid, ₦0 owed
  const inst2 = buildPaymentPlan({
    receipt: inst1.updatedReceipt,
    amount: 3000,
    method: 'Bank Transfer',
    paymentId: 'pay_3',
    now: new Date('2026-12-11T10:00:00Z'),
  });
  if (!inst2.ok) throw new Error(inst2.reason);
  assert.equal(inst2.isFullSettlement, true);
  assert.equal(inst2.nextStatus, 'paid');
  assert.equal(inst2.nextAmountPaid, 35000);
  assert.equal(inst2.nextBalanceDue, 0);
  assert.equal(receiptBalanceDue(inst2.updatedReceipt), 0);

  // Channel totals across mixed payments: ₦30,000 Cash + ₦5,000 Bank Transfer
  const channelsAfter = computeChannelTotals([inst2.updatedReceipt]);
  assert.equal(channelsAfter.cash, 30000);
  assert.equal(channelsAfter.transfer, 5000);

  // Cannot pay an already-settled receipt again
  const duplicatePay = buildPaymentPlan({
    receipt: inst2.updatedReceipt,
    amount: 100,
    method: 'Cash',
    paymentId: 'pay_dup',
    now,
  });
  assert.equal(duplicatePay.ok, false, 'Already-paid receipt must reject further payments');

  // 4. Split-tender partial payment
  const splitPartial = buildInitialPosPaymentState({
    total: 35000,
    amountPaid: 30000,
    paymentMethod: 'Split',
    splitPayments: [
      { method: 'Cash', amount: 20000 },
      { method: 'Bank Transfer', amount: 10000 },
    ],
    paymentIdPrefix: 'pay_split',
    now,
  });
  assert.equal(splitPartial.status, 'partially_paid');
  assert.equal(splitPartial.balanceDue, 5000);
  assert.equal(splitPartial.payments.length, 2);
  assert.equal(splitPartial.payments[0].amount, 20000);
  assert.equal(splitPartial.payments[1].amount, 10000);

  // 5. Refunding a partially paid sale caps physical cash refunded at actually paid cash (₦30,000, not ₦35,000)
  //    while wiping the remaining ₦5,000 unpaid debt as Debt Credit so balanceDue drops cleanly to ₦0.
  const refundOnPartial = buildRefundPlan({
    receipt: partialReceipt,
    items: 'full',
    method: 'Cash',
    reason: 'Customer returned item',
    restock: true,
    refundId: 'ref_partial_cap',
    products: [product],
    now,
  });
  assert.equal(refundOnPartial.ok, true);
  if (refundOnPartial.ok) {
    assert.equal(refundOnPartial.cashReturned, 30000, 'Cannot refund unpaid ₦5,000 debt as physical cash');
    assert.equal(refundOnPartial.debtReduced, 5000, 'Unpaid ₦5,000 debt must be cleared as debt reduction');
    assert.equal(refundOnPartial.refundRecord.amount, 35000, 'Total returned goods value is ₦35,000');
    assert.equal(refundOnPartial.nextStatus, 'refunded');
    assert.equal(receiptBalanceDue(refundOnPartial.updatedReceipt), 0, 'Refunded sale must clear remaining balance');
    assert.equal(receiptNetCollected(refundOnPartial.updatedReceipt), 0, 'Net cash held must drop to ₦0 after returning ₦30,000');
  }

  // 5b. Two-option settlement on a partially-paid multi-item bill (Total ₦100k, Paid ₦60k, Owed ₦40k):
  //     (i) Return ₦25k choosing "Deduct from Customer Debt" -> debt drops ₦40k -> ₦15k, ₦0 physical cash out.
  //     (ii) Return ₦50k choosing "Deduct from Customer Debt" -> clears ₦40k debt AND returns ₦10k excess cash.
  //     (iii) Return ₦25k choosing "Return Physical Change" -> hands ₦25k cash, debt stays ₦40k, follow-up ₦40k payment settles to ₦0.
  const partPaid100k: Receipt = {
    ...partialReceipt,
    id: 'rec-part-100k',
    receiptNumber: 'REC-100K',
    items: [
      { productId: product.id, name: 'Item A', quantity: 2, price: 25000, costPrice: 15000 },
      { productId: product.id, name: 'Item B', quantity: 2, price: 25000, costPrice: 15000 },
    ],
    subtotal: 100000,
    total: 100000,
    status: 'partially_paid',
    amountPaid: 60000,
    balanceDue: 40000,
    payments: [{ id: 'p-init', amount: 60000, method: 'Cash', createdAt: now.toISOString() }],
  };

  const optDeduct25k = buildRefundPlan({
    receipt: partPaid100k,
    items: [{ lineIndex: 0, quantity: 1 }],
    method: 'Debt Credit',
    settlementMode: 'deduct_debt',
    reason: 'Returned 1x Item A against debt',
    restock: true,
    refundId: 'ref-dd-25k',
    products: [product],
    now,
  });
  assert.equal(optDeduct25k.ok, true);
  if (optDeduct25k.ok) {
    assert.equal(optDeduct25k.debtReduced, 25000);
    assert.equal(optDeduct25k.cashReturned, 0);
    assert.equal(optDeduct25k.nextBalanceDue, 15000);
    assert.equal(receiptBalanceDue(optDeduct25k.updatedReceipt), 15000);
    assert.equal(receiptNetCollected(optDeduct25k.updatedReceipt), 60000);
    assert.equal(optDeduct25k.nextStatus, 'partially_paid');
  }

  const optDeduct50k = buildRefundPlan({
    receipt: partPaid100k,
    items: [{ lineIndex: 0, quantity: 2 }],
    method: 'Cash',
    settlementMode: 'deduct_debt',
    reason: 'Returned 2x Item A (clears 40k debt + 10k cash change)',
    restock: true,
    refundId: 'ref-dd-50k',
    products: [product],
    now,
  });
  assert.equal(optDeduct50k.ok, true);
  if (optDeduct50k.ok) {
    assert.equal(optDeduct50k.debtReduced, 40000);
    assert.equal(optDeduct50k.cashReturned, 10000);
    assert.equal(optDeduct50k.nextBalanceDue, 0);
    assert.equal(receiptBalanceDue(optDeduct50k.updatedReceipt), 0);
    assert.equal(receiptNetCollected(optDeduct50k.updatedReceipt), 50000);
    assert.equal(optDeduct50k.nextStatus, 'partially_refunded');
  }

  const optCash25k = buildRefundPlan({
    receipt: partPaid100k,
    items: [{ lineIndex: 0, quantity: 1 }],
    method: 'Cash',
    settlementMode: 'cash_refund',
    reason: 'Customer requested physical cash back',
    restock: true,
    refundId: 'ref-cash-25k',
    products: [product],
    now,
  });
  assert.equal(optCash25k.ok, true);
  if (optCash25k.ok) {
    assert.equal(optCash25k.debtReduced, 0);
    assert.equal(optCash25k.cashReturned, 25000);
    assert.equal(optCash25k.nextBalanceDue, 40000, 'Physical cash return keeps unpaid ₦40,000 debt intact');
    assert.equal(receiptBalanceDue(optCash25k.updatedReceipt), 40000);
    assert.equal(receiptNetCollected(optCash25k.updatedReceipt), 35000);
    assert.equal(optCash25k.nextStatus, 'partially_paid');
    // Subsequent ₦40,000 payment must settle the invoice cleanly to ₦0 / paid
    const settleAfterCashReturn = buildPaymentPlan({
      receipt: optCash25k.updatedReceipt,
      amount: 40000,
      method: 'Bank Transfer',
      paymentId: 'pay-after-cash-ref',
      now,
    });
    assert.equal(settleAfterCashReturn.ok, true, 'Paying remaining ₦40k after cash refund must succeed');
    if (settleAfterCashReturn.ok) {
      assert.equal(settleAfterCashReturn.nextBalanceDue, 0);
      assert.equal(settleAfterCashReturn.nextStatus, 'paid');
    }
  }

  // 6. Zen AI proposal guard + tool selection for RECORD_PAYMENT
  const payProposal = {
    type: 'PROPOSAL',
    action: 'RECORD_PAYMENT',
    receiptId: partialReceipt.id,
    receiptNumber: partialReceipt.receiptNumber,
    amount: 5000,
    paymentMethod: 'Bank Transfer',
  };
  assert.equal(
    validateProposal(payProposal, { products: [product], customers: [customer], receipts: [partialReceipt] }).ok,
    true,
  );
  assert.equal(
    validateProposal({ ...payProposal, amount: 6000 }, { products: [product], customers: [customer], receipts: [partialReceipt] }).ok,
    false,
    'Guard must block RECORD_PAYMENT exceeding live balance',
  );
  const builtPay = buildPaymentFromProposal(payProposal, {
    receipts: [partialReceipt],
    businessId: 'biz-test',
    userId: 'u1',
    userName: 'Owner',
  });
  assert.equal(builtPay.ok, true);
  if (builtPay.ok) {
    assert.equal(builtPay.payload.paymentRecord.amount, 5000);
    assert.equal(builtPay.payload.paymentRecord.via, 'zen-ai');
  }

  const routedTools = selectActiveTools(
    'Chinedu just paid 3000 of his balance via transfer, record payment',
    '',
    '/invoices',
    ZEN_TOOL_NAMES,
  );
  assert.ok(routedTools.includes('proposeRecordPayment'), 'Partial payment intent must expose proposeRecordPayment');

  // 7. Firestore rules guard for partial-payment fields
  const rulesSrc = readFileSync(join(projectRoot, 'firestore.rules'), 'utf8');
  const receiptRuleStart = rulesSrc.indexOf('match /receipts/{receiptId}');
  const nextRuleStart = rulesSrc.indexOf('match /customers/{customerId}', receiptRuleStart);
  const receiptRuleBlock = rulesSrc.slice(receiptRuleStart, nextRuleStart);
  assert.ok(
    receiptRuleBlock.includes("hasPermission('record_sales')") &&
      receiptRuleBlock.includes("hasOnly(['status', 'amountPaid', 'balanceDue', 'payments', 'lastPaymentAt', 'updatedAt'])"),
    'Receipt rule must permit record_sales staff to update only payment/settlement fields',
  );

  // 8. Receipt & Invoice Print CSS / DOM invariants (prevents Desktop & thermal print breakage regressions)
  const globalsCss = readFileSync(join(projectRoot, 'src/app/globals.css'), 'utf8');
  const printStart = globalsCss.indexOf('@media print');
  assert.ok(printStart !== -1, 'globals.css must define @media print');
  const printBlock = globalsCss.slice(printStart, printStart + 4500);
  assert.ok(
    printBlock.includes('body.is-desktop') && printBlock.includes('.tauri-window') && printBlock.includes('overflow: visible !important'),
    '@media print must reset desktop/Tauri overflow: hidden locks so receipts do not clip',
  );
  assert.ok(
    printBlock.includes('body:has(.print-receipt)'),
    '@media print must isolate .print-receipt from sidebars, backdrops, and background tables',
  );
  assert.ok(
    !printBlock.includes('position: absolute !important'),
    '@media print must NOT use position: absolute on .print-receipt (breaks multi-page & drawer printing)',
  );

  const reviewSrc = readFileSync(join(projectRoot, 'src/app/(app)/sales/pos/review/page.tsx'), 'utf8');
  assert.ok(
    reviewSrc.includes('setCompletedReceipt') && !reviewSrc.includes('isMobile ? 1500 : 3000'),
    'POS review page must freeze completedReceipt during print and never wipe cart after 3s mid-print',
  );

  const tauriWrapperSrc = readFileSync(join(projectRoot, 'src/components/desktop/TauriWrapper.tsx'), 'utf8');
  assert.ok(
    tauriWrapperSrc.includes('h-9 w-full shrink-0 no-print'),
    'TauriWrapper titlebar spacer must have no-print class',
  );
  assert.ok(
    tauriWrapperSrc.includes("'--tauri-title-height', '2.25rem'") &&
      globalsCss.includes('html.is-desktop-tauri') &&
      globalsCss.includes('--tauri-title-height: 2.25rem'),
    'Desktop Tauri must expose --tauri-title-height on :root so Radix portals stay below the title bar',
  );

  const sheetSrc = readFileSync(join(projectRoot, 'src/components/ui/sheet.tsx'), 'utf8');
  assert.ok(
    sheetSrc.includes('top-[var(--tauri-title-height,0px)]') &&
      sheetSrc.includes('h-[calc(100%-var(--tauri-title-height,0px))]'),
    'Radix SheetContent must start below the Desktop title bar so receipt drawer headers are never clipped',
  );

  // 9. Customer Account Balance Brought Forward (B/F) on Invoices — exact Innolight scenarios:
  //    Customer owes ₦10,000 old debt:
  //    (a) Buys ₦15,000 on Invoice (paid ₦0) -> Previous ₦10,000 + Current ₦15,000 = Total ₦25,000
  //    (b) Buys ₦15,000 and pays today's ₦15,000 in full -> Previous ₦10,000 + Current ₦0 = Total ₦10,000
  //    (c) Buys ₦15,000 and pays ₦5,000 partial -> Previous ₦10,000 + Current ₦10,000 = Total ₦20,000
  //    (d) Walk-in customer never aggregates other walk-ins' debts -> Previous ₦0
  const oldDebtInvoice: Receipt = {
    ...partialReceipt,
    id: 'inv-old-10k',
    receiptNumber: 'INV-OLD-1',
    total: 10000,
    subtotal: 10000,
    paymentMethod: 'Invoice',
    status: 'unpaid',
    amountPaid: 0,
    balanceDue: 10000,
    payments: [],
    createdAt: '2026-12-01T10:00:00Z',
  };
  const newUnpaid15k: Receipt = {
    ...oldDebtInvoice,
    id: 'inv-new-15k',
    receiptNumber: 'INV-NEW-2',
    total: 15000,
    subtotal: 15000,
    balanceDue: 15000,
    createdAt: '2026-12-10T12:00:00Z',
  };
  const bfUnpaid = computeCustomerAccountSummary({
    customerId: customer.id,
    receipts: [oldDebtInvoice, newUnpaid15k],
    currentReceipt: newUnpaid15k,
  });
  assert.equal(bfUnpaid.previousBalance, 10000);
  assert.equal(bfUnpaid.currentBalanceDue, 15000);
  assert.equal(bfUnpaid.totalAccountBalance, 25000, '10k old debt + 15k new unpaid invoice must sum to 25k');

  const newPaidToday15k: Receipt = {
    ...newUnpaid15k,
    id: 'rec-paid-today-15k',
    paymentMethod: 'Cash',
    status: 'paid',
    amountPaid: 15000,
    balanceDue: 0,
    createdAt: '2026-12-10T12:05:00Z',
  };
  const bfPaidToday = computeCustomerAccountSummary({
    customerId: customer.id,
    receipts: [oldDebtInvoice, newPaidToday15k],
    currentReceipt: newPaidToday15k,
  });
  assert.equal(bfPaidToday.previousBalance, 10000);
  assert.equal(bfPaidToday.currentBalanceDue, 0);
  assert.equal(bfPaidToday.totalAccountBalance, 10000, 'Paying today’s 15k must still reflect the 10k old debt');

  const newPartPaid15k: Receipt = {
    ...newUnpaid15k,
    id: 'inv-part-15k',
    status: 'partially_paid',
    amountPaid: 5000,
    balanceDue: 10000,
    createdAt: '2026-12-10T12:10:00Z',
  };
  const bfPartPaid = computeCustomerAccountSummary({
    customerId: customer.id,
    receipts: [oldDebtInvoice, newPartPaid15k],
    currentReceipt: newPartPaid15k,
  });
  assert.equal(bfPartPaid.previousBalance, 10000);
  assert.equal(bfPartPaid.currentBalanceDue, 10000);
  assert.equal(bfPartPaid.totalAccountBalance, 20000);

  // Viewing the OLDER invoice should NOT count a newer future bill as "previous" debt
  const bfOlderView = computeCustomerAccountSummary({
    customerId: customer.id,
    receipts: [oldDebtInvoice, newUnpaid15k],
    currentReceipt: oldDebtInvoice,
  });
  assert.equal(bfOlderView.previousBalance, 0, 'Older invoice must not count newer future bills as previous balance');

  // Walk-in customer must NEVER inherit other customers' or walk-in balances
  const walkInUnpaid: Receipt = {
    ...oldDebtInvoice,
    id: 'walkin-1',
    customer: { id: 'walk-in', name: 'Walk-in', email: '' },
  };
  const bfWalkIn = computeCustomerAccountSummary({
    customerId: 'walk-in',
    receipts: [walkInUnpaid],
    currentReceipt: { ...newUnpaid15k, id: 'walkin-2', customer: { id: 'walk-in', name: 'Walk-in', email: '' } },
  });
  assert.equal(bfWalkIn.previousBalance, 0, 'Walk-in must never sum previous debt across anonymous walk-ins');

  // 10. Instant debt popup, B/F opt-out toggle (`includePreviousBalance`), and Cash Change vs Part-Payment guard
  const posCustomerSrc = readFileSync(join(projectRoot, 'src/app/(app)/sales/pos/customer/page.tsx'), 'utf8');
  assert.ok(
    posCustomerSrc.includes('debtByCustomerId') && posCustomerSrc.includes('debtAlertCustomer') && posCustomerSrc.includes('Customer Has Outstanding Debt'),
    'POS customer picker must display unpaid debt badges and pop up an instant debt alert when selecting a debtor',
  );
  assert.ok(
    posCustomerSrc.includes('includePreviousBalance'),
    'POS customer debt popup must let cashiers toggle whether old debt (B/F) reflects on the invoice',
  );

  const posPaymentSrc = readFileSync(join(projectRoot, 'src/app/(app)/sales/pos/payment/page.tsx'), 'utf8');
  assert.ok(
    !posPaymentSrc.includes('id="amountReceived"') && !posPaymentSrc.includes('Change to Return'),
    'POS Payment page must not render the confusing Cash Amount Received / Change to Return calculator box',
  );

  const invoiceDetailsSrc = readFileSync(join(projectRoot, 'src/app/invoice/details/page.tsx'), 'utf8');
  assert.ok(
    reviewSrc.includes('includePreviousBalance') && invoiceDetailsSrc.includes('includePreviousBalance === false ? 0'),
    'POS review & Invoice details must respect includePreviousBalance: false opt-out',
  );

  // 11. Customer-level FIFO lump-sum debt deposit allocator (exact Nurse Grace Oguu 4-invoice scenario: ₦448,200 total)
  const graceInvoices: Receipt[] = [
    { ...oldDebtInvoice, id: 'g-4', receiptNumber: 'rec-da83328e', total: 239000, balanceDue: 239000, createdAt: '2026-12-14T16:11:17Z' },
    { ...oldDebtInvoice, id: 'g-1', receiptNumber: 'PK-P2D-0025', total: 123300, balanceDue: 123300, createdAt: '2026-12-07T11:45:51Z' },
    { ...oldDebtInvoice, id: 'g-3', receiptNumber: 'rec-ecedcbc8', total: 16900, balanceDue: 16900, createdAt: '2026-12-10T12:30:20Z' },
    { ...oldDebtInvoice, id: 'g-2', receiptNumber: 'rec-deb8d497', total: 69000, balanceDue: 69000, createdAt: '2026-12-10T11:17:40Z' },
  ];

  const fifo100k = allocateCustomerDepositFIFO({ unpaidReceipts: graceInvoices, depositAmount: 100000 });
  assert.equal(fifo100k.totalDebtBefore, 448200);
  assert.equal(fifo100k.totalApplied, 100000);
  assert.equal(fifo100k.remainingDebtAfter, 348200);
  assert.equal(fifo100k.excessAmount, 0);
  assert.equal(fifo100k.allocations.length, 1, '₦100,000 applies strictly to the oldest bill first');
  assert.equal(fifo100k.allocations[0].receipt.id, 'g-1');
  assert.equal(fifo100k.allocations[0].appliedAmount, 100000);
  assert.equal(fifo100k.allocations[0].remainingDue, 23300);
  assert.equal(fifo100k.allocations[0].willClear, false);

  const fifo200k = allocateCustomerDepositFIFO({ unpaidReceipts: graceInvoices, depositAmount: 200000 });
  assert.equal(fifo200k.totalApplied, 200000);
  assert.equal(fifo200k.remainingDebtAfter, 248200);
  assert.equal(fifo200k.allocations.length, 3, '₦200,000 clears oldest 2 bills and partially pays 3rd');
  assert.equal(fifo200k.allocations[0].receipt.id, 'g-1');
  assert.equal(fifo200k.allocations[0].appliedAmount, 123300);
  assert.equal(fifo200k.allocations[0].willClear, true);
  assert.equal(fifo200k.allocations[1].receipt.id, 'g-2');
  assert.equal(fifo200k.allocations[1].appliedAmount, 69000);
  assert.equal(fifo200k.allocations[1].willClear, true);
  assert.equal(fifo200k.allocations[2].receipt.id, 'g-3');
  assert.equal(fifo200k.allocations[2].appliedAmount, 7700);
  assert.equal(fifo200k.allocations[2].remainingDue, 9200);

  // Source guards for Customer Deposit UI, Debt-Reducing Refund UI, and Customer Details stale-merge fix
  const custDetailsSrc = readFileSync(join(projectRoot, 'src/app/(app)/customers/details/page.tsx'), 'utf8');
  assert.ok(
    custDetailsSrc.includes('CollectCustomerDebtDialog') &&
      custDetailsSrc.includes('ProcessRefundDialog') &&
      custDetailsSrc.includes('byId.set(m.id, m)'),
    'Customer Details must provide CollectCustomerDebtDialog, ProcessRefundDialog, and live receipt map overwrite (no stale debt)',
  );
  const refundDialogSrc = readFileSync(join(projectRoot, 'src/components/receipts/process-refund-dialog.tsx'), 'utf8');
  assert.ok(
    refundDialogSrc.includes("settlementMode === 'deduct_debt'") &&
      refundDialogSrc.includes('Deduct from Customer Debt') &&
      refundDialogSrc.includes('Return Physical Change'),
    'ProcessRefundDialog must offer both Deduct from Customer Debt and Return Physical Change options',
  );
}
