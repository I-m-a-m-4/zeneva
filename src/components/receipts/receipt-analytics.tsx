'use client';

import * as React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { format } from 'date-fns';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CreditCard,
  Landmark,
  Receipt as ReceiptIcon,
  ShoppingBag,
  Sparkles,
  Tag,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, safeToDate } from '@/lib/utils';
import { useI18n } from '@/context/i18n-context';
import { receiptNetTotal, receiptRefundedAmount } from '@/lib/refunds';
import {
  hasReceiptBalanceDue,
  receiptAmountPaid,
  receiptBalanceDue,
  receiptNetCollected,
} from '@/lib/payments';
import type { Customer, Receipt, UserProfile } from '@/types';

export type ReceiptPaymentFilter = 'all' | 'Cash' | 'Bank Transfer' | 'Card' | 'Split';
export type ReceiptSpecialFilter = 'all' | 'discounted' | 'flagged' | 'wholesale' | 'refunded' | 'partial';

export interface SplitPaymentLeg {
  method: string;
  amount: number;
}

export function normalizeSplitPayments(receipt: Receipt): SplitPaymentLeg[] {
  const raw = (receipt as any)?.splitPayments;
  if (Array.isArray(raw)) {
    return raw
      .filter((s) => s && s.method && Number(s.amount) > 0)
      .map((s) => ({ method: String(s.method), amount: Number(s.amount) }));
  }
  if (raw && typeof raw === 'object') {
    const labels: Record<string, string> = {
      cash: 'Cash',
      transfer: 'Bank Transfer',
      bankTransfer: 'Bank Transfer',
      card: 'Card',
    };
    return Object.entries(raw)
      .filter(([, amt]) => Number(amt) > 0)
      .map(([k, amt]) => ({ method: labels[k] || k, amount: Number(amt) }));
  }
  return [];
}

export function getReceiptUnitsCount(receipt: Receipt): number {
  return (receipt.items || []).reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0);
}

export function hasReceiptPriceOverride(receipt: Receipt): boolean {
  return Boolean(receipt.items?.some((i) => i?.priceOverridden));
}

export function isReceiptFlagged(receipt: Receipt): boolean {
  return Boolean(receipt.isBackdated || receipt.flagged || hasReceiptPriceOverride(receipt));
}

export function resolveCashierName(
  receipt: Receipt,
  usersById: Map<string, UserProfile>,
  fallback: string,
): string {
  const raw = (receipt.createdBy || '').trim();
  if (!raw) return fallback;
  const matched = usersById.get(raw);
  if (matched) {
    return matched.name?.trim() || matched.email || raw;
  }
  // If `createdBy` is an email or display name from an imported sale, show it cleanly
  if (raw.includes('@') || raw.includes(' ')) return raw;
  return fallback;
}

export function formatPaymentMethodLabel(receipt: Receipt): string {
  if (receipt.paymentMethod === 'Split') {
    const splits = normalizeSplitPayments(receipt);
    if (splits.length > 0) {
      return splits.map((s) => s.method).join(' + ');
    }
  }
  return receipt.paymentMethod || 'N/A';
}

export function buildReceiptWhatsAppUrl(input: {
  receipt: Receipt;
  businessName: string;
  currencySymbol: string;
  customersById?: Map<string, Customer>;
}): string {
  const { receipt, businessName, currencySymbol, customersById } = input;
  const rNumber = receipt.receiptNumber || `rec-${(receipt.id || '').substring(0, 8)}`;
  const dateObj = safeToDate(receipt.createdAt);
  const dateStr = dateObj.getTime() > 0 ? format(dateObj, 'PPp') : '';
  const itemsPreview = (receipt.items || [])
    .slice(0, 6)
    .map((item) => {
      const unit = item.unit ? ` (${item.unit})` : '';
      return `• ${item.quantity}x ${item.name}${unit} — ${currencySymbol}${(
        (Number(item.price) || 0) * (Number(item.quantity) || 0)
      ).toLocaleString()}`;
    })
    .join('\n');
  const moreLine =
    (receipt.items?.length || 0) > 6 ? `\n• +${(receipt.items?.length || 0) - 6} more item(s)` : '';

  const publicUrl = `https://zeneva.space/receipts/details?id=${receipt.id}`;
  const hasDue = hasReceiptBalanceDue(receipt);
  const paidAmt = receiptAmountPaid(receipt);
  const dueAmt = receiptBalanceDue(receipt);
  const fmtMoney = (v: number) =>
    `${currencySymbol}${v.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  const lines = [
    `*Receipt #${rNumber}* — ${businessName || 'Zeneva Store'}`,
    dateStr ? `Date: ${dateStr}` : '',
    '',
    itemsPreview + moreLine,
    '',
    hasDue
      ? `*Total: ${fmtMoney(Number(receipt.total) || 0)}*\n*Amount Paid: ${fmtMoney(paidAmt)}* (${formatPaymentMethodLabel(receipt)})\n*Balance Due: ${fmtMoney(dueAmt)}*`
      : `*Total Paid: ${fmtMoney(Number(receipt.total) || 0)}* (${formatPaymentMethodLabel(receipt)})`,
    `View digital receipt: ${publicUrl}`,
  ].filter((l) => l !== '');

  const cid = receipt.customer?.id || receipt.customerId;
  const linked = cid ? customersById?.get(cid) : undefined;
  const rawPhone = (linked?.phone || receipt.customerPhone || '').replace(/[^\d+]/g, '');
  const cleanPhone = rawPhone.startsWith('+') ? rawPhone.slice(1) : rawPhone;
  const encodedText = encodeURIComponent(lines.join('\n'));

  return cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

export interface ChannelTotals {
  cash: number;
  transfer: number;
  card: number;
  other: number;
  cashCount: number;
  transferCount: number;
  cardCount: number;
  splitCount: number;
}

export function computeChannelTotals(receipts: Receipt[]): ChannelTotals {
  const out: ChannelTotals = {
    cash: 0,
    transfer: 0,
    card: 0,
    other: 0,
    cashCount: 0,
    transferCount: 0,
    cardCount: 0,
    splitCount: 0,
  };

  const creditLeg = (methodRaw: string, amount: number) => {
    const m = methodRaw.toLowerCase();
    if (m.includes('cash')) out.cash += amount;
    else if (m.includes('transfer') || m.includes('bank')) out.transfer += amount;
    else if (m.includes('card') || m.includes('pos')) out.card += amount;
    else out.other += amount;
  };

  for (const r of receipts) {
    const collected = receiptNetCollected(r);
    if (Array.isArray(r.payments) && r.payments.length > 0) {
      const rawPaid = receiptAmountPaid(r);
      const scale = rawPaid > 0 ? collected / rawPaid : 0;
      const seenMethods = new Set<string>();
      for (const leg of r.payments) {
        const amt = Math.max(0, Number(leg?.amount) || 0) * scale;
        if (amt <= 0) continue;
        creditLeg(String(leg.method || 'Cash'), amt);
        seenMethods.add(String(leg.method || 'Cash').toLowerCase());
      }
      if (r.paymentMethod === 'Split' || seenMethods.size > 1) {
        out.splitCount += 1;
      } else if (seenMethods.has('cash')) {
        out.cashCount += 1;
      } else if (seenMethods.has('bank transfer')) {
        out.transferCount += 1;
      } else if (seenMethods.has('card')) {
        out.cardCount += 1;
      }
      continue;
    }

    const gross = Number(r.total) || 0;
    const scale = gross > 0 ? collected / gross : 0;
    if (r.paymentMethod === 'Split') {
      out.splitCount += 1;
      const splits = normalizeSplitPayments(r);
      if (splits.length > 0) {
        splits.forEach((s) => creditLeg(s.method, s.amount * scale));
      } else {
        out.other += collected;
      }
    } else if (r.paymentMethod === 'Cash') {
      out.cash += collected;
      out.cashCount += 1;
    } else if (r.paymentMethod === 'Bank Transfer') {
      out.transfer += collected;
      out.transferCount += 1;
    } else if (r.paymentMethod === 'Card') {
      out.card += collected;
      out.cardCount += 1;
    } else {
      out.other += collected;
    }
  }

  return out;
}

interface ReceiptKpiStripProps {
  receipts: Receipt[];
  currencySymbol: string;
  activeSpecialFilter: ReceiptSpecialFilter;
  onQuickSpecialFilter: (filter: ReceiptSpecialFilter) => void;
  onQuickPaymentFilter: (filter: ReceiptPaymentFilter) => void;
}

export function ReceiptKpiStrip({
  receipts,
  currencySymbol,
  activeSpecialFilter,
  onQuickSpecialFilter,
  onQuickPaymentFilter,
}: ReceiptKpiStripProps) {
  const { t } = useI18n();

  const metrics = React.useMemo(() => {
    let totalSales = 0;
    let totalUnits = 0;
    let totalDiscounts = 0;
    let discountedCount = 0;
    let flaggedCount = 0;

    for (const r of receipts) {
      totalSales += receiptNetTotal(r);
      totalUnits += getReceiptUnitsCount(r);
      const disc = Number(r.discount) || 0;
      if (disc > 0) {
        totalDiscounts += disc;
        discountedCount += 1;
      }
      if (isReceiptFlagged(r)) flaggedCount += 1;
    }

    const channels = computeChannelTotals(receipts);
    const count = receipts.length;
    const avgBasket = count > 0 ? totalSales / count : 0;
    const avgUnits = count > 0 ? totalUnits / count : 0;

    return {
      totalSales,
      count,
      totalUnits,
      avgBasket,
      avgUnits,
      totalDiscounts,
      discountedCount,
      flaggedCount,
      channels,
    };
  }, [receipts]);

  const fmt = (val: number) =>
    `${currencySymbol}${Math.round(val).toLocaleString()}`;

  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
      {/* 1. Total Sales */}
      <Card
        onClick={() => {
          onQuickPaymentFilter('all');
          onQuickSpecialFilter('all');
        }}
        className="shadow-sm hover:shadow-md transition-all cursor-pointer border-border/60"
      >
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('receipts.kpiTotalSales')}
          </CardTitle>
          <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
            <ReceiptIcon className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold tabular-nums">{fmt(metrics.totalSales)}</div>
          <p className="text-xs text-muted-foreground mt-1">
            {t('receipts.kpiSalesSub', {
              count: metrics.count.toLocaleString(),
              units: metrics.totalUnits.toLocaleString(),
            })}
          </p>
        </CardContent>
      </Card>

      {/* 2. Shift Drawer Reconciliation (Cash / Transfer / Card) */}
      <Card className="shadow-sm border-border/60">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('receipts.kpiDrawerSplit')}
          </CardTitle>
          <div className="h-8 w-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <Wallet className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onQuickPaymentFilter('Cash')}
              className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
              <span>{t('pos.cash')}</span>
            </button>
            <span className="font-bold tabular-nums text-foreground">{fmt(metrics.channels.cash)}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onQuickPaymentFilter('Bank Transfer')}
              className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <span className="h-2 w-2 rounded-full bg-sky-500 shrink-0" />
              <span>{t('pos.transfer')}</span>
            </button>
            <span className="font-bold tabular-nums text-foreground">{fmt(metrics.channels.transfer)}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onQuickPaymentFilter('Card')}
              className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
              <span>{t('pos.card')}</span>
            </button>
            <span className="font-bold tabular-nums text-foreground">{fmt(metrics.channels.card)}</span>
          </div>
        </CardContent>
      </Card>

      {/* 3. Average Basket */}
      <Card className="shadow-sm border-border/60">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('receipts.kpiAvgBasket')}
          </CardTitle>
          <div className="h-8 w-8 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
            <ShoppingBag className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold tabular-nums">{fmt(metrics.avgBasket)}</div>
          <p className="text-xs text-muted-foreground mt-1">
            {t('receipts.kpiAvgUnitsSub', { units: metrics.avgUnits.toFixed(1) })}
          </p>
        </CardContent>
      </Card>

      {/* 4. Discounts & Flagged */}
      <Card
        onClick={() =>
          onQuickSpecialFilter(
            activeSpecialFilter === 'flagged'
              ? 'all'
              : metrics.flaggedCount > 0
                ? 'flagged'
                : 'discounted',
          )
        }
        className={cn(
          'shadow-sm hover:shadow-md transition-all cursor-pointer border-border/60',
          (activeSpecialFilter === 'flagged' || activeSpecialFilter === 'discounted') &&
            'ring-1 ring-orange-500/40',
        )}
      >
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {t('receipts.kpiDiscountsFlagged')}
          </CardTitle>
          <div
            className={cn(
              'h-8 w-8 rounded-lg flex items-center justify-center',
              metrics.flaggedCount > 0
                ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
                : 'bg-muted text-muted-foreground',
            )}
          >
            <Tag className="h-4 w-4" />
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold tabular-nums text-orange-600 dark:text-orange-400">
            {fmt(metrics.totalDiscounts)}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {t('receipts.kpiDiscountsSub', {
              discounted: metrics.discountedCount.toLocaleString(),
              flagged: metrics.flaggedCount.toLocaleString(),
            })}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

interface ReceiptAnalyticsTabProps {
  receipts: Receipt[];
  usersById: Map<string, UserProfile>;
  currencySymbol: string;
  onSelectCashier: (cashierKey: string) => void;
  onSelectSpecialFilter: (filter: ReceiptSpecialFilter) => void;
}

const CHANNEL_COLORS = {
  cash: '#10b981',
  transfer: '#0ea5e9',
  card: '#f59e0b',
  other: '#8b5cf6',
};

export function ReceiptAnalyticsTab({
  receipts,
  usersById,
  currencySymbol,
  onSelectCashier,
  onSelectSpecialFilter,
}: ReceiptAnalyticsTabProps) {
  const { t } = useI18n();

  const analytics = React.useMemo(() => {
    const channels = computeChannelTotals(receipts);
    const totalRevenue = receipts.reduce((sum, r) => sum + (Number(r.total) || 0), 0);

    const channelPie = [
      { name: t('pos.cash'), value: channels.cash, color: CHANNEL_COLORS.cash },
      { name: t('pos.bankTransfer'), value: channels.transfer, color: CHANNEL_COLORS.transfer },
      { name: t('pos.card'), value: channels.card, color: CHANNEL_COLORS.card },
      { name: t('receipts.channelOther'), value: channels.other, color: CHANNEL_COLORS.other },
    ].filter((c) => c.value > 0);

    // Check if filtered receipts fall on a single calendar day -> hourly chart; else daily chart
    const dayKeys = new Set<string>();
    for (const r of receipts) {
      const d = safeToDate(r.createdAt);
      if (d.getTime() > 0) dayKeys.add(format(d, 'yyyy-MM-dd'));
    }
    const isSingleDay = dayKeys.size <= 1;

    const activityMap = new Map<string, { label: string; sortKey: number; revenue: number; count: number }>();
    for (const r of receipts) {
      const d = safeToDate(r.createdAt);
      if (d.getTime() === 0) continue;
      const amt = Number(r.total) || 0;
      if (isSingleDay) {
        const hr = d.getHours();
        const key = String(hr);
        const label = `${hr === 0 ? 12 : hr > 12 ? hr - 12 : hr}${hr >= 12 ? 'pm' : 'am'}`;
        const prev = activityMap.get(key);
        if (prev) {
          prev.revenue += amt;
          prev.count += 1;
        } else {
          activityMap.set(key, { label, sortKey: hr, revenue: amt, count: 1 });
        }
      } else {
        const key = format(d, 'yyyy-MM-dd');
        const label = format(d, 'MMM d');
        const prev = activityMap.get(key);
        if (prev) {
          prev.revenue += amt;
          prev.count += 1;
        } else {
          activityMap.set(key, { label, sortKey: new Date(key).getTime(), revenue: amt, count: 1 });
        }
      }
    }
    const activitySeries = Array.from(activityMap.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-14)
      .map((row) => ({ ...row, revenue: Math.round(row.revenue) }));

    // Staff / Cashier aggregation
    const staffMap = new Map<
      string,
      { key: string; name: string; count: number; units: number; discounts: number; revenue: number }
    >();
    const unattributedLabel = t('receipts.unattributedCashier');
    for (const r of receipts) {
      const rawKey = (r.createdBy || '').trim() || '__unattributed__';
      const name = resolveCashierName(r, usersById, unattributedLabel);
      const amt = Number(r.total) || 0;
      const units = getReceiptUnitsCount(r);
      const disc = Number(r.discount) || 0;
      const prev = staffMap.get(rawKey);
      if (prev) {
        prev.count += 1;
        prev.units += units;
        prev.discounts += disc;
        prev.revenue += amt;
      } else {
        staffMap.set(rawKey, { key: rawKey, name, count: 1, units, discounts: disc, revenue: amt });
      }
    }
    const staffRows = Array.from(staffMap.values()).sort((a, b) => b.revenue - a.revenue);

    // Special / exception summary
    let discountedCount = 0;
    let totalDiscounts = 0;
    let overrideCount = 0;
    let backdatedCount = 0;
    let offlineCount = 0;

    for (const r of receipts) {
      const disc = Number(r.discount) || 0;
      if (disc > 0) {
        discountedCount += 1;
        totalDiscounts += disc;
      }
      if (hasReceiptPriceOverride(r)) overrideCount += 1;
      if (r.isBackdated || r.flagged) backdatedCount += 1;
      if (r.isOffline) offlineCount += 1;
    }

    return {
      totalRevenue,
      channels,
      channelPie,
      isSingleDay,
      activitySeries,
      staffRows,
      discountedCount,
      totalDiscounts,
      overrideCount,
      backdatedCount,
      offlineCount,
    };
  }, [receipts, usersById, t]);

  const fmt = (val: number) => `${currencySymbol}${Math.round(val).toLocaleString()}`;
  const maxStaffRevenue = analytics.staffRows[0]?.revenue || 1;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 grid-cols-1 lg:grid-cols-3">
        {/* Volume & Revenue Activity Chart */}
        <Card className="lg:col-span-2 shadow-sm border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" />
              {analytics.isSingleDay ? t('receipts.hourlyActivityTitle') : t('receipts.dailyActivityTitle')}
            </CardTitle>
            <CardDescription>{t('receipts.activityDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            {analytics.activitySeries.length > 0 ? (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.activitySeries} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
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
                      formatter={(value: any) => [fmt(Number(value) || 0), t('reports.colRevenue')]}
                      contentStyle={{
                        backgroundColor: 'hsl(var(--popover))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '0.5rem',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="revenue" fill="#ea580c" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[260px] flex flex-col items-center justify-center text-muted-foreground">
                <ReceiptIcon className="h-10 w-10 opacity-30 mb-2" />
                <p className="text-sm">{t('receipts.noAnalyticsData')}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Payment Channel Donut */}
        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t('receipts.channelSplitTitle')}</CardTitle>
            <CardDescription>{t('receipts.channelSplitDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            {analytics.channelPie.length > 0 ? (
              <div className="space-y-4">
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={analytics.channelPie}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={48}
                        outerRadius={74}
                        paddingAngle={3}
                      >
                        {analytics.channelPie.map((entry) => (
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
                  {analytics.channelPie.map((seg) => {
                    const pct =
                      analytics.totalRevenue > 0
                        ? Math.round((seg.value / analytics.totalRevenue) * 100)
                        : 0;
                    return (
                      <div key={seg.name} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: seg.color }}
                          />
                          <span className="font-medium text-foreground">{seg.name}</span>
                          <span className="text-muted-foreground">({pct}%)</span>
                        </div>
                        <span className="font-semibold tabular-nums">{fmt(seg.value)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="h-[240px] flex flex-col items-center justify-center text-muted-foreground">
                <Wallet className="h-10 w-10 opacity-30 mb-2" />
                <p className="text-sm">{t('receipts.noAnalyticsData')}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Staff Performance & Exception Audit Row */}
      <div className="grid gap-6 grid-cols-1 lg:grid-cols-2">
        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              {t('receipts.cashierBreakdownTitle')}
            </CardTitle>
            <CardDescription>{t('receipts.cashierBreakdownDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            {analytics.staffRows.length > 0 ? (
              <div className="space-y-3.5">
                {analytics.staffRows.slice(0, 6).map((staff) => {
                  const pct = Math.max(8, Math.round((staff.revenue / maxStaffRevenue) * 100));
                  return (
                    <div key={staff.key} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="font-semibold text-foreground truncate">{staff.name}</span>
                          <span className="text-muted-foreground shrink-0">
                            · {staff.count} {t('receipts.salesShort')}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-bold tabular-nums">{fmt(staff.revenue)}</span>
                          {staff.key !== '__unattributed__' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 text-muted-foreground hover:text-primary"
                              title={t('receipts.filterByCashier')}
                              onClick={() => onSelectCashier(staff.key)}
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t('receipts.noAnalyticsData')}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-primary" />
              {t('receipts.auditSummaryTitle')}
            </CardTitle>
            <CardDescription>{t('receipts.auditSummaryDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onSelectSpecialFilter('discounted')}
              className="p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 text-start transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground font-medium">
                  {t('receipts.filterDiscounted')}
                </span>
                <Tag className="h-3.5 w-3.5 text-orange-500" />
              </div>
              <p className="text-xl font-bold mt-1.5 tabular-nums">{analytics.discountedCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {fmt(analytics.totalDiscounts)} {t('receipts.totalGiven')}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onSelectSpecialFilter('flagged')}
              className="p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 text-start transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground font-medium">
                  {t('receipts.priceOverrides')}
                </span>
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              </div>
              <p className="text-xl font-bold mt-1.5 tabular-nums">{analytics.overrideCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {t('receipts.overrideHint')}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onSelectSpecialFilter('flagged')}
              className="p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 text-start transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground font-medium">
                  {t('receipts.backdatedFlagged')}
                </span>
                <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
              </div>
              <p className="text-xl font-bold mt-1.5 tabular-nums">{analytics.backdatedCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {t('receipts.backdatedHint')}
              </p>
            </button>

            <div className="p-3.5 rounded-xl border border-border/60 bg-muted/20 text-start">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground font-medium">
                  {t('receipts.splitPaymentsLabel')}
                </span>
                <CreditCard className="h-3.5 w-3.5 text-sky-500" />
              </div>
              <p className="text-xl font-bold mt-1.5 tabular-nums">{analytics.channels.splitCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {analytics.offlineCount > 0
                  ? t('receipts.offlineRecorded', { count: analytics.offlineCount })
                  : t('receipts.splitHint')}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Visual badge helper for payment methods in the Receipts table. */
export function PaymentMethodBadge({ receipt }: { receipt: Receipt }) {
  const label = formatPaymentMethodLabel(receipt);
  const method = receipt.paymentMethod;

  const style =
    method === 'Cash'
      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
      : method === 'Bank Transfer'
        ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20'
        : method === 'Card'
          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20'
          : method === 'Split'
            ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20'
            : 'bg-muted text-muted-foreground border-border';

  const Icon =
    method === 'Cash'
      ? Banknote
      : method === 'Bank Transfer'
        ? Landmark
        : CreditCard;

  return (
    <Badge
      variant="outline"
      className={cn('text-[11px] font-medium gap-1 px-2 py-0.5 whitespace-nowrap', style)}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </Badge>
  );
}
