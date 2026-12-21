'use client';

import * as React from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { usePOS } from '@/context/pos-context';
import { isCoreFeatureBlocked } from '@/lib/plan';
import { cn } from '@/lib/utils';
import { Banknote, BookOpen, FilePlus2, Loader2 } from 'lucide-react';
import type { Customer, Receipt } from '@/types';

type DebtEntryType = 'opening_balance' | 'cash_advance' | 'manual_credit';

const DEBT_TYPE_OPTIONS: {
  id: DebtEntryType;
  label: string;
  itemTitle: string;
  hint: string;
  placeholder: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'opening_balance',
    label: 'Old / Opening Debt',
    itemTitle: 'Opening Balance (Previous Debt B/F)',
    hint: 'Record an old balance this customer owed you before starting Zeneva.',
    placeholder: 'e.g. Carried over from paper ledger book before Zeneva',
    icon: BookOpen,
  },
  {
    id: 'cash_advance',
    label: 'Cash Credit / Advance',
    itemTitle: 'Cash Credit / Advance',
    hint: 'Add cash given to the customer under mutual agreement to their credit balance (no products deducted).',
    placeholder: 'e.g. Cash top-up of ₦4,000 added to bill for later transfer',
    icon: Banknote,
  },
  {
    id: 'manual_credit',
    label: 'Other Credit Balance',
    itemTitle: 'Agreed Credit Balance',
    hint: 'Record any other agreed balance owed by the customer without touching product stock.',
    placeholder: 'e.g. Unrecorded pickup or agreed balance adjustment',
    icon: FilePlus2,
  },
];

interface RecordCustomerDebtDialogProps {
  customer: Customer | null;
  currentDebt?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (createdReceipt: Receipt) => void;
}

export function RecordCustomerDebtDialog({
  customer,
  currentDebt = 0,
  open,
  onOpenChange,
  onSuccess,
}: RecordCustomerDebtDialogProps) {
  const { toast } = useToast();
  const { business, currentUserProfile, currencySymbol, addToQueue, triggerRefresh, isReadOnly } = usePOS();
  const isReadOnlyStore = isReadOnly || (business ? isCoreFeatureBlocked(business) : false);

  const [debtType, setDebtType] = React.useState<DebtEntryType>('opening_balance');
  const [amountInput, setAmountInput] = React.useState('');
  const [note, setNote] = React.useState('');
  const [recordDate, setRecordDate] = React.useState('');
  const [isSaving, setIsSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setAmountInput('');
      setNote('');
      setRecordDate('');
      setDebtType('opening_balance');
      setIsSaving(false);
    }
  }, [open]);

  const parsedAmount = Math.round((parseFloat(amountInput) || 0) * 100) / 100;
  const activeOption = DEBT_TYPE_OPTIONS.find((o) => o.id === debtType) || DEBT_TYPE_OPTIONS[0];
  const projectedDebt = Math.round((Math.max(0, currentDebt) + Math.max(0, parsedAmount)) * 100) / 100;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || !business) return;

    if (isReadOnlyStore) {
      toast({
        title: 'Plan Expired (Read-Only Mode)',
        description: 'Your plan has expired. Recording customer debt is disabled.',
        variant: 'destructive',
      });
      return;
    }

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast({
        title: 'Invalid Amount',
        description: 'Please enter a positive debt amount greater than 0.',
        variant: 'destructive',
      });
      return;
    }

    setIsSaving(true);
    try {
      const receiptId = uuidv4();
      const shortCode = receiptId.split('-')[0].toUpperCase();
      const prefix = debtType === 'cash_advance' ? 'ADV' : 'DEBT';
      const trimmedNote = note.trim();
      const lineDescription = trimmedNote
        ? `${activeOption.itemTitle} — ${trimmedNote}`
        : activeOption.itemTitle;

      let createdAtDate = new Date();
      let isBackdated = false;
      if (recordDate) {
        const [y, m, d] = recordDate.split('-').map(Number);
        if (y && m && d) {
          const parsed = new Date(y, m - 1, d, 12, 0, 0);
          if (!Number.isNaN(parsed.getTime())) {
            createdAtDate = parsed;
            isBackdated = true;
          }
        }
      }

      const receiptData: Receipt = {
        id: receiptId,
        receiptNumber: `${prefix}-${shortCode}`,
        items: [
          {
            productId: 'custom',
            name: lineDescription,
            quantity: 1,
            price: parsedAmount,
            costPrice: 0,
          },
        ],
        subtotal: parsedAmount,
        tax: 0,
        discount: 0,
        total: parsedAmount,
        totalCost: 0,
        profit: 0,
        paymentMethod: 'Invoice',
        status: 'unpaid',
        amountPaid: 0,
        balanceDue: parsedAmount,
        previousCustomerBalance: Math.max(0, Math.round(currentDebt * 100) / 100),
        includePreviousBalance: true,
        payments: [],
        customer: {
          id: customer.id,
          name: customer.name,
          email: customer.email || '',
        },
        customerId: customer.id,
        customerName: customer.name,
        businessId: business.id,
        createdBy: currentUserProfile?.id || '',
        cashierName: currentUserProfile?.name || currentUserProfile?.email || 'Admin',
        createdAt: createdAtDate,
        isBackdated,
        stockDeducted: false,
        isDebtAdjustment: true,
        debtAdjustmentType: debtType,
        debtAdjustmentNote: trimmedNote || undefined,
      };

      addToQueue(
        {
          type: 'complete-sale',
          payload: {
            receiptData,
            productUpdates: [],
            customerUpdate: null,
          },
        },
        `Recording ${activeOption.label.toLowerCase()} for ${customer.name} (${currencySymbol}${parsedAmount.toLocaleString()})`,
      );

      toast({
        variant: 'success',
        title: `${activeOption.label} Recorded`,
        description: `${currencySymbol}${parsedAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })} added to ${customer.name}'s credit balance. It will appear on all future receipts and invoices.`,
      });

      onSuccess?.(receiptData);
      triggerRefresh();
      onOpenChange(false);
    } catch (error) {
      console.error('Failed to record customer debt:', error);
      toast({
        variant: 'destructive',
        title: 'Could Not Record Debt',
        description: 'Please try again.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 bg-black/60 z-40 pointer-events-auto animate-in fade-in duration-200"
          onClick={() => !isSaving && onOpenChange(false)}
        />
      )}
      <Dialog open={open} onOpenChange={(next) => !isSaving && onOpenChange(next)} modal={false}>
        <DialogContent className="sm:max-w-[500px] z-50">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-primary" />
              <span>Record Old Debt / Cash Credit</span>
            </DialogTitle>
            <DialogDescription>
              Add an opening balance or cash credit to <strong>{customer?.name}</strong> without selling inventory products. Stock and daily product sales reports remain untouched.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Entry Type
              </Label>
              <div className="grid grid-cols-3 gap-2">
                {DEBT_TYPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = debtType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDebtType(opt.id)}
                      className={cn(
                        'flex flex-col items-center justify-center gap-1.5 rounded-lg border-2 p-2.5 text-center transition-all cursor-pointer',
                        active
                          ? 'border-primary bg-primary/5 text-primary'
                          : 'border-border hover:border-primary/40 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="text-[11px] font-semibold leading-tight">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground leading-snug">{activeOption.hint}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="debt-amount">Amount ({currencySymbol})</Label>
                <Input
                  id="debt-amount"
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="0.00"
                  className="font-mono text-base font-semibold"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="debt-date">
                  Date <span className="text-[10px] text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <Input
                  id="debt-date"
                  type="date"
                  value={recordDate}
                  onChange={(e) => setRecordDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="debt-note">
                Agreement / Note <span className="text-[10px] text-muted-foreground font-normal">(Optional)</span>
              </Label>
              <Textarea
                id="debt-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={activeOption.placeholder}
                className="text-sm resize-none"
              />
            </div>

            <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
              <div className="flex justify-between text-muted-foreground">
                <span>Current Outstanding Debt</span>
                <span className="font-mono font-medium text-foreground">
                  {currencySymbol}{Math.max(0, currentDebt).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Adding Now</span>
                <span className="font-mono font-semibold text-orange-600">
                  +{currencySymbol}{Math.max(0, parsedAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between font-bold text-sm border-t pt-1.5 mt-1 text-destructive">
                <span>New Total Debt Balance</span>
                <span className="font-mono">
                  {currencySymbol}{projectedDebt.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <DialogFooter className="pt-1">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving || isReadOnlyStore || parsedAmount <= 0}>
                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save Debt Entry
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
