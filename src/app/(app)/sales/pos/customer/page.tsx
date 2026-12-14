
'use client';
import * as React from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { usePOS } from "@/context/pos-context";
import { PlusCircle, Search, User, UserCheck, Loader2, AlertTriangle, Wallet, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { receiptBalanceDue, resolveReceiptCustomerId } from "@/lib/payments";
import Link from "next/link";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import { useUser, useFirestore } from '@/firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import type { Customer, Receipt, UserProfile } from '@/types';
import { useToast } from '@/hooks/use-toast';
import { Skeleton } from '@/components/ui/skeleton';
import { useRouter } from 'next/navigation';
import { v4 as uuidv4 } from 'uuid';
import { useI18n } from '@/context/i18n-context';
import { isCoreFeatureBlocked } from '@/lib/plan';


function AddCustomerForm({ businessId, onCustomerAdded }: { businessId: string, onCustomerAdded: (customer: Customer) => void }) {
    const firestore = useFirestore();
    const { toast } = useToast();
    const { triggerRefresh, customers, addToQueue, business, isReadOnly: posReadOnly } = usePOS();
    const isReadOnly = posReadOnly || (business ? isCoreFeatureBlocked(business) : false);
    const { t } = useI18n();
    const [name, setName] = React.useState('');
    const [email, setEmail] = React.useState('');
    const [phone, setPhone] = React.useState('');
    const [code, setCode] = React.useState('');
    const [isSaving, setIsSaving] = React.useState(false);
    const isSavingRef = React.useRef(false);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isReadOnly) {
            toast({
                title: 'Plan Expired (Read-Only Mode)',
                description: 'Your plan has expired. Adding customers is disabled in read-only mode.',
                variant: 'destructive',
            });
            return;
        }
        if (!name) {
            toast({ title: t('pos.missingFields'), description: t('pos.customerNameRequired'), variant: 'destructive' });
            return;
        }

        if (email) {
            const emailExists = customers?.some(c => c.email.toLowerCase() === email.toLowerCase());
            if (emailExists) {
                toast({ title: t('pos.customerExists'), description: t('pos.customerExistsDescription'), variant: 'destructive' });
                return;
            }
        }

        if (phone) {
            const phoneExists = customers?.some(c => c.phone === phone);
            if (phoneExists) {
                toast({ title: t('pos.duplicatePhone'), description: t('pos.duplicatePhoneDescription'), variant: 'destructive' });
                return;
            }
        }

        if (code) {
            const codeExists = customers?.some(c => c.code?.toLowerCase() === code.toLowerCase());
            if (codeExists) {
                toast({ title: t('pos.duplicateCode'), description: t('pos.duplicateCodeDescription'), variant: 'destructive' });
                return;
            }
        }

        if (isSaving || isSavingRef.current) return;
        isSavingRef.current = true;
        setIsSaving(true);
        try {
            const id = uuidv4();
            const newCustomerData = {
                name,
                email,
                phone,
                code: code.trim().toUpperCase(),
                businessId,
                loyaltyPoints: 0,
                totalSpent: 0,
                id,
                createdAt: new Date(),
                lowercaseName: name.toLowerCase(),
                lowercaseEmail: email ? email.toLowerCase() : '',
            };

            // Use unified offline-first queue for BOTH PWA/Web and Desktop.
            // This ensures optimistic UI rendering, offline robustness,
            // proper lowercase indexing, and reliable cross-environment syncing.
            addToQueue({
                type: 'add-customer',
                payload: newCustomerData,
            }, t('pos.queueAddingCustomer', { name }));

            toast({ title: t('pos.customerSaved'), description: t('pos.customerSavedDescription', { name }), variant: 'success' });
            triggerRefresh();
            onCustomerAdded(newCustomerData as Customer);

        } catch (error) {
            toast({ title: t('errors.genericTitle'), description: t('pos.addCustomerFailed'), variant: 'destructive' });
            isSavingRef.current = false;
            setIsSaving(false);
        }
    }

    return (
        <form onSubmit={handleSave}>
            <div className="grid gap-4 py-4">
                <div className="grid grid-cols-4 items-center gap-4">
                    <label htmlFor="name" className="text-end">{t('common.name')}</label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} className="col-span-3" />
                </div>
                <div className="grid grid-cols-4 items-center gap-4">
                    <label htmlFor="email" className="text-end">{t('common.email')} <span className="text-[10px] text-muted-foreground">({t('common.optional')})</span></label>
                    <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="col-span-3" />
                </div>
                <div className="grid grid-cols-4 items-center gap-4">
                    <label htmlFor="phone" className="text-end">{t('common.phone')} <span className="text-[10px] text-muted-foreground">({t('common.optional')})</span></label>
                    <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="col-span-3" />
                </div>
                <div className="grid grid-cols-4 items-center gap-4">
                    <label htmlFor="code" className="text-end">{t('pos.uniqueCode')} <span className="text-[10px] text-muted-foreground">({t('common.optional')})</span></label>
                    <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('pos.uniqueCodePlaceholder')} className="col-span-3" />
                </div>
            </div>
            <DialogFooter>
                <Button
                    type="submit"
                    disabled={isSaving || isReadOnly}
                    title={isReadOnly ? 'Plan expired (Read-only mode)' : undefined}
                    className="disabled:opacity-40 disabled:cursor-not-allowed"
                >
                    {isSaving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                    {t('pos.saveCustomer')}
                </Button>
            </DialogFooter>
        </form>
    );
}

export default function CustomerPage() {
    const { selectedCustomer, selectCustomer, customers, receipts, currencySymbol, includePreviousBalance, setIncludePreviousBalance, isLoading: isPosLoading, currentUserProfile: currentUser, searchCustomers, business } = usePOS();
    const router = useRouter();
    const { toast } = useToast();
    const { t } = useI18n();
    const isReadOnly = isCoreFeatureBlocked(business);
    const [searchTerm, setSearchTerm] = React.useState('');
    const [searchedCustomers, setSearchedCustomers] = React.useState<Customer[] | null>(null);
    const [isSearching, setIsSearching] = React.useState(false);
    const [isAddCustomerOpen, setIsAddCustomerOpen] = React.useState(false);
    const [debtAlertCustomer, setDebtAlertCustomer] = React.useState<Customer | null>(null);
    const [isNavigating, setIsNavigating] = React.useState(false);

    const debtByCustomerId = React.useMemo(() => {
        const map = new Map<string, { balance: number; openCount: number; openBills: Receipt[] }>();
        if (!receipts || receipts.length === 0) return map;
        for (const r of receipts) {
            const due = receiptBalanceDue(r);
            if (due <= 0.009) continue;
            const cid = resolveReceiptCustomerId(r);
            if (!cid) continue;
            const lower = cid.toLowerCase();
            if (lower === 'walk-in' || lower === 'walk-in customer' || lower === 'walkin') continue;
            const existing = map.get(cid);
            if (existing) {
                existing.balance = Math.round((existing.balance + due) * 100) / 100;
                existing.openCount += 1;
                if (existing.openBills.length < 4) existing.openBills.push(r);
            } else {
                map.set(cid, {
                    balance: Math.round(due * 100) / 100,
                    openCount: 1,
                    openBills: [r],
                });
            }
        }
        return map;
    }, [receipts]);

    const selectedCustomerDebt = selectedCustomer ? debtByCustomerId.get(selectedCustomer.id) : undefined;
    const alertCustomerDebt = debtAlertCustomer ? debtByCustomerId.get(debtAlertCustomer.id) : undefined;

    const handleCustomerClick = (customer: Customer) => {
        selectCustomer(customer);
        const info = debtByCustomerId.get(customer.id);
        if (info && info.balance > 0.009) {
            setDebtAlertCustomer(customer);
        }
    };

    const filteredCustomers = React.useMemo(() => {
        if (!searchTerm.trim()) return customers || [];

        const lowerTerm = searchTerm.toLowerCase();
        const localResults = customers?.filter(customer => {
            return (
                (customer.name && customer.name.toLowerCase().includes(lowerTerm)) ||
                (customer.email && customer.email.toLowerCase().includes(lowerTerm)) ||
                (customer.code && customer.code.toLowerCase().includes(lowerTerm)) ||
                (customer.phone && customer.phone.toLowerCase().includes(lowerTerm))
            );
        }) || [];

        // Combine with results from Firestore search for cases where customer might not be in the initial batch
        const combined = [...localResults, ...(searchedCustomers || [])];
        
        // Ensure uniqueness by ID
        const uniqueMap = new Map();
        combined.forEach(item => {
            if (item && item.id) uniqueMap.set(item.id, item);
        });
        const uniqueItems = Array.from(uniqueMap.values());

        // Sort by createdAt descending to show newest first
        return uniqueItems.sort((a, b) => {
            const safeDate = (obj: any) => {
                if (!obj?.createdAt) return 0;
                if (obj.createdAt.toDate) return obj.createdAt.toDate().getTime();
                if (obj.createdAt instanceof Date) return obj.createdAt.getTime();
                if (typeof obj.createdAt === 'string' || typeof obj.createdAt === 'number') return new Date(obj.createdAt).getTime();
                return 0;
            };
            return safeDate(b) - safeDate(a);
        });
    }, [searchTerm, customers, searchedCustomers]);


    const isLoading = isPosLoading || (searchTerm.trim() && isSearching && (!filteredCustomers || filteredCustomers.length === 0));

    React.useEffect(() => {
        const delayDebounceFn = setTimeout(async () => {
            if (searchTerm.trim()) {
                setIsSearching(true);
                // We still call searchCustomers to hit the DB for potential customers outside the initial 10k batch
                const results = await searchCustomers(searchTerm);
                setSearchedCustomers(results);
                setIsSearching(false);
            } else {
                setSearchedCustomers(null);
            }
        }, 500);

        return () => clearTimeout(delayDebounceFn);
    }, [searchTerm, searchCustomers]);



    const handleNext = () => {
        if (isReadOnly) {
            toast({
                title: t('pos.readOnlyTitle', 'Read-Only Mode'),
                description: t('pos.readOnlyDesc', 'Your trial or subscription has expired. Please upgrade to record sales.'),
                variant: 'destructive',
            });
            return;
        }
        setIsNavigating(true);
        router.push('/sales/pos/payment');
    };

    return (
        <div className="grid md:grid-cols-3 gap-8">
            <div className="md:col-span-2">
                <Card>
                    <CardHeader>
                        <CardTitle>{t('pos.selectACustomer')}</CardTitle>
                        <CardDescription>{t('pos.selectCustomerDescription')}</CardDescription>
                        <div className="flex items-center gap-4 pt-4">
                            <div className="relative w-full">
                                <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                <Input
                                    placeholder={t('pos.searchByNameEmailCode')}
                                    className="ps-8"
                                    value={searchTerm}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchTerm(e.target.value)}
                                />
                            </div>
                            <Dialog open={isAddCustomerOpen} onOpenChange={setIsAddCustomerOpen}>
                                <DialogTrigger asChild>
                                    <Button
                                        variant="outline"
                                        disabled={isReadOnly}
                                        title={isReadOnly ? 'Plan expired (Read-only mode)' : undefined}
                                        className="disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        <PlusCircle className="me-2 h-4 w-4" /> {t('pos.addNew')}
                                    </Button>
                                </DialogTrigger>
                                <DialogContent className="sm:max-w-[500px]">
                                    <DialogHeader>
                                        <DialogTitle>{t('pos.addNewCustomer')}</DialogTitle>
                                        <DialogDescription>
                                            {t('pos.addNewCustomerDescription')}
                                        </DialogDescription>
                                    </DialogHeader>
                                    {currentUser?.businessId && (
                                        <AddCustomerForm 
                                            businessId={currentUser.businessId} 
                                            onCustomerAdded={(c) => {
                                                selectCustomer(c);
                                                setIsAddCustomerOpen(false);
                                            }} 
                                        />
                                    )}

                                </DialogContent>
                            </Dialog>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-2 max-h-96 overflow-y-auto">
                        {isLoading ? (
                            <div className="space-y-2">
                                <Skeleton className="h-16 w-full" />
                                <Skeleton className="h-16 w-full" />
                                <Skeleton className="h-16 w-full" />
                            </div>
                        ) : filteredCustomers && filteredCustomers.length > 0 ? (
                            filteredCustomers.map(customer => {
                                const debtInfo = debtByCustomerId.get(customer.id);
                                return (
                                <button key={customer.id} onClick={() => handleCustomerClick(customer)} className="w-full text-start">
                                    <Card
                                        className={
                                            selectedCustomer?.id === customer.id
                                                ? "border-2 !border-primary bg-primary/[0.04] ring-1 ring-primary/20 shadow-sm transition-all"
                                                : "hover:!border-primary/40 transition-all"
                                        }
                                    >
                                        <CardContent className="p-3 flex items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <p className="font-medium truncate">{customer.name}</p>
                                                    {customer.code && <span className="text-[10px] bg-muted px-1.5 py-0.5 rounded font-mono font-bold text-muted-foreground">{customer.code}</span>}
                                                </div>
                                                <p className="text-sm text-muted-foreground truncate">{customer.email || customer.phone || '—'}</p>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                {debtInfo && debtInfo.balance > 0.009 && (
                                                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] font-mono tabular-nums">
                                                        Owes {currencySymbol}{debtInfo.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({debtInfo.openCount})
                                                    </Badge>
                                                )}
                                                {selectedCustomer?.id === customer.id && <UserCheck className="h-5 w-5 text-primary" />}
                                            </div>
                                        </CardContent>
                                    </Card>
                                </button>
                                );
                            })
                        ) : (
                            <p className="text-muted-foreground text-center pt-8">{searchTerm ? t('pos.noCustomersFound') : t('pos.noCustomersAdded')}</p>
                        )}
                    </CardContent>
                </Card>
            </div>
            <div>
                <Card>
                    <CardHeader>
                        <CardTitle>{t('pos.selectedCustomer')}</CardTitle>
                    </CardHeader>
                    <CardContent className="text-center">
                        {selectedCustomer ? (
                            <div className="space-y-3">
                                <div>
                                    <User className="mx-auto h-12 w-12 text-muted-foreground" />
                                    <p className="font-semibold mt-2">{selectedCustomer.name}</p>
                                    <p className="text-sm text-muted-foreground">{selectedCustomer.email || selectedCustomer.phone}</p>
                                </div>
                                {selectedCustomerDebt && selectedCustomerDebt.balance > 0.009 && (
                                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/[0.08] p-3 text-start space-y-2.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-semibold text-xs">
                                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                                <span>Unpaid Old Debt (B/F)</span>
                                            </div>
                                            <span className="font-mono font-bold text-sm text-destructive tabular-nums">
                                                {currencySymbol}{selectedCustomerDebt.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                        <p className="text-[11px] text-muted-foreground">
                                            Across {selectedCustomerDebt.openCount} unpaid/part-paid {selectedCustomerDebt.openCount === 1 ? 'bill' : 'bills'}.
                                        </p>
                                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-500/20">
                                            <Label htmlFor="pos-customer-include-bf" className="text-xs font-medium cursor-pointer leading-tight">
                                                Reflect old debt on current invoice
                                            </Label>
                                            <Switch
                                                id="pos-customer-include-bf"
                                                checked={includePreviousBalance}
                                                onCheckedChange={setIncludePreviousBalance}
                                            />
                                        </div>
                                    </div>
                                )}
                                <Button variant="link" onClick={() => selectCustomer(null)}>{t('pos.clearSelection')}</Button>
                            </div>
                        ) : (
                            <div className="py-8">
                                <User className="mx-auto h-12 w-12 text-muted-foreground" />
                                <p className="text-muted-foreground mt-2">{t('pos.noCustomerSelected')}</p>
                                <p className="text-xs text-muted-foreground">{t('pos.customerIsOptional')}</p>
                            </div>
                        )}
                    </CardContent>
                    <CardFooter className="flex gap-2">
                        <Button className="w-full" variant="outline" asChild>
                            <Link href="/sales/pos/select-products">{t('common.back')}</Link>
                        </Button>
                        <Button className="w-full" onClick={handleNext} disabled={isNavigating || isReadOnly}>
                            {isNavigating && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                            {t('pos.nextPayment')}
                        </Button>
                    </CardFooter>
                </Card>
            </div>

            {/* Instant Existing Customer Debt Alert Dialog */}
            <Dialog open={!!debtAlertCustomer && !!alertCustomerDebt} onOpenChange={(open) => !open && setDebtAlertCustomer(null)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" />
                            <span>Customer Has Outstanding Debt</span>
                        </DialogTitle>
                        <DialogDescription>
                            Remind <span className="font-semibold text-foreground">{debtAlertCustomer?.name}</span> about their existing unpaid balance before completing this new sale.
                        </DialogDescription>
                    </DialogHeader>
                    {alertCustomerDebt && (
                        <div className="space-y-4">
                            <div className="rounded-xl border border-amber-500/40 bg-amber-500/[0.08] p-4 flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-xs font-medium text-amber-800 dark:text-amber-300 uppercase tracking-wide">
                                        Total Old Debt (B/F)
                                    </p>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        {alertCustomerDebt.openCount} unpaid {alertCustomerDebt.openCount === 1 ? 'invoice/sale' : 'invoices/sales'}
                                    </p>
                                </div>
                                <p className="text-2xl font-bold font-mono text-destructive tabular-nums">
                                    {currencySymbol}{alertCustomerDebt.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </p>
                            </div>

                            {alertCustomerDebt.openBills.length > 0 && (
                                <div className="space-y-1.5">
                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Recent Unpaid Bills</p>
                                    <div className="rounded-lg border divide-y bg-muted/20">
                                        {alertCustomerDebt.openBills.map((bill) => (
                                            <div key={bill.id} className="px-3 py-2 flex items-center justify-between text-xs">
                                                <div className="flex items-center gap-2">
                                                    <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                                    <span className="font-mono font-medium">#{bill.receiptNumber || bill.id.slice(0, 8)}</span>
                                                </div>
                                                <span className="font-mono font-semibold text-destructive tabular-nums">
                                                    {currencySymbol}{receiptBalanceDue(bill).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="flex items-center justify-between gap-3 rounded-lg border p-3 bg-card">
                                <Label htmlFor="debt-popup-include-bf" className="cursor-pointer space-y-0.5">
                                    <span className="text-sm font-medium block">Reflect old debt on current invoice</span>
                                    <span className="text-xs text-muted-foreground font-normal block">
                                        Turn off if this new invoice should show only today&apos;s purchase.
                                    </span>
                                </Label>
                                <Switch
                                    id="debt-popup-include-bf"
                                    checked={includePreviousBalance}
                                    onCheckedChange={setIncludePreviousBalance}
                                />
                            </div>
                        </div>
                    )}
                    <DialogFooter className="flex-col sm:flex-row gap-2">
                        <Button variant="outline" onClick={() => setDebtAlertCustomer(null)}>
                            Acknowledge
                        </Button>
                        <Button
                            onClick={() => {
                                setDebtAlertCustomer(null);
                                handleNext();
                            }}
                        >
                            <Wallet className="me-2 h-4 w-4" /> Proceed to Payment
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
