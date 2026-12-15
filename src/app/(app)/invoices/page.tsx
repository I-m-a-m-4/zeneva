'use client';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Eye, Inbox, Share2, Search, MoreHorizontal, Trash2, CheckCircle, Loader2, Upload, BarChart3, Users, FileDigit, ArrowUpRight, CheckCircle2, Wallet, RotateCcw } from "lucide-react";
import type { Receipt } from '@/types';
import { Skeleton } from '@/components/ui/skeleton';
import { usePOS } from '@/context/pos-context';
import { isCoreFeatureBlocked } from '@/lib/plan';
import { hasUserPermission } from '@/lib/permissions';
import React from "react";
import dynamic from "next/dynamic";
import { useIncrementalList } from "@/hooks/use-incremental-list";
import { IncrementalListSentinel } from "@/components/shared/incremental-list-sentinel";
import { Badge } from "@/components/ui/badge";
import RefreshButton from "@/components/shared/refresh-button";
import Link from "next/link";
import { useRouter } from 'next/navigation';
import NProgress from 'nprogress';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFirestore } from '@/firebase';
import { doc, updateDoc, runTransaction } from 'firebase/firestore';
import { useToast } from "@/hooks/use-toast";
import { cn, safeToDate } from "@/lib/utils";
import { logAuditEvent } from "@/lib/audit";
import { useI18n } from "@/context/i18n-context";
import { InvoicingPromoBanner } from "@/components/invoices/invoicing-promo-banner";
const SalesImportDialog = dynamic(() => import("@/components/sales/smart-import/sales-import-dialog"), { ssr: false });
import {
    InvoiceAnalyticsTab,
    InvoiceKpiStrip,
    buildInvoiceDebtors,
    getEffectiveInvoiceStatus,
    isInvoiceOverdue,
} from "@/components/invoices/invoice-analytics";
import { RecordPaymentDialog } from "@/components/invoices/record-payment-dialog";
import { CollectCustomerDebtDialog } from "@/components/invoices/collect-customer-debt-dialog";
import { ProcessRefundDialog } from "@/components/receipts/process-refund-dialog";
import { isReceiptFullyRefunded } from "@/lib/refunds";
import {
    hasReceiptBalanceDue,
    isCreditOrInvoiceReceipt,
    receiptAmountPaid,
    receiptBalanceDue,
    resolveReceiptCustomerId,
} from "@/lib/payments";

function InvoiceRowSkeleton() {
    return (
        <TableRow>
            <TableCell><Skeleton className="h-5 w-full" /></TableCell>
            <TableCell><Skeleton className="h-5 w-full" /></TableCell>
            <TableCell><Skeleton className="h-5 w-full" /></TableCell>
            <TableCell><Skeleton className="h-5 w-full" /></TableCell>
            <TableCell className="text-right"><Skeleton className="h-5 w-1/2 ml-auto" /></TableCell>
            <TableCell className="text-right"><Skeleton className="h-8 w-8 rounded-md ml-auto" /></TableCell>
        </TableRow>
    );
}

export default function InvoicesPage() {
    const {
        receipts,
        customers,
        currencySymbol,
        triggerRefresh,
        business,
        currentUserProfile: currentUser,
        user,
        voidReceipt,
        recordReceiptPayment,
        isReadOnly
    } = usePOS();
    const isReadOnlyStore = isReadOnly || (business ? isCoreFeatureBlocked(business) : false);
    const { t } = useI18n();
    const isLoading = receipts === null;
    const [activeTab, setActiveTab] = React.useState<'all' | 'debtors' | 'analytics'>('all');
    const [statusFilter, setStatusFilter] = React.useState<'all' | 'unpaid' | 'partially_paid' | 'pending' | 'overdue' | 'paid'>('all');
    const [searchTerm, setSearchTerm] = React.useState('');
    const [debtorSearchTerm, setDebtorSearchTerm] = React.useState('');
    const [updatingId, setUpdatingId] = React.useState<string | null>(null);
    const [invoiceToDelete, setInvoiceToDelete] = React.useState<Receipt | null>(null);
    const [invoiceToPay, setInvoiceToPay] = React.useState<Receipt | null>(null);
    const [invoiceToRefund, setInvoiceToRefund] = React.useState<Receipt | null>(null);
    const [debtorToCollect, setDebtorToCollect] = React.useState<{ name: string; receipts: Receipt[] } | null>(null);
    const [selectedInvoices, setSelectedInvoices] = React.useState<Set<string>>(new Set());
    const [isDeleting, setIsDeleting] = React.useState(false);
    const [isBulkVoidDialogOpen, setIsBulkVoidDialogOpen] = React.useState(false);
    const [isImportDialogOpen, setIsImportDialogOpen] = React.useState(false);

    // Sync optional URL query params (?tab=debtors|analytics, ?status=unpaid|overdue|paid, ?search=...)
    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const tabParam = params.get('tab');
        if (tabParam === 'all' || tabParam === 'debtors' || tabParam === 'analytics') {
            setActiveTab(tabParam);
        }
        const statusParam = params.get('status');
        if (
            statusParam === 'all' ||
            statusParam === 'unpaid' ||
            statusParam === 'partially_paid' ||
            statusParam === 'pending' ||
            statusParam === 'overdue' ||
            statusParam === 'paid'
        ) {
            setStatusFilter(statusParam);
        }
        const searchParam = params.get('search');
        if (searchParam) {
            setSearchTerm(searchParam);
        }
    }, []);

    const firestore = useFirestore();
    const { toast } = useToast();
    const router = useRouter();

    const canVoid = hasUserPermission(currentUser, 'void_sales', {
        businessOwnerId: business?.ownerId,
    });

    const handleMarkPaid = async (invoice: Receipt) => {
        if (isReadOnlyStore) {
            toast({
                title: 'Plan Expired (Read-Only Mode)',
                description: 'Your plan has expired. Modifying invoices is disabled.',
                variant: 'destructive',
            });
            return;
        }
        const due = receiptBalanceDue(invoice);
        if (due <= 0.01) return;
        setUpdatingId(invoice.id);
        try {
            await recordReceiptPayment({
                receipt: invoice,
                amount: due,
                method: 'Cash',
                note: 'Marked fully paid',
                via: 'invoices',
            });
        } catch (error) {
            toast({ variant: 'destructive', title: t('common.error'), description: t('invoices.paidFailed') });
        } finally {
            setUpdatingId(null);
        }
    };

    // All invoices + credit/partially-paid sales for KPI summary, Debtors list, and Analytics
    const allInvoices = React.useMemo(() => {
        if (!receipts) return [];
        return receipts
            .filter(r => r && isCreditOrInvoiceReceipt(r))
            .sort((a, b) => {
                const dateA = safeToDate(a.createdAt);
                const dateB = safeToDate(b.createdAt);
                return dateB.getTime() - dateA.getTime();
            });
    }, [receipts]);

    const debtors = React.useMemo(
        () => buildInvoiceDebtors(allInvoices, customers, t('receipts.walkIn')),
        [allInvoices, customers, t]
    );

    const deferredSearchTerm = React.useDeferredValue(searchTerm);
    const deferredDebtorSearchTerm = React.useDeferredValue(debtorSearchTerm);

    const filteredDebtors = React.useMemo(() => {
        const q = deferredDebtorSearchTerm.trim().toLowerCase();
        if (!q) return debtors;
        return debtors.filter(
            (d) =>
                d.name.toLowerCase().includes(q) ||
                d.email.toLowerCase().includes(q) ||
                d.phone.toLowerCase().includes(q)
        );
    }, [debtors, deferredDebtorSearchTerm]);

    // Filter invoices for the main table by status + search term
    const invoices = React.useMemo(() => {
        const nowMs = Date.now();
        const searchLower = deferredSearchTerm.toLowerCase();
        return allInvoices
            .filter(r => {
                if (statusFilter !== 'all') {
                    const eff = getEffectiveInvoiceStatus(r);
                    if (statusFilter === 'overdue') {
                        if (!isInvoiceOverdue(r, nowMs)) return false;
                    } else if (statusFilter === 'unpaid') {
                        if (eff === 'paid') return false;
                    } else if (eff !== statusFilter) {
                        return false;
                    }
                }

                if (!searchLower) return true;
                const receiptId = r.id || '';
                const rNumber = r.receiptNumber || `rec-${receiptId.substring(0, 8)}`;
                const customerName = (r.customer?.name || r.customerName || 'walk-in').toLowerCase();

                return rNumber.toLowerCase().includes(searchLower) ||
                    receiptId.toLowerCase().includes(searchLower) ||
                    customerName.includes(searchLower);
            });
    }, [allInvoices, deferredSearchTerm, statusFilter]);

    const {
        visibleItems: visibleInvoices,
        hasMore: hasMoreInvoices,
        loadMore: loadMoreInvoices,
        sentinelRef: invoicesSentinelRef,
    } = useIncrementalList(invoices, {
        initialCount: 60,
        step: 60,
        resetKey: `${deferredSearchTerm}|${statusFilter}|${activeTab}`,
    });

    const {
        visibleItems: visibleDebtors,
        hasMore: hasMoreDebtors,
        loadMore: loadMoreDebtors,
        sentinelRef: debtorsSentinelRef,
    } = useIncrementalList(filteredDebtors, {
        initialCount: 60,
        step: 60,
        resetKey: `${deferredDebtorSearchTerm}|${activeTab}`,
    });

    const handleQuickKpiFilter = React.useCallback((nextFilter: 'all' | 'unpaid' | 'partially_paid' | 'pending' | 'overdue' | 'paid') => {
        setStatusFilter(nextFilter);
        setActiveTab('all');
    }, []);

    const handleInspectDebtor = React.useCallback((debtorName: string) => {
        setSearchTerm(debtorName);
        setStatusFilter('unpaid');
        setActiveTab('all');
    }, []);

    // Clear selection if receipts change
    React.useEffect(() => {
        setSelectedInvoices(new Set());
    }, [receipts]);

    const toggleSelectAll = () => {
        if (selectedInvoices.size === invoices.length) {
            setSelectedInvoices(new Set());
        } else {
            setSelectedInvoices(new Set(invoices.map(r => r.id)));
        }
    };

    const toggleSelectInvoice = (id: string) => {
        const next = new Set(selectedInvoices);
        if (next.has(id)) {
            next.delete(id);
        } else {
            next.add(id);
        }
        setSelectedInvoices(next);
    };

    const handleDeleteInvoice = async () => {
        if (!invoiceToDelete || !firestore || !business) return;
        if (isReadOnlyStore) {
            toast({
                title: 'Plan Expired (Read-Only Mode)',
                description: 'Your plan has expired. Voiding invoices is disabled.',
                variant: 'destructive',
            });
            return;
        }
        setIsDeleting(true);

        const actor = currentUser || (user ? { id: user.uid, name: user.displayName || user.email || 'Admin', role: 'admin' as const, email: user.email || '' } : null);

        try {
            await runTransaction(firestore, async (transaction) => {
                const receiptRef = doc(firestore, 'receipts', invoiceToDelete.id);
                const receiptDoc = await transaction.get(receiptRef);

                if (!receiptDoc.exists()) {
                    return;
                }

                const receiptData = receiptDoc.data() as Receipt;

                // 1. Read product docs and customer doc
                const validItems = (receiptData.items || []).filter(item => item.productId);
                const productRefs = validItems.map(item => doc(firestore, 'products', item.productId));
                const productDocs = await Promise.all(productRefs.map(ref => transaction.get(ref)));

                let customerDoc = null;
                if (receiptData.customer?.id && business.settings?.loyaltyProgramEnabled) {
                    const customerRef = doc(firestore, 'customers', receiptData.customer.id);
                    customerDoc = await transaction.get(customerRef);
                }

                // 2. Perform write operations
                // 2a. Restore product stock (skip for migrated invoices that never deducted stock)
                if (receiptData.stockDeducted !== false) {
                    productDocs.forEach((pDoc, index) => {
                        if (pDoc.exists()) {
                            const item = validItems[index];
                            const newStock = (pDoc.data().stock || 0) + (item.quantity || 0);
                            transaction.update(pDoc.ref, { stock: newStock });
                        }
                    });
                }

                // 2b. Revert customer loyalty points
                if (customerDoc && customerDoc.exists()) {
                    const pointsPerUnit = business.settings?.pointsPerUnit || 0;
                    const pointsEarned = Math.floor(receiptData.total * pointsPerUnit);
                    const currentPoints = customerDoc.data()?.loyaltyPoints || 0;
                    transaction.update(customerDoc.ref, { loyaltyPoints: Math.max(0, currentPoints - pointsEarned) });
                }

                // 2c. Delete invoice receipt doc
                transaction.delete(receiptRef);
            });

            // Log audit event after successful void
            if (actor) {
                await logAuditEvent(firestore, business.id, actor, {
                    action: 'sale.void',
                    entity: { type: 'Receipt', id: invoiceToDelete.id, name: `Invoice ${invoiceToDelete.id.substring(0, 8)}` },
                    details: {
                        total: invoiceToDelete.total,
                        reason: 'Manual invoice void by user',
                        saleCreatedAt: safeToDate(invoiceToDelete.createdAt).toISOString(),
                        soldBy: invoiceToDelete.createdBy || undefined,
                        receiptNumber: invoiceToDelete.receiptNumber || null,
                        paymentMethod: 'Invoice',
                        discount: invoiceToDelete.discount || 0,
                        itemCount: invoiceToDelete.items?.length || 0,
                        customerId: invoiceToDelete.customer?.id || null,
                    }
                }).catch(() => {});
            }

            toast({
                title: t('invoices.voidedTitle') || 'Invoice Voided',
                description: t('invoices.voidedDescription', { invoice: invoiceToDelete.receiptNumber || invoiceToDelete.id.substring(0, 8) }) || `Invoice ${invoiceToDelete.id.substring(0, 8)} voided.`,
                variant: 'success'
            });
            await voidReceipt(invoiceToDelete.id);
        } catch (e: any) {
            console.error("Failed to void invoice:", e);
            await voidReceipt(invoiceToDelete.id);
            toast({
                title: t('invoices.offlineVoidTitle') || 'Void Queued',
                description: t('invoices.offlineVoidDescription') || 'Invoice voided and queued for synchronization.',
                variant: 'default'
            });
        } finally {
            setInvoiceToDelete(null);
            setIsDeleting(false);
        }
    };

    const handleBulkVoid = async () => {
        if (selectedInvoices.size === 0 || !firestore || !business) return;
        if (isReadOnlyStore) {
            toast({
                title: 'Plan Expired (Read-Only Mode)',
                description: 'Your plan has expired. Voiding invoices is disabled.',
                variant: 'destructive',
            });
            return;
        }
        setIsDeleting(true);

        const actor = currentUser || (user ? { id: user.uid, name: user.displayName || user.email || 'Admin', role: 'admin' as const, email: user.email || '' } : null);
        const idsToVoid = Array.from(selectedInvoices);
        let successCount = 0;

        for (const invoiceId of idsToVoid) {
            const inv = invoices.find(r => r.id === invoiceId);
            if (!inv) continue;

            try {
                await runTransaction(firestore, async (transaction) => {
                    const receiptRef = doc(firestore, 'receipts', invoiceId);
                    const receiptDoc = await transaction.get(receiptRef);
                    if (!receiptDoc.exists()) return;

                    const receiptData = receiptDoc.data() as Receipt;
                    const validItems = (receiptData.items || []).filter(item => item.productId);
                    const productRefs = validItems.map(item => doc(firestore, 'products', item.productId));
                    const productDocs = await Promise.all(productRefs.map(ref => transaction.get(ref)));

                    let customerDoc = null;
                    if (receiptData.customer?.id && business.settings?.loyaltyProgramEnabled) {
                        const customerRef = doc(firestore, 'customers', receiptData.customer.id);
                        customerDoc = await transaction.get(customerRef);
                    }

                    if (receiptData.stockDeducted !== false) {
                        productDocs.forEach((pDoc, index) => {
                            if (pDoc.exists()) {
                                const item = validItems[index];
                                const newStock = (pDoc.data().stock || 0) + (item.quantity || 0);
                                transaction.update(pDoc.ref, { stock: newStock });
                            }
                        });
                    }

                    if (customerDoc && customerDoc.exists()) {
                        const pointsPerUnit = business.settings?.pointsPerUnit || 0;
                        const pointsEarned = Math.floor(receiptData.total * pointsPerUnit);
                        const currentPoints = customerDoc.data()?.loyaltyPoints || 0;
                        transaction.update(customerDoc.ref, { loyaltyPoints: Math.max(0, currentPoints - pointsEarned) });
                    }

                    transaction.delete(receiptRef);
                });

                if (actor) {
                    await logAuditEvent(firestore, business.id, actor, {
                        action: 'sale.void',
                        entity: { type: 'Receipt', id: inv.id, name: `Invoice ${inv.id.substring(0, 8)}` },
                        details: {
                            total: inv.total,
                            reason: 'Bulk invoice void by user',
                            saleCreatedAt: safeToDate(inv.createdAt).toISOString(),
                            soldBy: inv.createdBy || undefined,
                            receiptNumber: inv.receiptNumber || null,
                            paymentMethod: 'Invoice',
                        }
                    }).catch(() => {});
                }

                await voidReceipt(invoiceId);
                successCount++;
            } catch (e) {
                console.error(`Failed to void invoice ${invoiceId}:`, e);
                await voidReceipt(invoiceId);
            }
        }

        setSelectedInvoices(new Set());
        setIsBulkVoidDialogOpen(false);
        setIsDeleting(false);

        toast({
            title: t('invoices.voidedTitle') || 'Invoices Voided',
            description: `${successCount} invoice(s) voided and inventory restored.`,
            variant: 'success'
        });
    };

    const getStatusBadge = (receipt: Receipt) => {
        const status = getEffectiveInvoiceStatus(receipt);

        if (status === 'partially_paid') {
            return <Badge variant="outline" className="bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300 border-orange-300">Part Paid</Badge>;
        }
        if (status === 'pending') {
            return <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">{t('invoices.statusPending')}</Badge>;
        }
        if (status === 'unpaid') {
            return <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">{t('invoices.statusUnpaid')}</Badge>;
        }
        return <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">{t('invoices.statusPaid')}</Badge>;
    };

    return (
        <div className="min-h-[calc(100vh-5.5rem)] flex flex-col justify-between space-y-6 pb-2">
            <div className="space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                        <h1 className="text-3xl font-bold tracking-tight">{t('invoices.title')}</h1>
                        <p className="text-muted-foreground">{t('invoices.subtitle')}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={isReadOnlyStore}
                            title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : 'Import invoices from Excel, CSV, PDF, or photo'}
                            onClick={() => setIsImportDialogOpen(true)}
                        >
                            <Upload className="me-2 h-4 w-4" />
                            Import Invoices
                        </Button>
                        <RefreshButton />
                    </div>
                </div>

                {/* Always-visible Invoice Analytics KPI Strip */}
                {!isLoading && (
                    <InvoiceKpiStrip
                        invoices={allInvoices}
                        debtors={debtors}
                        currencySymbol={currencySymbol}
                        activeStatusFilter={statusFilter}
                        onQuickFilter={handleQuickKpiFilter}
                    />
                )}

                <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'all' | 'debtors' | 'analytics')} className="space-y-4">
                    <TabsList className="grid w-full sm:w-auto sm:inline-grid grid-cols-3">
                        <TabsTrigger value="all" className="gap-1.5">
                            <FileDigit className="h-4 w-4" />
                            <span>{t('invoices.allInvoices')}</span>
                            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold">
                                {allInvoices.length}
                            </Badge>
                        </TabsTrigger>
                        <TabsTrigger value="debtors" className="gap-1.5">
                            <Users className="h-4 w-4" />
                            <span>{t('invoices.tabDebtors')}</span>
                            <Badge
                                variant="secondary"
                                className={cn(
                                    "h-4 px-1.5 text-[10px] font-semibold",
                                    debtors.length > 0 && "bg-orange-500/15 text-orange-700 dark:text-orange-300"
                                )}
                            >
                                {debtors.length}
                            </Badge>
                        </TabsTrigger>
                        <TabsTrigger value="analytics" className="gap-1.5">
                            <BarChart3 className="h-4 w-4" />
                            <span>{t('invoices.tabAnalytics')}</span>
                        </TabsTrigger>
                    </TabsList>

                    <TabsContent value="all" className="mt-0">
                <Card className="w-full">
                    <CardHeader className="space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                                <div>
                                    <CardTitle>{t('invoices.allInvoices')}</CardTitle>
                                    <CardDescription>{t('invoices.allInvoicesDesc')}</CardDescription>
                                </div>
                                {selectedInvoices.size > 0 && canVoid && (
                                    <Button
                                        variant="destructive"
                                        size="sm"
                                        disabled={isReadOnlyStore}
                                        title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                                        onClick={() => setIsBulkVoidDialogOpen(true)}
                                        className="animate-in fade-in slide-in-from-left-2 duration-200 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        <Trash2 className="me-2 h-4 w-4" />
                                        {t('invoices.voidSelected', { count: selectedInvoices.size }) || `Void Selected (${selectedInvoices.size})`}
                                    </Button>
                                )}
                            </div>
                            <div className="relative w-full sm:w-64">
                                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                <Input
                                    placeholder={t('invoices.searchPlaceholder')}
                                    className="pl-8"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                            {(
                                [
                                    { id: 'all', label: t('common.all') },
                                    { id: 'unpaid', label: t('invoices.statusUnpaid') },
                                    { id: 'partially_paid', label: 'Part Paid' },
                                    { id: 'pending', label: t('invoices.statusPending') },
                                    { id: 'overdue', label: t('invoices.statusOverdue') },
                                    { id: 'paid', label: t('invoices.statusPaid') },
                                ] as const
                            ).map((chip) => (
                                <button
                                    key={chip.id}
                                    type="button"
                                    onClick={() => setStatusFilter(chip.id)}
                                    className={cn(
                                        "px-3 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer",
                                        statusFilter === chip.id
                                            ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                            : "bg-background text-muted-foreground border-border/70 hover:text-foreground hover:bg-muted/50"
                                    )}
                                >
                                    {chip.label}
                                </button>
                            ))}
                        </div>
                    </CardHeader>
                    <CardContent>
                        {isLoading ? (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        {canVoid && <TableHead className="w-10"></TableHead>}
                                        <TableHead>{t('invoices.colInvoiceNumber')}</TableHead>
                                        <TableHead>{t('pos.customer')}</TableHead>
                                        <TableHead>{t('common.date')}</TableHead>
                                        <TableHead>{t('common.status')}</TableHead>
                                        <TableHead className="text-right">{t('common.total')}</TableHead>
                                        <TableHead className="text-right">{t('inventory.colAction')}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    <InvoiceRowSkeleton />
                                    <InvoiceRowSkeleton />
                                    <InvoiceRowSkeleton />
                                    <InvoiceRowSkeleton />
                                    <InvoiceRowSkeleton />
                                </TableBody>
                            </Table>
                        ) : invoices.length > 0 ? (
                            <>
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        {canVoid && (
                                            <TableHead className="w-10">
                                                <Checkbox
                                                    checked={selectedInvoices.size > 0 && selectedInvoices.size === invoices.length}
                                                    onCheckedChange={toggleSelectAll}
                                                    aria-label="Select all invoices"
                                                />
                                            </TableHead>
                                        )}
                                        <TableHead>{t('invoices.colInvoiceNumber')}</TableHead>
                                        <TableHead>{t('pos.customer')}</TableHead>
                                        <TableHead>{t('common.date')}</TableHead>
                                        <TableHead>{t('common.status')}</TableHead>
                                        <TableHead className="text-right">{t('common.total')}</TableHead>
                                        <TableHead className="text-right">{t('inventory.colAction')}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {visibleInvoices.map((invoice) => {
                                        const detailUrl = `/invoice/details?id=${invoice.id}`;
                                        const due = receiptBalanceDue(invoice);
                                        const paid = receiptAmountPaid(invoice);
                                        const hasBalance = hasReceiptBalanceDue(invoice);
                                        return (
                                        <TableRow 
                                            key={invoice.id}
                                            className={`cursor-pointer hover:bg-muted/50 transition-colors ${selectedInvoices.has(invoice.id) ? 'bg-muted/30' : ''}`}
                                            onClick={() => { NProgress.start(); router.push(detailUrl); }}
                                        >
                                            {canVoid && (
                                                <TableCell onClick={(e) => e.stopPropagation()}>
                                                    <Checkbox
                                                        checked={selectedInvoices.has(invoice.id)}
                                                        onCheckedChange={() => toggleSelectInvoice(invoice.id)}
                                                        aria-label={`Select invoice ${invoice.receiptNumber || invoice.id}`}
                                                    />
                                                </TableCell>
                                            )}
                                            <TableCell className="font-mono font-medium">#{invoice.receiptNumber || invoice.id.substring(0, 8).toUpperCase()}</TableCell>
                                            <TableCell>
                                                <div className="flex flex-col">
                                                    <span className="font-medium">{invoice.customer?.name || t('receipts.walkIn')}</span>
                                                    <span className="text-xs text-muted-foreground">{invoice.customer?.email || ''}</span>
                                                </div>
                                            </TableCell>
                                            <TableCell>{format(safeToDate(invoice.createdAt), 'PP')}</TableCell>
                                            <TableCell>{getStatusBadge(invoice)}</TableCell>
                                            <TableCell className="text-right font-semibold tabular-nums">
                                                <div className="flex flex-col items-end">
                                                    <span>{currencySymbol}{invoice.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                    {hasBalance && paid > 0 && (
                                                        <span className="text-[11px] font-semibold text-destructive">
                                                            Owes {currencySymbol}{due.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </span>
                                                    )}
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                                                <div className="inline-flex items-center justify-end gap-1.5">
                                                {hasBalance && (
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={isReadOnlyStore}
                                                        title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : 'Record partial or full installment deposit'}
                                                        onClick={() => {
                                                            if (isReadOnlyStore) return;
                                                            setInvoiceToPay(invoice);
                                                        }}
                                                        className="h-8 px-2.5 text-xs gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
                                                    >
                                                        <Wallet className="h-3.5 w-3.5" />
                                                        <span className="hidden sm:inline">Record Payment</span>
                                                        <span className="sm:hidden">Pay</span>
                                                    </Button>
                                                )}
                                                <DropdownMenu modal={false}>
                                                    <DropdownMenuTrigger asChild>
                                                        <Button aria-haspopup="true" size="icon" variant="ghost">
                                                            <MoreHorizontal className="h-4 w-4" />
                                                            <span className="sr-only">{t('common.actions')}</span>
                                                        </Button>
                                                    </DropdownMenuTrigger>
                                                    <DropdownMenuContent align="end">
                                                        <DropdownMenuLabel>{t('common.actions')}</DropdownMenuLabel>
                                                        <DropdownMenuItem className="cursor-pointer" onSelect={() => { NProgress.start(); router.push(detailUrl); }}>
                                                            <Eye className="me-2 h-4 w-4" /> {t('receipts.view')}
                                                        </DropdownMenuItem>
                                                        <DropdownMenuItem className="cursor-pointer" onSelect={() => {
                                                            const shareData = {
                                                                title: 'Invoice ' + (invoice.receiptNumber || invoice.id),
                                                                text: 'Invoice from ' + (business?.name || 'Zeneva POS'),
                                                                url: 'https://zeneva.space' + detailUrl
                                                            };
                                                            if (navigator.share) {
                                                                navigator.share(shareData).catch(console.error);
                                                            } else {
                                                                navigator.clipboard.writeText(shareData.url);
                                                                toast({ title: 'Link copied', description: 'Link copied to clipboard' });
                                                            }
                                                        }}>
                                                            <Share2 className="me-2 h-4 w-4" /> {t('common.share') || 'Share'}
                                                        </DropdownMenuItem>
                                                        {hasBalance && (
                                                            <>
                                                                <DropdownMenuSeparator />
                                                                <DropdownMenuItem
                                                                    className="cursor-pointer text-emerald-700 dark:text-emerald-400 font-medium"
                                                                    disabled={isReadOnlyStore}
                                                                    title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                                                                    onSelect={(e) => {
                                                                        e.preventDefault();
                                                                        if (isReadOnlyStore) return;
                                                                        setInvoiceToPay(invoice);
                                                                    }}
                                                                >
                                                                    <Wallet className="me-2 h-4 w-4 text-emerald-600" />
                                                                    Record Payment
                                                                </DropdownMenuItem>
                                                                <DropdownMenuItem 
                                                                    className="cursor-pointer" 
                                                                    disabled={updatingId === invoice.id || isReadOnlyStore}
                                                                    title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                                                                    onSelect={(e) => { 
                                                                        e.preventDefault(); 
                                                                        if (isReadOnlyStore) return;
                                                                        handleMarkPaid(invoice); 
                                                                    }} 
                                                                >
                                                                    {updatingId === invoice.id ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <CheckCircle className="me-2 h-4 w-4 text-emerald-600" />} 
                                                                    {t('invoices.markPaid')}
                                                                </DropdownMenuItem>
                                                            </>
                                                        )}
                                                        {canVoid && (
                                                            <>
                                                                <DropdownMenuSeparator />
                                                                {!isReceiptFullyRefunded(invoice) && (
                                                                    <DropdownMenuItem
                                                                        className="cursor-pointer text-amber-700 dark:text-amber-400"
                                                                        disabled={isReadOnlyStore}
                                                                        title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                                                                        onSelect={(e) => {
                                                                            e.preventDefault();
                                                                            if (isReadOnlyStore) return;
                                                                            setInvoiceToRefund(invoice);
                                                                        }}
                                                                    >
                                                                        <RotateCcw className="me-2 h-4 w-4" />
                                                                        Return / Refund Items
                                                                    </DropdownMenuItem>
                                                                )}
                                                                <DropdownMenuItem 
                                                                    className="text-destructive cursor-pointer" 
                                                                    disabled={isReadOnlyStore}
                                                                    title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                                                                    onSelect={(e) => { 
                                                                        e.preventDefault(); 
                                                                        if (isReadOnlyStore) return;
                                                                        setInvoiceToDelete(invoice); 
                                                                    }}
                                                                >
                                                                    <Trash2 className="me-2 h-4 w-4" /> {t('invoices.voidInvoice') || 'Void Invoice'}
                                                                </DropdownMenuItem>
                                                            </>
                                                        )}
                                                    </DropdownMenuContent>
                                                </DropdownMenu>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                            {hasMoreInvoices && (
                                <IncrementalListSentinel
                                    sentinelRef={invoicesSentinelRef}
                                    visibleCount={visibleInvoices.length}
                                    totalCount={invoices.length}
                                    label="invoices"
                                    onLoadMore={loadMoreInvoices}
                                />
                            )}
                            </>
                        ) : (
                            <div className="flex flex-col items-center justify-center py-20 text-center border-2 border-dashed rounded-lg bg-muted/20">
                                <Inbox className="h-12 w-12 text-muted-foreground/30 mb-4" />
                                <h3 className="text-xl font-semibold">{t('invoices.noneFound')}</h3>
                                <p className="text-muted-foreground mt-1 max-w-sm">{t('invoices.noneFoundHint')}</p>
                                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                                    {(statusFilter !== 'all' || searchTerm.trim()) ? (
                                        <Button
                                            variant="outline"
                                            onClick={() => {
                                                setStatusFilter('all');
                                                setSearchTerm('');
                                            }}
                                        >
                                            {t('inventory.clearFilters')}
                                        </Button>
                                    ) : (
                                        <>
                                            <Button asChild>
                                                <Link href="/sales/pos/select-products">{t('invoices.goToPos')}</Link>
                                            </Button>
                                            <Button
                                                variant="outline"
                                                disabled={isReadOnlyStore}
                                                onClick={() => setIsImportDialogOpen(true)}
                                            >
                                                <Upload className="me-2 h-4 w-4" />
                                                Import Invoices
                                            </Button>
                                        </>
                                    )}
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
                    </TabsContent>

                    <TabsContent value="debtors" className="mt-0">
                        <Card className="w-full">
                            <CardHeader>
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                    <div>
                                        <CardTitle className="flex items-center gap-2">
                                            <Users className="h-5 w-5 text-primary" />
                                            {t('dashboard.debtorsList')}
                                        </CardTitle>
                                        <CardDescription>{t('invoices.debtorsDesc')}</CardDescription>
                                    </div>
                                    <div className="relative w-full sm:w-64">
                                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                        <Input
                                            placeholder={t('invoices.searchDebtorsPlaceholder')}
                                            className="pl-8"
                                            value={debtorSearchTerm}
                                            onChange={(e) => setDebtorSearchTerm(e.target.value)}
                                        />
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent>
                                {filteredDebtors.length > 0 ? (
                                    <div className="overflow-x-auto">
                                        <Table>
                                            <TableHeader>
                                                <TableRow>
                                                    <TableHead>{t('pos.customer')}</TableHead>
                                                    <TableHead>{t('invoices.colOpenInvoices')}</TableHead>
                                                    <TableHead>{t('invoices.colOldestDue')}</TableHead>
                                                    <TableHead className="text-right">{t('invoices.colDueAmount')}</TableHead>
                                                    <TableHead className="text-right">{t('inventory.colAction')}</TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {visibleDebtors.map((debtor) => (
                                                    <TableRow key={debtor.key} className="hover:bg-muted/40 transition-colors">
                                                        <TableCell>
                                                            <div className="flex flex-col">
                                                                {debtor.customerId ? (
                                                                    <Link
                                                                        href={`/customers/details?id=${debtor.customerId}`}
                                                                        className="font-semibold text-foreground hover:text-primary hover:underline"
                                                                    >
                                                                        {debtor.name}
                                                                    </Link>
                                                                ) : (
                                                                    <span className="font-semibold text-foreground">{debtor.name}</span>
                                                                )}
                                                                {(debtor.phone || debtor.email) && (
                                                                    <span className="text-xs text-muted-foreground">
                                                                        {debtor.phone || debtor.email}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </TableCell>
                                                        <TableCell>
                                                            <Badge variant="outline" className="font-mono text-xs">
                                                                {t('dashboard.invoiceCountShort', { count: debtor.invoiceCount })}
                                                            </Badge>
                                                        </TableCell>
                                                        <TableCell>
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-sm">{format(debtor.oldestDate, 'PP')}</span>
                                                                {debtor.overdueCount > 0 && (
                                                                    <Badge variant="outline" className="bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20 text-[10px]">
                                                                        {debtor.maxDaysOpen}d
                                                                    </Badge>
                                                                )}
                                                            </div>
                                                        </TableCell>
                                                        <TableCell className="text-right font-bold text-orange-600 dark:text-orange-400 tabular-nums">
                                                            {currencySymbol}{debtor.dueAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </TableCell>
                                                        <TableCell className="text-right">
                                                            <div className="inline-flex items-center gap-1.5 justify-end">
                                                                {!isReadOnlyStore && debtor.dueAmount > 0.01 && (
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        className="h-8 text-xs gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
                                                                        onClick={() => {
                                                                            const matchingOpen = allInvoices.filter((inv) => {
                                                                                if (!hasReceiptBalanceDue(inv)) return false;
                                                                                if (debtor.customerId) {
                                                                                    return resolveReceiptCustomerId(inv) === debtor.customerId;
                                                                                }
                                                                                const invName = (inv.customer?.name || inv.customerName || '').trim().toLowerCase();
                                                                                return invName === debtor.name.trim().toLowerCase();
                                                                            });
                                                                            if (matchingOpen.length > 0) {
                                                                                setDebtorToCollect({ name: debtor.name, receipts: matchingOpen });
                                                                            }
                                                                        }}
                                                                    >
                                                                        <Wallet className="h-3.5 w-3.5" />
                                                                        <span>Deposit</span>
                                                                    </Button>
                                                                )}
                                                                <Button
                                                                    variant="outline"
                                                                    size="sm"
                                                                    className="h-8 text-xs gap-1"
                                                                    onClick={() => handleInspectDebtor(debtor.name)}
                                                                >
                                                                    <span>{t('invoices.viewInvoices')}</span>
                                                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                                                </Button>
                                                            </div>
                                                        </TableCell>
                                                    </TableRow>
                                                ))}
                                            </TableBody>
                                        </Table>
                                        {hasMoreDebtors && (
                                            <IncrementalListSentinel
                                                sentinelRef={debtorsSentinelRef}
                                                visibleCount={visibleDebtors.length}
                                                totalCount={filteredDebtors.length}
                                                label="debtors"
                                                onLoadMore={loadMoreDebtors}
                                            />
                                        )}
                                    </div>
                                ) : (
                                    <div className="flex flex-col items-center justify-center py-16 text-center border-2 border-dashed rounded-lg bg-muted/20">
                                        <CheckCircle2 className="h-12 w-12 text-emerald-500/50 mb-3" />
                                        <h3 className="text-lg font-semibold">{t('dashboard.noDebtors')}</h3>
                                        <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                                            {t('dashboard.noDebtorsDesc')}
                                        </p>
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    </TabsContent>

                    <TabsContent value="analytics" className="mt-0">
                        <InvoiceAnalyticsTab
                            invoices={allInvoices}
                            debtors={debtors}
                            currencySymbol={currencySymbol}
                            onInspectDebtor={handleInspectDebtor}
                        />
                    </TabsContent>
                </Tabs>
            </div>

            <RecordPaymentDialog
                receipt={invoiceToPay}
                open={!!invoiceToPay}
                onOpenChange={(open) => !open && setInvoiceToPay(null)}
                via="invoices"
            />

            <CollectCustomerDebtDialog
                customerName={debtorToCollect?.name || ''}
                unpaidReceipts={debtorToCollect?.receipts || []}
                open={!!debtorToCollect}
                onOpenChange={(open) => !open && setDebtorToCollect(null)}
                via="invoices"
            />

            <ProcessRefundDialog
                receipt={invoiceToRefund}
                open={!!invoiceToRefund}
                onOpenChange={(open) => !open && setInvoiceToRefund(null)}
            />

            {/* Single Invoice Void Dialog */}
            <Dialog open={!!invoiceToDelete} onOpenChange={(open) => !open && !isDeleting && setInvoiceToDelete(null)} modal={false}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('invoices.voidConfirmTitle') || 'Void this invoice?'}</DialogTitle>
                        <DialogDescription>
                            {t('invoices.voidConfirmBody', {
                                invoice: invoiceToDelete?.receiptNumber || `rec-${invoiceToDelete?.id.substring(0, 8)}`,
                            }) || `Are you sure you want to void invoice #${invoiceToDelete?.receiptNumber || invoiceToDelete?.id.substring(0, 8)}? This will restore product quantities to your inventory and remove the invoice permanently. This action cannot be undone.`}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setInvoiceToDelete(null)} disabled={isDeleting}>
                            {t('common.cancel')}
                        </Button>
                        <Button 
                            onClick={handleDeleteInvoice} 
                            disabled={isDeleting || isReadOnlyStore} 
                            title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                            variant="destructive"
                            className="disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            {isDeleting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                            {t('invoices.voidInvoice') || 'Void Invoice'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Bulk Invoices Void Dialog */}
            <Dialog open={isBulkVoidDialogOpen} onOpenChange={(open) => !open && !isDeleting && setIsBulkVoidDialogOpen(false)} modal={false}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('invoices.voidMultipleTitle') || 'Void Multiple Invoices'}</DialogTitle>
                        <DialogDescription>
                            {t('invoices.voidMultipleBody', { count: selectedInvoices.size }) ||
                                `Are you sure you want to void the ${selectedInvoices.size} selected invoice(s)? This will permanently delete the invoices, restore stock quantities to your inventory, and deduct any earned loyalty points. This action cannot be undone.`}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsBulkVoidDialogOpen(false)} disabled={isDeleting}>
                            {t('common.cancel')}
                        </Button>
                        <Button 
                            onClick={handleBulkVoid} 
                            disabled={isDeleting || isReadOnlyStore} 
                            title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
                            variant="destructive"
                            className="disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            {isDeleting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                            {t('invoices.voidAllSelected') || 'Void All Selected'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Smart Invoice Importer */}
            <SalesImportDialog
                mode="invoice"
                isOpen={isImportDialogOpen}
                onOpenChange={setIsImportDialogOpen}
                onSuccess={triggerRefresh}
            />

            {/* Fixed / Pinned to footer of the invoice page */}
            <InvoicingPromoBanner />
        </div>
    );
}
