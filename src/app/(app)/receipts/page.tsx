'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, useSearchParams } from 'next/navigation';
import NProgress from 'nprogress';
import { format, startOfDay, endOfDay, isWithinInterval } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import {
  BarChart3,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Inbox,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Printer,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { addDoc, collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import RefreshButton from '@/components/shared/refresh-button';
const SalesImportDialog = dynamic(() => import('@/components/sales/smart-import/sales-import-dialog'), { ssr: false });
import { useIncrementalList } from '@/hooks/use-incremental-list';
import { IncrementalListSentinel } from '@/components/shared/incremental-list-sentinel';
import { DateRangePicker } from '@/components/reports/date-range-picker';
import {
  PaymentMethodBadge,
  ReceiptAnalyticsTab,
  ReceiptKpiStrip,
  buildReceiptWhatsAppUrl,
  formatPaymentMethodLabel,
  getReceiptUnitsCount,
  hasReceiptPriceOverride,
  isReceiptFlagged,
  resolveCashierName,
  type ReceiptPaymentFilter,
  type ReceiptSpecialFilter,
} from '@/components/receipts/receipt-analytics';
import { ReceiptPreviewDrawer } from '@/components/receipts/receipt-preview-drawer';
import { ProcessRefundDialog } from '@/components/receipts/process-refund-dialog';
import { RecordPaymentDialog } from '@/components/invoices/record-payment-dialog';
import {
  isReceiptFullyRefunded,
  isReceiptRefundedOrPartial,
  receiptNetTotal,
  receiptRefundedAmount,
  receiptRefundStatus,
} from '@/lib/refunds';
import {
  hasReceiptBalanceDue,
  isReceiptPartiallyPaid,
  receiptBalanceDue,
} from '@/lib/payments';
import { useFirestore } from '@/firebase';
import { usePOS } from '@/context/pos-context';
import { useI18n } from '@/context/i18n-context';
import { useToast } from '@/hooks/use-toast';
import { hasUserPermission } from '@/lib/permissions';
import { isCoreFeatureBlocked } from '@/lib/plan';
import { logAuditEvent } from '@/lib/audit';
import { downloadCsv } from '@/lib/csv';
import { logExportEvent } from '@/lib/export-telemetry';
import { openExternal } from '@/lib/platform';
import { trackFeature } from '@/lib/product-telemetry';
import { cn, safeToDate } from '@/lib/utils';
import type { Customer, Receipt, UserProfile } from '@/types';

function ReceiptRowSkeleton() {
  return (
    <TableRow>
      <TableCell><Skeleton className="h-5 w-full" /></TableCell>
      <TableCell><Skeleton className="h-5 w-full" /></TableCell>
      <TableCell className="hidden lg:table-cell"><Skeleton className="h-5 w-24" /></TableCell>
      <TableCell><Skeleton className="h-5 w-24" /></TableCell>
      <TableCell><Skeleton className="h-5 w-24" /></TableCell>
      <TableCell className="text-end"><Skeleton className="h-5 w-20 ms-auto" /></TableCell>
      <TableCell className="text-end"><Skeleton className="h-8 w-8 rounded-md ms-auto" /></TableCell>
    </TableRow>
  );
}

export default function ReceiptsPage() {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <Skeleton className="h-96 w-full" />;
  }

  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ReceiptsContent />
    </Suspense>
  );
}

function ReceiptsContent() {
  const searchParams = useSearchParams();
  const initialSearch = searchParams.get('search') || '';
  const customerId = searchParams.get('customerId');

  const {
    receipts,
    customers,
    users,
    isWholesaleEnabled,
    isPartialPaymentsEnabled,
    business,
    currentUserProfile: currentUser,
    user,
    currencySymbol,
    triggerRefresh,
    voidReceipt,
  } = usePOS();
  const firestore = useFirestore();
  const { toast } = useToast();
  const router = useRouter();
  const { t } = useI18n();

  const [activeTab, setActiveTab] = React.useState<'list' | 'analytics'>('list');
  const [searchTerm, setSearchTerm] = React.useState(initialSearch);
  const [dateRange, setDateRange] = React.useState<DateRange | undefined>(undefined);
  const [paymentFilter, setPaymentFilter] = React.useState<ReceiptPaymentFilter>('all');
  const [specialFilter, setSpecialFilter] = React.useState<ReceiptSpecialFilter>('all');
  const [cashierFilter, setCashierFilter] = React.useState<string>('all');

  const [previewReceipt, setPreviewReceipt] = React.useState<Receipt | null>(null);
  const [receiptToRefund, setReceiptToRefund] = React.useState<Receipt | null>(null);
  const [receiptToPay, setReceiptToPay] = React.useState<Receipt | null>(null);
  const [receiptToDelete, setReceiptToDelete] = React.useState<Receipt | null>(null);
  const [selectedReceipts, setSelectedReceipts] = React.useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [isBulkVoidDialogOpen, setIsBulkVoidDialogOpen] = React.useState(false);
  const [isImportDialogOpen, setIsImportDialogOpen] = React.useState(false);
  const isReadOnlyStore = business ? isCoreFeatureBlocked(business) : false;

  const canVoid = hasUserPermission(currentUser, 'void_sales', {
    businessOwnerId: business?.ownerId,
  });
  const canExportData =
    hasUserPermission(currentUser, 'export_data', { businessOwnerId: business?.ownerId }) &&
    (business?.settings as any)?.allowDataExport !== false;

  const usersById = React.useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users || []) {
      if (u?.id) map.set(u.id, u);
    }
    if (currentUser?.id && !map.has(currentUser.id)) {
      map.set(currentUser.id, currentUser);
    }
    return map;
  }, [users, currentUser]);

  const customersById = React.useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers || []) {
      if (c?.id) map.set(c.id, c);
    }
    return map;
  }, [customers]);

  // Clear selection if receipts change
  React.useEffect(() => {
    setSelectedReceipts(new Set());
  }, [receipts]);

  const allNonInvoiceReceipts = React.useMemo(() => {
    if (!receipts) return [];
    return receipts.filter((r) => r && r.paymentMethod !== 'Invoice');
  }, [receipts]);

  // Distinct cashiers present in loaded receipts for the Sold By dropdown
  const cashierOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    const fallback = t('receipts.unattributedCashier');
    for (const r of allNonInvoiceReceipts) {
      const key = (r.createdBy || '').trim();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, resolveCashierName(r, usersById, fallback));
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allNonInvoiceReceipts, usersById, t]);

  const deferredSearch = React.useDeferredValue(searchTerm);

  const displayedReceipts = React.useMemo(() => {
    let filtered = allNonInvoiceReceipts;
    const fallbackCashier = t('receipts.unattributedCashier');

    if (customerId) {
      filtered = filtered.filter((r) => r.customer?.id === customerId);
    }

    if (paymentFilter !== 'all') {
      filtered = filtered.filter((r) => r.paymentMethod === paymentFilter);
    }

    if (cashierFilter !== 'all') {
      filtered = filtered.filter((r) => (r.createdBy || '').trim() === cashierFilter);
    }

    if (specialFilter === 'discounted') {
      filtered = filtered.filter((r) => (Number(r.discount) || 0) > 0);
    } else if (specialFilter === 'flagged') {
      filtered = filtered.filter((r) => isReceiptFlagged(r));
    } else if (specialFilter === 'wholesale') {
      filtered = filtered.filter((r) => r.priceTier === 'wholesale');
    } else if (specialFilter === 'refunded') {
      filtered = filtered.filter((r) => isReceiptRefundedOrPartial(r));
    } else if (specialFilter === 'partial') {
      filtered = filtered.filter((r) => hasReceiptBalanceDue(r));
    }

    if (deferredSearch.trim()) {
      const lower = deferredSearch.trim().toLowerCase();
      filtered = filtered.filter((r) => {
        const receiptId = r.id || '';
        const rNumber = r.receiptNumber || `rec-${receiptId.substring(0, 8)}`;
        const cashierName = resolveCashierName(r, usersById, fallbackCashier).toLowerCase();
        const itemMatch = (r.items || []).some((item) =>
          (item?.name || '').toLowerCase().includes(lower),
        );

        return (
          rNumber.toLowerCase().includes(lower) ||
          receiptId.toLowerCase().includes(lower) ||
          (r.customer?.name || r.customerName || '').toLowerCase().includes(lower) ||
          (r.paymentMethod || '').toLowerCase().includes(lower) ||
          cashierName.includes(lower) ||
          itemMatch ||
          (r.total || 0).toString().includes(lower)
        );
      });
    }

    if (dateRange?.from) {
      const start = startOfDay(safeToDate(dateRange.from));
      const end = endOfDay(safeToDate(dateRange.to ?? dateRange.from));
      filtered = filtered.filter((r) => {
        const d = safeToDate(r.createdAt);
        if (d.getTime() === 0 || isNaN(d.getTime())) return false;
        return isWithinInterval(d, { start, end });
      });
    }

    return filtered;
  }, [
    allNonInvoiceReceipts,
    customerId,
    paymentFilter,
    cashierFilter,
    specialFilter,
    deferredSearch,
    dateRange,
    usersById,
    t,
  ]);

  const {
    visibleItems: visibleReceipts,
    hasMore: hasMoreVisibleReceipts,
    loadMore: loadMoreVisibleReceipts,
    sentinelRef: receiptsSentinelRef,
  } = useIncrementalList(displayedReceipts, {
    initialCount: 60,
    step: 60,
    resetKey: `${deferredSearch}|${paymentFilter}|${cashierFilter}|${specialFilter}|${dateRange?.from?.getTime() || ''}|${dateRange?.to?.getTime() || ''}|${customerId || ''}`,
  });

  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
      dateRange?.from ||
      paymentFilter !== 'all' ||
      specialFilter !== 'all' ||
      cashierFilter !== 'all',
  );

  const clearAllFilters = () => {
    setSearchTerm('');
    setDateRange(undefined);
    setPaymentFilter('all');
    setSpecialFilter('all');
    setCashierFilter('all');
  };

  const safeFormatDate = (val: any) => {
    if (!val) return 'N/A';
    const date = safeToDate(val);
    if (date.getTime() === 0) return 'N/A';
    return format(date, 'PP');
  };

  const safeFormatTime = (val: any) => {
    if (!val) return 'N/A';
    const date = safeToDate(val);
    if (date.getTime() === 0) return 'N/A';
    return format(date, 'p');
  };

  const isLoading = receipts === null;

  const logReceiptPrint = React.useCallback(
    (receipt: Receipt) => {
      if (!firestore || !user) return;
      addDoc(collection(firestore, 'receipt_prints'), {
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber || `rec-${receipt.id.substring(0, 8)}`,
        businessId: receipt.businessId,
        businessName: business?.name || 'Unknown',
        userId: user.uid,
        source: 'reprint',
        totalAmount: receipt.total || 0,
        customerName: receipt.customer?.name || 'Walk-in',
        timestamp: serverTimestamp(),
      }).catch(() => {});
    },
    [firestore, user, business?.name],
  );

  const handleShareReceipt = React.useCallback(
    (receipt: Receipt) => {
      const shareData = {
        title: `Receipt ${receipt.receiptNumber || receipt.id}`,
        text: `Receipt from ${business?.name || 'Zeneva'}`,
        url: `https://zeneva.space/receipts/details?id=${receipt.id}`,
      };
      if (navigator.share) {
        navigator.share(shareData).catch(console.error);
      } else {
        navigator.clipboard.writeText(shareData.url);
        toast({ title: t('common.copied'), description: t('receipts.linkCopied') });
      }
    },
    [business?.name, toast, t],
  );

  const handleWhatsAppReceipt = React.useCallback(
    async (receipt: Receipt) => {
      const url = buildReceiptWhatsAppUrl({
        receipt,
        businessName: business?.name || 'Zeneva Store',
        currencySymbol,
        customersById,
      });
      await openExternal(url);
    },
    [business?.name, currencySymbol, customersById],
  );

  const handleQuickReprint = React.useCallback(
    (receipt: Receipt) => {
      setPreviewReceipt(receipt);
      // Wait for Radix Sheet + ReceiptDetails to mount and settle before invoking print
      requestAnimationFrame(() => {
        setTimeout(() => {
          trackFeature('pos_receipt_reprinted');
          logReceiptPrint(receipt);
          window.print();
        }, 380);
      });
    },
    [logReceiptPrint],
  );

  const handleExportCsv = React.useCallback(() => {
    if (!canExportData) {
      toast({
        variant: 'destructive',
        title: t('errors.permissionTitle'),
        description: t('errors.permissionBody'),
      });
      return;
    }
    if (displayedReceipts.length === 0) {
      toast({ title: t('reports.noDataTitle'), description: t('reports.noDataToExport') });
      return;
    }

    const fallbackCashier = t('receipts.unattributedCashier');
    const headers = [
      'Receipt #',
      'Date',
      'Time',
      'Customer',
      'Sold By',
      'Items',
      'Total Units',
      'Payment Method',
      'Pricing Tier',
      'Subtotal',
      'Discount',
      'Tax',
      'Total',
      'Flags',
    ];

    const rows = displayedReceipts.map((r) => {
      const flags: string[] = [];
      if (r.isBackdated || r.flagged) flags.push('Backdated/Flagged');
      if (hasReceiptPriceOverride(r)) flags.push('Price Override');
      if (r.isOffline) flags.push('Offline');
      if (r.isImported) flags.push('Imported');
      const itemsSummary = (r.items || [])
        .map((i) => `${i.quantity}x ${i.name}${i.unit ? ` (${i.unit})` : ''}`)
        .join('; ');
      return [
        r.receiptNumber || `rec-${(r.id || '').substring(0, 8)}`,
        safeFormatDate(r.createdAt),
        safeFormatTime(r.createdAt),
        r.customer?.name || r.customerName || t('receipts.walkIn'),
        resolveCashierName(r, usersById, fallbackCashier),
        itemsSummary,
        getReceiptUnitsCount(r),
        formatPaymentMethodLabel(r),
        r.priceTier || 'retail',
        Number(r.subtotal) || 0,
        Number(r.discount) || 0,
        Number(r.tax) || 0,
        Number(r.total) || 0,
        flags.join(', '),
      ];
    });

    const filename = `zeneva-receipts-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    downloadCsv(filename, [headers, ...rows]);

    if (business?.id) {
      void logExportEvent(firestore, {
        businessId: business.id,
        businessName: business.name,
        userId: currentUser?.id || user?.uid || 'unknown',
        userName: currentUser?.name || user?.displayName || '',
        userEmail: currentUser?.email || user?.email || '',
        exportType: 'receipts',
        filename,
        recordCount: displayedReceipts.length,
        metadata: {
          paymentFilter,
          specialFilter,
          hasDateRange: Boolean(dateRange?.from),
        },
      });
    }

    toast({
      variant: 'success',
      title: t('reports.exportSuccessful'),
      description: t('receipts.exportedRows', { count: displayedReceipts.length.toLocaleString() }),
    });
  }, [
    canExportData,
    displayedReceipts,
    usersById,
    business,
    firestore,
    currentUser,
    user,
    paymentFilter,
    specialFilter,
    dateRange,
    toast,
    t,
  ]);

  const handleDeleteReceipt = async () => {
    if (!receiptToDelete || !firestore || !business) return;
    setIsDeleting(true);

    try {
      await runTransaction(firestore, async (transaction) => {
        const receiptRef = doc(firestore, 'receipts', receiptToDelete.id);
        const receiptDoc = await transaction.get(receiptRef);

        if (!receiptDoc.exists()) {
          throw new Error('Receipt not found. It may have already been deleted.');
        }

        const receiptData = receiptDoc.data() as Receipt;

        const validItems = (receiptData.items || []).filter((item) => Boolean(item && item.productId));
        const productRefs = validItems.map((item) => doc(firestore, 'products', item.productId));
        const productDocs = await Promise.all(productRefs.map((ref) => transaction.get(ref)));

        let customerDoc = null;
        if (receiptData.customer?.id && business.settings?.loyaltyProgramEnabled) {
          const customerRef = doc(firestore, 'customers', receiptData.customer.id);
          customerDoc = await transaction.get(customerRef);
        }

        if (receiptData.stockDeducted !== false) {
          productDocs.forEach((pDoc, index) => {
            if (pDoc.exists()) {
              const item = validItems[index];
              const newStock = (pDoc.data().stock || 0) + item.quantity;
              transaction.update(pDoc.ref, { stock: newStock });
            }
          });
        }

        if (customerDoc && customerDoc.exists()) {
          const pointsPerUnit = business.settings?.pointsPerUnit || 0;
          const pointsEarned = Math.floor(receiptData.total * pointsPerUnit);
          const currentPoints = customerDoc.data()?.loyaltyPoints || 0;
          transaction.update(customerDoc.ref, {
            loyaltyPoints: Math.max(0, currentPoints - pointsEarned),
          });
        }

        transaction.delete(receiptRef);
      });

      const actor = currentUser || (user as any);
      if (actor) {
        await logAuditEvent(firestore, business.id, actor, {
          action: 'sale.void',
          entity: {
            type: 'Receipt',
            id: receiptToDelete.id,
            name: `Receipt ${receiptToDelete.id.substring(0, 8)}`,
          },
          details: {
            total: receiptToDelete.total,
            reason: 'Manual void by user',
            saleCreatedAt: safeToDate(receiptToDelete.createdAt).toISOString(),
            soldBy: receiptToDelete.createdBy || undefined,
            receiptNumber: receiptToDelete.receiptNumber || null,
            paymentMethod: receiptToDelete.paymentMethod || null,
            discount: receiptToDelete.discount || 0,
            itemCount: receiptToDelete.items?.length || 0,
            customerId: receiptToDelete.customer?.id || null,
          },
        });
      }

      toast({
        title: t('receipts.voidedTitle'),
        description: t('receipts.voidedDescription', {
          receipt: receiptToDelete.id.substring(0, 8),
        }),
        variant: 'success',
      });
      await voidReceipt(receiptToDelete.id);
    } catch (e: any) {
      console.error('Failed to void sale:', e);
      await voidReceipt(receiptToDelete.id);
      toast({
        title: t('receipts.offlineVoidTitle'),
        description: t('receipts.offlineVoidDescription'),
        variant: 'default',
      });
    } finally {
      setReceiptToDelete(null);
      setIsDeleting(false);
    }
  };

  const handleBulkVoid = async () => {
    if (selectedReceipts.size === 0 || !firestore || !business) return;
    setIsDeleting(true);

    const idsToVoid = Array.from(selectedReceipts);
    let successCount = 0;
    let offlineCount = 0;
    const actor = currentUser || (user as any);

    for (const receiptId of idsToVoid) {
      const receiptToVoid = receipts?.find((r) => r.id === receiptId);
      if (!receiptToVoid) continue;

      try {
        await runTransaction(firestore, async (transaction) => {
          const receiptRef = doc(firestore, 'receipts', receiptId);
          const receiptDoc = await transaction.get(receiptRef);

          if (!receiptDoc.exists()) return;

          const receiptData = receiptDoc.data() as Receipt;

          const validItems = (receiptData.items || []).filter((item) => Boolean(item && item.productId));
          const productRefs = validItems.map((item) => doc(firestore, 'products', item.productId));
          const productDocs = await Promise.all(productRefs.map((ref) => transaction.get(ref)));

          let customerDoc = null;
          if (receiptData.customer?.id && business.settings?.loyaltyProgramEnabled) {
            const customerRef = doc(firestore, 'customers', receiptData.customer.id);
            customerDoc = await transaction.get(customerRef);
          }

          if (receiptData.stockDeducted !== false) {
            productDocs.forEach((pDoc, index) => {
              if (pDoc.exists()) {
                const item = validItems[index];
                const newStock = (pDoc.data().stock || 0) + item.quantity;
                transaction.update(pDoc.ref, { stock: newStock });
              }
            });
          }

          if (customerDoc && customerDoc.exists()) {
            const pointsPerUnit = business.settings?.pointsPerUnit || 0;
            const pointsEarned = Math.floor(receiptData.total * pointsPerUnit);
            const currentPoints = customerDoc.data()?.loyaltyPoints || 0;
            transaction.update(customerDoc.ref, {
              loyaltyPoints: Math.max(0, currentPoints - pointsEarned),
            });
          }

          transaction.delete(receiptRef);
        });

        if (actor) {
          await logAuditEvent(firestore, business.id, actor, {
            action: 'sale.void',
            entity: {
              type: 'Receipt',
              id: receiptId,
              name: `Receipt ${receiptId.substring(0, 8)}`,
            },
            details: {
              total: receiptToVoid.total,
              reason: 'Bulk manual void',
              saleCreatedAt: safeToDate(receiptToVoid.createdAt).toISOString(),
              soldBy: receiptToVoid.createdBy || undefined,
              receiptNumber: receiptToVoid.receiptNumber || null,
              paymentMethod: receiptToVoid.paymentMethod || null,
              discount: receiptToVoid.discount || 0,
              itemCount: receiptToVoid.items?.length || 0,
              customerId: receiptToVoid.customer?.id || null,
            },
          });
        }

        await voidReceipt(receiptId);
        successCount++;
      } catch (err) {
        console.warn(`Bulk void offline fallback for ${receiptId}:`, err);
        await voidReceipt(receiptId);
        offlineCount++;
      }
    }

    if (successCount > 0) {
      toast({
        title: 'Sales Voided',
        description: `Successfully voided ${successCount} sale(s) and restored inventory.`,
        variant: 'success',
      });
    }
    if (offlineCount > 0) {
      toast({
        title: 'Offline Voids Queued',
        description: `${offlineCount} sale(s) voided offline. Synchronization will complete when online.`,
        variant: 'default',
      });
    }

    setSelectedReceipts(new Set());
    setIsBulkVoidDialogOpen(false);
    setIsDeleting(false);
  };

  const toggleSelectAll = () => {
    if (selectedReceipts.size === displayedReceipts.length) {
      setSelectedReceipts(new Set());
    } else {
      setSelectedReceipts(new Set(displayedReceipts.map((r) => r.id)));
    }
  };

  const toggleSelectReceipt = (id: string) => {
    const next = new Set(selectedReceipts);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedReceipts(next);
  };

  const fallbackCashierLabel = t('receipts.unattributedCashier');

  return (
    <>
      <div className="no-print space-y-6 pb-4">
        {/* Page Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t('receipts.title')}</h1>
            <p className="text-muted-foreground">{t('receipts.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <DateRangePicker date={dateRange} onDateChange={setDateRange} defaultAllTime />
              {dateRange?.from && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-muted-foreground hover:text-foreground shrink-0"
                  onClick={() => setDateRange(undefined)}
                  aria-label={t('receipts.clearDates')}
                  title={t('receipts.clearDates')}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
            {canExportData && (
              <Button
                variant="outline"
                size="sm"
                className="h-10"
                onClick={handleExportCsv}
                disabled={isLoading || displayedReceipts.length === 0}
              >
                <Download className="me-2 h-4 w-4" />
                {t('inventory.exportCsv')}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-10"
              disabled={isReadOnlyStore}
              title={
                isReadOnlyStore
                  ? 'Plan expired (Read-only mode)'
                  : 'Import past sales or receipts from Excel, CSV, PDF, or photo'
              }
              onClick={() => setIsImportDialogOpen(true)}
            >
              <Upload className="me-2 h-4 w-4" />
              {t('receipts.importSales')}
            </Button>
            <RefreshButton />
          </div>
        </div>

        {/* Tabs: Transaction History | Analytics */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'list' | 'analytics')}
          className="space-y-4"
        >
          <TabsList className="grid w-full sm:w-auto sm:inline-grid grid-cols-2">
            <TabsTrigger value="list" className="gap-1.5">
              <FileText className="h-4 w-4" />
              <span>{t('receipts.historyTitle')}</span>
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold">
                {displayedReceipts.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="analytics" className="gap-1.5">
              <BarChart3 className="h-4 w-4" />
              <span>{t('invoices.tabAnalytics')}</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="list" className="mt-0">
            <Card className="w-full">
              <CardHeader className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3 flex-wrap">
                    <div>
                      <CardTitle>{t('receipts.historyTitle')}</CardTitle>
                      <CardDescription>{t('receipts.historyDesc')}</CardDescription>
                    </div>
                    {selectedReceipts.size > 0 && canVoid && (
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => setIsBulkVoidDialogOpen(true)}
                        className="animate-in fade-in slide-in-from-left-2 duration-200"
                      >
                        <Trash2 className="me-2 h-4 w-4" />
                        {t('receipts.voidSelectedCount', { count: selectedReceipts.size })}
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                    <div className="relative w-full sm:w-72">
                      <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder={t('receipts.searchSalesExpanded')}
                        className="ps-8 h-9"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                      />
                    </div>
                    {cashierOptions.length > 0 && (
                      <Select value={cashierFilter} onValueChange={setCashierFilter}>
                        <SelectTrigger className="h-9 w-full sm:w-[165px] text-xs">
                          <SelectValue placeholder={t('receipts.allCashiers')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('receipts.allCashiers')}</SelectItem>
                          {cashierOptions.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>

                {/* Clean Payment & Quick Filter Pills */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        { id: 'all', label: t('common.all') },
                        { id: 'Cash', label: t('pos.cash') },
                        { id: 'Bank Transfer', label: t('pos.bankTransfer') },
                        { id: 'Card', label: t('pos.card') },
                        { id: 'Split', label: t('receipts.filterSplit') },
                      ] as const
                    ).map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setPaymentFilter(chip.id)}
                        className={cn(
                          'px-3 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer',
                          paymentFilter === chip.id
                            ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                            : 'bg-background text-muted-foreground border-border/70 hover:text-foreground hover:bg-muted/50',
                        )}
                      >
                        {chip.label}
                      </button>
                    ))}

                    <span className="h-4 w-px bg-border mx-1 hidden sm:inline-block" />

                    {(
                      [
                        { id: 'discounted', label: t('receipts.filterDiscounted') },
                        { id: 'flagged', label: t('receipts.filterFlagged') },
                        { id: 'refunded', label: 'Refunded' },
                        ...(isPartialPaymentsEnabled || allNonInvoiceReceipts.some((r) => hasReceiptBalanceDue(r))
                          ? ([{ id: 'partial', label: 'Part Paid' }] as const)
                          : []),
                        ...(isWholesaleEnabled
                          ? ([{ id: 'wholesale', label: t('pos.wholesaleMode') }] as const)
                          : []),
                      ] as const
                    ).map((chip) => {
                      const active = specialFilter === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setSpecialFilter(active ? 'all' : chip.id)}
                          className={cn(
                            'px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer',
                            active
                              ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/40'
                              : 'bg-background text-muted-foreground border-dashed border-border/80 hover:text-foreground hover:bg-muted/40',
                          )}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>

                  {hasActiveFilters && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={clearAllFilters}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground gap-1"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>{t('inventory.clearFilters')}</span>
                    </Button>
                  )}
                </div>
              </CardHeader>

              <CardContent>
                {isLoading ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('receipts.receiptIdCol')}</TableHead>
                        <TableHead>{t('pos.customer')}</TableHead>
                        <TableHead className="hidden lg:table-cell">{t('receipts.soldBy')}</TableHead>
                        <TableHead>{t('common.date')}</TableHead>
                        <TableHead>{t('receipts.paymentMethodCol')}</TableHead>
                        <TableHead className="text-end">{t('common.total')}</TableHead>
                        <TableHead><span className="sr-only">{t('common.actions')}</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <ReceiptRowSkeleton />
                      <ReceiptRowSkeleton />
                      <ReceiptRowSkeleton />
                      <ReceiptRowSkeleton />
                      <ReceiptRowSkeleton />
                    </TableBody>
                  </Table>
                ) : displayedReceipts.length > 0 ? (
                  <>
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {canVoid && (
                              <TableHead className="w-10">
                                <Checkbox
                                  checked={
                                    displayedReceipts.length > 0 &&
                                    selectedReceipts.size === displayedReceipts.length
                                  }
                                  onCheckedChange={toggleSelectAll}
                                  aria-label="Select all receipts"
                                />
                              </TableHead>
                            )}
                            <TableHead>{t('receipts.receiptIdCol')}</TableHead>
                            <TableHead>{t('pos.customer')}</TableHead>
                            <TableHead className="hidden lg:table-cell">{t('receipts.soldBy')}</TableHead>
                            <TableHead>{t('common.date')}</TableHead>
                            <TableHead>{t('receipts.paymentMethodCol')}</TableHead>
                            <TableHead className="text-end">{t('common.total')}</TableHead>
                            <TableHead><span className="sr-only">{t('common.actions')}</span></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {visibleReceipts.map((receipt) => {
                            const cashierName = resolveCashierName(
                              receipt,
                              usersById,
                              fallbackCashierLabel,
                            );
                            const hasDiscount = (Number(receipt.discount) || 0) > 0;
                            const hasOverride = hasReceiptPriceOverride(receipt);

                            return (
                              <TableRow
                                key={receipt.id}
                                className={cn(
                                  'cursor-pointer hover:bg-muted/50 transition-colors',
                                  selectedReceipts.has(receipt.id) && 'bg-muted/30',
                                )}
                                onClick={() => setPreviewReceipt(receipt)}
                              >
                                {canVoid && (
                                  <TableCell onClick={(e) => e.stopPropagation()}>
                                    <Checkbox
                                      checked={selectedReceipts.has(receipt.id)}
                                      onCheckedChange={() => toggleSelectReceipt(receipt.id)}
                                      aria-label={`Select receipt ${receipt.receiptNumber || receipt.id}`}
                                    />
                                  </TableCell>
                                )}
                                <TableCell className="whitespace-nowrap">
                                  <div className="flex flex-col gap-1">
                                    <span className="font-medium font-mono text-xs text-foreground">
                                      {receipt.receiptNumber || `rec-${(receipt.id || '').substring(0, 8)}`}
                                    </span>
                                    <div className="flex items-center gap-1 flex-wrap">
                                      {receipt.isBackdated && (
                                        <Badge variant="outline" className="h-4 px-1 text-[9px] bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20">
                                          {t('receipts.badgeBackdated')}
                                        </Badge>
                                      )}
                                      {hasOverride && (
                                        <Badge variant="outline" className="h-4 px-1 text-[9px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20">
                                          {t('receipts.badgeOverride')}
                                        </Badge>
                                      )}
                                      {receipt.priceTier === 'wholesale' && (
                                        <Badge variant="outline" className="h-4 px-1 text-[9px] bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/20">
                                          {t('pos.wholesaleMode')}
                                        </Badge>
                                      )}
                                      {receiptRefundStatus(receipt) !== 'none' && (
                                        <Badge variant="outline" className="h-4 px-1 text-[9px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30">
                                          {receiptRefundStatus(receipt) === 'refunded' ? 'Refunded' : 'Partial Refund'}
                                        </Badge>
                                      )}
                                      {isReceiptPartiallyPaid(receipt) && (
                                        <Badge variant="outline" className="h-4 px-1 text-[9px] bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30">
                                          Part Paid
                                        </Badge>
                                      )}
                                      {receipt.isOffline && (
                                        <Badge variant="outline" className="h-4 px-1 text-[9px] bg-muted text-muted-foreground border-border">
                                          {t('common.offline')}
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                </TableCell>
                                <TableCell className="font-medium text-sm text-foreground">
                                  {receipt.customer?.name || receipt.customerName || t('receipts.walkIn')}
                                </TableCell>
                                <TableCell className="hidden lg:table-cell text-xs text-muted-foreground whitespace-nowrap">
                                  {cashierName}
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  <div className="flex flex-col">
                                    <span className="text-xs font-medium text-foreground">
                                      {safeFormatDate(receipt.createdAt)}
                                    </span>
                                    <span className="text-[11px] text-muted-foreground">
                                      {safeFormatTime(receipt.createdAt)}
                                    </span>
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <PaymentMethodBadge receipt={receipt} />
                                </TableCell>
                                <TableCell className="text-end whitespace-nowrap">
                                  <div className="flex flex-col items-end">
                                    <span className={cn(
                                      'font-bold text-sm tabular-nums',
                                      receiptRefundStatus(receipt) === 'refunded' ? 'line-through text-muted-foreground' : 'text-foreground',
                                    )}>
                                      {currencySymbol}
                                      {(receiptRefundedAmount(receipt) > 0 ? receiptNetTotal(receipt) : (receipt.total || 0)).toLocaleString(undefined, {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      })}
                                    </span>
                                    {receiptRefundedAmount(receipt) > 0 && (
                                      <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                                        -{currencySymbol}
                                        {receiptRefundedAmount(receipt).toLocaleString()} refunded
                                      </span>
                                    )}
                                    {hasReceiptBalanceDue(receipt) && (
                                      <span className="text-[10px] font-semibold text-destructive tabular-nums">
                                        Owes {currencySymbol}
                                        {receiptBalanceDue(receipt).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    )}
                                    {hasDiscount && (
                                      <span className="text-[10px] font-medium text-orange-600 dark:text-orange-400 tabular-nums">
                                        -{currencySymbol}
                                        {(Number(receipt.discount) || 0).toLocaleString()} {t('receipts.discShort')}
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-end" onClick={(e) => e.stopPropagation()}>
                                  <DropdownMenu modal={false}>
                                    <DropdownMenuTrigger asChild>
                                      <Button aria-haspopup="true" size="icon" variant="ghost">
                                        <MoreHorizontal className="h-4 w-4" />
                                        <span className="sr-only">{t('receipts.toggleMenu')}</span>
                                      </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="w-48">
                                      <DropdownMenuLabel>{t('common.actions')}</DropdownMenuLabel>
                                      <DropdownMenuItem
                                        className="cursor-pointer"
                                        onSelect={() => setPreviewReceipt(receipt)}
                                      >
                                        <Eye className="me-2 h-4 w-4" /> {t('receipts.quickPreview')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        className="cursor-pointer"
                                        onSelect={() => {
                                          NProgress.start();
                                          router.push(`/receipts/details?id=${receipt.id}`);
                                        }}
                                      >
                                        <ExternalLink className="me-2 h-4 w-4" /> {t('receipts.openFullPage')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        className="cursor-pointer"
                                        onSelect={() => handleQuickReprint(receipt)}
                                      >
                                        <Printer className="me-2 h-4 w-4" /> {t('receipts.printReceipt')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        className="cursor-pointer text-emerald-700 dark:text-emerald-400 focus:text-emerald-700"
                                        onSelect={() => void handleWhatsAppReceipt(receipt)}
                                      >
                                        <MessageCircle className="me-2 h-4 w-4" /> {t('receipts.sendWhatsApp')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        className="cursor-pointer"
                                        onSelect={() => handleShareReceipt(receipt)}
                                      >
                                        <Share2 className="me-2 h-4 w-4" /> {t('receipts.shareReceipt')}
                                      </DropdownMenuItem>
                                      {hasReceiptBalanceDue(receipt) && !isReadOnlyStore && (
                                        <DropdownMenuItem
                                          className="cursor-pointer text-emerald-700 dark:text-emerald-400 font-medium"
                                          onSelect={(e) => {
                                            e.preventDefault();
                                            setReceiptToPay(receipt);
                                          }}
                                        >
                                          <Wallet className="me-2 h-4 w-4 text-emerald-600" /> Record Payment
                                        </DropdownMenuItem>
                                      )}
                                      {canVoid && (
                                        <>
                                          <DropdownMenuSeparator />
                                          {!isReceiptFullyRefunded(receipt) && receipt.status !== 'unpaid' && receipt.status !== 'pending' && (
                                            <DropdownMenuItem
                                              className="text-amber-700 dark:text-amber-400 focus:text-amber-700 cursor-pointer"
                                              onSelect={(e) => {
                                                e.preventDefault();
                                                setReceiptToRefund(receipt);
                                              }}
                                            >
                                              <RotateCcw className="me-2 h-4 w-4" /> Process Refund
                                            </DropdownMenuItem>
                                          )}
                                          <DropdownMenuItem
                                            className="text-destructive cursor-pointer"
                                            onSelect={(e) => {
                                              e.preventDefault();
                                              setReceiptToDelete(receipt);
                                            }}
                                          >
                                            <Trash2 className="me-2 h-4 w-4" /> {t('receipts.voidSale')}
                                          </DropdownMenuItem>
                                        </>
                                      )}
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    {hasMoreVisibleReceipts && (
                      <IncrementalListSentinel
                        sentinelRef={receiptsSentinelRef}
                        visibleCount={visibleReceipts.length}
                        totalCount={displayedReceipts.length}
                        label="receipts"
                        onLoadMore={loadMoreVisibleReceipts}
                      />
                    )}
                  </>
                ) : (
                  <div className="flex flex-col items-center justify-center h-full text-center p-12 border-2 border-dashed rounded-lg">
                    <Inbox className="h-12 w-12 text-muted-foreground/40" />
                    <h3 className="text-xl font-semibold mt-4">{t('receipts.noneFound')}</h3>
                    <p className="text-muted-foreground mt-2 mb-4 max-w-sm">
                      {hasActiveFilters ? t('receipts.noneFoundSearch') : t('receipts.noneFoundHint')}
                    </p>
                    {hasActiveFilters ? (
                      <Button variant="outline" onClick={clearAllFilters}>
                        {t('inventory.clearFilters')}
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        disabled={isReadOnlyStore}
                        onClick={() => setIsImportDialogOpen(true)}
                      >
                        <Upload className="me-2 h-4 w-4" />
                        {t('receipts.importPastSales')}
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="analytics" className="mt-0 space-y-6">
            {!isLoading && (
              <ReceiptKpiStrip
                receipts={displayedReceipts}
                currencySymbol={currencySymbol}
                activeSpecialFilter={specialFilter}
                onQuickSpecialFilter={(next) => {
                  setSpecialFilter(next);
                  setActiveTab('list');
                }}
                onQuickPaymentFilter={(next) => {
                  setPaymentFilter(next);
                  setActiveTab('list');
                }}
              />
            )}
            <ReceiptAnalyticsTab
              receipts={displayedReceipts}
              usersById={usersById}
              currencySymbol={currencySymbol}
              onSelectCashier={(key) => {
                setCashierFilter(key);
                setActiveTab('list');
              }}
              onSelectSpecialFilter={(filter) => {
                setSpecialFilter(filter);
                setActiveTab('list');
              }}
            />
          </TabsContent>
        </Tabs>
      </div>

      {/* Quick-View Slide-Over Receipt Preview Drawer (handles crisp 80mm printing cleanly) */}
      <ReceiptPreviewDrawer
        receipt={previewReceipt}
        onClose={() => setPreviewReceipt(null)}
        business={business}
        currencySymbol={currencySymbol}
        customersById={customersById}
        cashierName={
          previewReceipt ? resolveCashierName(previewReceipt, usersById, fallbackCashierLabel) : ''
        }
        canVoid={canVoid}
        onRequestVoid={(r) => setReceiptToDelete(r)}
        onRequestRefund={(r) => setReceiptToRefund(r)}
        onRequestPayment={!isReadOnlyStore ? (r) => setReceiptToPay(r) : undefined}
        onShare={handleShareReceipt}
        onPrintLog={logReceiptPrint}
      />

      <RecordPaymentDialog
        receipt={receiptToPay}
        open={!!receiptToPay}
        onOpenChange={(open) => !open && setReceiptToPay(null)}
        via="receipts"
        onSuccess={(updated) => {
          if (previewReceipt?.id === updated.id) setPreviewReceipt(updated);
        }}
      />

      <ProcessRefundDialog
        receipt={receiptToRefund}
        open={!!receiptToRefund}
        onOpenChange={(open) => !open && setReceiptToRefund(null)}
        onSuccess={(updated) => {
          if (previewReceipt?.id === updated.id) setPreviewReceipt(updated);
        }}
      />

      {typeof window !== 'undefined' &&
        !!receiptToDelete &&
        createPortal(
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] transition-opacity animate-in fade-in-0"
            onClick={() => !isDeleting && setReceiptToDelete(null)}
          />,
          document.body,
        )}

      <Dialog
        open={!!receiptToDelete}
        onOpenChange={(open) => !open && !isDeleting && setReceiptToDelete(null)}
        modal={false}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('receipts.voidConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('receipts.voidConfirmBody', {
                receipt:
                  receiptToDelete?.receiptNumber || `rec-${receiptToDelete?.id.substring(0, 8)}`,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setReceiptToDelete(null)}
              disabled={isDeleting}
            >
              {t('common.cancel')}
            </Button>
            <Button onClick={handleDeleteReceipt} disabled={isDeleting} variant="destructive">
              {isDeleting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t('receipts.voidSale')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isBulkVoidDialogOpen}
        onOpenChange={(open) => !open && !isDeleting && setIsBulkVoidDialogOpen(false)}
        modal={false}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Void Multiple Sales</DialogTitle>
            <DialogDescription>
              Are you sure you want to void the {selectedReceipts.size} selected sale(s)? This will
              permanently delete the receipts, restore stock quantities to your inventory, and
              deduct any earned loyalty points. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsBulkVoidDialogOpen(false)}
              disabled={isDeleting}
            >
              {t('common.cancel')}
            </Button>
            <Button onClick={handleBulkVoid} disabled={isDeleting} variant="destructive">
              {isDeleting && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              Void All Selected
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SalesImportDialog
        mode="sale"
        isOpen={isImportDialogOpen}
        onOpenChange={setIsImportDialogOpen}
        onSuccess={triggerRefresh}
      />
    </>
  );
}
