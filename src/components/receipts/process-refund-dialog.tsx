'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  RotateCcw,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { usePOS } from '@/context/pos-context';
import {
  buildRefundPlan,
  receiptNetTotal,
  receiptRefundedAmount,
  receiptRemainingRefundableLines,
  REFUND_METHODS,
  REFUND_REASONS,
  type RefundLineRequest,
} from '@/lib/refunds';
import type { Receipt, RefundMethod } from '@/types';
import { cn } from '@/lib/utils';

interface ProcessRefundDialogProps {
  receipt: Receipt | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updatedReceipt: Receipt) => void;
}

export function ProcessRefundDialog({
  receipt,
  open,
  onOpenChange,
  onSuccess,
}: ProcessRefundDialogProps) {
  const { refundReceipt, currencySymbol, business, products } = usePOS();

  const [mode, setMode] = React.useState<'full' | 'partial'>('full');
  const [quantities, setQuantities] = React.useState<Record<number, number>>({});
  const [method, setMethod] = React.useState<RefundMethod>('Cash');
  const [reasonPreset, setReasonPreset] = React.useState<string>(REFUND_REASONS[0]);
  const [customReason, setCustomReason] = React.useState('');
  const [restock, setRestock] = React.useState(true);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const refundableLines = React.useMemo(
    () => receiptRemainingRefundableLines(receipt),
    [receipt],
  );

  // Reset form cleanly whenever a new receipt opens
  React.useEffect(() => {
    if (!open || !receipt) return;
    setMode('full');
    const init: Record<number, number> = {};
    for (const line of receiptRemainingRefundableLines(receipt)) {
      init[line.lineIndex] = line.remainingQuantity;
    }
    setQuantities(init);
    const defaultMethod: RefundMethod =
      receipt.paymentMethod === 'Bank Transfer'
        ? 'Bank Transfer'
        : receipt.paymentMethod === 'Card'
          ? 'Card'
          : 'Cash';
    setMethod(defaultMethod);
    setReasonPreset(REFUND_REASONS[0]);
    setCustomReason('');
    setRestock(receipt.stockDeducted !== false);
  }, [open, receipt]);

  const effectiveReason =
    reasonPreset === 'Other' ? customReason.trim() || 'Other refund reason' : reasonPreset;

  const selectedItems: RefundLineRequest[] | 'full' = React.useMemo(() => {
    if (mode === 'full') return 'full';
    return Object.entries(quantities)
      .map(([idx, qty]) => ({ lineIndex: Number(idx), quantity: Number(qty) || 0 }))
      .filter((it) => it.quantity > 0);
  }, [mode, quantities]);

  // Live preview using the exact same pure math as the queue write
  const preview = React.useMemo(() => {
    if (!receipt) return null;
    return buildRefundPlan({
      receipt,
      items: selectedItems,
      method,
      reason: effectiveReason,
      restock,
      refundId: 'preview',
      business,
      products,
    });
  }, [receipt, selectedItems, method, effectiveReason, restock, business, products]);

  const handleQtyChange = (lineIndex: number, maxQty: number, nextVal: number) => {
    const clamped = Math.max(0, Math.min(maxQty, Math.round(nextVal * 100) / 100));
    setQuantities((prev) => ({ ...prev, [lineIndex]: clamped }));
  };

  const handleSelectMode = (nextMode: 'full' | 'partial') => {
    setMode(nextMode);
    if (nextMode === 'full') {
      const fullMap: Record<number, number> = {};
      for (const line of refundableLines) fullMap[line.lineIndex] = line.remainingQuantity;
      setQuantities(fullMap);
    } else {
      // Start partial mode with 0 selected so the cashier picks intentionally
      const zeroMap: Record<number, number> = {};
      for (const line of refundableLines) zeroMap[line.lineIndex] = 0;
      setQuantities(zeroMap);
    }
  };

  const handleSubmit = async () => {
    if (!receipt || !preview?.ok || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await refundReceipt({
        receipt,
        items: selectedItems,
        method,
        reason: effectiveReason,
        restock,
        via: 'pos',
      });
      if (res.ok) {
        if (res.updatedReceipt) onSuccess?.(res.updatedReceipt);
        onOpenChange(false);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!receipt) return null;

  const rNumber = receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`;
  const alreadyRefunded = receiptRefundedAmount(receipt);
  const remainingTotal = receiptNetTotal(receipt);
  const stockWasNotDeducted = receipt.stockDeducted === false;

  const fmt = (val: number) =>
    `${currencySymbol}${Number(val || 0).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  return (
    <Dialog open={open} onOpenChange={(v) => !isSubmitting && onOpenChange(v)}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-5 pb-3 border-b bg-muted/20">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <RotateCcw className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle className="text-base">Process Sale Refund</DialogTitle>
              <DialogDescription className="text-xs font-mono">
                Receipt #{rNumber} · {receipt.customer?.name || receipt.customerName || 'Walk-in'}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Receipt financial context */}
          <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
            <div>
              <p className="text-muted-foreground">Original Total</p>
              <p className="font-semibold tabular-nums mt-0.5">{fmt(receipt.total)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Already Refunded</p>
              <p className="font-semibold tabular-nums mt-0.5 text-amber-600 dark:text-amber-400">
                {fmt(alreadyRefunded)}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Refundable</p>
              <p className="font-bold tabular-nums mt-0.5 text-foreground">{fmt(remainingTotal)}</p>
            </div>
          </div>

          {/* Full vs Partial mode switch */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSelectMode('full')}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition-all cursor-pointer',
                mode === 'full'
                  ? 'border-primary bg-primary/10 text-foreground shadow-2xs'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted/40',
              )}
            >
              <p className="text-xs font-semibold">Full Refund</p>
              <p className="text-[11px] text-muted-foreground">Return all remaining items</p>
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('partial')}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition-all cursor-pointer',
                mode === 'partial'
                  ? 'border-primary bg-primary/10 text-foreground shadow-2xs'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted/40',
              )}
            >
              <p className="text-xs font-semibold">Partial / Item Return</p>
              <p className="text-[11px] text-muted-foreground">Choose exact items &amp; qty</p>
            </button>
          </div>

          {/* Line items selector */}
          <div className="space-y-2">
            <Label className="text-xs font-semibold">
              {mode === 'full' ? 'Items Being Returned' : 'Select Items to Return'}
            </Label>
            <div className="rounded-lg border divide-y max-h-52 overflow-y-auto">
              {refundableLines.map((line) => {
                const chosen = mode === 'full' ? line.remainingQuantity : (quantities[line.lineIndex] ?? 0);
                const disabledLine = line.remainingQuantity <= 0;
                return (
                  <div
                    key={`${line.productId}-${line.lineIndex}`}
                    className={cn(
                      'flex items-center justify-between gap-3 px-3 py-2.5 text-xs',
                      disabledLine && 'opacity-50 bg-muted/20',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-foreground truncate">
                        {line.name}
                        {line.unit ? (
                          <span className="text-muted-foreground font-normal"> ({line.unit})</span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {fmt(line.unitPrice)} · Sold: {line.originalQuantity}
                        {line.alreadyRefundedQuantity > 0
                          ? ` · Refunded: ${line.alreadyRefundedQuantity}`
                          : ''}
                      </p>
                    </div>

                    {disabledLine ? (
                      <Badge variant="outline" className="text-[10px]">
                        Returned
                      </Badge>
                    ) : mode === 'full' ? (
                      <span className="font-semibold tabular-nums shrink-0">
                        {line.remainingQuantity}×
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          disabled={chosen <= 0}
                          onClick={() =>
                            handleQtyChange(line.lineIndex, line.remainingQuantity, chosen - 1)
                          }
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <Input
                          type="number"
                          min={0}
                          max={line.remainingQuantity}
                          step="any"
                          value={chosen}
                          onChange={(e) =>
                            handleQtyChange(
                              line.lineIndex,
                              line.remainingQuantity,
                              Number(e.target.value) || 0,
                            )
                          }
                          className="h-7 w-14 text-center px-1 text-xs tabular-nums"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          disabled={chosen >= line.remainingQuantity}
                          onClick={() =>
                            handleQtyChange(line.lineIndex, line.remainingQuantity, chosen + 1)
                          }
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Refund method + reason */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Refund Method</Label>
              <Select value={method} onValueChange={(v) => setMethod(v as RefundMethod)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REFUND_METHODS.map((m) => (
                    <SelectItem key={m} value={m} className="text-xs">
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Reason</Label>
              <Select value={reasonPreset} onValueChange={setReasonPreset}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REFUND_REASONS.map((r) => (
                    <SelectItem key={r} value={r} className="text-xs">
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {reasonPreset === 'Other' && (
            <div className="space-y-1.5">
              <Label className="text-xs">Custom Refund Note</Label>
              <Input
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Describe why this refund is being issued..."
                className="h-9 text-xs"
              />
            </div>
          )}

          {/* Restock toggle */}
          <div className="flex items-start justify-between gap-3 rounded-lg border p-3 bg-muted/20">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <PackageCheck className="h-3.5 w-3.5 text-emerald-600" />
                <Label htmlFor="refund-restock-switch" className="text-xs font-semibold cursor-pointer">
                  Restock returned items to inventory
                </Label>
              </div>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {stockWasNotDeducted
                  ? 'Disabled automatically: this imported historical sale never deducted live shelf stock.'
                  : restock
                    ? 'Returned units (including pack/carton multipliers) will be added back to shelf stock.'
                    : 'Off: refunded cash is recorded without putting damaged or unsellable items back on the shelf.'}
              </p>
            </div>
            <Switch
              id="refund-restock-switch"
              checked={!stockWasNotDeducted && restock}
              disabled={stockWasNotDeducted}
              onCheckedChange={setRestock}
            />
          </div>

          {/* Live refund summary / validation banner */}
          {preview && preview.ok ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between font-bold text-sm text-foreground">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-amber-600" />
                  Refund Amount
                </span>
                <span className="tabular-nums text-amber-700 dark:text-amber-300">
                  {fmt(preview.refundRecord.amount)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  Status after refund:{' '}
                  <strong className="text-foreground">
                    {preview.isFullRefund ? 'Fully Refunded' : 'Partially Refunded'}
                  </strong>
                </span>
                <span className="tabular-nums">Net retained: {fmt(preview.remainingAfter)}</span>
              </div>
              {preview.restockByProduct.length > 0 && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  Restocking{' '}
                  {preview.restockByProduct
                    .reduce((s, r) => s + r.baseUnits, 0)
                    .toLocaleString()}{' '}
                  base unit(s) across {preview.restockByProduct.length} product(s).
                </p>
              )}
            </div>
          ) : preview && !preview.ok ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{preview.reason}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter className="px-6 py-3.5 border-t bg-muted/20 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="bg-amber-600 hover:bg-amber-700 text-white"
            disabled={!preview?.ok || isSubmitting}
            onClick={handleSubmit}
          >
            {isSubmitting ? (
              <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="me-1.5 h-3.5 w-3.5" />
            )}
            {preview?.ok ? `Confirm Refund (${fmt(preview.refundRecord.amount)})` : 'Confirm Refund'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
