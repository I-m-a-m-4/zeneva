'use client';

import * as React from 'react';
import { Banknote, CheckCircle2, CreditCard, Landmark, Loader2, Wallet } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { usePOS } from '@/context/pos-context';
import {
  allocateCustomerDepositFIFO,
  PAYMENT_RECORD_METHODS,
} from '@/lib/payments';
import { cn, safeToDate } from '@/lib/utils';
import type { PaymentRecordMethod, Receipt } from '@/types';

interface CollectCustomerDebtDialogProps {
  customerName: string;
  unpaidReceipts: Receipt[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  via?: 'customers' | 'invoices';
  onSuccess?: (updatedReceipts: Receipt[]) => void;
}

/**
 * Customer-level lump-sum debt deposit dialog.
 *
 * Lets a store collect ANY deposit up to a customer's combined debt (e.g. Nurse
 * Grace owes ₦448,200 across 4 bills and deposits ₦100,000 or ₦200,000) and
 * applies it oldest-invoice-first (FIFO) via `recordReceiptPayment`, updating
 * each affected invoice through the offline-safe queue.
 */
export function CollectCustomerDebtDialog({
  customerName,
  unpaidReceipts,
  open,
  onOpenChange,
  via = 'customers',
  onSuccess,
}: CollectCustomerDebtDialogProps) {
  const { recordReceiptPayment, currencySymbol, isReadOnly } = usePOS();
  const [amountInput, setAmountInput] = React.useState<string>('');
  const [method, setMethod] = React.useState<PaymentRecordMethod>('Cash');
  const [note, setNote] = React.useState<string>('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const baselinePlan = React.useMemo(
    () => allocateCustomerDepositFIFO({ unpaidReceipts, depositAmount: 0 }),
    [unpaidReceipts],
  );
  const totalDebt = baselinePlan.totalDebtBefore;

  React.useEffect(() => {
    if (open) {
      setAmountInput('');
      setMethod('Cash');
      setNote('');
      setIsSubmitting(false);
    }
  }, [open]);

  const parsedAmount = React.useMemo(() => {
    const n = Number(amountInput);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  }, [amountInput]);

  const preview = React.useMemo(
    () => allocateCustomerDepositFIFO({ unpaidReceipts, depositAmount: parsedAmount }),
    [unpaidReceipts, parsedAmount],
  );

  const exceedsDebt = parsedAmount > totalDebt + 0.01;
  const isFullClear = parsedAmount > 0 && !exceedsDebt && preview.remainingDebtAfter <= 0.01;
  const canSubmit =
    !isSubmitting &&
    !isReadOnly &&
    totalDebt > 0.01 &&
    parsedAmount > 0 &&
    !exceedsDebt &&
    preview.allocations.length > 0;

  const fmt = (val: number) =>
    `${currencySymbol}${Number(val || 0).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    try {
      const updatedList: Receipt[] = [];
      for (const alloc of preview.allocations) {
        const defaultNote =
          preview.allocations.length > 1
            ? `Part of ${fmt(parsedAmount)} customer deposit (oldest bill first)`
            : 'Customer account debt deposit';
        const res = await recordReceiptPayment({
          receipt: alloc.receipt,
          amount: alloc.appliedAmount,
          method,
          note: note.trim() || defaultNote,
          via,
        });
        if (res.ok && res.updatedReceipt) {
          updatedList.push(res.updatedReceipt);
        }
      }
      if (updatedList.length > 0) {
        onSuccess?.(updatedList);
        onOpenChange(false);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const methodIcon = (m: PaymentRecordMethod) => {
    if (m === 'Cash') return <Banknote className="h-3.5 w-3.5 text-emerald-600" />;
    if (m === 'Bank Transfer') return <Landmark className="h-3.5 w-3.5 text-blue-600" />;
    return <CreditCard className="h-3.5 w-3.5 text-purple-600" />;
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isSubmitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 overflow-hidden">
        <form onSubmit={handleSubmit} className="flex flex-col max-h-[90vh]">
          <DialogHeader className="px-6 pt-5 pb-3 border-b bg-muted/20 shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-emerald-600" />
              <span>Collect Debt Deposit</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record a deposit for <strong className="text-foreground">{customerName}</strong>. Applied automatically to oldest unpaid bill(s) first.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-lg border bg-destructive/5 border-destructive/20 p-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
                  Total Outstanding Debt
                </p>
                <p className="text-lg font-black text-destructive tabular-nums">{fmt(totalDebt)}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
                  Open Unpaid Bills
                </p>
                <p className="text-lg font-bold text-foreground tabular-nums">{unpaidReceipts.length}</p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="cust-deposit-amount" className="text-xs font-semibold">
                  Deposit Amount ({currencySymbol})
                </Label>
                <div className="flex items-center gap-1">
                  {[
                    { label: '50%', val: Math.round(totalDebt * 0.5 * 100) / 100 },
                    { label: 'Clear All Debt', val: totalDebt },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setAmountInput(String(preset.val))}
                      className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-primary/30 bg-primary/5 hover:bg-primary/15 text-primary transition-colors cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <Input
                id="cust-deposit-amount"
                type="number"
                min="0.01"
                max={totalDebt}
                step="0.01"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder={`Enter deposit (up to ${totalDebt.toLocaleString()})`}
                className="h-11 text-base font-bold tabular-nums"
                autoFocus
              />
              {exceedsDebt ? (
                <p className="text-xs text-destructive font-medium">
                  Deposit cannot exceed total outstanding debt of {fmt(totalDebt)}.
                </p>
              ) : parsedAmount > 0 ? (
                <div className="flex items-center justify-between text-xs pt-0.5">
                  <span className="text-muted-foreground">New Total Debt after deposit:</span>
                  {isFullClear ? (
                    <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white border-0 gap-1 text-[11px]">
                      <CheckCircle2 className="h-3 w-3" /> All Debt Cleared ({fmt(0)})
                    </Badge>
                  ) : (
                    <span className="font-bold text-orange-600 dark:text-orange-400 tabular-nums">
                      {fmt(preview.remainingDebtAfter)}
                    </span>
                  )}
                </div>
              ) : null}
            </div>

            {preview.allocations.length > 0 && !exceedsDebt && (
              <div className="space-y-1.5">
                <Label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Automatic Allocation (Oldest Invoice First)
                </Label>
                <div className="rounded-lg border divide-y bg-muted/20 max-h-40 overflow-y-auto text-xs">
                  {preview.allocations.map((alloc) => {
                    const numLabel =
                      alloc.receipt.receiptNumber || `REC-${alloc.receipt.id.slice(0, 6).toUpperCase()}`;
                    const dt = safeToDate(alloc.receipt.createdAt);
                    return (
                      <div key={alloc.receipt.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-foreground">{numLabel}</span>
                          <span className="text-[10px] text-muted-foreground ms-2">
                            {dt.toLocaleDateString()} · Was {fmt(alloc.previousDue)}
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            -{fmt(alloc.appliedAmount)}
                          </span>
                          <div className="text-[10px] text-muted-foreground">
                            {alloc.willClear ? 'Clears to 0' : `Rem: ${fmt(alloc.remainingDue)}`}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-xs font-semibold">Payment Method</Label>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_RECORD_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2.5 text-xs font-semibold transition-all cursor-pointer',
                      method === m
                        ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground hover:bg-muted/40',
                    )}
                  >
                    {methodIcon(m)}
                    <span className="truncate">{m === 'Bank Transfer' ? 'Transfer' : m}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-deposit-note" className="text-xs font-semibold">
                Note / Reference (Optional)
              </Label>
              <Input
                id="cust-deposit-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Transfer ref or deposit remark"
                className="h-9 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="px-6 py-3.5 border-t bg-muted/15 shrink-0 gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {isSubmitting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {isFullClear
                ? `Clear Full Debt (${fmt(parsedAmount)})`
                : parsedAmount > 0 && !exceedsDebt
                  ? `Record Deposit (${fmt(parsedAmount)})`
                  : 'Record Deposit'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
