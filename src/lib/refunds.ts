/**
 * Pure sale-refund arithmetic & validation shared across POS UI, offline queue,
 * reporting aggregates, Zen AI tools, proposal guards, and the Stress Test Lab.
 *
 * Pure module: no React, no Firestore, no wall-clock dependency (`now` is passed in).
 */

import type {
  BusinessInstance,
  Product,
  Receipt,
  RefundMethod,
  SaleRefundItem,
  SaleRefundRecord,
} from '@/types';
import { normalizeMultiplier } from '@/lib/uom';
import { isService } from '@/lib/product-kind';

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const num = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const REFUND_METHODS: RefundMethod[] = ['Cash', 'Bank Transfer', 'Card', 'Store Credit'];

export const REFUND_REASONS = [
  'Customer returned item',
  'Damaged or defective',
  'Wrong item sold',
  'Expired or near-expiry',
  'Price overcharge adjustment',
  'Order cancelled after payment',
  'Other',
] as const;

/**
 * Total monetary amount already refunded on a receipt.
 * Prefers the canonical `refunds[]` log when present and falls back to `refundedAmount`.
 */
export function receiptRefundedAmount(receipt: Partial<Receipt> | null | undefined): number {
  if (!receipt) return 0;
  const total = Math.max(0, num(receipt.total));
  const list = Array.isArray(receipt.refunds) ? receipt.refunds : [];
  if (list.length > 0) {
    const sum = list.reduce((acc, entry) => acc + Math.max(0, num(entry?.amount)), 0);
    return round2(Math.min(total, sum));
  }
  const explicit = Math.max(0, num(receipt.refundedAmount));
  if (explicit > 0) return round2(Math.min(total, explicit));
  if (receipt.status === 'refunded') return round2(total);
  return 0;
}

/**
 * Net retained revenue on a receipt after subtracting all issued refunds.
 * A fully refunded receipt returns 0; an un-refunded receipt returns `receipt.total`.
 */
export function receiptNetTotal(receipt: Partial<Receipt> | null | undefined): number {
  if (!receipt) return 0;
  const total = Math.max(0, num(receipt.total));
  const refunded = receiptRefundedAmount(receipt);
  return round2(Math.max(0, total - refunded));
}

/**
 * Net retained profit on a receipt, scaled proportionally to retained revenue.
 */
export function receiptNetProfit(receipt: Partial<Receipt> | null | undefined): number {
  if (!receipt) return 0;
  const rawProfit = num(receipt.profit);
  const total = Math.max(0, num(receipt.total));
  if (total <= 0) return 0;
  const refunded = receiptRefundedAmount(receipt);
  if (refunded <= 0) return round2(rawProfit);
  const retainedRatio = Math.max(0, Math.min(1, (total - refunded) / total));
  return round2(rawProfit * retainedRatio);
}

/**
 * Derive refund state cleanly from a receipt (works for both legacy and modern docs).
 */
export function receiptRefundStatus(
  receipt: Partial<Receipt> | null | undefined,
): 'none' | 'partially_refunded' | 'refunded' {
  if (!receipt) return 'none';
  if (receipt.status === 'refunded') return 'refunded';
  const total = Math.max(0, num(receipt.total));
  const refunded = receiptRefundedAmount(receipt);
  if (refunded <= 0) {
    return receipt.status === 'partially_refunded' ? 'partially_refunded' : 'none';
  }
  if (total > 0 && refunded >= total - 0.01) return 'refunded';
  return 'partially_refunded';
}

export function isReceiptFullyRefunded(receipt: Partial<Receipt> | null | undefined): boolean {
  return receiptRefundStatus(receipt) === 'refunded';
}

export function isReceiptPartiallyRefunded(receipt: Partial<Receipt> | null | undefined): boolean {
  return receiptRefundStatus(receipt) === 'partially_refunded';
}

export function isReceiptRefundedOrPartial(receipt: Partial<Receipt> | null | undefined): boolean {
  return receiptRefundStatus(receipt) !== 'none';
}

/**
 * True when a receipt represents collected/settled revenue (including partially
 * refunded sales, whose net takings are computed via `receiptNetTotal`).
 * Excludes unpaid/pending invoices and fully refunded sales.
 */
export function isRevenueReceipt(receipt: Partial<Receipt> | null | undefined): boolean {
  if (!receipt) return false;
  const status = receipt.status ?? 'paid';
  if (status === 'unpaid' || status === 'pending' || status === 'refunded') return false;
  return receiptNetTotal(receipt) > 0 || status === 'paid';
}

/**
 * Map of `lineIndex -> cumulative refunded quantity` across all refund entries on a receipt.
 * Falls back to matching by `productId` if a legacy/imported refund entry omitted `lineIndex`.
 */
export function receiptRefundedQtyByLine(receipt: Partial<Receipt> | null | undefined): Map<number, number> {
  const byLine = new Map<number, number>();
  if (!receipt || !Array.isArray(receipt.items) || !Array.isArray(receipt.refunds)) return byLine;

  const items = receipt.items;
  for (const refund of receipt.refunds) {
    if (!refund || !Array.isArray(refund.items)) continue;
    for (const ri of refund.items) {
      const qty = Math.max(0, num(ri?.quantity));
      if (qty <= 0) continue;

      if (typeof ri.lineIndex === 'number' && ri.lineIndex >= 0 && ri.lineIndex < items.length) {
        byLine.set(ri.lineIndex, round2((byLine.get(ri.lineIndex) ?? 0) + qty));
        continue;
      }

      // Fallback match by productId across matching lines
      let remaining = qty;
      for (let i = 0; i < items.length && remaining > 0; i++) {
        if (items[i]?.productId === ri.productId) {
          const sold = Math.max(0, num(items[i]?.quantity));
          const already = byLine.get(i) ?? 0;
          const cap = Math.max(0, sold - already);
          if (cap > 0) {
            const take = Math.min(cap, remaining);
            byLine.set(i, round2(already + take));
            remaining = round2(remaining - take);
          }
        }
      }
    }
  }
  return byLine;
}

/**
 * Remaining net sold quantity on a specific receipt line (original quantity minus returned units).
 */
export function receiptNetLineQty(receipt: Partial<Receipt> | null | undefined, lineIndex: number): number {
  if (!receipt || !Array.isArray(receipt.items)) return 0;
  const line = receipt.items[lineIndex];
  if (!line) return 0;
  const sold = Math.max(0, num(line.quantity));
  if (receipt.status === 'refunded' && (!Array.isArray(receipt.refunds) || receipt.refunds.length === 0)) {
    return 0;
  }
  const refunded = receiptRefundedQtyByLine(receipt).get(lineIndex) ?? 0;
  return round2(Math.max(0, sold - refunded));
}

export interface RefundableLine {
  lineIndex: number;
  productId: string;
  name: string;
  unit: string | null;
  multiplier: number;
  unitPrice: number;
  originalQuantity: number;
  alreadyRefundedQuantity: number;
  remainingQuantity: number;
}

/**
 * Every receipt line with its already-refunded and still-refundable quantities.
 */
export function receiptRemainingRefundableLines(
  receipt: Partial<Receipt> | null | undefined,
): RefundableLine[] {
  if (!receipt || !Array.isArray(receipt.items)) return [];
  const refundedMap = receiptRefundedQtyByLine(receipt);
  const fullLegacyRefund =
    receipt.status === 'refunded' && (!Array.isArray(receipt.refunds) || receipt.refunds.length === 0);

  return receipt.items.map((line, idx) => {
    const orig = Math.max(0, num(line?.quantity));
    const already = fullLegacyRefund ? orig : Math.min(orig, refundedMap.get(idx) ?? 0);
    return {
      lineIndex: idx,
      productId: String(line?.productId ?? ''),
      name: String(line?.name ?? 'Unknown item'),
      unit: line?.unit ?? null,
      multiplier: normalizeMultiplier(line?.multiplier),
      unitPrice: Math.max(0, num(line?.price)),
      originalQuantity: orig,
      alreadyRefundedQuantity: round2(already),
      remainingQuantity: round2(Math.max(0, orig - already)),
    };
  });
}

export interface RefundLineRequest {
  lineIndex: number;
  quantity: number;
}

export interface RestockLinePlan {
  productId: string;
  name: string;
  baseUnits: number;
}

export type RefundPlanResult =
  | {
      ok: true;
      refundRecord: SaleRefundRecord;
      isFullRefund: boolean;
      nextStatus: 'partially_refunded' | 'refunded';
      nextRefundedAmount: number;
      remainingAfter: number;
      restockByProduct: RestockLinePlan[];
      loyaltyPointsDelta: number;
      updatedReceipt: Receipt;
    }
  | {
      ok: false;
      reason: string;
    };

/**
 * Build a validated, deterministic refund plan for a full or partial sale return.
 *
 * Invariants enforced:
 * 1. Cannot refund an unpaid/pending invoice (no money collected — void/cancel instead).
 * 2. Cannot exceed remaining un-refunded quantity on any line (blocks double refunds).
 * 3. Returning ALL remaining units refunds the exact remaining `receiptNetTotal`
 *    (zero rounding penny drift across discounts and tax).
 * 4. Restock quantities ALWAYS multiply by `normalizeMultiplier(line.multiplier)` and
 *    respect `restock === true && receipt.stockDeducted !== false` (services are skipped).
 */
export function buildRefundPlan(params: {
  receipt: Receipt;
  /** Line quantities to refund. Pass `undefined` or `'full'` to refund all remaining items. */
  items?: RefundLineRequest[] | 'full';
  method: RefundMethod;
  reason: string;
  restock?: boolean;
  refundId: string;
  actor?: { id?: string; name?: string } | null;
  business?: Partial<BusinessInstance> | null;
  products?: Product[] | null;
  via?: 'pos' | 'zen-ai';
  now?: Date;
}): RefundPlanResult {
  const { receipt, method, refundId } = params;
  if (!receipt || !receipt.id) {
    return { ok: false, reason: 'Receipt not found.' };
  }

  if (receipt.status === 'unpaid' || receipt.status === 'pending') {
    return {
      ok: false,
      reason: 'This invoice has not been paid yet. Void or cancel it instead of issuing a refund.',
    };
  }

  const remainingTotal = receiptNetTotal(receipt);
  // If this sale was only partially paid, never refund more cash than the customer actually paid.
  const receiptTotalGross = Math.max(0, num(receipt.total));
  const paymentsList = Array.isArray(receipt.payments) ? receipt.payments : [];
  const recordedPaid =
    paymentsList.length > 0
      ? Math.min(receiptTotalGross, paymentsList.reduce((acc, entry) => acc + Math.max(0, num(entry?.amount)), 0))
      : typeof receipt.amountPaid === 'number' && Number.isFinite(receipt.amountPaid)
        ? Math.max(0, Math.min(receiptTotalGross, receipt.amountPaid))
        : null;
  const paidCap =
    recordedPaid !== null && (receipt.status === 'partially_paid' || recordedPaid < receiptTotalGross - 0.01)
      ? round2(Math.max(0, recordedPaid - receiptRefundedAmount(receipt)))
      : remainingTotal;
  const maxRefundableCash = Math.min(remainingTotal, paidCap);
  if (isReceiptFullyRefunded(receipt) || maxRefundableCash <= 0) {
    return { ok: false, reason: 'This sale has already been fully refunded.' };
  }

  const refundableLines = receiptRemainingRefundableLines(receipt);
  const totalRemainingUnits = refundableLines.reduce((s, l) => s + l.remainingQuantity, 0);
  if (totalRemainingUnits <= 0) {
    return { ok: false, reason: 'All items on this receipt have already been refunded.' };
  }

  const requestedList: RefundLineRequest[] =
    !params.items || params.items === 'full'
      ? refundableLines
          .filter((l) => l.remainingQuantity > 0)
          .map((l) => ({ lineIndex: l.lineIndex, quantity: l.remainingQuantity }))
      : params.items;

  if (!Array.isArray(requestedList) || requestedList.length === 0) {
    return { ok: false, reason: 'Select at least one item and quantity to refund.' };
  }

  // Merge duplicate lineIndex requests so the cap check cannot be bypassed.
  const qtyByLine = new Map<number, number>();
  for (const req of requestedList) {
    const idx = Number(req?.lineIndex);
    const qty = num(req?.quantity);
    if (!Number.isInteger(idx) || idx < 0 || idx >= refundableLines.length) {
      return { ok: false, reason: `Invalid receipt line index (${req?.lineIndex}).` };
    }
    if (qty <= 0) continue;
    qtyByLine.set(idx, round2((qtyByLine.get(idx) ?? 0) + qty));
  }

  if (qtyByLine.size === 0) {
    return { ok: false, reason: 'Select a quantity greater than zero to refund.' };
  }

  for (const [idx, qty] of qtyByLine.entries()) {
    const line = refundableLines[idx];
    if (qty > line.remainingQuantity + 0.0001) {
      return {
        ok: false,
        reason: `Cannot refund ${qty}× ${line.name} — only ${line.remainingQuantity} remaining un-refunded.`,
      };
    }
  }

  // Determine whether this refund returns every remaining unit on the receipt.
  const isReturningAllRemaining = refundableLines.every((line) => {
    const reqQty = qtyByLine.get(line.lineIndex) ?? 0;
    return reqQty >= line.remainingQuantity - 0.0001;
  });

  // Compute effective ratio from gross line values to net receipt total (covers tax & discount).
  const grossLineSubtotal = (receipt.items || []).reduce(
    (sum, it) => sum + Math.max(0, num(it?.price)) * Math.max(0, num(it?.quantity)),
    0,
  );
  const receiptTotal = Math.max(0, num(receipt.total));
  const effectiveRatio = grossLineSubtotal > 0 ? receiptTotal / grossLineSubtotal : 1;

  const productsById = new Map<string, Product>();
  for (const p of params.products || []) {
    if (p?.id) productsById.set(p.id, p);
  }

  const shouldRestock = params.restock !== false && receipt.stockDeducted !== false;
  const restockMap = new Map<string, RestockLinePlan>();
  const refundItems: SaleRefundItem[] = [];
  let rawSum = 0;

  for (const [idx, qty] of qtyByLine.entries()) {
    const line = refundableLines[idx];
    const prod = line.productId ? productsById.get(line.productId) : undefined;
    const isSvc = prod ? isService(prod as any) : false;
    const lineRestocked = shouldRestock && Boolean(line.productId) && !isSvc;
    const estAmount = round2(line.unitPrice * qty * effectiveRatio);
    rawSum = round2(rawSum + estAmount);

    refundItems.push({
      lineIndex: idx,
      productId: line.productId,
      name: line.name,
      quantity: qty,
      unit: line.unit,
      multiplier: line.multiplier,
      unitPrice: line.unitPrice,
      refundAmount: estAmount,
      restocked: lineRestocked,
    });

    if (lineRestocked) {
      const baseUnits = round2(qty * line.multiplier);
      if (baseUnits > 0) {
        const existing = restockMap.get(line.productId);
        if (existing) {
          existing.baseUnits = round2(existing.baseUnits + baseUnits);
        } else {
          restockMap.set(line.productId, {
            productId: line.productId,
            name: line.name,
            baseUnits,
          });
        }
      }
    }
  }

  // Exact remaining total on full refund prevents ₦0.01 rounding leftovers (and never refunds unpaid debt).
  const refundAmount = isReturningAllRemaining
    ? maxRefundableCash
    : round2(Math.min(maxRefundableCash, rawSum));

  if (refundAmount <= 0) {
    return { ok: false, reason: 'Calculated refund amount must be greater than zero.' };
  }

  // Adjust last item's display refundAmount by any tiny rounding residual so lines sum to refundAmount.
  if (refundItems.length > 0) {
    const lineSum = round2(refundItems.reduce((s, it) => s + it.refundAmount, 0));
    const drift = round2(refundAmount - lineSum);
    if (Math.abs(drift) > 0 && Math.abs(drift) <= 1) {
      const last = refundItems[refundItems.length - 1];
      last.refundAmount = round2(Math.max(0, last.refundAmount + drift));
    }
  }

  const alreadyRefunded = receiptRefundedAmount(receipt);
  const nextRefundedAmount = round2(Math.min(receiptTotal, alreadyRefunded + refundAmount));
  const remainingAfter = round2(Math.max(0, receiptTotal - nextRefundedAmount));
  const isFullRefund = remainingAfter <= 0.01 || isReturningAllRemaining;
  const nextStatus: 'partially_refunded' | 'refunded' = isFullRefund ? 'refunded' : 'partially_refunded';

  const nowDate = params.now ?? new Date();
  const createdAtIso = nowDate.toISOString();
  const cleanReason = String(params.reason ?? '').trim() || 'Customer returned item';
  const safeMethod: RefundMethod = REFUND_METHODS.includes(method) ? method : 'Cash';

  const refundRecord: SaleRefundRecord = {
    id: refundId,
    createdAt: createdAtIso,
    refundedBy: params.actor?.id,
    refundedByName: params.actor?.name || 'Staff',
    method: safeMethod,
    reason: cleanReason,
    amount: refundAmount,
    items: refundItems,
    restock: shouldRestock,
    via: params.via ?? 'pos',
  };

  // Pro-rata loyalty point reversal when loyalty program is active
  // Mirrors POS checkout & void math: `pointsEarned = Math.floor(amount * pointsPerUnit)`
  let loyaltyPointsDelta = 0;
  const loyaltyEnabled = Boolean(params.business?.settings?.loyaltyProgramEnabled);
  const pointsPerUnit = num(params.business?.settings?.pointsPerUnit);
  const hasRealCustomer = Boolean(
    receipt.customer?.id &&
      receipt.customer.id !== 'walk-in' &&
      receipt.customer.id.trim() !== '',
  );
  if (loyaltyEnabled && hasRealCustomer && pointsPerUnit > 0) {
    loyaltyPointsDelta = Math.floor(refundAmount * pointsPerUnit);
  }

  const existingRefunds = Array.isArray(receipt.refunds) ? receipt.refunds : [];
  const updatedReceipt: Receipt = {
    ...receipt,
    status: nextStatus,
    refundedAmount: nextRefundedAmount,
    refunds: [...existingRefunds, refundRecord],
    lastRefundedAt: createdAtIso,
  };

  return {
    ok: true,
    refundRecord,
    isFullRefund,
    nextStatus,
    nextRefundedAmount,
    remainingAfter,
    restockByProduct: Array.from(restockMap.values()),
    loyaltyPointsDelta,
    updatedReceipt,
  };
}
