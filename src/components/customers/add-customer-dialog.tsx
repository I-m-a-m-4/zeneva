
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
import { useToast } from '@/hooks/use-toast';
import { useFirestore } from '@/firebase';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import type { Customer } from '@/types';
import { usePOS } from '@/context/pos-context';
import { getIndustryConfig } from '@/lib/industry';
import { Loader2 } from 'lucide-react';
import { isCoreFeatureBlocked } from '@/lib/plan';
import { UpgradeOverlay } from '@/components/shared/upgrade-overlay';

interface AddCustomerDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  businessId: string;
  customers: Customer[] | null;
  isReadOnly?: boolean;
}

export default function AddCustomerDialog({ isOpen, onOpenChange, businessId, customers, isReadOnly }: AddCustomerDialogProps) {
  const firestore = useFirestore();
  const { toast } = useToast();
  const { triggerRefresh, addToQueue, business, currentUserProfile, currencySymbol, isReadOnly: posReadOnly } = usePOS();
  const isReadOnlyStore = isReadOnly ?? (posReadOnly || (business ? isCoreFeatureBlocked(business) : false));
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [code, setCode] = React.useState('');
  const [openingDebt, setOpeningDebt] = React.useState('');
  const [openingDebtNote, setOpeningDebtNote] = React.useState('');
  const [isSaving, setIsSaving] = React.useState(false);
  const isSavingRef = React.useRef(false);
  const [showUpgradeOverlay, setShowUpgradeOverlay] = React.useState(false);

  const resetForm = () => {
    setName('');
    setEmail('');
    setPhone('');
    setCode('');
    setOpeningDebt('');
    setOpeningDebtNote('');
    isSavingRef.current = false;
    setIsSaving(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name) {
      toast({ title: 'Missing fields', description: 'Customer name is required.', variant: 'destructive' });
      return;
    }
    if (isReadOnlyStore) {
        toast({
            title: 'Plan Expired (Read-Only Mode)',
            description: 'Your plan has expired. Adding customers is disabled.',
            variant: 'destructive',
        });
        return;
    }
    if (!businessId) {
      toast({ title: 'Error', description: 'Business ID is missing.', variant: 'destructive' });
      return;
    }

    if (email) {
      const emailExists = customers?.some(customer => customer.email.toLowerCase() === email.toLowerCase());
      if (emailExists) {
        toast({ title: 'Customer Exists', description: 'A customer with this email already exists.', variant: 'destructive' });
        return;
      }
    }

    if (phone) {
      const phoneExists = customers?.some(customer => customer.phone === phone);
      if (phoneExists) {
        toast({ title: 'Duplicate Phone Number', description: 'A customer with this phone number already exists.', variant: 'destructive' });
        return;
      }
    }

    if (code) {
      const codeExists = customers?.some(customer => customer.code?.toLowerCase() === code.toLowerCase());
      if (codeExists) {
        toast({ title: 'Duplicate Code', description: 'A customer with this unique code already exists.', variant: 'destructive' });
        return;
      }
    }

    if (isSaving || isSavingRef.current) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
      const newCustomerData = {
        name,
        email,
        phone,
        code: code.trim().toUpperCase(),
        businessId,
        loyaltyPoints: 0,
        totalSpent: 0,
        updatedAt: serverTimestamp(),
      };

      // Use offline-first queue for all platforms to ensure optimistic updates
      // and resilience across PWA and Native environments.
      const newCustomerId = uuidv4();
      addToQueue({
        type: 'add-customer',
        payload: {
          ...newCustomerData,
          id: newCustomerId, // Generate ID here so optimistic UI can navigate to it
          lowercaseName: name.toLowerCase(),
          lowercaseEmail: email ? email.toLowerCase() : '',
        },
      }, `Adding customer: ${name}`);

      // Optional Opening / Old Debt Balance brought forward from before Zeneva
      const parsedOpeningDebt = Math.round((parseFloat(openingDebt) || 0) * 100) / 100;
      if (parsedOpeningDebt > 0) {
        const debtReceiptId = uuidv4();
        const trimmedNote = openingDebtNote.trim();
        addToQueue({
          type: 'complete-sale',
          payload: {
            receiptData: {
              id: debtReceiptId,
              receiptNumber: `DEBT-${debtReceiptId.split('-')[0].toUpperCase()}`,
              items: [
                {
                  productId: 'custom',
                  name: trimmedNote
                    ? `Opening Balance (Previous Debt B/F) — ${trimmedNote}`
                    : 'Opening Balance (Previous Debt B/F)',
                  quantity: 1,
                  price: parsedOpeningDebt,
                  costPrice: 0,
                },
              ],
              subtotal: parsedOpeningDebt,
              tax: 0,
              discount: 0,
              total: parsedOpeningDebt,
              totalCost: 0,
              profit: 0,
              paymentMethod: 'Invoice',
              status: 'unpaid',
              amountPaid: 0,
              balanceDue: parsedOpeningDebt,
              previousCustomerBalance: 0,
              includePreviousBalance: true,
              payments: [],
              customer: {
                id: newCustomerId,
                name,
                email: email || '',
              },
              customerId: newCustomerId,
              customerName: name,
              businessId,
              createdBy: currentUserProfile?.id || '',
              cashierName: currentUserProfile?.name || currentUserProfile?.email || 'Admin',
              createdAt: new Date(),
              stockDeducted: false,
              isDebtAdjustment: true,
              debtAdjustmentType: 'opening_balance',
              debtAdjustmentNote: trimmedNote || undefined,
            },
            productUpdates: [],
            customerUpdate: null,
          },
        }, `Recording opening debt for ${name}`);
      }
      
      toast({
        title: 'Success',
        description: parsedOpeningDebt > 0
          ? `${name} has been added with an opening debt balance of ${currencySymbol}${parsedOpeningDebt.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`
          : `${name} has been added to the system.`,
        variant: 'success',
      });
      triggerRefresh();
      onOpenChange(false);
      resetForm();
    } catch (error) {
      toast({ title: 'Error', description: 'Could not add customer.', variant: 'destructive' });
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleDialogChange = (open: boolean) => {
    if (!open) {
      resetForm();
    }
    onOpenChange(open);
  };

  return (
    <>
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/60 z-40 pointer-events-auto animate-in fade-in duration-200" 
          onClick={() => handleDialogChange(false)} 
        />
      )}
      <Dialog open={isOpen} onOpenChange={handleDialogChange} modal={false}>
        <DialogContent className="sm:max-w-[500px] z-50">
        <DialogHeader>
          <DialogTitle>Add New Customer</DialogTitle>
          <DialogDescription>
            Enter the details for the new customer. This will add them to your CRM.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSave}>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">Email <span className="text-[10px] text-muted-foreground font-normal">(Optional)</span></Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="phone">Phone <span className="text-[10px] text-muted-foreground font-normal">(Optional)</span></Label>
              <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="code">Unique Code <span className="text-[10px] text-muted-foreground font-normal">(Optional)</span></Label>
              <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. CUST-001" />
            </div>
            <div className="rounded-lg border border-dashed bg-muted/20 p-3 space-y-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="opening-debt" className="text-xs font-semibold">
                  Old / Opening Debt Balance ({currencySymbol}) <span className="text-[10px] text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  If this customer already owed you money before Zeneva, enter it here so it appears as Previous Balance (B/F) on all their receipts and invoices.
                </p>
              </div>
              <Input
                id="opening-debt"
                type="number"
                step="any"
                min="0"
                value={openingDebt}
                onChange={(e) => setOpeningDebt(e.target.value)}
                placeholder="0.00"
                className="font-mono"
              />
              {parseFloat(openingDebt) > 0 && (
                <Input
                  id="opening-debt-note"
                  value={openingDebtNote}
                  onChange={(e) => setOpeningDebtNote(e.target.value)}
                  placeholder="Optional note (e.g. Old book balance from Oct 2026)"
                  className="text-xs h-8"
                />
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button
              type="submit"
              disabled={isSaving || isReadOnlyStore}
              title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
              className="disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Customer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      </Dialog>
      <UpgradeOverlay open={showUpgradeOverlay} onOpenChange={setShowUpgradeOverlay} />
    </>
  );
}
