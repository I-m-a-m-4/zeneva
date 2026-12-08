'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  CartesianGrid,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileDigit,
  TrendingUp,
  Users,
  Wallet,
  ArrowUpRight,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, safeToDate } from '@/lib/utils';
import { useI18n } from '@/context/i18n-context';
import type { Customer, Receipt } from '@/types';

export type InvoiceAnalyticsPeriod = '30d' | '90d' | '6m' | '1y' | 'all';

export interface InvoiceDebtorRow {
  key: string;
  customerId?: string;
  name: string;
  email: string;
  phone: string;
  invoiceCount: number;
  overdueCount: number;
  dueAmount: number;
  oldestDate: Date;
  maxDaysOpen: number;
}

export const INVOICE_OVERDUE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getEffectiveInvoiceStatus(invoice: Receipt): 'paid' | 'unpaid' | 'pending' {
  const s = invoice.status || (invoice.paymentMethod === 'Invoice' ? 'unpaid' : 'paid');
  if (s === 'paid' || s === 'pending' || s === 'unpaid') return s;
  return 'unpaid';
}

export function isInvoiceOverdue(invoice: Receipt, nowMs: number = Date.now()): boolean {
  const status = getEffectiveInvoiceStatus(invoice);
  if (status === 'paid') return false;
  const createdMs = invoice.createdAt ? safeToDate(invoice.createdAt).getTime() : NaN;
  if (!Number.isFinite(createdMs) || createdMs <= 0) return false;
  return nowMs - createdMs >= INVOICE_OVERDUE_DAYS * DAY_MS;
}

export function buildInvoiceDebtors(
  invoices: Receipt[],
  customers: Customer[] | null | undefined,
  walkInLabel: string,
  nowMs: number = Date.now(),
): InvoiceDebtorRow[] {
  const customerMap = new Map<string, Customer>();
  for (const c of customers || []) {
    if (c?.id) customerMap.set(c.id, c);
  }

  const map = new Map<string, InvoiceDebtorRow>();

  for (const inv of invoices) {
    if (!inv) continue;
    const status = getEffectiveInvoiceStatus(inv);
    if (status === 'paid') continue;
    const amount = Number(inv.total) || 0;
    if (amount <= 0) continue;

    const cid = inv.customer?.id || inv.customerId;
    const linked = cid ? customerMap.get(cid) : undefined;
    const name = (linked?.name || inv.customer?.name || inv.customerName || walkInLabel).trim();
    const email = (linked?.email || inv.customer?.email || '').trim();
    const phone = (linked?.phone || inv.customerPhone || '').trim();
    const key = cid ? `id:${cid}` : `name:${name.toLowerCase()}`;

    const created = inv.createdAt ? safeToDate(inv.createdAt) : new Date(nowMs);
    const createdMs = Number.isFinite(created.getTime()) && created.getTime() > 0 ? created.getTime() : nowMs;
    const daysOpen = Math.max(0, Math.floor((nowMs - createdMs) / DAY_MS));
    const overdue = daysOpen >= INVOICE_OVERDUE_DAYS;

    const existing = map.get(key);
    if (existing) {
      existing.invoiceCount += 1;
      existing.dueAmount += amount;
      if (overdue) existing.overdueCount += 1;
      if (!existing.phone && phone) existing.phone = phone;
      if (!existing.email && email) existing.email = email;
      if (createdMs < existing.oldestDate.getTime()) {
        existing.oldestDate = new Date(createdMs);
      }
      if (daysOpen > existing.maxDaysOpen) {
        existing.maxDaysOpen = daysOpen;
      }
    } else {
      map.set(key, {
        key,
        customerId: cid,
        name,
        email,
        phone,
        invoiceCount: 1,
        overdueCount: overdue ? 1 : 0,
        dueAmount: amount,
        oldestDate: new Date(createdMs),
        maxDaysOpen: daysOpen,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => b.dueAmount - a.dueAmount);
}

interface InvoiceKpiStripProps {
  invoices: Receipt[];
  debtors: InvoiceDebtorRow[];
  currencySymbol: string;
  activeStatusFilter: 'all' | 'unpaid' | 'pending' | 'overdue' | 'paid';
  onQuickFilter: (filter: 'all' | 'unpaid' | 'pending' | 'overdue' | 'paid') => void;
}

export function InvoiceKpiStrip({
  invoices,
  debtors,
  currencySymbol,
  activeStatusFilter,
  onQuickFilter,
}: InvoiceKpiStripProps) {
  const { t } = useI18n();

  const metrics = React.useMemo(() => {
    const nowMs = Date.now();
    let totalInvoiced = 0;
    let paidAmount = 0;
    let paidCount = 0;
    let outstandingAmount = 0;
    let unpaidCount = 0;
    let overdueAmount = 0;
    let overdueCount = 0;

    for (const inv of invoices) {
      const amt = Number(inv.total) || 0;
      const status = getEffectiveInvoiceStatus(inv);
      totalInvoiced += amt;
      if (status === 'paid') {
        paidAmount += amt;
        paidCount += 1;
      } else {
        outstandingAmount += amt;
        unpaidCount += 1;
        if (isInvoiceOverdue(inv, nowMs)) {
          overdueAmount += amt;
          overdueCount += 1;
        }
      }
    }

    const collectionRate = totalInvoiced > 0 ? Math.round((paidAmount / totalInvoiced) * 100) : 0;

    return {
      totalInvoiced,
      totalCount: invoices.length,
      paidAmount,
      paidCount,
      outstandingAmount,
      unpaidCount,
      overdueAmount,
      overdueCount,
      collectionRate,
    };
  }, [invoices]);

  const fmt = (val: number) =>
    `${currencySymbol}${val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
      <Card
        onClick={() => onQuickFilter('all')}
        className={cn(
          'shadow-sm hover:shadow-md transition-all cursor-pointer border-border/60',
          activeStatusFilter === 'all' && 'ring-1 ring-primary/30',
        )}
      >
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('invoices.kpiTotalInvoiced')}
          </CardTitle>
          <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
            <FileDigit className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold tabular-nums">{fmt(metrics.totalInvoiced)}</div>
          <p className="text-xs text-muted-foreground mt-1">
            {t('invoices.kpiInvoiceCount', { count: metrics.totalCount.toLocaleString() })}
          </p>
        </CardContent>
      </Card>

      <Card
        onClick={() => onQuickFilter('paid')}
        className={cn(
          'shadow-sm hover:shadow-md transition-all cursor-pointer border-border/60',
          activeStatusFilter === 'paid' && 'ring-1 ring-emerald-500/40',
        )}
      >
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('invoices.kpiCollected')}
          </CardTitle>
          <div className="h-8 w-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <CheckCircle2 className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {fmt(metrics.paidAmount)}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {t('invoices.kpiCollectionRate', {
              rate: metrics.collectionRate,
              count: metrics.paidCount.toLocaleString(),
            })}
          </p>
        </CardContent>
      </Card>

      <Card
        onClick={() => onQuickFilter('unpaid')}
        className={cn(
          'shadow-sm hover:shadow-md transition-all cursor-pointer border-border/60',
          activeStatusFilter === 'unpaid' && 'ring-1 ring-orange-500/40',
        )}
      >
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('invoices.kpiOutstanding')}
          </CardTitle>
          <div className="h-8 w-8 rounded-lg bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center">
            <Wallet className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-orange-600 dark:text-orange-400 tabular-nums">
            {fmt(metrics.outstandingAmount)}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {t('invoices.kpiOutstandingSub', {
              invoices: metrics.unpaidCount.toLocaleString(),
              debtors: debtors.length.toLocaleString(),
            })}
          </p>
        </CardContent>
      </Card>

      <Card
        onClick={() => onQuickFilter('overdue')}
        className={cn(
          'shadow-sm hover:shadow-md transition-all cursor-pointer border-border/60',
          activeStatusFilter === 'overdue' && 'ring-1 ring-rose-500/40',
        )}
      >
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('invoices.kpiOverdue')}
          </CardTitle>
          <div
            className={cn(
              'h-8 w-8 rounded-lg flex items-center justify-center',
              metrics.overdueCount > 0
                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
            )}
          >
            <AlertCircle className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div
            className={cn(
              'text-2xl font-bold tabular-nums',
              metrics.overdueCount > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-foreground',
            )}
          >
            {fmt(metrics.overdueAmount)}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {metrics.overdueCount > 0
              ? t('invoices.kpiOverdueSub', { count: metrics.overdueCount.toLocaleString() })
              : t('invoices.kpiNoOverdue')}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

interface InvoiceAnalyticsTabProps {
  invoices: Receipt[];
  debtors: InvoiceDebtorRow[];
  currencySymbol: string;
  onInspectDebtor: (debtorName: string) => void;
}

const STATUS_COLORS = {
  paid: '#10b981',
  unpaid: '#f97316',
  pending: '#f59e0b',
  overdue: '#ef4444',
};

export function InvoiceAnalyticsTab({
  invoices,
  debtors,
  currencySymbol,
  onInspectDebtor,
}: InvoiceAnalyticsTabProps) {
  const { t } = useI18n();
  const [period, setPeriod] = React.useState<InvoiceAnalyticsPeriod>('90d');

  const analytics = React.useMemo(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const cutoff = new Date(nowMs);
    if (period === '30d') cutoff.setDate(now.getDate() - 30);
    else if (period === '90d') cutoff.setDate(now.getDate() - 90);
    else if (period === '6m') cutoff.setMonth(now.getMonth() - 6);
    else if (period === '1y') cutoff.setFullYear(now.getFullYear() - 1);
    else cutoff.setTime(0);

    const periodInvoices = invoices.filter((inv) => {
      const d = safeToDate(inv.createdAt);
      return d >= cutoff;
    });

    let totalValue = 0;
    let paidValue = 0;
    let unpaidCurrentValue = 0;
    let pendingValue = 0;
    let overdueValue = 0;
    let paidCount = 0;
    let unpaidCurrentCount = 0;
    let pendingCount = 0;
    let overdueCount = 0;

    // Aging buckets across ALL open invoices (since old debt still ages regardless of period)
    const aging = [
      { id: '0-7', label: t('invoices.agingCurrent'), count: 0, amount: 0, barClass: 'bg-emerald-500' },
      { id: '8-30', label: t('invoices.aging8to30'), count: 0, amount: 0, barClass: 'bg-amber-500' },
      { id: '31-60', label: t('invoices.aging31to60'), count: 0, amount: 0, barClass: 'bg-orange-500' },
      { id: '60+', label: t('invoices.aging60Plus'), count: 0, amount: 0, barClass: 'bg-rose-500' },
    ];
    let totalOpenAmount = 0;
    let totalOpenDays = 0;
    let totalOpenCount = 0;

    for (const inv of invoices) {
      const status = getEffectiveInvoiceStatus(inv);
      if (status === 'paid') continue;
      const amt = Number(inv.total) || 0;
      const createdMs = inv.createdAt ? safeToDate(inv.createdAt).getTime() : nowMs;
      const days = Math.max(0, Math.floor((nowMs - createdMs) / DAY_MS));
      totalOpenAmount += amt;
      totalOpenDays += days;
      totalOpenCount += 1;

      if (days <= 7) {
        aging[0].count += 1;
        aging[0].amount += amt;
      } else if (days <= 30) {
        aging[1].count += 1;
        aging[1].amount += amt;
      } else if (days <= 60) {
        aging[2].count += 1;
        aging[2].amount += amt;
      } else {
        aging[3].count += 1;
        aging[3].amount += amt;
      }
    }

    for (const inv of periodInvoices) {
      const amt = Number(inv.total) || 0;
      const status = getEffectiveInvoiceStatus(inv);
      totalValue += amt;

      if (status === 'paid') {
        paidValue += amt;
        paidCount += 1;
      } else if (isInvoiceOverdue(inv, nowMs)) {
        overdueValue += amt;
        overdueCount += 1;
      } else if (status === 'pending') {
        pendingValue += amt;
        pendingCount += 1;
      } else {
        unpaidCurrentValue += amt;
        unpaidCurrentCount += 1;
      }
    }

    const avgInvoiceValue = periodInvoices.length > 0 ? totalValue / periodInvoices.length : 0;
    const collectionRate = totalValue > 0 ? (paidValue / totalValue) * 100 : 0;
    const avgDaysOutstanding = totalOpenCount > 0 ? Math.round(totalOpenDays / totalOpenCount) : 0;

    const statusPie = [
      { name: t('invoices.statusPaid'), value: paidValue, count: paidCount, color: STATUS_COLORS.paid },
      { name: t('invoices.statusUnpaid'), value: unpaidCurrentValue, count: unpaidCurrentCount, color: STATUS_COLORS.unpaid },
      { name: t('invoices.statusPending'), value: pendingValue, count: pendingCount, color: STATUS_COLORS.pending },
      { name: t('invoices.statusOverdue'), value: overdueValue, count: overdueCount, color: STATUS_COLORS.overdue },
    ].filter((s) => s.count > 0);

    // Build trend buckets (4 weekly buckets for 30d, monthly otherwise)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const trend: { label: string; paid: number; outstanding: number }[] = [];

    if (period === '30d') {
      for (let w = 3; w >= 0; w--) {
        const start = new Date(nowMs - (w + 1) * 7 * DAY_MS);
        const end = new Date(nowMs - w * 7 * DAY_MS);
        const label = `Wk ${4 - w} (${monthNames[start.getMonth()]} ${start.getDate()})`;
        let paid = 0;
        let outstanding = 0;
        for (const inv of periodInvoices) {
          const d = safeToDate(inv.createdAt);
          if (d >= start && d < end) {
            const amt = Number(inv.total) || 0;
            if (getEffectiveInvoiceStatus(inv) === 'paid') paid += amt;
            else outstanding += amt;
          }
        }
        trend.push({ label, paid: Math.round(paid), outstanding: Math.round(outstanding) });
      }
    } else {
      const monthsBack = period === '90d' ? 3 : period === '1y' ? 12 : 6;
      for (let i = monthsBack - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const targetM = d.getMonth();
        const targetY = d.getFullYear();
        const label = `${monthNames[targetM]} ${String(targetY).slice(-2)}`;
        let paid = 0;
        let outstanding = 0;
        for (const inv of periodInvoices) {
          const idate = safeToDate(inv.createdAt);
          if (idate.getMonth() === targetM && idate.getFullYear() === targetY) {
            const amt = Number(inv.total) || 0;
            if (getEffectiveInvoiceStatus(inv) === 'paid') paid += amt;
            else outstanding += amt;
          }
        }
        trend.push({ label, paid: Math.round(paid), outstanding: Math.round(outstanding) });
      }
    }

    return {
      periodCount: periodInvoices.length,
      avgInvoiceValue,
      collectionRate,
      avgDaysOutstanding,
      statusPie,
      trend,
      aging,
      totalOpenAmount,
    };
  }, [invoices, period, t]);

  const topDebtors = debtors.slice(0, 6);
  const maxDebtorBalance = topDebtors[0]?.dueAmount || 1;

  const fmt = (val: number) =>
    `${currencySymbol}${Math.round(val).toLocaleString()}`;

  const periods: { id: InvoiceAnalyticsPeriod; label: string }[] = [
    { id: '30d', label: '30D' },
    { id: '90d', label: '90D' },
    { id: '6m', label: '6M' },
    { id: '1y', label: '1Y' },
    { id: 'all', label: t('common.all') },
  ];

  return (
    <div className="space-y-6">
      {/* Period Selector + Key Efficiency Ratios */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-primary" />
            {t('invoices.analyticsTitle')}
          </h2>
          <p className="text-xs text-muted-foreground">{t('invoices.analyticsSubtitle')}</p>
        </div>
        <div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5 self-start sm:self-auto">
          {periods.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer',
                period === p.id
                  ? 'bg-background text-foreground shadow-sm border border-border/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Ratio Mini Cards */}
      <div className="grid gap-4 grid-cols-1 sm:grid-cols-3">
        <Card className="border-border/60 bg-muted/20 shadow-none">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-medium">{t('invoices.avgInvoiceValue')}</p>
              <p className="text-xl font-bold mt-1 tabular-nums">{fmt(analytics.avgInvoiceValue)}</p>
            </div>
            <Badge variant="outline" className="text-[11px] font-semibold">
              {analytics.periodCount} {t('invoices.invShort')}
            </Badge>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-muted/20 shadow-none">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-medium">{t('invoices.collectionRate')}</p>
              <p className="text-xl font-bold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
                {analytics.collectionRate.toFixed(1)}%
              </p>
            </div>
            <CheckCircle2 className="h-5 w-5 text-emerald-500/70" />
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-muted/20 shadow-none">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground font-medium">{t('invoices.avgDaysOpen')}</p>
              <p className="text-xl font-bold mt-1 tabular-nums">
                {analytics.avgDaysOutstanding}d
              </p>
            </div>
            <Clock className="h-5 w-5 text-orange-500/70" />
          </CardContent>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid gap-6 grid-cols-1 lg:grid-cols-3">
        <Card className="lg:col-span-2 shadow-sm border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t('invoices.trendTitle')}</CardTitle>
            <CardDescription>{t('invoices.trendDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            {analytics.trend.some((b) => b.paid > 0 || b.outstanding > 0) ? (
              <div className="h-[270px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.trend} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      fontSize={11}
                      width={56}
                      tickFormatter={(v) => {
                        const n = Number(v);
                        if (n >= 1_000_000) return `${currencySymbol}${(n / 1_000_000).toFixed(1)}M`;
                        if (n >= 1_000) return `${currencySymbol}${Math.round(n / 1_000)}k`;
                        return `${currencySymbol}${n}`;
                      }}
                    />
                    <RechartsTooltip
                      formatter={(value: any, name: string) => [fmt(Number(value) || 0), name]}
                      contentStyle={{
                        backgroundColor: 'hsl(var(--popover))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="paid"
                      name={t('invoices.statusPaid')}
                      fill="#10b981"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="outstanding"
                      name={t('invoices.kpiOutstanding')}
                      fill="#f97316"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[270px] flex flex-col items-center justify-center text-center text-muted-foreground">
                <FileDigit className="h-10 w-10 opacity-30 mb-2" />
                <p className="text-sm">{t('invoices.noPeriodData')}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t('invoices.statusBreakdownTitle')}</CardTitle>
            <CardDescription>{t('invoices.statusBreakdownDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            {analytics.statusPie.length > 0 ? (
              <div className="space-y-4">
                <div className="h-[190px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={analytics.statusPie}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={3}
                      >
                        {analytics.statusPie.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <RechartsTooltip
                        formatter={(value: any) => fmt(Number(value) || 0)}
                        contentStyle={{
                          backgroundColor: 'hsl(var(--popover))',
                          borderColor: 'hsl(var(--border))',
                          borderRadius: '0.5rem',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2">
                  {analytics.statusPie.map((seg) => (
                    <div key={seg.name} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="font-medium text-foreground">{seg.name}</span>
                        <span className="text-muted-foreground">({seg.count})</span>
                      </div>
                      <span className="font-semibold tabular-nums">{fmt(seg.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="h-[250px] flex flex-col items-center justify-center text-center text-muted-foreground">
                <FileDigit className="h-10 w-10 opacity-30 mb-2" />
                <p className="text-sm">{t('invoices.noPeriodData')}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Receivables Aging & Top Debtors */}
      <div className="grid gap-6 grid-cols-1 lg:grid-cols-2">
        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              {t('invoices.agingTitle')}
            </CardTitle>
            <CardDescription>{t('invoices.agingDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {analytics.totalOpenAmount > 0 ? (
              analytics.aging.map((bucket) => {
                const pct =
                  analytics.totalOpenAmount > 0
                    ? Math.round((bucket.amount / analytics.totalOpenAmount) * 100)
                    : 0;
                return (
                  <div key={bucket.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        {bucket.label}{' '}
                        <span className="text-muted-foreground font-normal">
                          ({bucket.count} {t('invoices.invShort')})
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums">
                        {fmt(bucket.amount)} <span className="text-muted-foreground font-normal">({pct}%)</span>
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn('h-full rounded-full transition-all duration-500', bucket.barClass)}
                        style={{ width: `${Math.max(bucket.amount > 0 ? 4 : 0, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="py-8 text-center text-muted-foreground">
                <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500/60 mb-2" />
                <p className="text-sm font-medium text-foreground">{t('dashboard.noDebtors')}</p>
                <p className="text-xs mt-1">{t('dashboard.noDebtorsDesc')}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              {t('invoices.topDebtorsTitle')}
            </CardTitle>
            <CardDescription>{t('invoices.topDebtorsDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            {topDebtors.length > 0 ? (
              <div className="space-y-3.5">
                {topDebtors.map((debtor) => {
                  const widthPct = Math.max(8, Math.round((debtor.dueAmount / maxDebtorBalance) * 100));
                  return (
                    <div key={debtor.key} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex items-center gap-2">
                          {debtor.customerId ? (
                            <Link
                              href={`/customers/details?id=${debtor.customerId}`}
                              className="font-semibold text-foreground hover:text-primary hover:underline truncate"
                            >
                              {debtor.name}
                            </Link>
                          ) : (
                            <span className="font-semibold text-foreground truncate">{debtor.name}</span>
                          )}
                          <span className="text-muted-foreground shrink-0">
                            · {debtor.invoiceCount} {t('invoices.invShort')}
                          </span>
                          {debtor.overdueCount > 0 && (
                            <Badge variant="outline" className="h-4 px-1.5 text-[9px] bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20">
                              {debtor.maxDaysOpen}d
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-bold text-foreground tabular-nums">
                            {fmt(debtor.dueAmount)}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-muted-foreground hover:text-primary"
                            title={t('invoices.filterByCustomer')}
                            onClick={() => onInspectDebtor(debtor.name)}
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all duration-500',
                            debtor.overdueCount > 0 ? 'bg-rose-500' : 'bg-orange-500',
                          )}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-8 text-center text-muted-foreground">
                <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500/60 mb-2" />
                <p className="text-sm font-medium text-foreground">{t('dashboard.noDebtors')}</p>
                <p className="text-xs mt-1">{t('dashboard.noDebtorsDesc')}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
