'use client';

import * as React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Boxes, Store, Layers, Users, ShieldAlert } from 'lucide-react';
import type { Product, Receipt, UserProfile } from '@/types';
import {
  aggregateWholesaleInsights,
  type ReceiptTierFilter,
} from '@/lib/reports-aggregates';
import { cn } from '@/lib/utils';
import { useI18n } from '@/context/i18n-context';

interface WholesaleAnalyticsCardProps {
  receipts: Receipt[];
  products: Product[];
  users: UserProfile[];
  currencySymbol: string;
  activeTier?: ReceiptTierFilter;
  onSelectTier?: (tier: ReceiptTierFilter) => void;
}

export default function WholesaleAnalyticsCard({
  receipts,
  products,
  users,
  currencySymbol,
  activeTier = 'all',
  onSelectTier,
}: WholesaleAnalyticsCardProps) {
  const { t } = useI18n();

  const insights = React.useMemo(
    () => aggregateWholesaleInsights(receipts, products, users, new Date()),
    [receipts, products, users],
  );

  const fmtMoney = (n: number) =>
    `${currencySymbol}${Math.round(n).toLocaleString()}`;

  const fmtPct = (n: number) => `${n.toFixed(1)}%`;

  if (insights.wholesale.sales === 0) {
    return (
      <Card className="border-orange-200/70 dark:border-orange-500/25 bg-orange-50/30 dark:bg-orange-950/15 shadow-none">
        <CardContent className="py-4 px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-orange-100 dark:bg-orange-950/60 text-primary flex items-center justify-center shrink-0">
              <Boxes className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                {t('reports.wholesaleTitle')}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('reports.wholesaleEmptyHint')}
              </p>
            </div>
          </div>
          {insights.packaging.bulk.baseUnits > 0 && (
            <Badge
              variant="outline"
              className="border-orange-200 dark:border-orange-500/30 bg-background text-foreground text-xs w-fit"
            >
              {t('reports.packsMovedBadge', {
                pct: (insights.packaging.bulk.baseUnitsShare * 100).toFixed(0),
              })}
            </Badge>
          )}
        </CardContent>
      </Card>
    );
  }

  const retailSharePct = Math.round(insights.retail.revenueShare * 100);
  const wholesaleSharePct = 100 - retailSharePct;
  const looseUnitsPct = Math.round(insights.packaging.loose.baseUnitsShare * 100);
  const bulkUnitsPct = Math.round(insights.packaging.bulk.baseUnitsShare * 100);
  const hasPackActivity =
    insights.packaging.loose.baseUnits > 0 || insights.packaging.bulk.baseUnits > 0;

  return (
    <Card className="border-border/60 shadow-none">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Boxes className="h-4 w-4 text-primary" />
              <span>{t('reports.wholesaleTitle')}</span>
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {t('reports.wholesaleSubtitle')}
            </CardDescription>
          </div>
          {insights.wholesaleDiscountValue > 0 && (
            <Badge
              variant="outline"
              className="text-[11px] font-medium border-orange-200 dark:border-orange-500/30 bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300"
            >
              {t('reports.wholesaleTradeoffBadge', {
                amount: fmtMoney(insights.wholesaleDiscountValue),
              })}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Revenue Split Bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-800 dark:bg-slate-300" />
              {t('pos.retailMode')} · {retailSharePct}%
            </span>
            <span className="flex items-center gap-1.5 font-semibold text-primary">
              {t('pos.wholesaleMode')} · {wholesaleSharePct}%
              <span className="h-2.5 w-2.5 rounded-full bg-primary" />
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden flex">
            <div
              className="h-full bg-slate-800 dark:bg-slate-300 transition-all duration-300"
              style={{ width: `${retailSharePct}%` }}
            />
            <div
              className="h-full bg-primary transition-all duration-300"
              style={{ width: `${wholesaleSharePct}%` }}
            />
          </div>
        </div>

        {/* Side-by-side Profit Reality Check */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Retail Card */}
          <div
            onClick={() => onSelectTier?.(activeTier === 'retail' ? 'all' : 'retail')}
            className={cn(
              'rounded-xl border p-4 transition-all',
              onSelectTier && 'cursor-pointer hover:border-slate-400 dark:hover:border-slate-500',
              activeTier === 'retail'
                ? 'border-slate-900 dark:border-slate-200 bg-slate-50/70 dark:bg-slate-900/50 ring-1 ring-slate-900/20'
                : 'border-border/70 bg-card',
            )}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Store className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                {t('pos.retailMode')}
              </span>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {insights.retail.sales.toLocaleString()} {t('reports.ordersLabel')}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colRevenue')}</p>
                <p className="text-sm font-bold text-foreground tabular-nums">
                  {fmtMoney(insights.retail.revenue)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colProfit')}</p>
                <p className="text-sm font-bold text-foreground tabular-nums">
                  {insights.retail.profit !== null ? fmtMoney(insights.retail.profit) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colMargin')}</p>
                <p className="text-sm font-bold text-foreground tabular-nums">
                  {insights.retail.marginPct !== null ? fmtPct(insights.retail.marginPct) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colAvgOrder')}</p>
                <p className="text-sm font-semibold text-foreground tabular-nums">
                  {fmtMoney(insights.retail.avgOrderValue)}
                </p>
              </div>
            </div>
          </div>

          {/* Wholesale Card */}
          <div
            onClick={() => onSelectTier?.(activeTier === 'wholesale' ? 'all' : 'wholesale')}
            className={cn(
              'rounded-xl border p-4 transition-all',
              onSelectTier && 'cursor-pointer hover:border-primary',
              activeTier === 'wholesale'
                ? 'border-primary bg-orange-50/70 dark:bg-orange-950/35 ring-1 ring-primary/30'
                : 'border-orange-200/80 dark:border-orange-500/30 bg-orange-50/35 dark:bg-orange-950/20',
            )}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Boxes className="h-3.5 w-3.5" />
                {t('pos.wholesaleMode')}
              </span>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {insights.wholesale.sales.toLocaleString()} {t('reports.ordersLabel')} ·{' '}
                {Math.round(insights.wholesale.baseUnitsShare * 100)}% {t('reports.ofUnitsLabel')}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colRevenue')}</p>
                <p className="text-sm font-bold text-foreground tabular-nums">
                  {fmtMoney(insights.wholesale.revenue)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colProfit')}</p>
                <p className="text-sm font-bold text-primary tabular-nums">
                  {insights.wholesale.profit !== null ? fmtMoney(insights.wholesale.profit) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colMargin')}</p>
                <p className="text-sm font-bold text-foreground tabular-nums">
                  {insights.wholesale.marginPct !== null ? fmtPct(insights.wholesale.marginPct) : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">{t('reports.colAvgOrder')}</p>
                <p className="text-sm font-semibold text-foreground tabular-nums">
                  {fmtMoney(insights.wholesale.avgOrderValue)}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Practical Bottom 3-Column Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1">
          {/* 1. Loose vs Packs/Cartons */}
          {hasPackActivity && (
            <div className="rounded-lg border border-border/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-primary" />
                  {t('reports.looseVsPacksTitle')}
                </p>
              </div>
              <div className="space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{t('reports.looseUnitsLabel')}</span>
                    <span className="font-semibold tabular-nums">
                      {insights.packaging.loose.baseUnits.toLocaleString()} ({looseUnitsPct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-slate-700 dark:bg-slate-300"
                      style={{ width: `${looseUnitsPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {fmtMoney(insights.packaging.loose.revenue)}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{t('reports.packsCartonsLabel')}</span>
                    <span className="font-semibold text-primary tabular-nums">
                      {insights.packaging.bulk.baseUnits.toLocaleString()} ({bulkUnitsPct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-primary"
                      style={{ width: `${bulkUnitsPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {fmtMoney(insights.packaging.bulk.revenue)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* 2. Top Wholesale Buyers */}
          <div className="rounded-lg border border-border/60 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-primary" />
                {t('reports.topWholesaleBuyersTitle')}
              </p>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {insights.totalWholesaleBuyers}
              </span>
            </div>
            {insights.topBuyers.length > 0 ? (
              <div className="space-y-2">
                {insights.topBuyers.slice(0, 4).map((buyer) => (
                  <div
                    key={buyer.customerId}
                    className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/40 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{buyer.name}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {buyer.orders} {t('reports.ordersLabel')}
                        {buyer.daysSinceLastOrder !== null && (
                          <>
                            {' · '}
                            {buyer.daysSinceLastOrder === 0
                              ? t('reports.todayLabel')
                              : t('reports.daysAgoLabel', { days: buyer.daysSinceLastOrder })}
                          </>
                        )}
                      </p>
                    </div>
                    <span className="font-semibold text-foreground tabular-nums shrink-0">
                      {fmtMoney(buyer.revenue)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t('reports.noNamedWholesaleBuyers')}
              </p>
            )}
            {insights.walkInWholesaleSales > 0 && (
              <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/40">
                {t('reports.walkInWholesaleSummary', {
                  count: insights.walkInWholesaleSales,
                  amount: fmtMoney(insights.walkInWholesaleRevenue),
                })}
              </p>
            )}
          </div>

          {/* 3. Cashier Wholesale Watch */}
          <div className="rounded-lg border border-border/60 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-primary" />
                {t('reports.cashierWholesaleWatchTitle')}
              </p>
            </div>
            {insights.staffWholesale.length > 0 ? (
              <div className="space-y-2">
                {insights.staffWholesale.slice(0, 4).map((member) => (
                  <div
                    key={member.userId ?? member.name}
                    className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/40 last:border-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground truncate">
                          {member.name}
                        </span>
                        {member.flagged && (
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 text-[10px] font-semibold border-orange-300 bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-500/40"
                          >
                            {t('reports.reviewBadge')}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {member.wholesaleSales}/{member.totalSales} {t('reports.wholesaleSalesCountLabel')}
                        {member.unnamedCashWholesaleSales > 0 && (
                          <>
                            {' · '}
                            <span className={member.flagged ? 'text-primary font-medium' : ''}>
                              {t('reports.unnamedCashCount', { count: member.unnamedCashWholesaleSales })}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    <span className="font-semibold text-foreground tabular-nums shrink-0">
                      {Math.round(member.wholesaleSharePct)}%
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t('reports.noCashierWholesaleData')}
              </p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
