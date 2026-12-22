'use client';

import * as React from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Award,
  BarChart3,
  Building2,
  ChevronDown,
  ChevronUp,
  Crown,
  Download,
  Flame,
  Package,
  Receipt as ReceiptIcon,
  Search,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn, safeToDate } from '@/lib/utils';
import { effectivePlan } from '@/lib/plan';
import { resolveReceiptLineUnitCost } from '@/lib/uom';
import { isActiveRegisteredBusiness } from '@/lib/admin-metrics';

interface TopPerformersTabProps {
  businesses: any[];
  receipts: any[];
  invoices?: any[];
  expenses?: any[];
  products: any[];
  users: any[];
  branches?: any[];
}

type WindowRange = '7d' | '30d' | '90d' | 'all';
type SortMetric =
  | 'netProfit'
  | 'grossProfit'
  | 'revenue'
  | 'netMargin'
  | 'orders'
  | 'aov'
  | 'inventoryValue'
  | 'growthPct';

interface BusinessPerfRow {
  businessId: string;
  businessName: string;
  ownerEmail: string;
  ownerName: string;
  industry: string;
  location: string;
  currency: string;
  plan: string;
  isLifetime: boolean;
  staffCount: number;
  branchCount: number;
  skuCount: number;
  inventoryRetailValue: number;
  revenue: number;
  prevRevenue: number;
  growthPct: number | null;
  cogs: number;
  grossProfit: number;
  grossMargin: number;
  operatingExpenses: number;
  netProfit: number;
  netMargin: number;
  orders: number;
  unitsSold: number;
  aov: number;
  activeDays: number;
  avgDailyRevenue: number;
  unpaidCredit: number;
  lastSaleDate: Date | null;
  paymentMix: Record<string, number>;
  topProducts: { name: string; revenue: number; profit: number; qty: number }[];
}

function fmtNgn(val: number, compact = false): string {
  const safe = Number.isFinite(val) ? val : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  if (compact) {
    if (abs >= 1_000_000_000) return `${sign}₦${(abs / 1_000_000_000).toFixed(2)}B`;
    if (abs >= 1_000_000) return `${sign}₦${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${sign}₦${(abs / 1_000).toFixed(1)}k`;
  }
  return `${sign}₦${Math.round(abs).toLocaleString()}`;
}

function toValidDate(raw: any): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw === 'object' && typeof raw._seconds === 'number') {
    return new Date(raw._seconds * 1000);
  }
  const d = safeToDate(raw);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

function isOperatingExpense(exp: any): boolean {
  if (!exp) return false;
  if (exp.status === 'excluded' || exp.status === 'pending') return false;
  if (exp.category === 'supplier_payment') return false;
  if (exp.fundingSource === 'net_profit') return false;
  return true;
}

export function TopPerformersTab({
  businesses = [],
  receipts = [],
  invoices = [],
  expenses = [],
  products = [],
  users = [],
  branches = [],
}: TopPerformersTabProps) {
  const [windowRange, setWindowRange] = React.useState<WindowRange>('30d');
  const [sortBy, setSortBy] = React.useState<SortMetric>('netProfit');
  const [planFilter, setPlanFilter] = React.useState<string>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [activeOnly, setActiveOnly] = React.useState(true);
  const [expandedBizId, setExpandedBizId] = React.useState<string | null>(null);

  const computedRows = React.useMemo<BusinessPerfRow[]>(() => {
    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const windowDays =
      windowRange === '7d' ? 7 : windowRange === '30d' ? 30 : windowRange === '90d' ? 90 : null;
    const currentStartMs = windowDays ? nowMs - windowDays * dayMs : 0;
    const prevStartMs = windowDays ? nowMs - windowDays * 2 * dayMs : 0;

    // 1. Index real businesses
    const bizMap = new Map<string, any>();
    for (const b of businesses) {
      if (!b?.id || !isActiveRegisteredBusiness(b)) continue;
      bizMap.set(b.id, b);
    }

    // 2. Index users, staff count, owner email/name
    const ownerByBiz = new Map<string, { email: string; name: string }>();
    const staffCountByBiz = new Map<string, number>();
    for (const u of users) {
      if (!u?.businessId) continue;
      staffCountByBiz.set(u.businessId, (staffCountByBiz.get(u.businessId) || 0) + 1);
      const biz = bizMap.get(u.businessId);
      if (
        (biz?.ownerId && u.id === biz.ownerId) ||
        u.role === 'owner' ||
        (!ownerByBiz.has(u.businessId) && u.role === 'admin')
      ) {
        ownerByBiz.set(u.businessId, {
          email: u.email || '',
          name: u.name || '',
        });
      }
    }

    // 3. Index branches per business
    const branchCountByBiz = new Map<string, number>();
    for (const br of branches) {
      if (!br?.businessId) continue;
      branchCountByBiz.set(br.businessId, (branchCountByBiz.get(br.businessId) || 0) + 1);
    }

    // 4. Index products for cost lookup + SKU count + inventory retail value
    const productCostById = new Map<string, any>();
    const skuStatsByBiz = new Map<string, { count: number; retailValue: number }>();
    for (const p of products) {
      if (!p?.businessId || p.status === 'deleted') continue;
      productCostById.set(p.id, p);
      const biz = bizMap.get(p.businessId);
      const rate = biz?.settings?.currency === 'USD' ? biz?.settings?.usdToNgnRate || 1500 : 1;
      const cur = skuStatsByBiz.get(p.businessId) || { count: 0, retailValue: 0 };
      cur.count += 1;
      const stock = Math.max(0, Number(p.stock || 0));
      const price = Math.max(0, Number(p.price || 0)) * rate;
      cur.retailValue += stock * price;
      skuStatsByBiz.set(p.businessId, cur);
    }

    // 5. Merge deduplicated receipts + invoices
    const seenRecIds = new Set<string>();
    const allSales: any[] = [];
    for (const r of [...receipts, ...invoices]) {
      if (!r?.id || seenRecIds.has(r.id)) continue;
      seenRecIds.add(r.id);
      if (r.status === 'voided' || r.status === 'cancelled' || r.isDebtAdjustment === true) continue;
      if (!r.businessId || !bizMap.has(r.businessId)) continue;
      allSales.push(r);
    }

    // 6. Accumulate per-business sales metrics
    type SalesAcc = {
      revenue: number;
      prevRevenue: number;
      cogs: number;
      orders: number;
      unitsSold: number;
      unpaidCredit: number;
      activeDaySet: Set<string>;
      lastSaleDate: Date | null;
      paymentMix: Record<string, number>;
      productPerf: Map<string, { name: string; revenue: number; profit: number; qty: number }>;
    };
    const salesByBiz = new Map<string, SalesAcc>();
    const getAcc = (bizId: string): SalesAcc => {
      let a = salesByBiz.get(bizId);
      if (!a) {
        a = {
          revenue: 0,
          prevRevenue: 0,
          cogs: 0,
          orders: 0,
          unitsSold: 0,
          unpaidCredit: 0,
          activeDaySet: new Set(),
          lastSaleDate: null,
          paymentMix: {},
          productPerf: new Map(),
        };
        salesByBiz.set(bizId, a);
      }
      return a;
    };

    for (const r of allSales) {
      const biz = bizMap.get(r.businessId);
      const rate = biz?.settings?.currency === 'USD' ? biz?.settings?.usdToNgnRate || 1500 : 1;
      const dt = toValidDate(r.createdAt);
      const ms = dt ? dt.getTime() : 0;
      const rawTotal = Number(r.total || 0) * rate;
      if (!Number.isFinite(rawTotal)) continue;

      const acc = getAcc(r.businessId);
      if (dt && (!acc.lastSaleDate || dt > acc.lastSaleDate)) {
        acc.lastSaleDate = dt;
      }

      // Previous period comparison
      if (windowDays && ms >= prevStartMs && ms < currentStartMs) {
        acc.prevRevenue += rawTotal;
        continue;
      }
      if (windowDays && ms < currentStartMs) continue;

      acc.revenue += rawTotal;
      acc.orders += 1;
      if (dt) acc.activeDaySet.add(dt.toISOString().slice(0, 10));

      const balDue = Number(r.balanceDue || 0) * rate;
      if (balDue > 0.01) acc.unpaidCredit += balDue;

      const pm = String(r.paymentMethod || 'Cash');
      acc.paymentMix[pm] = (acc.paymentMix[pm] || 0) + rawTotal;

      // Item-level COGS & top products
      let receiptCogs = 0;
      const items = Array.isArray(r.items) ? r.items : [];
      for (const item of items) {
        const qty = Number(item.quantity || 0);
        if (qty <= 0) continue;
        acc.unitsSold += qty;

        const unitPrice = Number(item.price || 0) * rate;
        const lineRev = unitPrice * qty;
        const catalogProd = item.productId ? productCostById.get(item.productId) : undefined;
        const rawUnitCost = resolveReceiptLineUnitCost(item, catalogProd);
        const unitCost = (typeof rawUnitCost === 'number' && Number.isFinite(rawUnitCost) ? rawUnitCost : 0) * rate;
        const lineCost = unitCost * qty;
        receiptCogs += lineCost;

        const prodKey = item.productId || item.name || 'Unknown';
        const curProd = acc.productPerf.get(prodKey) || {
          name: item.name || catalogProd?.name || 'Item',
          revenue: 0,
          profit: 0,
          qty: 0,
        };
        curProd.revenue += lineRev;
        curProd.profit += lineRev - lineCost;
        curProd.qty += qty;
        acc.productPerf.set(prodKey, curProd);
      }

      // If legacy receipt stored explicit `profit` and items had 0 costPrice, honor profit cleanly
      if (receiptCogs === 0 && typeof r.profit === 'number' && Number.isFinite(r.profit)) {
        const impliedCogs = Math.max(0, rawTotal - r.profit * rate);
        receiptCogs = impliedCogs;
      }
      acc.cogs += receiptCogs;
    }

    // 7. Accumulate operating expenses per business within window
    const opExpByBiz = new Map<string, number>();
    for (const exp of expenses) {
      if (!isOperatingExpense(exp) || !exp.businessId || !bizMap.has(exp.businessId)) continue;
      const dt = toValidDate(exp.date || exp.createdAt);
      const ms = dt ? dt.getTime() : 0;
      if (windowDays && ms < currentStartMs) continue;
      const biz = bizMap.get(exp.businessId);
      const rate = biz?.settings?.currency === 'USD' ? biz?.settings?.usdToNgnRate || 1500 : 1;
      const amt = Number(exp.amount || exp.total || 0) * rate;
      if (!Number.isFinite(amt) || amt <= 0) continue;
      opExpByBiz.set(exp.businessId, (opExpByBiz.get(exp.businessId) || 0) + amt);
    }

    // 8. Assemble final BusinessPerfRow array
    const rows: BusinessPerfRow[] = [];
    for (const [bizId, biz] of bizMap.entries()) {
      const acc = salesByBiz.get(bizId);
      const revenue = acc?.revenue || 0;
      const prevRevenue = acc?.prevRevenue || 0;
      const cogs = acc?.cogs || 0;
      const grossProfit = revenue - cogs;
      const grossMargin = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
      const operatingExpenses = opExpByBiz.get(bizId) || 0;
      const netProfit = grossProfit - operatingExpenses;
      const netMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0;
      const orders = acc?.orders || 0;
      const aov = orders > 0 ? revenue / orders : 0;
      const activeDays = acc?.activeDaySet.size || 0;
      const avgDailyRevenue = activeDays > 0 ? revenue / activeDays : 0;
      const growthPct =
        windowDays && prevRevenue > 0
          ? ((revenue - prevRevenue) / prevRevenue) * 100
          : windowDays && revenue > 0 && prevRevenue === 0
            ? 100
            : null;

      const owner = ownerByBiz.get(bizId);
      const skuStats = skuStatsByBiz.get(bizId) || { count: 0, retailValue: 0 };
      const topProducts = acc
        ? Array.from(acc.productPerf.values())
            .sort((a, b) => b.profit - a.profit)
            .slice(0, 5)
        : [];

      const plan = effectivePlan(biz);

      rows.push({
        businessId: bizId,
        businessName: (biz.name || 'Unnamed Store').replace(/\s+Business$/i, '').trim(),
        ownerEmail: owner?.email || biz.settings?.email || '—',
        ownerName: owner?.name || '',
        industry: biz.settings?.industry || 'Retail',
        location: [biz.settings?.state, biz.settings?.country].filter(Boolean).join(', ') || '—',
        currency: biz.settings?.currency || 'NGN',
        plan,
        isLifetime: biz.accessLevel === 'lifetime',
        staffCount: staffCountByBiz.get(bizId) || 1,
        branchCount: Math.max(1, branchCountByBiz.get(bizId) || 1),
        skuCount: skuStats.count,
        inventoryRetailValue: skuStats.retailValue,
        revenue,
        prevRevenue,
        growthPct,
        cogs,
        grossProfit,
        grossMargin,
        operatingExpenses,
        netProfit,
        netMargin,
        orders,
        unitsSold: acc?.unitsSold || 0,
        aov,
        activeDays,
        avgDailyRevenue,
        unpaidCredit: acc?.unpaidCredit || 0,
        lastSaleDate: acc?.lastSaleDate || null,
        paymentMix: acc?.paymentMix || {},
        topProducts,
      });
    }

    return rows;
  }, [businesses, receipts, invoices, expenses, products, users, branches, windowRange]);

  const filteredAndSorted = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedRows
      .filter((r) => {
        if (activeOnly && r.orders === 0 && r.revenue <= 0) return false;
        if (planFilter !== 'all') {
          if (planFilter === 'lifetime') {
            if (!r.isLifetime) return false;
          } else if (r.plan !== planFilter) {
            return false;
          }
        }
        if (!q) return true;
        return (
          r.businessName.toLowerCase().includes(q) ||
          r.ownerEmail.toLowerCase().includes(q) ||
          r.industry.toLowerCase().includes(q) ||
          r.location.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const val = (row: BusinessPerfRow): number => {
          if (sortBy === 'growthPct') return row.growthPct ?? -999999;
          if (sortBy === 'inventoryValue') return row.inventoryRetailValue;
          return row[sortBy];
        };
        return val(b) - val(a);
      });
  }, [computedRows, activeOnly, planFilter, searchQuery, sortBy]);

  // Platform totals for selected window
  const totals = React.useMemo(() => {
    const revenue = filteredAndSorted.reduce((s, r) => s + r.revenue, 0);
    const grossProfit = filteredAndSorted.reduce((s, r) => s + r.grossProfit, 0);
    const operatingExpenses = filteredAndSorted.reduce((s, r) => s + r.operatingExpenses, 0);
    const netProfit = filteredAndSorted.reduce((s, r) => s + r.netProfit, 0);
    const orders = filteredAndSorted.reduce((s, r) => s + r.orders, 0);
    const activeStores = filteredAndSorted.filter((r) => r.orders > 0).length;
    return {
      revenue,
      grossProfit,
      grossMargin: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
      operatingExpenses,
      netProfit,
      netMargin: revenue > 0 ? (netProfit / revenue) * 100 : 0,
      orders,
      activeStores,
    };
  }, [filteredAndSorted]);

  const top3 = filteredAndSorted.slice(0, 3);
  const top10ChartData = React.useMemo(
    () =>
      filteredAndSorted.slice(0, 10).map((r) => ({
        name: r.businessName.length > 16 ? `${r.businessName.slice(0, 15)}…` : r.businessName,
        fullName: r.businessName,
        Revenue: Math.round(r.revenue),
        'Gross Profit': Math.round(r.grossProfit),
        'Net Profit': Math.round(r.netProfit),
      })),
    [filteredAndSorted],
  );

  const handleExportCsv = () => {
    const headers = [
      'Rank',
      'Business Name',
      'Owner Email',
      'Plan',
      'Industry',
      'Location',
      'Revenue (NGN)',
      'COGS (NGN)',
      'Gross Profit (NGN)',
      'Gross Margin %',
      'Operating Expenses (NGN)',
      'Net Profit (NGN)',
      'Net Margin %',
      'Orders',
      'Avg Order Value',
      'Active Days',
      'SKUs',
      'Inventory Retail Value',
      'Growth %',
    ];
    const escape = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      headers.map(escape).join(','),
      ...filteredAndSorted.map((r, i) =>
        [
          i + 1,
          r.businessName,
          r.ownerEmail,
          r.isLifetime ? 'lifetime' : r.plan,
          r.industry,
          r.location,
          Math.round(r.revenue),
          Math.round(r.cogs),
          Math.round(r.grossProfit),
          r.grossMargin.toFixed(1),
          Math.round(r.operatingExpenses),
          Math.round(r.netProfit),
          r.netMargin.toFixed(1),
          r.orders,
          Math.round(r.aov),
          r.activeDays,
          r.skuCount,
          Math.round(r.inventoryRetailValue),
          r.growthPct !== null ? r.growthPct.toFixed(1) : '',
        ]
          .map(escape)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zeneva-top-performers-${windowRange}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header + Controls */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Crown className="h-5 w-5 text-[#F47125]" />
                Top Performing Businesses &amp; Profit Intelligence
              </CardTitle>
              <CardDescription className="mt-1">
                Super-Admin ranking across all active Zeneva stores by Net Profit, Gross Profit, Revenue (GMV), Margins, Order Velocity, and Inventory Value (normalized to ₦).
              </CardDescription>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5">
                {(
                  [
                    { id: '7d', label: '7D' },
                    { id: '30d', label: '30D' },
                    { id: '90d', label: '90D' },
                    { id: 'all', label: 'All Time' },
                  ] as const
                ).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setWindowRange(w.id)}
                    className={cn(
                      'px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer',
                      windowRange === w.id
                        ? 'bg-[#F47125] text-white shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {w.label}
                  </button>
                ))}
              </div>

              <Button type="button" variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5 text-xs">
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-0 space-y-5">
          {/* Platform Financial Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-xl border bg-muted/20 p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">Total Platform GMV</p>
              <p className="font-bricolage text-xl font-bold mt-1 tabular-nums">
                {fmtNgn(totals.revenue, true)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {totals.orders.toLocaleString()} orders · {totals.activeStores} stores
              </p>
            </div>

            <div className="rounded-xl border bg-muted/20 p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">Total Gross Profit</p>
              <p className="font-bricolage text-xl font-bold mt-1 tabular-nums text-emerald-600 dark:text-emerald-400">
                {fmtNgn(totals.grossProfit, true)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {totals.grossMargin.toFixed(1)}% blended gross margin
              </p>
            </div>

            <div className="rounded-xl border bg-muted/20 p-3.5">
              <p className="text-[11px] font-medium text-muted-foreground">Operating Expenses</p>
              <p className="font-bricolage text-xl font-bold mt-1 tabular-nums text-amber-600 dark:text-amber-400">
                {fmtNgn(totals.operatingExpenses, true)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Excl. supplier restocks
              </p>
            </div>

            <div className="rounded-xl border bg-orange-50/60 dark:bg-orange-950/20 border-orange-200/80 dark:border-orange-500/30 p-3.5">
              <p className="text-[11px] font-semibold text-[#F47125]">Total Net Profit</p>
              <p
                className={cn(
                  'font-bricolage text-xl font-bold mt-1 tabular-nums',
                  totals.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400',
                )}
              >
                {fmtNgn(totals.netProfit, true)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {totals.netMargin.toFixed(1)}% net margin
              </p>
            </div>

            <div className="rounded-xl border bg-muted/20 p-3.5 col-span-2 lg:col-span-1">
              <p className="text-[11px] font-medium text-muted-foreground">Top Ranked Leader</p>
              <p className="font-bricolage text-base font-bold mt-1 truncate">
                {top3[0]?.businessName || '—'}
              </p>
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5 tabular-nums">
                {top3[0] ? `${fmtNgn(top3[0].netProfit, true)} net profit` : 'No sales in range'}
              </p>
            </div>
          </div>

          {/* Search, Sort & Plan Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
              <div className="relative flex-1 max-w-xs">
                <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search store, owner email, industry..."
                  className="h-9 pl-8 text-xs"
                />
              </div>

              <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortMetric)}>
                <SelectTrigger className="h-9 w-[175px] text-xs">
                  <SelectValue placeholder="Rank by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="netProfit">Rank by Net Profit</SelectItem>
                  <SelectItem value="grossProfit">Rank by Gross Profit</SelectItem>
                  <SelectItem value="revenue">Rank by Revenue (GMV)</SelectItem>
                  <SelectItem value="netMargin">Rank by Net Margin %</SelectItem>
                  <SelectItem value="orders">Rank by Order Volume</SelectItem>
                  <SelectItem value="aov">Rank by Avg Order Value</SelectItem>
                  <SelectItem value="inventoryValue">Rank by Inventory Value</SelectItem>
                  <SelectItem value="growthPct">Rank by Growth %</SelectItem>
                </SelectContent>
              </Select>

              <Select value={planFilter} onValueChange={setPlanFilter}>
                <SelectTrigger className="h-9 w-[140px] text-xs">
                  <SelectValue placeholder="All Plans" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Plans</SelectItem>
                  <SelectItem value="starter">Starter / Trial</SelectItem>
                  <SelectItem value="pro">Pro</SelectItem>
                  <SelectItem value="growth">Growth</SelectItem>
                  <SelectItem value="business">Business</SelectItem>
                  <SelectItem value="lifetime">Lifetime</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Switch
                id="perf-active-only"
                checked={activeOnly}
                onCheckedChange={setActiveOnly}
                className="scale-90"
              />
              <Label htmlFor="perf-active-only" className="text-xs cursor-pointer">
                Selling stores only
              </Label>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Top 3 Podium Cards */}
      {top3.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {top3.map((biz, idx) => {
            const rankColors = [
              'border-amber-400/80 bg-amber-50/40 dark:bg-amber-950/15',
              'border-slate-300 dark:border-slate-600 bg-slate-50/40 dark:bg-slate-900/30',
              'border-orange-300/80 bg-orange-50/30 dark:bg-orange-950/15',
            ][idx];
            const medalBadge = ['#1 Top Performer', '#2 Runner-Up', '#3 Third Place'][idx];

            return (
              <Card key={biz.businessId} className={cn('border-2 relative overflow-hidden', rankColors)}>
                <CardContent className="p-5 space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Badge
                        variant="outline"
                        className="text-[10px] font-bold mb-1.5 bg-background/90"
                      >
                        <Award className="h-3 w-3 mr-1 text-[#F47125]" />
                        {medalBadge}
                      </Badge>
                      <h3 className="font-bricolage font-bold text-lg truncate">
                        {biz.businessName}
                      </h3>
                      <p className="text-xs text-muted-foreground truncate">
                        {biz.ownerEmail} · {biz.industry}
                      </p>
                    </div>
                    <Badge variant="secondary" className="uppercase text-[10px] shrink-0">
                      {biz.isLifetime ? 'Lifetime' : biz.plan}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-lg border bg-background/85 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                        Net Profit
                      </p>
                      <p
                        className={cn(
                          'font-bricolage font-bold text-base tabular-nums mt-0.5',
                          biz.netProfit >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600',
                        )}
                      >
                        {fmtNgn(biz.netProfit, true)}
                      </p>
                      <p className="text-[10px] text-muted-foreground tabular-nums">
                        {biz.netMargin.toFixed(1)}% margin
                      </p>
                    </div>
                    <div className="rounded-lg border bg-background/85 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                        Revenue (GMV)
                      </p>
                      <p className="font-bricolage font-bold text-base tabular-nums mt-0.5">
                        {fmtNgn(biz.revenue, true)}
                      </p>
                      <p className="text-[10px] text-muted-foreground tabular-nums">
                        {biz.orders.toLocaleString()} orders
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t text-muted-foreground">
                    <span>Gross: {fmtNgn(biz.grossProfit, true)}</span>
                    {biz.growthPct !== null ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-0.5 font-semibold tabular-nums',
                          biz.growthPct >= 0 ? 'text-emerald-600' : 'text-rose-600',
                        )}
                      >
                        {biz.growthPct >= 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {Math.abs(biz.growthPct).toFixed(0)}% vs prior
                      </span>
                    ) : (
                      <span>{biz.activeDays} active days</span>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Top 10 Revenue vs Profit Comparison Chart */}
      {top10ChartData.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#F47125]" />
              Top 10 Businesses — Revenue vs Gross Profit vs Net Profit
            </CardTitle>
            <CardDescription className="text-xs">
              Compare sales scale against real retained profit across your highest-performing merchants.
            </CardDescription>
          </CardHeader>
          <CardContent className="h-[320px] pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={top10ChartData} margin={{ top: 10, right: 16, left: 8, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11 }}
                  angle={-15}
                  textAnchor="end"
                  height={50}
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => fmtNgn(Number(v), true)}
                  width={76}
                />
                <RechartsTooltip
                  formatter={(value: any) => fmtNgn(Number(value))}
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                  contentStyle={{
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="Revenue" fill="#334155" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Gross Profit" fill="#F47125" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Net Profit" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Complete Ranked Business Performance Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <CardTitle className="text-base">
                Full Business Leaderboard ({filteredAndSorted.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Click any business row to inspect its payment mix, top profit-driving products, staff, and stock value.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead className="w-12 text-center">#</TableHead>
                  <TableHead>Business</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Revenue (GMV)</TableHead>
                  <TableHead className="text-right">Gross Profit</TableHead>
                  <TableHead className="text-right">Op. Expenses</TableHead>
                  <TableHead className="text-right">Net Profit</TableHead>
                  <TableHead className="text-right">Orders / AOV</TableHead>
                  <TableHead className="text-right">Growth</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredAndSorted.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-12 text-muted-foreground text-sm">
                      No businesses match the current filter criteria.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredAndSorted.map((row, idx) => {
                    const isExpanded = expandedBizId === row.businessId;
                    return (
                      <React.Fragment key={row.businessId}>
                        <TableRow
                          onClick={() =>
                            setExpandedBizId(isExpanded ? null : row.businessId)
                          }
                          className="cursor-pointer hover:bg-muted/40 transition-colors"
                        >
                          <TableCell className="text-center font-mono text-xs font-bold text-muted-foreground">
                            {idx + 1}
                          </TableCell>
                          <TableCell>
                            <div className="min-w-[180px]">
                              <p className="font-semibold text-sm leading-tight">
                                {row.businessName}
                              </p>
                              <p className="text-[11px] text-muted-foreground truncate max-w-[240px]">
                                {row.ownerEmail} · {row.industry}
                              </p>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="uppercase text-[10px] font-semibold">
                              {row.isLifetime ? 'Lifetime' : row.plan}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                            {fmtNgn(row.revenue)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {fmtNgn(row.grossProfit)}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              {row.grossMargin.toFixed(1)}%
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                            {fmtNgn(row.operatingExpenses)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            <span
                              className={cn(
                                'font-bold',
                                row.netProfit >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400',
                              )}
                            >
                              {fmtNgn(row.netProfit)}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              {row.netMargin.toFixed(1)}% net
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            <span className="font-semibold">{row.orders.toLocaleString()}</span>
                            <span className="block text-[10px] text-muted-foreground">
                              AOV {fmtNgn(row.aov, true)}
                            </span>
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">
                            {row.growthPct !== null ? (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-0.5 font-semibold',
                                  row.growthPct >= 0 ? 'text-emerald-600' : 'text-rose-600',
                                )}
                              >
                                {row.growthPct >= 0 ? (
                                  <TrendingUp className="h-3 w-3" />
                                ) : (
                                  <TrendingDown className="h-3 w-3" />
                                )}
                                {row.growthPct >= 0 ? '+' : ''}
                                {row.growthPct.toFixed(0)}%
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4 text-muted-foreground" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-muted-foreground" />
                            )}
                          </TableCell>
                        </TableRow>

                        {isExpanded && (
                          <TableRow className="bg-muted/20 hover:bg-muted/20">
                            <TableCell colSpan={10} className="p-4">
                              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                                {/* Store Health & Operations */}
                                <div className="rounded-xl border bg-background p-3.5 space-y-2 text-xs">
                                  <p className="font-bold text-foreground flex items-center gap-1.5">
                                    <Building2 className="h-3.5 w-3.5 text-[#F47125]" />
                                    Store Profile &amp; Scale
                                  </p>
                                  <div className="grid grid-cols-2 gap-2 pt-1">
                                    <div>
                                      <span className="text-muted-foreground block text-[10px]">Active Selling Days</span>
                                      <span className="font-semibold">{row.activeDays} days</span>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground block text-[10px]">Avg Daily Sales</span>
                                      <span className="font-semibold">{fmtNgn(row.avgDailyRevenue)}</span>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground block text-[10px]">Catalog SKUs</span>
                                      <span className="font-semibold">{row.skuCount.toLocaleString()}</span>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground block text-[10px]">Inventory Retail Value</span>
                                      <span className="font-semibold">{fmtNgn(row.inventoryRetailValue, true)}</span>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground block text-[10px]">Team &amp; Branches</span>
                                      <span className="font-semibold">
                                        {row.staffCount} staff · {row.branchCount} branch(es)
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground block text-[10px]">Unpaid Credit</span>
                                      <span className="font-semibold text-amber-600">
                                        {fmtNgn(row.unpaidCredit)}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* Payment Method Mix */}
                                <div className="rounded-xl border bg-background p-3.5 space-y-2 text-xs">
                                  <p className="font-bold text-foreground flex items-center gap-1.5">
                                    <Wallet className="h-3.5 w-3.5 text-[#F47125]" />
                                    Payment Method Mix
                                  </p>
                                  {Object.keys(row.paymentMix).length === 0 ? (
                                    <p className="text-muted-foreground text-[11px]">No payment data in window.</p>
                                  ) : (
                                    <div className="space-y-1.5 pt-1">
                                      {Object.entries(row.paymentMix)
                                        .sort((a, b) => b[1] - a[1])
                                        .map(([method, amt]) => {
                                          const pct = row.revenue > 0 ? (amt / row.revenue) * 100 : 0;
                                          return (
                                            <div key={method} className="space-y-0.5">
                                              <div className="flex items-center justify-between text-[11px]">
                                                <span className="font-medium">{method}</span>
                                                <span className="font-mono tabular-nums">
                                                  {fmtNgn(amt, true)} ({pct.toFixed(0)}%)
                                                </span>
                                              </div>
                                              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                                <div
                                                  className="h-full bg-[#F47125]"
                                                  style={{ width: `${Math.min(100, pct)}%` }}
                                                />
                                              </div>
                                            </div>
                                          );
                                        })}
                                    </div>
                                  )}
                                </div>

                                {/* Top 5 Profit-Driving Products */}
                                <div className="rounded-xl border bg-background p-3.5 space-y-2 text-xs">
                                  <p className="font-bold text-foreground flex items-center gap-1.5">
                                    <Flame className="h-3.5 w-3.5 text-[#F47125]" />
                                    Top 5 Profit-Driving Products
                                  </p>
                                  {row.topProducts.length === 0 ? (
                                    <p className="text-muted-foreground text-[11px]">No itemized sales in window.</p>
                                  ) : (
                                    <div className="space-y-1.5 pt-1">
                                      {row.topProducts.map((tp, tIdx) => (
                                        <div
                                          key={`${tp.name}-${tIdx}`}
                                          className="flex items-center justify-between gap-2 text-[11px] border-b last:border-b-0 pb-1 last:pb-0"
                                        >
                                          <span className="truncate font-medium">
                                            {tIdx + 1}. {tp.name}{' '}
                                            <span className="text-muted-foreground">×{tp.qty}</span>
                                          </span>
                                          <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                                            {fmtNgn(tp.profit, true)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
