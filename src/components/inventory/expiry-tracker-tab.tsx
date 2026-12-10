'use client';

import * as React from 'react';
import {
  CalendarClock,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Edit,
  ExternalLink,
  Package,
  Sparkles,
  CalendarX,
  CheckSquare,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CachedImage } from '@/components/shared/cached-image';
import { cn, smartSearchMatch } from '@/lib/utils';
import { useIncrementalList } from '@/hooks/use-incremental-list';
import { IncrementalListSentinel } from '@/components/shared/incremental-list-sentinel';
import { downloadCsv } from '@/lib/csv';
import { formatStockBreakdown } from '@/lib/uom';
import {
  formatExpiryCountdown,
  summarizeInventoryExpiry,
  type ExpiryBucket,
  type ExpiryEntry,
} from '@/lib/expiry';
import type { Product } from '@/types';

export type ExpiryFilterMode = 'urgent' | ExpiryBucket | 'all_dated';

interface ExpiryTrackerTabProps {
  products: Product[];
  searchTerm: string;
  currencySymbol: string;
  canManageStock: boolean;
  canViewCostPrice: boolean;
  canExportData: boolean;
  isReadOnlyStore: boolean;
  onQuickEdit: (product: Product) => void;
  onOpenDetails: (productId: string) => void;
  onBulkDiscountExpiring: (productIds: string[], label: string) => void;
}

const BUCKET_META: Record<
  ExpiryBucket,
  { label: string; badgeClass: string; rowTint: string }
> = {
  expired: {
    label: 'Expired',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    rowTint: 'bg-rose-500/[0.03]',
  },
  critical_30: {
    label: '≤ 30 Days',
    badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
    rowTint: 'bg-orange-500/[0.03]',
  },
  warning_90: {
    label: '31–90 Days',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    rowTint: '',
  },
  safe: {
    label: 'Safe (> 90d)',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    rowTint: '',
  },
  no_date: {
    label: 'No Date',
    badgeClass: 'bg-muted text-muted-foreground border-border',
    rowTint: '',
  },
};

export function ExpiryTrackerTab({
  products,
  searchTerm,
  currencySymbol,
  canManageStock,
  canViewCostPrice,
  canExportData,
  isReadOnlyStore,
  onQuickEdit,
  onOpenDetails,
  onBulkDiscountExpiring,
}: ExpiryTrackerTabProps) {
  const summary = React.useMemo(() => summarizeInventoryExpiry(products), [products]);

  // Default to Urgent (Expired + <=30d) if any exist, otherwise All Dated.
  // Keep syncing automatically while products hydrate asynchronously until the user clicks a filter.
  const userPickedFilterRef = React.useRef(false);
  const [filterMode, setFilterModeState] = React.useState<ExpiryFilterMode>(() =>
    summary.urgentCount > 0 ? 'urgent' : summary.datedCount > 0 ? 'all_dated' : 'no_date',
  );
  const setFilterMode = React.useCallback((next: ExpiryFilterMode) => {
    userPickedFilterRef.current = true;
    setFilterModeState(next);
  }, []);

  React.useEffect(() => {
    if (userPickedFilterRef.current) return;
    const ideal: ExpiryFilterMode =
      summary.urgentCount > 0 ? 'urgent' : summary.datedCount > 0 ? 'all_dated' : 'no_date';
    setFilterModeState(ideal);
  }, [summary.urgentCount, summary.datedCount]);

  const visibleEntries = React.useMemo(() => {
    const q = searchTerm.trim();
    return summary.entries.filter((entry) => {
      if (filterMode === 'urgent') {
        if (entry.bucket !== 'expired' && entry.bucket !== 'critical_30') return false;
      } else if (filterMode === 'all_dated') {
        if (entry.bucket === 'no_date') return false;
      } else if (entry.bucket !== filterMode) {
        return false;
      }

      if (q) {
        const p = entry.product;
        const matches =
          smartSearchMatch(p.name, q) ||
          smartSearchMatch(p.sku, q) ||
          smartSearchMatch(p.barcode, q) ||
          smartSearchMatch(p.category, q) ||
          (entry.batchNumber ? smartSearchMatch(entry.batchNumber, q) : false);
        if (!matches) return false;
      }
      return true;
    });
  }, [summary.entries, filterMode, searchTerm]);

  const [inStockOnly, setInStockOnly] = React.useState(false);
  const finalEntries = React.useMemo(
    () => (inStockOnly ? visibleEntries.filter((e) => e.stock > 0) : visibleEntries),
    [visibleEntries, inStockOnly],
  );

  const {
    visibleItems: visibleExpiryEntries,
    hasMore: hasMoreExpiryEntries,
    loadMore: loadMoreExpiryEntries,
    sentinelRef: expirySentinelRef,
  } = useIncrementalList(finalEntries, {
    initialCount: 60,
    step: 60,
    resetKey: `${filterMode}|${inStockOnly}|${searchTerm}`,
  });

  const handleExportExpiryCsv = () => {
    if (!canExportData || finalEntries.length === 0) return;
    const rows: (string | number)[][] = [
      ['Product Name', 'SKU', 'Category', 'Batch / Lot #', 'Expiry Date', 'Status', 'Days Left', 'Batch Stock On Hand', 'Unit Price', 'Retail Value at Risk'],
    ];
    for (const entry of finalEntries) {
      const p = entry.product;
      rows.push([
        p.name,
        p.sku || '',
        p.category || '',
        entry.batchNumber || (entry.isBatchEntry ? 'Tracked Batch' : ''),
        entry.expiryDate ? entry.expiryDate.toISOString().split('T')[0] : 'No Expiry Date',
        BUCKET_META[entry.bucket].label,
        entry.daysLeft ?? '',
        entry.stock,
        p.price || 0,
        entry.retailValue,
      ]);
    }
    downloadCsv(`zeneva-expiry-report-${new Date().toISOString().split('T')[0]}.csv`, rows);
  };

  const renderEntryRow = (entry: ExpiryEntry) => {
    const p = entry.product;
    const meta = BUCKET_META[entry.bucket];
    const breakdown = formatStockBreakdown(entry.stock, p.baseUnit, p.uomConversions);

    const rowKey = entry.batchId ? `${p.id}:${entry.batchId}` : p.id;
    return (
      <TableRow
        key={rowKey}
        className={cn('hover:bg-muted/50 cursor-pointer transition-colors', meta.rowTint)}
        onClick={() => onOpenDetails(p.id)}
      >
        <TableCell className="w-14">
          <div className="h-10 w-10 rounded-md overflow-hidden bg-muted flex items-center justify-center shrink-0">
            {p.imageUrl ? (
              <CachedImage src={p.imageUrl} alt={p.name} className="h-10 w-10 object-cover" />
            ) : (
              <Package className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        </TableCell>
        <TableCell>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-medium text-sm text-foreground">{p.name}</span>
            {entry.batchNumber && (
              <Badge variant="outline" className="text-[10px] font-mono h-4 px-1.5 bg-primary/5 border-primary/25 text-primary">
                {entry.batchNumber}
              </Badge>
            )}
            {entry.isBatchEntry && !entry.batchNumber && (entry.otherBatchesCount || 0) > 0 && (
              <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-muted/70 text-muted-foreground">
                Batch
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5 flex-wrap">
            {p.sku && <span className="font-mono bg-muted px-1 rounded">{p.sku}</span>}
            {p.category && <span>{p.category}</span>}
            {(entry.otherBatchesStock || 0) > 0 && (
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                +{entry.otherBatchesStock?.toLocaleString()} {p.baseUnit || 'units'} in other batch
                {entry.nextLaterBatchExpiryDate
                  ? ` (next exp ${entry.nextLaterBatchExpiryDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })})`
                  : ''}
              </span>
            )}
          </div>
        </TableCell>
        <TableCell className="whitespace-nowrap">
          {entry.expiryDate ? (
            <div>
              <div className="font-mono text-xs font-semibold text-foreground">
                {entry.expiryDate.toLocaleDateString(undefined, {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })}
              </div>
              <Badge variant="outline" className={cn('text-[10px] mt-1 font-medium', meta.badgeClass)}>
                {formatExpiryCountdown(entry.daysLeft)}
              </Badge>
            </div>
          ) : (
            <Badge variant="outline" className="text-[10px] text-muted-foreground">
              Not Set
            </Badge>
          )}
        </TableCell>
        {canManageStock && (
          <TableCell className="whitespace-nowrap">
            <Badge
              variant={entry.stock <= 0 ? 'secondary' : 'outline'}
              className="text-xs font-mono"
            >
              {entry.stock} {p.baseUnit || ''}
            </Badge>
            {breakdown && (
              <div className="text-[10px] text-muted-foreground mt-0.5">{breakdown}</div>
            )}
          </TableCell>
        )}
        {canManageStock && (
          <TableCell className="text-right whitespace-nowrap">
            <div className="font-mono text-xs font-semibold text-foreground">
              {currencySymbol}{entry.retailValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            </div>
            {canViewCostPrice && entry.costValue > 0 && (
              <div className="font-mono text-[10px] text-muted-foreground">
                Cost: {currencySymbol}{entry.costValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </div>
            )}
          </TableCell>
        )}
        <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-end gap-1">
            {canManageStock && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isReadOnlyStore}
                title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : 'Quick Edit Price / Info'}
                onClick={() => onQuickEdit(p)}
                className="h-8 px-2 text-xs gap-1"
              >
                <Edit className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Quick Edit</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title="Open Product Details (Edit Expiry Date)"
              onClick={() => onOpenDetails(p.id)}
              className="h-8 w-8"
            >
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </div>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <div className="space-y-4 mb-6">
      {/* KPI Filter Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card
          onClick={() => setFilterMode('expired')}
          className={cn(
            'cursor-pointer transition-all shadow-xs',
            filterMode === 'expired'
              ? 'ring-2 ring-rose-500 border-rose-500/40 bg-rose-500/[0.04]'
              : 'hover:border-rose-500/40',
          )}
        >
          <CardHeader className="pb-1.5 pt-4 px-4">
            <CardDescription className="text-[11px] uppercase font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" />
              Expired
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-rose-600 dark:text-rose-400">
              {summary.expiredCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3.5 px-4">
            <p className="text-[11px] text-muted-foreground">Pull from shelf immediately</p>
          </CardContent>
        </Card>

        <Card
          onClick={() => setFilterMode('critical_30')}
          className={cn(
            'cursor-pointer transition-all shadow-xs',
            filterMode === 'critical_30'
              ? 'ring-2 ring-orange-500 border-orange-500/40 bg-orange-500/[0.04]'
              : 'hover:border-orange-500/40',
          )}
        >
          <CardHeader className="pb-1.5 pt-4 px-4">
            <CardDescription className="text-[11px] uppercase font-semibold text-orange-600 dark:text-orange-400 flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5" />
              Expiring ≤ 30d
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-orange-600 dark:text-orange-400">
              {summary.critical30Count}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3.5 px-4">
            <p className="text-[11px] text-muted-foreground">Discount or sell first (FEFO)</p>
          </CardContent>
        </Card>

        <Card
          onClick={() => setFilterMode('warning_90')}
          className={cn(
            'cursor-pointer transition-all shadow-xs',
            filterMode === 'warning_90'
              ? 'ring-2 ring-amber-500 border-amber-500/40 bg-amber-500/[0.04]'
              : 'hover:border-amber-500/40',
          )}
        >
          <CardHeader className="pb-1.5 pt-4 px-4">
            <CardDescription className="text-[11px] uppercase font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              31 – 90 Days
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-amber-600 dark:text-amber-400">
              {summary.warning90Count}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3.5 px-4">
            <p className="text-[11px] text-muted-foreground">Early watch window</p>
          </CardContent>
        </Card>

        <Card
          onClick={() => setFilterMode('safe')}
          className={cn(
            'cursor-pointer transition-all shadow-xs',
            filterMode === 'safe'
              ? 'ring-2 ring-emerald-500 border-emerald-500/40 bg-emerald-500/[0.04]'
              : 'hover:border-emerald-500/40',
          )}
        >
          <CardHeader className="pb-1.5 pt-4 px-4">
            <CardDescription className="text-[11px] uppercase font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Safe (&gt; 90d)
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {summary.safeCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3.5 px-4">
            <p className="text-[11px] text-muted-foreground">Healthy shelf life</p>
          </CardContent>
        </Card>

        <Card
          onClick={() => setFilterMode('no_date')}
          className={cn(
            'col-span-2 lg:col-span-1 cursor-pointer transition-all shadow-xs',
            filterMode === 'no_date'
              ? 'ring-2 ring-primary border-primary/40 bg-primary/[0.04]'
              : 'hover:border-primary/40',
          )}
        >
          <CardHeader className="pb-1.5 pt-4 px-4">
            <CardDescription className="text-[11px] uppercase font-semibold flex items-center gap-1.5">
              <CalendarX className="h-3.5 w-3.5" />
              Missing Date
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-foreground">
              {summary.noDateCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3.5 px-4">
            <p className="text-[11px] text-muted-foreground">Items without expiry date</p>
          </CardContent>
        </Card>
      </div>

      {/* Action / Filter Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card p-3.5 rounded-xl border">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'urgent' as const, label: `Urgent (${summary.urgentCount})` },
            { id: 'all_dated' as const, label: `All Dated (${summary.datedCount})` },
            { id: 'expired' as const, label: `Expired (${summary.expiredCount})` },
            { id: 'critical_30' as const, label: `≤ 30d (${summary.critical30Count})` },
            { id: 'warning_90' as const, label: `31–90d (${summary.warning90Count})` },
            { id: 'safe' as const, label: `Safe (${summary.safeCount})` },
            { id: 'no_date' as const, label: `No Date (${summary.noDateCount})` },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilterMode(pill.id)}
              className={cn(
                'px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer border',
                filterMode === pill.id
                  ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                  : 'bg-muted/40 text-muted-foreground border-transparent hover:text-foreground hover:bg-muted',
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant={inStockOnly ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setInStockOnly((v) => !v)}
            className="h-8 text-xs gap-1.5"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            In Stock Only
          </Button>

          {canManageStock && finalEntries.length > 0 && filterMode !== 'no_date' && filterMode !== 'safe' && (
            <Button
              type="button"
              size="sm"
              disabled={isReadOnlyStore}
              title={isReadOnlyStore ? 'Plan expired (Read-only mode)' : undefined}
              onClick={() =>
                onBulkDiscountExpiring(
                  Array.from(new Set(finalEntries.map((e) => e.product.id))),
                  'Reduce selling price by 20% for these expiring clearance products',
                )
              }
              className="h-8 text-xs gap-1.5 bg-orange-600 hover:bg-orange-700 text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Clearance Discount ({finalEntries.length})
            </Button>
          )}

          {canExportData && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={finalEntries.length === 0}
              onClick={handleExportExpiryCsv}
              className="h-8 text-xs gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
          )}
        </div>
      </div>

      {/* Capital at Risk Banner when Urgent items carry stock */}
      {summary.urgentCount > 0 && summary.urgentRetailValue > 0 && canManageStock && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.05] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5 text-rose-800 dark:text-rose-200">
            <CalendarClock className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              <strong>{summary.urgentCount}</strong> product{summary.urgentCount === 1 ? '' : 's'} already expired or expiring within 30 days, holding{' '}
              <strong>
                {currencySymbol}{summary.urgentRetailValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </strong>{' '}
              in stock value. Move oldest batches to the front (FEFO) or run a clearance discount.
            </span>
          </div>
        </div>
      )}

      {/* Results Table */}
      <Card className="overflow-hidden">
        <CardHeader className="py-3 px-4 border-b flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-primary" />
              Expiry Watchlist ({finalEntries.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Sorted soonest-to-expire first so staff know which shelves to push or pull immediately.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {finalEntries.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <CheckCircle2 className="h-10 w-10 mx-auto text-emerald-500/70" />
              <h3 className="font-semibold text-base text-foreground">
                {searchTerm.trim()
                  ? 'No matching products in this expiry view'
                  : filterMode === 'urgent'
                    ? 'No products expired or expiring within 30 days'
                    : 'No products in this expiry category'}
              </h3>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                {summary.datedCount === 0
                  ? 'Add expiry dates on any product page or import them from your spreadsheet/Prokip export to monitor shelf life automatically.'
                  : 'Try switching to "All Dated" above to inspect products with longer shelf life.'}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-14"><span className="sr-only">Image</span></TableHead>
                  <TableHead className="font-semibold">Product</TableHead>
                  <TableHead className="font-semibold">Expiry Date</TableHead>
                  {canManageStock && <TableHead className="font-semibold">Stock</TableHead>}
                  {canManageStock && <TableHead className="text-right font-semibold">Value at Risk</TableHead>}
                  <TableHead className="text-right font-semibold">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>{visibleExpiryEntries.map(renderEntryRow)}</TableBody>
            </Table>
          )}
          {hasMoreExpiryEntries && (
            <IncrementalListSentinel
              sentinelRef={expirySentinelRef}
              visibleCount={visibleExpiryEntries.length}
              totalCount={finalEntries.length}
              label="items"
              onLoadMore={loadMoreExpiryEntries}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
