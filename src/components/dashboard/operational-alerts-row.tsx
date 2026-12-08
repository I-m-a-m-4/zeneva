'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  PackageX,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn, safeToDate } from '@/lib/utils';
import { summarizeInventoryExpiry } from '@/lib/expiry';
import { useI18n } from '@/context/i18n-context';
import type { Customer, Product, Receipt } from '@/types';

interface OperationalAlertsRowProps {
  products: Product[];
  receipts: Receipt[];
  customers: Customer[];
  currencySymbol: string;
  isRestricted: boolean;
}

interface DebtorEntry {
  key: string;
  customerId?: string;
  name: string;
  contact: string;
  invoiceCount: number;
  dueAmount: number;
  oldestCreatedAtMs: number;
}

const isServiceProduct = (p: Product): boolean =>
  p.categoryType === 'service' ||
  p.category?.toLowerCase() === 'service' ||
  p.category?.toLowerCase() === 'services';

const OVERDUE_MS = 7 * 24 * 60 * 60 * 1000;

export function OperationalAlertsRow({
  products,
  receipts,
  customers,
  currencySymbol,
  isRestricted,
}: OperationalAlertsRowProps) {
  const { t } = useI18n();

  // 1. Debtor's List — grouped across all synced unpaid/pending invoices (not capped to Today)
  const debtorSummary = React.useMemo(() => {
    const customerMap = new Map<string, Customer>();
    for (const c of customers || []) {
      if (c?.id) customerMap.set(c.id, c);
    }

    const byDebtor = new Map<string, DebtorEntry>();
    let totalDue = 0;
    let totalInvoices = 0;

    for (const r of receipts || []) {
      if (!r) continue;
      const effectiveStatus = r.status || (r.paymentMethod === 'Invoice' ? 'unpaid' : 'paid');
      const isOwing = effectiveStatus === 'unpaid' || effectiveStatus === 'pending';
      if (!isOwing) continue;

      const amount = Number(r.total) || 0;
      if (amount <= 0) continue;

      const cid = r.customer?.id || r.customerId;
      const linkedCustomer = cid ? customerMap.get(cid) : undefined;
      const rawName = (
        linkedCustomer?.name ||
        r.customer?.name ||
        r.customerName ||
        t('receipts.walkIn')
      ).trim();
      const contact = (
        linkedCustomer?.phone ||
        r.customerPhone ||
        linkedCustomer?.email ||
        r.customer?.email ||
        ''
      ).trim();

      const key = cid ? `id:${cid}` : `name:${rawName.toLowerCase()}`;
      const createdAtMs = r.createdAt ? safeToDate(r.createdAt).getTime() : Date.now();

      const existing = byDebtor.get(key);
      if (existing) {
        existing.invoiceCount += 1;
        existing.dueAmount += amount;
        if (!existing.contact && contact) existing.contact = contact;
        if (Number.isFinite(createdAtMs) && createdAtMs > 0 && createdAtMs < existing.oldestCreatedAtMs) {
          existing.oldestCreatedAtMs = createdAtMs;
        }
      } else {
        byDebtor.set(key, {
          key,
          customerId: cid,
          name: rawName,
          contact,
          invoiceCount: 1,
          dueAmount: amount,
          oldestCreatedAtMs: Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : Date.now(),
        });
      }

      totalDue += amount;
      totalInvoices += 1;
    }

    const list = Array.from(byDebtor.values()).sort((a, b) => b.dueAmount - a.dueAmount);
    return {
      totalDebtors: list.length,
      totalDue,
      totalInvoices,
      topDebtors: list.slice(0, 5),
    };
  }, [receipts, customers, t]);

  // 2. Stock Alert — active non-service SKUs at or below threshold (negative & zero stock first)
  const stockAlertSummary = React.useMemo(() => {
    const all = products || [];
    const parentIdsWithChildren = new Set<string>();
    for (const p of all) {
      if (p?.parentId) parentIdsWithChildren.add(p.parentId);
    }

    const alerts: Product[] = [];
    for (const p of all) {
      if (!p || p.isArchived || isServiceProduct(p)) continue;
      if (parentIdsWithChildren.has(p.id)) continue;

      const stock = Number(p.stock) || 0;
      const threshold = Number(p.lowStockThreshold) || 0;
      if (stock <= threshold) {
        alerts.push(p);
      }
    }

    alerts.sort((a, b) => {
      const stockDiff = (Number(a.stock) || 0) - (Number(b.stock) || 0);
      if (stockDiff !== 0) return stockDiff;
      return (a.name || '').localeCompare(b.name || '');
    });

    return {
      totalCount: alerts.length,
      topItems: alerts.slice(0, 5),
    };
  }, [products]);

  // 3. Expiry Alert — expired or expiring within 90 days (FEFO sorted via shared expiry helper)
  const expiryAlertSummary = React.useMemo(() => {
    const summary = summarizeInventoryExpiry(products || []);
    const expiringAll = summary.entries.filter(
      (entry) => entry.daysLeft !== null && entry.daysLeft <= 90,
    );
    const expiringInStock = expiringAll.filter((entry) => entry.stock > 0);
    const activeEntries = expiringInStock.length > 0 ? expiringInStock : expiringAll;

    return {
      totalCount: activeEntries.length,
      expiredCount: activeEntries.filter((e) => e.bucket === 'expired').length,
      topItems: activeEntries.slice(0, 5),
    };
  }, [products]);

  const nowMs = Date.now();

  return (
    <div
      className={cn(
        'grid gap-6',
        isRestricted ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3',
      )}
    >
      {/* 1. Debtor's List Card */}
      {!isRestricted && (
        <Card className="shadow-md border-border/60 flex flex-col">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3 border-b border-border/50">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
                <Users className="h-4 w-4" />
              </div>
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <CardTitle className="text-base font-semibold tracking-tight">
                  {t('dashboard.debtorsList')}
                </CardTitle>
                <Badge
                  variant="secondary"
                  className="text-[11px] font-semibold px-2 py-0 h-5 rounded-full bg-muted text-muted-foreground"
                >
                  {t('dashboard.debtorsTotal', { count: debtorSummary.totalDebtors.toLocaleString() })}
                </Badge>
              </div>
            </div>
            <Link
              href="/invoices?tab=debtors"
              className="text-xs font-semibold text-primary hover:text-primary/80 inline-flex items-center gap-0.5 shrink-0 transition-colors"
            >
              <span>{t('dashboard.allDebtors')}</span>
              <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </Link>
          </CardHeader>

          <CardContent className="p-0 flex-1 flex flex-col">
            {debtorSummary.topDebtors.length > 0 ? (
              <>
                <div className="grid grid-cols-[1fr_auto_auto] gap-3 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground border-b border-border/40 bg-muted/20">
                  <span>{t('dashboard.colCustomer')}</span>
                  <span className="text-center">{t('dashboard.colInvoices')}</span>
                  <span className="text-end">{t('dashboard.colDueAmount')}</span>
                </div>
                <ul className="divide-y divide-border/40 flex-1">
                  {debtorSummary.topDebtors.map((debtor) => {
                    const isOverdue = nowMs - debtor.oldestCreatedAtMs >= OVERDUE_MS;
                    const href = debtor.customerId
                      ? `/customers/details?id=${debtor.customerId}`
                      : `/invoices?status=unpaid&search=${encodeURIComponent(debtor.name)}`;
                    return (
                      <li key={debtor.key}>
                        <Link
                          href={href}
                          className="grid grid-cols-[1fr_auto_auto] items-center gap-3 px-4 py-3 hover:bg-muted/40 transition-colors group"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                              {debtor.name}
                            </p>
                            {debtor.contact ? (
                              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                {debtor.contact}
                              </p>
                            ) : isOverdue ? (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-0.5">
                                {t('dashboard.overdueSevenDays')}
                              </p>
                            ) : null}
                          </div>
                          <span className="text-xs text-muted-foreground font-medium whitespace-nowrap tabular-nums">
                            {t('dashboard.invoiceCountShort', { count: debtor.invoiceCount })}
                          </span>
                          <span className="text-sm font-bold text-foreground tabular-nums whitespace-nowrap text-end">
                            {currencySymbol}
                            {debtor.dueAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <div className="px-4 py-2.5 border-t border-border/50 bg-muted/20 flex items-center justify-between text-xs mt-auto">
                  <span className="text-muted-foreground font-medium">
                    {t('dashboard.totalOutstanding')}
                  </span>
                  <span className="font-bold text-orange-600 dark:text-orange-400 tabular-nums">
                    {currencySymbol}
                    {debtorSummary.totalDue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </span>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center text-center py-10 px-4 flex-1">
                <div className="h-10 w-10 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-2.5">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <p className="text-sm font-semibold text-foreground">{t('dashboard.noDebtors')}</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-[220px]">
                  {t('dashboard.noDebtorsDesc')}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 2. Stock Alert Card */}
      <Card className="shadow-md border-border/60 flex flex-col">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3 border-b border-border/50">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <PackageX className="h-4 w-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <CardTitle className="text-base font-semibold tracking-tight">
                {t('dashboard.stockAlertTitle')}
              </CardTitle>
              <Badge
                variant="outline"
                className={cn(
                  'text-[11px] font-semibold px-2 py-0 h-5 rounded-full border-0',
                  stockAlertSummary.totalCount > 0
                    ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                )}
              >
                {t('dashboard.itemsCount', { count: stockAlertSummary.totalCount.toLocaleString() })}
              </Badge>
            </div>
          </div>
          <Link
            href="/inventory?stockFilter=low-stock"
            className="text-xs font-semibold text-primary hover:text-primary/80 inline-flex items-center gap-0.5 shrink-0 transition-colors"
          >
            <span>{t('common.viewAll')}</span>
            <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
          </Link>
        </CardHeader>

        <CardContent className="p-0 flex-1 flex flex-col">
          {stockAlertSummary.topItems.length > 0 ? (
            <ul className="divide-y divide-border/40 flex-1">
              {stockAlertSummary.topItems.map((item) => {
                const stock = Number(item.stock) || 0;
                const threshold = Number(item.lowStockThreshold) || 0;
                const isCritical = stock <= 0;
                return (
                  <li key={item.id}>
                    <Link
                      href={`/inventory/details?id=${item.id}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40 transition-colors group"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={cn(
                            'mt-1.5 h-2 w-2 rounded-full shrink-0',
                            isCritical ? 'bg-rose-500' : 'bg-amber-500',
                          )}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5 font-mono">
                            {item.sku || t('inventory.notAvailable')} ·{' '}
                            {t('dashboard.thresholdLabel', { count: threshold })}
                          </p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'text-xs font-bold whitespace-nowrap tabular-nums shrink-0',
                          isCritical
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400',
                        )}
                      >
                        {t('dashboard.stockLeft', { count: stock.toLocaleString() })}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center text-center py-10 px-4 flex-1">
              <div className="h-10 w-10 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-2.5">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                {t('dashboard.allStockHealthy')}
              </p>
              <p className="text-xs text-muted-foreground mt-1 max-w-[220px]">
                {t('dashboard.noLowStockDesc')}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Expiry Alert Card */}
      <Card className="shadow-md border-border/60 flex flex-col">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3 border-b border-border/50">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <CalendarClock className="h-4 w-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <CardTitle className="text-base font-semibold tracking-tight">
                {t('dashboard.expiryAlertTitle')}
              </CardTitle>
              <Badge
                variant="outline"
                className={cn(
                  'text-[11px] font-semibold px-2 py-0 h-5 rounded-full border-0',
                  expiryAlertSummary.totalCount > 0
                    ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                )}
              >
                {t('dashboard.itemsCount', { count: expiryAlertSummary.totalCount.toLocaleString() })}
              </Badge>
            </div>
          </div>
          <Link
            href="/inventory?tab=expiry"
            className="text-xs font-semibold text-primary hover:text-primary/80 inline-flex items-center gap-0.5 shrink-0 transition-colors"
          >
            <span>{t('common.viewAll')}</span>
            <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
          </Link>
        </CardHeader>

        <CardContent className="p-0 flex-1 flex flex-col">
          {expiryAlertSummary.topItems.length > 0 ? (
            <ul className="divide-y divide-border/40 flex-1">
              {expiryAlertSummary.topItems.map((entry) => {
                const days = entry.daysLeft ?? 0;
                const isExpired = days <= 0;
                const isCritical30 = days > 0 && days <= 30;
                const unitLabel = entry.product.baseUnit || t('pos.pcs');
                const countdownText =
                  days < 0
                    ? t('dashboard.daysExpired', { days: Math.abs(days) })
                    : days === 0
                      ? t('dashboard.expiresToday')
                      : t('dashboard.daysLeft', { days });

                return (
                  <li key={entry.product.id}>
                    <Link
                      href={`/inventory/details?id=${entry.product.id}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40 transition-colors group"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={cn(
                            'mt-1.5 h-2 w-2 rounded-full shrink-0',
                            isExpired
                              ? 'bg-rose-500'
                              : isCritical30
                                ? 'bg-orange-500'
                                : 'bg-amber-500',
                          )}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                            {entry.product.name}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5 font-mono">
                            {entry.product.sku || t('inventory.notAvailable')}
                          </p>
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <p className="text-xs font-bold text-foreground tabular-nums whitespace-nowrap">
                          {entry.stock.toLocaleString()} {unitLabel}
                        </p>
                        <p
                          className={cn(
                            'text-[11px] font-semibold tabular-nums whitespace-nowrap mt-0.5',
                            isExpired
                              ? 'text-rose-600 dark:text-rose-400'
                              : isCritical30
                                ? 'text-orange-600 dark:text-orange-400'
                                : 'text-amber-600 dark:text-amber-400',
                          )}
                        >
                          {countdownText}
                        </p>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center text-center py-10 px-4 flex-1">
              <div className="h-10 w-10 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-2.5">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                {t('dashboard.noExpiringItems')}
              </p>
              <p className="text-xs text-muted-foreground mt-1 max-w-[220px]">
                {t('dashboard.noExpiringItemsDesc')}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
