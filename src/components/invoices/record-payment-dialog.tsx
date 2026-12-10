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
  PAYMENT_RECORD_METHODS,
  receiptAmountPaid,
  receiptBalanceDue,
} from '@/lib/payments';
import { cn } from '@/lib/utils';
import type { PaymentRecordMethod, Receipt } from '@/types';

interface RecordPaymentDialogProps {
  receipt: Receipt | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  via?: 'pos' | 'invoices' | 'receipts' | 'customers';
  onSuccess?: (updatedReceipt: Receipt) => void;
}

export function RecordPaymentDialog({
  receipt,
  open,
  onOpenChange,
  via = 'invoices',
  onSuccess,
}: RecordPaymentDialogProps) {
  const { recordReceiptPayment, currencySymbol, isReadOnly } = usePOS();
  const [amountInput, setAmountInput] = React.useState<string>('');
  const [method, setMethod] = React.useState<PaymentRecordMethod>('Cash');
  const [note, setNote] = React.useState<string>('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const total = Math.max(0, Number(receipt?.total) || 0);
  const alreadyPaid = receipt ? receiptAmountPaid(receipt) : 0;
  const balanceDue = receipt ? receiptBalanceDue(receipt) : 0;

  React.useEffect(() => {
    if (open && receipt) {
      const due = receiptBalanceDue(receipt);
      setAmountInput(due > 0 ? String(due) : '');
      setMethod('Cash');
      setNote('');
      setIsSubmitting(false);
    }
  }, [open, receipt]);

  const parsedAmount = React.useMemo(() => {
    const n = Number(amountInput);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  }, [amountInput]);

  const remainingAfter = Math.round(Math.max(0, balanceDue - parsedAmount) * 100) / 100;
  const exceedsBalance = parsedAmount > balanceDue + 0.01;
  const isFullClear = parsedAmount > 0 && !exceedsBalance && remainingAfter <= 0.01;
  const canSubmit =
    Boolean(receipt) &&
    !isSubmitting &&
    !isReadOnly &&
    balanceDue > 0.01 &&
    parsedAmount > 0 &&
    !exceedsBalance;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receipt || !canSubmit) return;
    setIsSubmitting(true);
    try {
      const res = await recordReceiptPayment({
        receipt,
        amount: parsedAmount,
        method,
        note: note.trim() || undefined,
        via,
      });
      if (res.ok && res.updatedReceipt) {
        onSuccess?.(res.updatedReceipt);
        onOpenChange(false);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const docNumber = receipt
    ? receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`
    : '';
  const customerName = receipt?.customer?.name || receipt?.customerName || 'Walk-in Customer';

  const methodIcon = (m: PaymentRecordMethod) => {
    if (m === 'Cash') return <Banknote className="h-3.5 w-3.5 text-emerald-600" />;
    if (m === 'Bank Transfer') return <Landmark className="h-3.5 w-3.5 text-blue-600" />;
    return <CreditCard className="h-3.5 w-3.5 text-purple-600" />;
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isSubmitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-primary" />
              <span>Record Payment</span>
            </DialogTitle>
            <DialogDescription>
              Collect a full or partial balance payment for{' '}
              <span className="font-mono font-semibold text-foreground">#{docNumber}</span> ({customerName}).
            </DialogDescription>
          </DialogHeader>

          <div className="py-4 space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/30 p-3 text-center">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Sale Total</p>
                <p className="text-xs sm:text-sm font-bold tabular-nums">
                  {currencySymbol}{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Paid So Far</p>
                <p className="text-xs sm:text-sm font-bold text-emerald-600 tabular-nums">
                  {currencySymbol}{alreadyPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Balance Due</p>
                <p className="text-xs sm:text-sm font-bold text-destructive tabular-nums">
                  {currencySymbol}{balanceDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="record-payment-amount" className="text-xs font-semibold">
                  Amount Received ({currencySymbol})
                </Label>
                <div className="flex items-center gap-1">
                  {[
                    { label: '50%', val: Math.round(balanceDue * 0.5 * 100) / 100 },
                    { label: 'Full Balance', val: balanceDue },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setAmountInput(String(preset.val))}
                      className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-primary/30 bg-primary/5 hover:bg-primary/15 text-primary transition-colors"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <Input
                id="record-payment-amount"
                type="number"
                min="0.01"
                max={balanceDue}
                step="0.01"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder={`Up to ${balanceDue.toFixed(2)}`}
                className="h-11 text-base font-bold tabular-nums"
                autoFocus
              />
              {exceedsBalance ? (
                <p className="text-xs text-destructive font-medium">
                  Amount cannot exceed the remaining balance of {currencySymbol}{balanceDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.
                </p>
              ) : parsedAmount > 0 ? (
                <div className="flex items-center justify-between text-xs pt-0.5">
                  <span className="text-muted-foreground">After this payment:</span>
                  {isFullClear ? (
                    <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white border-0 gap-1 text-[11px]">
                      <CheckCircle2 className="h-3 w-3" /> Fully Paid (Balance {currencySymbol}0.00)
                    </Badge>
                  ) : (
                    <span className="font-semibold text-orange-600 dark:text-orange-400 tabular-nums">
                      Still Owes {currencySymbol}{remainingAfter.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  )}
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">Payment Method</Label>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_RECORD_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2.5 text-xs font-semibold transition-all',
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
              <Label htmlFor="record-payment-note" className="text-xs font-semibold">
                Note / Reference (Optional)
              </Label>
              <Input
                id="record-payment-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Part balance paid via transfer"
                className="h-9 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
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
              {isFullClear ? 'Settle Full Balance' : 'Record Partial Payment'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
