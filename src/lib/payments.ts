/**
 * Pure partial-payment & balance-tracking arithmetic shared across POS checkout,
 * receipts, invoices, customer debt ledgers, offline queue, Zen AI tools,
 * proposal guards, and the Stress Test Lab.
 *
 * Pure module: no React, no Firestore, no wall-clock dependency (`now` is passed in).
 */

import type { PaymentRecordMethod, Receipt, SalePaymentRecord } from '@/types';
import { receiptCashRefundedAmount, receiptNetTotal, receiptRefundStatus } from '@/lib/refunds';

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const num = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const PAYMENT_RECORD_METHODS: PaymentRecordMethod[] = ['Cash', 'Bank Transfer', 'Card'];

export function normalizePaymentRecordMethod(method: any): PaymentRecordMethod {
  const s = String(method || '').trim().toLowerCase();
  if (s.includes('transfer') || s.includes('bank')) return 'Bank Transfer';
  if (s.includes('card') || s.includes('pos')) return 'Card';
  return 'Cash';
}

/**
 * Total cumulative amount paid by the customer toward a receipt/invoice.
 *
 * Precedence:
 * 1. Explicit `payments[]` append-only log when non-empty (capped at `total`).
 * 2. Explicit `amountPaid` field when finite & defined (capped at `[0, total]`).
 * 3. Legacy fallback: `'unpaid'` / `'pending'` -> `0`; otherwise `total`.
 */
export function receiptAmountPaid(receipt: Partial<Receipt> | null | undefined): number {
  if (!receipt) return 0;
  const total = Math.max(0, num(receipt.total));
  const list = Array.isArray(receipt.payments) ? receipt.payments : [];
  if (list.length > 0) {
    const sum = list.reduce((acc, entry) => acc + Math.max(0, num(entry?.amount)), 0);
    // If legacy doc was later marked paid without a final payment entry, honor status === 'paid'
    if (receipt.status === 'paid' && receipt.balanceDue === 0 && sum < total - 0.01) {
      return round2(total);
    }
    return round2(Math.min(total, sum));
  }
  if (typeof receipt.amountPaid === 'number' && Number.isFinite(receipt.amountPaid)) {
    return round2(Math.max(0, Math.min(total, receipt.amountPaid)));
  }
  const status = receipt.status;
  if (status === 'unpaid' || status === 'pending') return 0;
  if (!status && receipt.paymentMethod === 'Invoice') return 0;
  return round2(total);
}

/**
 * Net cash/value actually retained by the store (amount paid minus physical cash refunds returned).
 * Debt-credit returns reduce `receiptNetTotal` without reducing cash held.
 */
export function receiptNetCollected(receipt: Partial<Receipt> | null | undefined): number {
  if (!receipt) return 0;
  const paid = receiptAmountPaid(receipt);
  const cashRefunded = receiptCashRefundedAmount(receipt);
  return round2(Math.max(0, paid - cashRefunded));
}

/**
 * Remaining unpaid balance owed by the customer on this receipt/invoice.
 * Always `0` for fully paid or fully refunded receipts.
 *
 * Accounting identity: `balanceDue = max(0, receiptNetTotal - receiptNetCollected)`.
 * - Debt-credit return reduces `netTotal` while keeping `netCollected` fixed -> debt shrinks!
 * - Physical cash refund reduces both `netTotal` and `netCollected` equally -> debt stays unchanged!
 */
export function receiptBalanceDue(receipt: Partial<Receipt> | null | undefined): number {
  if (!receipt) return 0;
  if (receipt.status === 'refunded' || receiptRefundStatus(receipt) === 'refunded') return 0;
  const netOwed = receiptNetTotal(receipt);
  const netCollected = receiptNetCollected(receipt);
  const due = round2(Math.max(0, netOwed - netCollected));
  return due <= 0.01 ? 0 : due;
}

/**
 * True when a receipt has received a partial payment and still carries an unpaid balance.
 */
export function isReceiptPartiallyPaid(receipt: Partial<Receipt> | null | undefined): boolean {
  if (!receipt) return false;
  if (receipt.status === 'refunded') return false;
  const paid = receiptAmountPaid(receipt);
  const due = receiptBalanceDue(receipt);
  return paid > 0.009 && due > 0.009;
}

/**
 * True when the customer still owes money on this receipt/invoice (either unpaid or partially paid).
 */
export function hasReceiptBalanceDue(receipt: Partial<Receipt> | null | undefined): boolean {
  return receiptBalanceDue(receipt) > 0.009;
}

/**
 * True when a receipt belongs in the Invoices / Credit Balances ledger:
 * either an Invoice, or any sale with an outstanding balance, or a sale that was
 * settled across partial-payment installments.
 */
export function isCreditOrInvoiceReceipt(receipt: Partial<Receipt> | null | undefined): boolean {
  if (!receipt) return false;
  if (receipt.paymentMethod === 'Invoice') return true;
  if (receipt.status === 'partially_paid' || receipt.status === 'unpaid' || receipt.status === 'pending') {
    return true;
  }
  if (hasReceiptBalanceDue(receipt)) return true;
  if (Array.isArray(receipt.payments) && receipt.payments.length > 0) return true;
  return false;
}

/**
 * Normalized payment/settlement status derived cleanly from receipt fields.
 */
export function receiptPaymentStatus(
  receipt: Partial<Receipt> | null | undefined,
): 'paid' | 'partially_paid' | 'unpaid' | 'pending' | 'partially_refunded' | 'refunded' {
  if (!receipt) return 'paid';
  const refundState = receiptRefundStatus(receipt);
  if (refundState === 'refunded') return 'refunded';

  const due = receiptBalanceDue(receipt);
  if (due > 0.01) {
    const netCollected = receiptNetCollected(receipt);
    if (netCollected > 0.009) return 'partially_paid';
    if (receipt.status === 'pending') return 'pending';
    return 'unpaid';
  }

  if (refundState === 'partially_refunded') return 'partially_refunded';
  return 'paid';
}

/**
 * Build initial partial-payment fields for POS checkout when the customer pays less
 * than the full sale total (e.g. paid ₦30,000 on a ₦35,000 sale -> owes ₦5,000).
 */
export function buildInitialPosPaymentState(params: {
  total: number;
  amountPaid: number;
  paymentMethod: Receipt['paymentMethod'];
  splitPayments?: { method: string; amount: number }[];
  paymentIdPrefix: string;
  actor?: { id?: string; name?: string } | null;
  now?: Date;
}): {
  status: 'paid' | 'partially_paid' | 'unpaid';
  amountPaid: number;
  balanceDue: number;
  payments: SalePaymentRecord[];
  lastPaymentAt?: string;
} {
  const total = round2(Math.max(0, num(params.total)));
  const paid = round2(Math.max(0, Math.min(total, num(params.amountPaid))));
  const due = round2(Math.max(0, total - paid));
  const createdAtIso = (params.now ?? new Date()).toISOString();

  if (paid <= 0.009) {
    return {
      status: total > 0 ? 'unpaid' : 'paid',
      amountPaid: 0,
      balanceDue: total,
      payments: [],
    };
  }

  const payments: SalePaymentRecord[] = [];
  if (params.paymentMethod === 'Split' && Array.isArray(params.splitPayments) && params.splitPayments.length > 0) {
    let remainingToAllocate = paid;
    params.splitPayments.forEach((leg, idx) => {
      const legAmt = round2(Math.max(0, num(leg?.amount)));
      if (legAmt <= 0 || remainingToAllocate <= 0) return;
      const alloc = round2(Math.min(legAmt, remainingToAllocate));
      remainingToAllocate = round2(remainingToAllocate - alloc);
      payments.push({
        id: `${params.paymentIdPrefix}_${idx + 1}`,
        amount: alloc,
        method: normalizePaymentRecordMethod(leg.method),
        createdAt: createdAtIso,
        ...(params.actor?.id ? { recordedBy: params.actor.id } : {}),
        recordedByName: params.actor?.name || 'Staff',
        note: due > 0.01 ? 'Initial partial payment at POS' : 'Initial payment at POS',
        via: 'pos',
      });
    });
  }

  if (payments.length === 0) {
    payments.push({
      id: `${params.paymentIdPrefix}_1`,
      amount: paid,
      method: normalizePaymentRecordMethod(params.paymentMethod === 'Invoice' ? 'Cash' : params.paymentMethod),
      createdAt: createdAtIso,
      ...(params.actor?.id ? { recordedBy: params.actor.id } : {}),
      recordedByName: params.actor?.name || 'Staff',
      note: due > 0.01 ? 'Initial partial payment at POS' : 'Initial payment at POS',
      via: 'pos',
    });
  }

  const finalBalance = due <= 0.01 ? 0 : due;
  return {
    status: finalBalance === 0 ? 'paid' : 'partially_paid',
    amountPaid: finalBalance === 0 ? total : paid,
    balanceDue: finalBalance,
    payments,
    lastPaymentAt: createdAtIso,
  };
}

export type PaymentPlanResult =
  | {
      ok: true;
      paymentRecord: SalePaymentRecord;
      isFullSettlement: boolean;
      nextStatus: 'paid' | 'partially_paid';
      nextAmountPaid: number;
      nextBalanceDue: number;
      updatedReceipt: Receipt;
    }
  | {
      ok: false;
      reason: string;
    };

/**
 * Build a validated, deterministic follow-up payment plan for an unpaid invoice
 * or partially paid sale.
 *
 * Invariants enforced:
 * 1. Cannot record payment on a refunded or already-paid receipt (`balanceDue <= 0`).
 * 2. Amount must be > 0 and <= remaining `balanceDue` (blocks accidental overpayment).
 * 3. Paying within ₦0.01 of remaining `balanceDue` snaps cleanly to `'paid'` / `balanceDue: 0`.
 */
export function buildPaymentPlan(params: {
  receipt: Receipt;
  amount: number;
  method: PaymentRecordMethod;
  note?: string;
  paymentId: string;
  actor?: { id?: string; name?: string } | null;
  via?: 'pos' | 'invoices' | 'receipts' | 'customers' | 'zen-ai';
  now?: Date;
}): PaymentPlanResult {
  const { receipt, paymentId } = params;
  if (!receipt || !receipt.id) {
    return { ok: false, reason: 'Receipt or invoice not found.' };
  }

  if (receipt.status === 'refunded' || receiptRefundStatus(receipt) === 'refunded') {
    return { ok: false, reason: 'Cannot record payment on a refunded sale.' };
  }

  const currentBalance = receiptBalanceDue(receipt);
  if (currentBalance <= 0.01) {
    return { ok: false, reason: 'This sale or invoice is already fully paid.' };
  }

  const rawAmount = round2(num(params.amount));
  if (rawAmount <= 0) {
    return { ok: false, reason: 'Payment amount must be greater than zero.' };
  }

  if (rawAmount > currentBalance + 0.01) {
    return {
      ok: false,
      reason: `Payment amount (${rawAmount.toLocaleString()}) exceeds remaining balance due (${currentBalance.toLocaleString()}).`,
    };
  }

  const appliedAmount = rawAmount >= currentBalance - 0.01 ? currentBalance : rawAmount;
  const currentPaid = receiptAmountPaid(receipt);
  const netOwed = receiptNetTotal(receipt);
  const cashRefunded = receiptCashRefundedAmount(receipt);
  const nextAmountPaid = round2(Math.min(round2(netOwed + cashRefunded), currentPaid + appliedAmount));
  const nextNetCollected = round2(Math.max(0, nextAmountPaid - cashRefunded));
  const rawRemaining = round2(Math.max(0, netOwed - nextNetCollected));
  const isFullSettlement = rawRemaining <= 0.01;
  const nextBalanceDue = isFullSettlement ? 0 : rawRemaining;
  const nextStatus: 'paid' | 'partially_paid' = isFullSettlement ? 'paid' : 'partially_paid';

  const nowDate = params.now ?? new Date();
  const createdAtIso = nowDate.toISOString();
  const safeMethod = normalizePaymentRecordMethod(params.method);
  const cleanNote = String(params.note ?? '').trim() || undefined;

  const paymentRecord: SalePaymentRecord = {
    id: paymentId,
    amount: appliedAmount,
    method: safeMethod,
    createdAt: createdAtIso,
    ...(params.actor?.id ? { recordedBy: params.actor.id } : {}),
    recordedByName: params.actor?.name || 'Staff',
    ...(cleanNote ? { note: cleanNote } : {}),
    via: params.via ?? 'invoices',
  };

  const existingPayments = Array.isArray(receipt.payments) ? receipt.payments : [];
  const updatedReceipt: Receipt = {
    ...receipt,
    status: nextStatus,
    amountPaid: nextAmountPaid,
    balanceDue: nextBalanceDue,
    payments: [...existingPayments, paymentRecord],
    lastPaymentAt: createdAtIso,
  };

  return {
    ok: true,
    paymentRecord,
    isFullSettlement,
    nextStatus,
    nextAmountPaid,
    nextBalanceDue,
    updatedReceipt,
  };
}

function toComparableTimestampMs(raw: any): number {
  if (!raw) return 0;
  if (raw instanceof Date) {
    const t = raw.getTime();
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof raw?.toMillis === 'function') {
    const t = raw.toMillis();
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof raw?.toDate === 'function') {
    const t = raw.toDate()?.getTime?.();
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof raw?.seconds === 'number') {
    return raw.seconds * 1000 + Math.round((raw.nanoseconds || 0) / 1e6);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const t = Date.parse(raw);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

export function resolveReceiptCustomerId(
  receipt: Partial<Receipt> | null | undefined,
): string | null {
  if (!receipt) return null;
  const candidate = String(receipt.customer?.id || receipt.customerId || '').trim();
  if (!candidate) return null;
  const lower = candidate.toLowerCase();
  if (lower === 'walk-in' || lower === 'walk-in customer' || lower === 'walkin') return null;
  return candidate;
}

export interface CustomerAccountBalanceSummary {
  /** Unpaid balance carried forward from older open invoices/bills of this customer. */
  previousBalance: number;
  /** Remaining unpaid balance on the current invoice/sale (`0` if today's bill was paid in full). */
  currentBalanceDue: number;
  /** Combined running account balance (`previousBalance + currentBalanceDue`). */
  totalAccountBalance: number;
  /** Count of older open invoices/bills contributing to `previousBalance`. */
  openPreviousInvoicesCount: number;
}

/**
 * Computes a customer's brought-forward (B/F) old debt and combined running total
 * for display on invoices and POS checkout.
 *
 * Examples:
 * - Old debt ₦10,000 + new ₦15,000 unpaid invoice -> previous ₦10,000, current ₦15,000, total ₦25,000.
 * - Old debt ₦10,000 + new ₦15,000 paid in full -> previous ₦10,000, current ₦0, total ₦10,000.
 * - Walk-in customer -> always `previousBalance: 0` (never aggregates unrelated walk-ins).
 */
export function computeCustomerAccountSummary(params: {
  customerId?: string | null;
  receipts?: ReadonlyArray<Partial<Receipt>> | null;
  currentReceipt?: Partial<Receipt> | null;
  now?: Date;
}): CustomerAccountBalanceSummary {
  const currentBalanceDue = params.currentReceipt ? receiptBalanceDue(params.currentReceipt) : 0;
  const rawCustId = String(params.customerId || resolveReceiptCustomerId(params.currentReceipt) || '').trim();
  const normalizedCustId =
    rawCustId &&
    rawCustId.toLowerCase() !== 'walk-in' &&
    rawCustId.toLowerCase() !== 'walk-in customer' &&
    rawCustId.toLowerCase() !== 'walkin'
      ? rawCustId
      : null;

  if (!normalizedCustId) {
    return {
      previousBalance: 0,
      currentBalanceDue,
      totalAccountBalance: currentBalanceDue,
      openPreviousInvoicesCount: 0,
    };
  }

  const allReceipts = Array.isArray(params.receipts) ? params.receipts : null;
  if (allReceipts && allReceipts.length > 0) {
    const currentId = params.currentReceipt?.id;
    const isPreview = !currentId || currentId === 'temp-id';
    const currentMs = isPreview
      ? (params.now ? params.now.getTime() : Number.MAX_SAFE_INTEGER)
      : toComparableTimestampMs(params.currentReceipt?.createdAt) || Number.MAX_SAFE_INTEGER;

    let previousBalance = 0;
    let openPreviousInvoicesCount = 0;

    for (const other of allReceipts) {
      if (!other) continue;
      if (currentId && other.id === currentId) continue;
      if (resolveReceiptCustomerId(other) !== normalizedCustId) continue;

      const due = receiptBalanceDue(other);
      if (due <= 0.009) continue;

      if (!isPreview) {
        const otherMs = toComparableTimestampMs(other.createdAt);
        // Only count invoices/sales created on or before this invoice as "previous debt"
        if (otherMs > 0 && otherMs > currentMs) continue;
      }

      previousBalance = round2(previousBalance + due);
      openPreviousInvoicesCount += 1;
    }

    return {
      previousBalance,
      currentBalanceDue,
      totalAccountBalance: round2(previousBalance + currentBalanceDue),
      openPreviousInvoicesCount,
    };
  }

  // Fallback for shared public invoice links where full store receipts are not loaded
  const snapPrev = round2(Math.max(0, num(params.currentReceipt?.previousCustomerBalance)));
  return {
    previousBalance: snapPrev,
    currentBalanceDue,
    totalAccountBalance: round2(snapPrev + currentBalanceDue),
    openPreviousInvoicesCount: snapPrev > 0 ? 1 : 0,
  };
}

export interface CustomerDepositAllocationLine {
  receipt: Receipt;
  previousDue: number;
  appliedAmount: number;
  remainingDue: number;
  willClear: boolean;
}

export interface CustomerDepositAllocationPlan {
  totalDebtBefore: number;
  totalApplied: number;
  remainingDebtAfter: number;
  excessAmount: number;
  allocations: CustomerDepositAllocationLine[];
}

/**
 * Pure FIFO allocator for lump-sum customer debt deposits (e.g. a customer owes
 * ₦448,200 across 4 unpaid bills and deposits ₦100,000 or ₦200,000).
 *
 * Always pays off the oldest open invoice first, rolling any remainder to the
 * next oldest invoice cleanly with zero penny drift.
 */
export function allocateCustomerDepositFIFO(params: {
  unpaidReceipts: ReadonlyArray<Receipt>;
  depositAmount: number;
}): CustomerDepositAllocationPlan {
  const open = (params.unpaidReceipts || [])
    .map((receipt) => ({
      receipt,
      due: receiptBalanceDue(receipt),
      createdMs: toComparableTimestampMs(receipt.createdAt),
    }))
    .filter((entry) => entry.due > 0.009)
    .sort((a, b) => {
      if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
      return String(a.receipt.id).localeCompare(String(b.receipt.id));
    });

  const totalDebtBefore = round2(open.reduce((s, e) => s + e.due, 0));
  let remaining = round2(Math.max(0, num(params.depositAmount)));
  const allocations: CustomerDepositAllocationLine[] = [];

  for (const entry of open) {
    if (remaining <= 0.009) break;
    const take = remaining >= entry.due - 0.01 ? entry.due : round2(Math.min(entry.due, remaining));
    const remAfter = round2(Math.max(0, entry.due - take));
    const willClear = remAfter <= 0.01;
    allocations.push({
      receipt: entry.receipt,
      previousDue: entry.due,
      appliedAmount: take,
      remainingDue: willClear ? 0 : remAfter,
      willClear,
    });
    remaining = round2(Math.max(0, remaining - take));
  }

  const totalApplied = round2(allocations.reduce((s, a) => s + a.appliedAmount, 0));
  const rawRemainingDebt = round2(Math.max(0, totalDebtBefore - totalApplied));
  const remainingDebtAfter = rawRemainingDebt <= 0.01 ? 0 : rawRemainingDebt;
  const excessAmount = remaining <= 0.01 ? 0 : remaining;

  return {
    totalDebtBefore,
    totalApplied,
    remainingDebtAfter,
    excessAmount,
    allocations,
  };
}
