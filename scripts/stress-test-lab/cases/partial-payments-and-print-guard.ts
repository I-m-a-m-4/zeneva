import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Customer, Product, Receipt } from '../../../src/types';
import {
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

  // 5. Refunding a partially paid sale caps cash refunded at actually paid cash (₦30,000, not ₦35,000)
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
    assert.equal(refundOnPartial.refundRecord.amount, 30000, 'Cannot refund unpaid ₦5,000 debt as cash');
    assert.equal(refundOnPartial.nextStatus, 'refunded');
    assert.equal(receiptBalanceDue(refundOnPartial.updatedReceipt), 0, 'Refunded sale must clear remaining balance');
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
}
