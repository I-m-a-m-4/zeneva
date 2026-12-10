
'use client';
import * as React from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { usePOS } from "@/context/pos-context";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Banknote, CreditCard, Landmark, Loader2, FileText, Split, Lock, Wallet, AlertTriangle, UserPlus } from "lucide-react";
import { useBusiness } from '@/context/pos-context';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/context/i18n-context';
import { trackFeature } from '@/lib/product-telemetry';
import { isCoreFeatureBlocked } from '@/lib/plan';
import { useToast } from '@/hooks/use-toast';
import { hasUserPermission } from '@/lib/permissions';

export default function PaymentPage() {
    const {
        subtotal,
        tax,
        taxRate,
        discount,
        total,
        setTax,
        setDiscount,
        paymentMethod,
        setPaymentMethod,
        splitPayments = [],
        setSplitPayments,
        amountReceived,
        setAmountReceived,
        isPartialPaymentsEnabled,
        isPartialPayment,
        setIsPartialPayment,
        partialPaymentAmount,
        setPartialPaymentAmount,
        selectedCustomer,
        currencySymbol,
        autoPrint,
        setAutoPrint,
        currentUserProfile,
    } = usePOS();
    const business = useBusiness();
    const router = useRouter();
    const { toast } = useToast();
    const { t } = useI18n();
    const isReadOnly = isCoreFeatureBlocked(business);
    const canApplyDiscount = hasUserPermission(currentUserProfile, 'apply_discounts', { businessOwnerId: business?.ownerId });
    const [isNavigating, setIsNavigating] = React.useState(false);

    // Ensure a cashier without `apply_discounts` cannot carry a stale discount into checkout.
    React.useEffect(() => {
        if (currentUserProfile && !canApplyDiscount && discount > 0) {
            setDiscount(0);
        }
    }, [currentUserProfile, canApplyDiscount, discount, setDiscount]);

    // Local state for split tender amounts
    const [splitCash, setSplitCash] = React.useState<number>(0);
    const [splitTransfer, setSplitTransfer] = React.useState<number>(0);
    const [splitCard, setSplitCard] = React.useState<number>(0);

    // Synchronize split payments whenever split amounts change
    React.useEffect(() => {
        if (paymentMethod === 'Split') {
            const splits: { method: string; amount: number }[] = [];
            if (splitCash > 0) splits.push({ method: 'Cash', amount: splitCash });
            if (splitTransfer > 0) splits.push({ method: 'Bank Transfer', amount: splitTransfer });
            if (splitCard > 0) splits.push({ method: 'Card', amount: splitCard });
            setSplitPayments?.(splits);
            if (isPartialPaymentsEnabled && isPartialPayment) {
                const splitSum = (splitCash || 0) + (splitTransfer || 0) + (splitCard || 0);
                setPartialPaymentAmount(Math.round(Math.max(0, splitSum) * 100) / 100);
            }
        }
    }, [paymentMethod, splitCash, splitTransfer, splitCard, setSplitPayments, isPartialPaymentsEnabled, isPartialPayment, setPartialPaymentAmount]);

    const partialBalanceDue = React.useMemo(() => {
        if (!isPartialPaymentsEnabled || !isPartialPayment) return 0;
        return Math.round(Math.max(0, total - (partialPaymentAmount || 0)) * 100) / 100;
    }, [isPartialPaymentsEnabled, isPartialPayment, total, partialPaymentAmount]);

    const handleNext = () => {
        if (isReadOnly) {
            toast({
                title: t('pos.readOnlyTitle', 'Read-Only Mode'),
                description: t('pos.readOnlyDesc', 'Your trial or subscription has expired. Please upgrade to record sales.'),
                variant: 'destructive',
            });
            return;
        }

        const usePartial = isPartialPaymentsEnabled && isPartialPayment;

        if (paymentMethod === 'Split') {
            const splitTotal = Math.round(((splitCash || 0) + (splitTransfer || 0) + (splitCard || 0)) * 100) / 100;
            if (usePartial) {
                if (splitTotal <= 0) {
                    toast({
                        title: 'Enter Deposit Amount',
                        description: 'Enter the amount paid across Cash, Transfer, or Card for this partial payment.',
                        variant: 'destructive',
                    });
                    return;
                }
                if (splitTotal >= total - 0.01) {
                    toast({
                        title: 'Full Amount Entered',
                        description: 'Split total covers the full order total. Turn off Partial Payment to record a fully paid sale.',
                        variant: 'destructive',
                    });
                    return;
                }
                setPartialPaymentAmount(splitTotal);
            } else if (Math.abs(splitTotal - total) > 0.01) {
                toast({
                    title: 'Split Tender Imbalance',
                    description: `Total split payments (${currencySymbol}${splitTotal.toFixed(2)}) must exactly match order total (${currencySymbol}${total.toFixed(2)}). Difference: ${currencySymbol}${Math.abs(total - splitTotal).toFixed(2)}`,
                    variant: 'destructive',
                });
                return;
            }
            // Commit split breakdown synchronously before navigating so Review always has exact splits
            const finalSplits: { method: string; amount: number }[] = [];
            if (splitCash > 0) finalSplits.push({ method: 'Cash', amount: splitCash });
            if (splitTransfer > 0) finalSplits.push({ method: 'Bank Transfer', amount: splitTransfer });
            if (splitCard > 0) finalSplits.push({ method: 'Card', amount: splitCard });
            setSplitPayments?.(finalSplits);
        } else if (usePartial) {
            const paidNow = Math.round(Number(partialPaymentAmount || 0) * 100) / 100;
            if (paidNow <= 0) {
                toast({
                    title: 'Enter Amount Paid Now',
                    description: paymentMethod === 'Invoice'
                        ? 'Enter a deposit greater than 0, or turn off Partial Payment to issue an unpaid invoice.'
                        : 'Enter the deposit amount the customer is paying now.',
                    variant: 'destructive',
                });
                return;
            }
            if (paidNow >= total - 0.01) {
                toast({
                    title: 'Full Amount Entered',
                    description: 'Amount paid covers the full total. Turn off Partial Payment to complete as fully paid.',
                    variant: 'destructive',
                });
                return;
            }
        }
        setIsNavigating(true);
        // Added a timeout safeguard to prevent the button from being stuck if navigation is slow
        const timer = setTimeout(() => setIsNavigating(false), 5000);
        
        if (autoPrint) {
            router.push('/sales/pos/review?auto=true');
        } else {
            router.push('/sales/pos/review');
        }
        
        return () => clearTimeout(timer);
    };

    return (
        <div className="grid md:grid-cols-3 gap-8">
            <div className="md:col-span-2">
                <Card>
                    <CardHeader>
                        <CardTitle>{t('pos.paymentMethod')}</CardTitle>
                        <CardDescription>{t('pos.paymentMethodDescription')}</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <RadioGroup value={paymentMethod} onValueChange={setPaymentMethod} className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
                            <Label htmlFor="cash" className="cursor-pointer">
                                <Card className={`flex flex-col items-center justify-center p-6 ${paymentMethod === 'Cash' ? 'border-primary ring-1 ring-primary' : ''} hover:border-primary hover:bg-muted transition-colors h-full`}>
                                    <RadioGroupItem value="Cash" id="cash" className="sr-only" />
                                    <Banknote className="h-8 w-8 mb-2" />
                                    <span className="font-semibold text-sm">{t('pos.cash')}</span>
                                    <span className="text-[10px] text-muted-foreground mt-1">{t('pos.cashDescription')}</span>
                                </Card>
                            </Label>
                            <Label htmlFor="card" className="cursor-pointer">
                                <Card className={`flex flex-col items-center justify-center p-6 ${paymentMethod === 'Card' ? 'border-primary ring-1 ring-primary' : ''} hover:border-primary hover:bg-muted transition-colors h-full`}>
                                    <RadioGroupItem value="Card" id="card" className="sr-only" />
                                    <CreditCard className="h-8 w-8 mb-2" />
                                    <span className="font-semibold text-sm">{t('pos.card')}</span>
                                    <span className="text-[10px] text-muted-foreground mt-1">{t('pos.cardDescription')}</span>
                                </Card>
                            </Label>
                            <Label htmlFor="bank" className="cursor-pointer">
                                <Card className={`flex flex-col items-center justify-center p-6 ${paymentMethod === 'Bank Transfer' ? 'border-primary ring-1 ring-primary' : ''} hover:border-primary hover:bg-muted transition-colors h-full`}>
                                    <RadioGroupItem value="Bank Transfer" id="bank" className="sr-only" />
                                    <Landmark className="h-8 w-8 mb-2" />
                                    <span className="font-semibold text-sm">{t('pos.bankTransfer')}</span>
                                    <span className="text-[10px] text-muted-foreground mt-1">{t('pos.bankTransferDescription')}</span>
                                </Card>
                            </Label>
                            <Label htmlFor="split" className="cursor-pointer">
                                <Card className={`flex flex-col items-center justify-center p-6 ${paymentMethod === 'Split' ? 'border-primary ring-1 ring-primary' : ''} hover:border-primary hover:bg-muted transition-colors h-full`}>
                                    <RadioGroupItem value="Split" id="split" className="sr-only" />
                                    <Split className="h-8 w-8 mb-2 text-orange-500" />
                                    <span className="font-semibold text-sm">Split Tender</span>
                                    <span className="text-[10px] text-muted-foreground mt-1">Cash + Transfer / Card</span>
                                </Card>
                            </Label>
                            <Label htmlFor="invoice" className="cursor-pointer">
                                <Card className={`flex flex-col items-center justify-center p-6 ${paymentMethod === 'Invoice' ? 'border-primary ring-1 ring-primary' : ''} hover:border-primary hover:bg-muted transition-colors h-full`}>
                                    <RadioGroupItem value="Invoice" id="invoice" className="sr-only" />
                                    <FileText className="h-8 w-8 mb-2" />
                                    <span className="font-semibold text-sm">{t('pos.invoice')}</span>
                                    <span className="text-[10px] text-muted-foreground mt-1">{t('pos.invoiceDescription')}</span>
                                </Card>
                            </Label>
                        </RadioGroup>
                        {paymentMethod === 'Invoice' && (
                            <Alert className="mt-4 bg-blue-50 border-blue-200">
                                <FileText className="h-4 w-4 text-blue-600" />
                                <AlertTitle className="text-blue-800">{t('pos.invoiceAlertTitle')}</AlertTitle>
                                <AlertDescription className="text-blue-700">
                                    {t('pos.invoiceAlertBody')}
                                </AlertDescription>
                            </Alert>
                        )}
                        {paymentMethod === 'Bank Transfer' && (
                            <Alert className="mt-4 border-emerald-500/20 bg-emerald-500/5">
                                <Landmark className="h-4 w-4 text-emerald-600" />
                                <AlertTitle className="text-emerald-800 flex items-center gap-1.5 font-bold">
                                    {t('pos.terminalAccountTitle')}
                                    <Badge className="bg-emerald-500 text-white text-[9px] border-none font-semibold">{t('pos.statusActive')}</Badge>
                                </AlertTitle>
                                <AlertDescription className="text-emerald-700 mt-2 space-y-1">
                                    {business?.settings?.terminalAccountNumber ? (
                                        <>
                                            {t('pos.transferInstruction')}<br />
                                            <strong>{t('pos.bankLabel')}</strong> {business?.settings?.terminalBankName || 'Wema Bank'}<br />
                                            <strong>{t('pos.accountLabel')}</strong> {business?.settings?.terminalAccountNumber}<br />
                                            <strong>{t('pos.accountNameLabel')}</strong> {business?.settings?.terminalAccountName || `Zeneva - ${business.name}`}
                                            <p className="text-[10px] text-emerald-600 mt-2">{t('pos.terminalChime')}</p>
                                        </>
                                    ) : (
                                        <>
                                            <strong>{t('pos.bankLabel')}</strong> {business?.settings?.paymentBankName || t('pos.notConfigured')}<br />
                                            <strong>{t('pos.accountLabel')}</strong> {business?.settings?.paymentBankAccountId || t('pos.notConfigured')}<br />
                                            <p className="text-[10px] text-amber-600 mt-2">{t('pos.terminalNotProvisioned')}</p>
                                        </>
                                    )}
                                </AlertDescription>
                            </Alert>
                        )}
                        {paymentMethod === 'Split' && (
                            <div className="mt-6 p-5 rounded-xl border bg-card/60 shadow-sm space-y-4">
                                <div className="flex items-center justify-between pb-3 border-b">
                                    <div>
                                        <h4 className="font-bold text-sm flex items-center gap-2">
                                            <Split className="w-4 h-4 text-orange-500" />
                                            Split Tender Allocation
                                        </h4>
                                        <p className="text-xs text-muted-foreground mt-0.5">
                                            Enter the breakdown of payment methods for this sale.
                                        </p>
                                    </div>
                                    <Badge variant="outline" className="text-xs font-mono font-bold">
                                        Target: {currencySymbol}{total.toFixed(2)}
                                    </Badge>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="split-cash" className="text-xs font-semibold flex items-center gap-1.5">
                                            <Banknote className="w-3.5 h-3.5 text-emerald-600" /> Cash ({currencySymbol})
                                        </Label>
                                        <Input
                                            id="split-cash"
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            placeholder="0.00"
                                            value={splitCash || ''}
                                            onChange={(e) => setSplitCash(Math.max(0, Number(e.target.value)))}
                                            className="h-10 text-sm font-semibold"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <Label htmlFor="split-transfer" className="text-xs font-semibold flex items-center gap-1.5">
                                            <Landmark className="w-3.5 h-3.5 text-blue-600" /> Transfer ({currencySymbol})
                                        </Label>
                                        <Input
                                            id="split-transfer"
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            placeholder="0.00"
                                            value={splitTransfer || ''}
                                            onChange={(e) => setSplitTransfer(Math.max(0, Number(e.target.value)))}
                                            className="h-10 text-sm font-semibold"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <Label htmlFor="split-card" className="text-xs font-semibold flex items-center gap-1.5">
                                            <CreditCard className="w-3.5 h-3.5 text-purple-600" /> Card / POS ({currencySymbol})
                                        </Label>
                                        <Input
                                            id="split-card"
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            placeholder="0.00"
                                            value={splitCard || ''}
                                            onChange={(e) => setSplitCard(Math.max(0, Number(e.target.value)))}
                                            className="h-10 text-sm font-semibold"
                                        />
                                    </div>
                                </div>

                                <div className="pt-3 border-t flex items-center justify-between text-xs">
                                    <div className="flex items-center gap-4">
                                        <span>Allocated: <strong>{currencySymbol}{((splitCash || 0) + (splitTransfer || 0) + (splitCard || 0)).toFixed(2)}</strong></span>
                                        <span>Remaining: <strong className={Math.abs(total - ((splitCash || 0) + (splitTransfer || 0) + (splitCard || 0))) > 0.01 ? 'text-destructive' : 'text-emerald-600'}>
                                            {currencySymbol}{(total - ((splitCash || 0) + (splitTransfer || 0) + (splitCard || 0))).toFixed(2)}
                                        </strong></span>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 text-xs"
                                        onClick={() => {
                                            // Auto-fill remainder to bank transfer if cash is partially filled
                                            const remainder = Math.max(0, total - (splitCash || 0) - (splitCard || 0));
                                            setSplitTransfer(remainder);
                                        }}
                                    >
                                        Fill Remainder
                                    </Button>
                                </div>
                            </div>
                        )}
                        {paymentMethod === 'Cash' && !(isPartialPaymentsEnabled && isPartialPayment) && (
                            <div className="mt-6 p-4 rounded-lg border bg-card">
                                <div className="space-y-4">
                                    <div className="space-y-2">
                                        <Label htmlFor="amountReceived" className="font-semibold text-sm">Amount Received ({currencySymbol})</Label>
                                        <Input 
                                            id="amountReceived" 
                                            type="number" 
                                            placeholder="Enter cash received..."
                                            value={amountReceived || ''}
                                            onChange={e => {
                                                const next = Number(e.target.value);
                                                setAmountReceived(next);
                                                // Both counted on a transition, not per keystroke.
                                                // Typing "5000" against a ₦100 total crosses the
                                                // total at "500" and again at "5000", so testing the
                                                // crossing rather than the value is what keeps this
                                                // "did change get calculated" instead of "how many
                                                // digits did they type".
                                                if (!amountReceived && next > 0) {
                                                    trackFeature('pos_amount_received_used');
                                                }
                                                if (total > 0 && amountReceived < total && next >= total) {
                                                    trackFeature('pos_change_shown');
                                                }
                                            }}
                                            className="h-12 text-lg font-medium"
                                        />
                                    </div>
                                    <div className="flex justify-between items-center pt-2">
                                        <span className="text-muted-foreground font-medium">Change to Return:</span>
                                        <span className={`text-xl font-bold ${amountReceived >= total ? 'text-emerald-600' : 'text-primary'}`}>
                                            {currencySymbol}{Math.max(0, amountReceived - total).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        )}

                        {isPartialPaymentsEnabled && total > 0 && (
                            <div className="mt-6 rounded-xl border border-dashed border-orange-500/40 bg-orange-500/[0.03] p-4 space-y-4">
                                <div className="flex items-center justify-between gap-4">
                                    <div className="space-y-0.5">
                                        <Label htmlFor="pos-partial-payment-toggle" className="text-sm font-bold flex items-center gap-2 cursor-pointer">
                                            <Wallet className="h-4 w-4 text-orange-600" />
                                            <span>Partial Payment / Part-Payment</span>
                                        </Label>
                                        <p className="text-xs text-muted-foreground">
                                            Customer is paying part of {currencySymbol}{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} today and owes the remaining balance.
                                        </p>
                                    </div>
                                    <Switch
                                        id="pos-partial-payment-toggle"
                                        checked={isPartialPayment}
                                        onCheckedChange={(checked) => {
                                            setIsPartialPayment(checked);
                                            if (!checked) {
                                                setPartialPaymentAmount(0);
                                            } else if (paymentMethod === 'Split') {
                                                const splitSum = (splitCash || 0) + (splitTransfer || 0) + (splitCard || 0);
                                                setPartialPaymentAmount(Math.round(Math.max(0, splitSum) * 100) / 100);
                                            } else if (amountReceived > 0 && amountReceived < total) {
                                                setPartialPaymentAmount(Math.round(amountReceived * 100) / 100);
                                            }
                                        }}
                                    />
                                </div>

                                {isPartialPayment && (
                                    <div className="space-y-3 pt-3 border-t border-dashed border-orange-500/30">
                                        {paymentMethod !== 'Split' ? (
                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <Label htmlFor="partial-paid-now" className="text-xs font-semibold">
                                                        Amount Paid Now ({currencySymbol})
                                                    </Label>
                                                    <div className="flex items-center gap-1.5">
                                                        {[0.25, 0.5, 0.75].map((pct) => (
                                                            <button
                                                                key={pct}
                                                                type="button"
                                                                onClick={() => setPartialPaymentAmount(Math.round(total * pct * 100) / 100)}
                                                                className="px-2 py-0.5 rounded-full text-[11px] font-semibold border border-orange-500/30 bg-background hover:bg-orange-500/10 text-orange-700 dark:text-orange-300 transition-colors"
                                                            >
                                                                {Math.round(pct * 100)}%
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                                <Input
                                                    id="partial-paid-now"
                                                    type="number"
                                                    min="0"
                                                    max={Math.max(0, total - 0.01)}
                                                    step="0.01"
                                                    placeholder={`e.g. ${Math.round(total * 0.8)}`}
                                                    value={partialPaymentAmount || ''}
                                                    onChange={(e) => {
                                                        const raw = Number(e.target.value);
                                                        setPartialPaymentAmount(Number.isFinite(raw) ? Math.max(0, raw) : 0);
                                                    }}
                                                    className="h-11 text-base font-semibold bg-background"
                                                />
                                            </div>
                                        ) : (
                                            <p className="text-xs text-muted-foreground">
                                                Enter the part-payment amounts above across Cash, Transfer, or Card. The unpaid remainder will automatically be tracked as balance due.
                                            </p>
                                        )}

                                        <div className="grid grid-cols-2 gap-3 rounded-lg bg-background border p-3">
                                            <div>
                                                <p className="text-[11px] text-muted-foreground">Paid Today</p>
                                                <p className="text-base font-bold text-emerald-600 tabular-nums">
                                                    {currencySymbol}{Math.min(total, partialPaymentAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </p>
                                            </div>
                                            <div className="text-end">
                                                <p className="text-[11px] text-muted-foreground">Balance Due</p>
                                                <p className="text-base font-bold text-destructive tabular-nums">
                                                    {currencySymbol}{partialBalanceDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </p>
                                            </div>
                                        </div>

                                        {!selectedCustomer && (
                                            <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                                                    <span>No customer attached yet — attach one so you know who owes {currencySymbol}{partialBalanceDue.toLocaleString()}.</span>
                                                </div>
                                                <Button asChild size="sm" variant="outline" className="h-7 text-xs shrink-0 bg-background">
                                                    <Link href="/sales/pos/customer">
                                                        <UserPlus className="h-3.5 w-3.5 me-1" /> Attach
                                                    </Link>
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </CardContent>
                </Card>
                <Card className="mt-8">
                    <CardHeader>
                        <CardTitle>{t('pos.discountAndTax')}</CardTitle>
                        <CardDescription>{t('pos.discountAndTaxDescription')}</CardDescription>
                    </CardHeader>
                    <CardContent className="grid sm:grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="discount" className="flex items-center gap-1.5">
                                {t('pos.discountLabel', { symbol: currencySymbol })}
                                {!canApplyDiscount && <Lock className="h-3.5 w-3.5 text-muted-foreground" />}
                            </Label>
                            <Input
                                id="discount"
                                type="number"
                                disabled={!canApplyDiscount}
                                value={canApplyDiscount ? discount : 0}
                                onChange={e => {
                                    if (!canApplyDiscount) return;
                                    const next = Number(e.target.value);
                                    // On the transition to a non-zero discount, so clearing and
                                    // retyping one figure is not counted as two discounts.
                                    if (!discount && next > 0) trackFeature('pos_discount_applied');
                                    setDiscount(next);
                                }}
                            />
                            {!canApplyDiscount && (
                                <p className="text-[11px] text-muted-foreground">
                                    Requires &ldquo;Apply Discounts&rdquo; permission from an admin.
                                </p>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="tax">{t('pos.taxRateLabel')}</Label>
                            <Input id="tax" type="number" value={taxRate} onChange={e => {
                                const next = Number(e.target.value);
                                // Only an actual departure from the shop's configured rate counts
                                // as an override — echoing the default back is not a signal that
                                // the default is wrong, which is the question this answers.
                                if (next !== taxRate) trackFeature('pos_tax_override');
                                setTax(next);
                            }} />
                        </div>
                    </CardContent>
                </Card>
            </div>
            <div>
                <Card>
                    <CardHeader>
                        <CardTitle>{t('pos.orderSummary')}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">{t('common.subtotal')}</span>
                            <span>{currencySymbol}{subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">{t('common.tax')}</span>
                            <span>{currencySymbol}{tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">{t('common.discount')}</span>
                            <span className="text-destructive">-{currencySymbol}{discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <Separator />
                        <div className="flex justify-between font-bold text-lg">
                            <span>{t('common.total')}</span>
                            <span>{currencySymbol}{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        {isPartialPaymentsEnabled && isPartialPayment && partialPaymentAmount > 0 && partialBalanceDue > 0 && (
                            <div className="rounded-lg border border-orange-500/30 bg-orange-500/5 p-3 space-y-1 text-sm">
                                <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-semibold">
                                    <span>Paid Now</span>
                                    <span className="tabular-nums">{currencySymbol}{partialPaymentAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-destructive font-bold">
                                    <span>Balance Due</span>
                                    <span className="tabular-nums">{currencySymbol}{partialBalanceDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                            </div>
                        )}

                        <Separator />
                        <div className="flex items-center justify-between py-2">
                            <Label htmlFor="auto-print" className="cursor-pointer font-medium text-sm">
                                {t('pos.printReceipt')}
                            </Label>
                            <input
                                type="checkbox"
                                id="auto-print"
                                className="w-4 h-4 cursor-pointer"
                                checked={autoPrint}
                                onChange={(e) => setAutoPrint(e.target.checked)}
                            />
                        </div>
                    </CardContent>
                    <CardFooter className="flex flex-col gap-2">
                        <Button className="w-full h-12 text-lg" onClick={handleNext} disabled={isNavigating || isReadOnly}>
                            {isNavigating && <Loader2 className="me-2 h-5 w-5 animate-spin" />}
                            {autoPrint ? t('pos.finalizeAndPrint') : t('pos.reviewAndComplete')}
                        </Button>
                        <Button className="w-full" variant="outline" asChild>
                            <Link href="/sales/pos/customer">{t('common.back')}</Link>
                        </Button>
                    </CardFooter>
                </Card>
            </div>
        </div>
    )
}
