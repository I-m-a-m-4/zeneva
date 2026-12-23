'use client';

import * as React from 'react';
import { usePOS } from '@/context/pos-context';
import { useBranch } from '@/context/branch-context';
import type { Receipt, Customer, Expense, Product } from '@/types';
import PageTitle from '@/components/shared/page-title';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DollarSign, FileText, Package, ShoppingCart, Users, Download, Loader2, BarChart, Bot, Layers, TrendingUp, Coins, Sparkles, AlertCircle, ArrowUp, ArrowDown, Minus, Wallet } from 'lucide-react';
import SalesOverTimeChart from '@/components/reports/sales-over-time-chart';
import TopItemsPanel from '@/components/reports/top-items-panel';
import { DateRangePicker } from '@/components/reports/date-range-picker';
import { DateRange } from 'react-day-picker';
import { subDays, isSameDay, format, startOfDay, endOfDay } from 'date-fns';
import TopCustomersList from '@/components/reports/top-customers-list';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

// Shared Components
import { safeToDate, cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import html2canvas from 'html2canvas';
import Link from 'next/link';
import ProfitLossChart from '@/components/reports/profit-loss-chart';
import OverviewChart from '@/components/dashboard/overview-chart';
import CustomerAnalytics from '@/components/reports/customer-analytics';
import DailySalesItemsTable from '@/components/reports/daily-sales-items-table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Printer, Image as ImageIcon, BarChart2, CheckCircle } from 'lucide-react';

import FeatureGate from '@/components/shared/feature-gate';
import AbcAnalysis from '@/components/reports/abc-analysis';
import PaymentMethodDistribution from '@/components/reports/payment-method-analysis';
import DeadStockAnalysis from '@/components/reports/dead-stock-analysis';
import HourlySalesHeatmap from '@/components/reports/hourly-sales-heatmap';
import BasketAnalysis from '@/components/reports/basket-analysis';
import ProfitLossStatement from '@/components/reports/profit-loss-statement';
import RevenueForecastCard from '@/components/reports/revenue-forecast-card';
import DailyCustomerRetentionChart from '@/components/reports/daily-customer-retention-chart';
import BusinessRatingPanel from '@/components/reports/business-rating-panel';
import StaffPerformance from '@/components/reports/staff-performance';
import CategoryPerformance from '@/components/reports/category-performance';
import MarginLeaksPanel from '@/components/reports/margin-leaks';
import WholesaleAnalyticsCard from '@/components/reports/wholesale-analytics-card';
import {
    aggregateCategories,
    aggregateItems,
    aggregateStaff,
    filterReceiptsByTier,
    isWholesaleReceipt,
    periodDelta,
    previousWindow,
    summarisePeriod,
    type KpiDelta,
    type ReceiptTierFilter,
} from '@/lib/reports-aggregates';
import { resolveBaseUnitsSold, resolveReceiptLineUnitCost } from '@/lib/uom';
import { downloadCsv } from '@/lib/csv';
import { logExportEvent } from '@/lib/export-telemetry';
import { hasUserPermission, isBusinessAdminOrOwner } from '@/lib/permissions';
import { featurePlan } from '@/lib/plan';
import { trackFeature } from '@/lib/product-telemetry';
import { useI18n } from '@/context/i18n-context';
import { collection, query, where, orderBy, limit, getDocs, Timestamp, startAfter } from 'firebase/firestore';

/**
 * A KPI figure with, where we have one, its comparison against the equivalent
 * previous period.
 *
 * The chip is the whole point of the comparison: a bare number tells an owner what
 * happened but not whether it is good. Note what it refuses to draw — a percentage
 * against a zero baseline (undefined, so it reads "new" instead), and any figure at
 * all when there is no previous period to compare with (`unknown` renders nothing
 * rather than a misleading 0%).
 */
function DeltaChip({ delta }: { delta: KpiDelta | null | undefined }) {
    const { t } = useI18n();
    if (!delta || delta.direction === 'unknown') return null;

    if (delta.direction === 'new') {
        return (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                <Sparkles className="h-3 w-3" />
                {t('reports.deltaNewThisPeriod')}
            </span>
        );
    }
    if (delta.direction === 'flat') {
        return (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                <Minus className="h-3 w-3" />
                {t('reports.deltaFlat')}
            </span>
        );
    }
    const up = delta.direction === 'up';
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1 text-[10px] font-medium tabular-nums',
                up ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive',
            )}
        >
            {up ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
            {t('reports.deltaVsPrevious', { pct: Math.abs(delta.deltaPct ?? 0).toFixed(1) })}
        </span>
    );
}

function ReportStatCard({ title, value, icon: Icon, description, delta, onClick }: { title: string, value: string | number, icon: React.ElementType, description?: string, delta?: KpiDelta | null, onClick?: () => void }) {
    const cardContent = (
        <Card className={cn(onClick && "cursor-pointer hover:ring-2 hover:ring-primary/20 hover:ring-offset-2 transition-all")}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{title}</CardTitle>
                <Icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
                <div className="text-2xl font-bold">{value}</div>
                <DeltaChip delta={delta} />
                {description && <p className="text-[10px] text-muted-foreground mt-1">{description}</p>}
            </CardContent>
        </Card>
    );

    if (onClick) {
        return (
            <div 
                className="rounded-xl outline-none h-full"
                onClick={onClick}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onClick();
                    }
                }}
            >
                {cardContent}
            </div>
        );
    }
    
    return cardContent;
}

/*
 * Removed here: `PlaceholderChart`, `ReportsPlaceholder` and `COMPUTE_STEPS`.
 *
 * All three were dead. `ReportsPlaceholder` was declared and never rendered;
 * `PlaceholderChart` was only ever used by it; `COMPUTE_STEPS` fed the
 * `AutoComputingBanner` removed below. They were left behind when the fake
 * 400-competitor leaderboard came out (see the header doc on
 * `business-rating-panel.tsx`).
 */

/*
 * Removed here: `AutoComputingBanner`, 153 lines of it.
 *
 * It faked a 3.2-second progress bar through eight invented steps
 * ("Benchmarking against global peers…"), then counted a score up and threw
 * twelve random sparkles at the screen. It was declared and **never rendered** —
 * another leftover from the removed leaderboard. The real score arrives on the
 * Business Rating tab, computed rather than performed.
 */



export const isPurchaseExpense = (e: Expense) => {
    if (!e) return false;
    const cat = String(e.category || '').toLowerCase().trim();
    const type = String((e as any).type || '').toLowerCase().trim();
    const expType = String((e as any).expenseType || '').toLowerCase().trim();
    return (
        cat === 'supplier_payment' || 
        cat === 'procurement' || 
        cat === 'inventory_procurement' ||
        cat === 'purchase' ||
        cat === 'purchases' ||
        type === 'purchase' ||
        expType === 'purchase'
    );
};

function DataInsightModalContent({
    insightModal,
    reportBatchReceipts,
    customers,
    products,
    finalReportData,
    comparison,
    currencySymbol,
    expenses = []
}: {
    insightModal: any,
    reportBatchReceipts: Receipt[],
    customers: Customer[],
    products: Product[],
    finalReportData: any,
    comparison: any,
    currencySymbol: string,
    expenses?: Expense[]
}) {
    const [page, setPage] = React.useState(0);
    const [costBreakdownTab, setCostBreakdownTab] = React.useState<'cogs' | 'purchases'>('cogs');
    const rowsPerPage = 6;
    
    React.useEffect(() => {
        setPage(0);
        if (insightModal?.id === 'net-cost') {
            const hasPurchases = Number((finalReportData as any)?.totalPurchases || 0) > 0;
            setCostBreakdownTab(hasPurchases ? 'purchases' : 'cogs');
        }
    }, [insightModal?.id, finalReportData?.totalPurchases]);

    let tableContent = null;
    let totalItems = 0;
    
    let tableHeaders: string[] = [];
    let tableRows: React.ReactNode[] = [];

    const formatCurrency = (val: number | undefined | null) => {
        const numVal = Number(val) || 0;
        const isNegative = numVal < 0;
        const absStr = Math.abs(numVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return isNegative ? `-${currencySymbol}${absStr}` : `${currencySymbol}${absStr}`;
    };

    const formatAmount = (val: number | undefined | null, options?: { isDeduction?: boolean }) => {
        const numVal = Number(val) || 0;
        const absStr = Math.abs(numVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (options?.isDeduction) {
            return `-${currencySymbol}${absStr}`;
        }
        if (numVal < 0) {
            return `-${currencySymbol}${absStr}`;
        }
        return `${currencySymbol}${absStr}`;
    };

    const formatKpiCurrency = (val: number | undefined | null) => {
        const numVal = Number(val) || 0;
        const isNegative = numVal < 0;
        const absStr = Math.abs(numVal).toLocaleString(undefined, { maximumFractionDigits: 0 });
        return isNegative ? `-${currencySymbol}${absStr}` : `${currencySymbol}${absStr}`;
    };

    if (insightModal?.id === 'revenue') {
        const dayMap = new Map<string, number>();
        reportBatchReceipts.forEach(r => {
            const dateStr = format(safeToDate(r.createdAt), 'yyyy-MM-dd');
            dayMap.set(dateStr, (dayMap.get(dateStr) || 0) + r.total);
        });
        const dayList = Array.from(dayMap.entries()).sort((a, b) => b[1] - a[1]);
        totalItems = dayList.length;
        const pageData = dayList.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        const gross = (finalReportData as any)?.grossRevenue ?? (finalReportData?.totalRevenue ?? 0);
        const purchases = (finalReportData as any)?.totalPurchases ?? 0;
        const net = finalReportData?.totalRevenue ?? 0;

        tableHeaders = ['Day', 'Daily Sales'];
        tableRows = pageData.map(([day, total], idx) => (
            <TableRow key={idx}>
                <TableCell className="font-medium text-xs">{format(new Date(day), 'EEEE, MMM do')}</TableCell>
                <TableCell className="text-right text-xs font-medium text-primary">{formatCurrency(total)}</TableCell>
            </TableRow>
        ));

        if (purchases > 0) {
            tableContent = (
                <div className="flex flex-col h-full gap-4">
                    <div className="grid grid-cols-3 gap-2 p-3 bg-muted/20 rounded-lg text-xs border border-border/60">
                        <div>
                            <span className="text-muted-foreground block text-[11px]">Gross Sales</span>
                            <span className="font-semibold text-emerald-600">{formatAmount(gross)}</span>
                        </div>
                        <div>
                            <span className="text-muted-foreground block text-[11px]">Supplier Purchases</span>
                            <span className="font-semibold text-amber-600">{formatAmount(purchases, { isDeduction: true })}</span>
                        </div>
                        <div>
                            <span className="text-muted-foreground block text-[11px]">Net Revenue</span>
                            <span className="font-bold text-foreground">{formatAmount(net)}</span>
                        </div>
                    </div>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="text-xs">Day</TableHead>
                                <TableHead className="text-right text-xs">Daily Sales</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {tableRows}
                        </TableBody>
                    </Table>
                </div>
            );
        }
    } else if (insightModal?.id === 'net-cost') {
        const cogsMap = new Map<string, { name: string; quantity: number; costPrice: number; totalCost: number }>();
        reportBatchReceipts.forEach(r => {
            (r.items || []).forEach(item => {
                const existing = cogsMap.get(item.productId) || {
                    name: item.name || 'Unknown Item',
                    quantity: 0,
                    costPrice: Number(item.costPrice) || 0,
                    totalCost: 0
                };
                const qty = Number(item.quantity) || 0;
                const cost = Number(item.costPrice) || 0;
                existing.quantity += qty;
                existing.totalCost += (cost * qty);
                if (!existing.costPrice && cost > 0) existing.costPrice = cost;
                cogsMap.set(item.productId, existing);
            });
        });
        const productCogsList = Array.from(cogsMap.values()).sort((a, b) => b.totalCost - a.totalCost);
        const totalReceiptCogs = (finalReportData as any)?.receiptCost ?? productCogsList.reduce((s, p) => s + p.totalCost, 0);

        const realized = (expenses || []).filter(e => (e as any)?.status !== 'pending' && (e as any)?.deductionSource !== 'excluded');
        const supplierPurchasesList = realized
            .filter(e => isPurchaseExpense(e))
            .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
        const totalPurchasesAmt = (finalReportData as any)?.totalPurchases ?? supplierPurchasesList.reduce((s, e) => s + (Number(e.amount) || 0), 0);

        const activeList = costBreakdownTab === 'purchases' && supplierPurchasesList.length > 0 ? supplierPurchasesList : productCogsList;
        totalItems = activeList.length;
        const pagePurchases = supplierPurchasesList.slice(page * rowsPerPage, (page + 1) * rowsPerPage);
        const pageCogs = productCogsList.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        tableContent = (
            <div className="flex flex-col h-full gap-4">
                {/* Cost Component Breakdown */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-muted/20 rounded-lg text-xs border border-border/60">
                    <div className="space-y-1">
                        <span className="text-muted-foreground block text-[11px] font-medium">Supplier Restock Invoices</span>
                        <span className="text-sm font-bold text-amber-600">{formatAmount(totalPurchasesAmt)}</span>
                        <p className="text-[10px] text-muted-foreground">Cash paid to restock inventory from suppliers</p>
                    </div>
                    <div className="space-y-1">
                        <span className="text-muted-foreground block text-[11px] font-medium">Sold Items COGS (Unit Costs)</span>
                        <span className="text-sm font-bold text-destructive">{formatAmount(totalReceiptCogs)}</span>
                        <p className="text-[10px] text-muted-foreground">Direct cost price of items actually sold to customers</p>
                    </div>
                </div>

                <div className="text-[11px] bg-amber-500/10 text-amber-900 dark:text-amber-200 p-2.5 rounded border border-amber-500/20 leading-relaxed">
                    {totalPurchasesAmt > 0 ? (
                        <span>
                            <strong>How Net Cost is Calculated:</strong> Because your store logged <strong>{formatAmount(totalPurchasesAmt)}</strong> in supplier procurement on the Expenses tab, Net Cost reflects your actual cash procurement spend to acquire inventory. Items sold to customers during this period had a direct cost of <strong>{formatAmount(totalReceiptCogs)}</strong> (COGS).
                        </span>
                    ) : (
                        <span>
                            <strong>How Net Cost is Calculated:</strong> Net Cost is your <strong>Cost of Goods Sold (COGS)</strong> totaling <strong>{formatAmount(totalReceiptCogs)}</strong>. This is derived from each sold product&apos;s cost price multiplied by units sold to customers.
                        </span>
                    )}
                </div>

                {supplierPurchasesList.length > 0 && (
                    <div className="flex items-center gap-2 border-b pb-2">
                        <Button
                            type="button"
                            variant={costBreakdownTab === 'purchases' ? 'default' : 'outline'}
                            size="sm"
                            className="h-8 text-xs font-medium"
                            onClick={() => {
                                setCostBreakdownTab('purchases');
                                setPage(0);
                            }}
                        >
                            Supplier Restock Invoices ({supplierPurchasesList.length})
                        </Button>
                        <Button
                            type="button"
                            variant={costBreakdownTab === 'cogs' ? 'default' : 'outline'}
                            size="sm"
                            className="h-8 text-xs font-medium"
                            onClick={() => {
                                setCostBreakdownTab('cogs');
                                setPage(0);
                            }}
                        >
                            Sold Items COGS ({productCogsList.length})
                        </Button>
                    </div>
                )}

                {costBreakdownTab === 'purchases' && supplierPurchasesList.length > 0 ? (
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="text-xs">Date</TableHead>
                                <TableHead className="text-xs">Supplier / Description</TableHead>
                                <TableHead className="text-xs">Payment</TableHead>
                                <TableHead className="text-right text-xs">Cost Amount</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {pagePurchases.map((exp: any, idx: number) => {
                                const expDate = safeToDate(exp.date);
                                return (
                                    <TableRow key={exp.id || idx}>
                                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                                            {format(expDate, 'dd MMM yyyy')}
                                        </TableCell>
                                        <TableCell className="text-xs font-medium">
                                            <div className="truncate max-w-[200px]" title={exp.description || exp.title || exp.recipient || 'Supplier Purchase'}>
                                                {exp.description || exp.title || exp.recipient || 'Supplier Purchase'}
                                            </div>
                                            {exp.recipient && exp.description && (
                                                <div className="text-[10px] text-muted-foreground">{exp.recipient}</div>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-xs capitalize text-muted-foreground">
                                            {exp.paymentMethod || 'cash'}
                                        </TableCell>
                                        <TableCell className="text-right text-xs font-semibold text-destructive whitespace-nowrap">
                                            {formatAmount(exp.amount)}
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="text-xs">Product</TableHead>
                                <TableHead className="text-center text-xs">Qty Sold</TableHead>
                                <TableHead className="text-right text-xs">Unit Cost</TableHead>
                                <TableHead className="text-right text-xs">Total COGS</TableHead>
                                <TableHead className="text-right text-xs">% of COGS</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {pageCogs.map((item, idx) => {
                                const pct = totalReceiptCogs > 0 ? ((item.totalCost / totalReceiptCogs) * 100).toFixed(1) : '0';
                                return (
                                    <TableRow key={idx}>
                                        <TableCell className="font-medium text-xs">
                                            <div className="truncate max-w-[180px]" title={item.name}>
                                                {item.name}
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-center text-xs font-medium">
                                            {item.quantity.toLocaleString()}
                                        </TableCell>
                                        <TableCell className="text-right text-xs text-muted-foreground whitespace-nowrap">
                                            {formatAmount(item.costPrice)}
                                        </TableCell>
                                        <TableCell className="text-right text-xs font-semibold text-destructive whitespace-nowrap">
                                            {formatAmount(item.totalCost)}
                                        </TableCell>
                                        <TableCell className="text-right text-xs text-muted-foreground font-mono">
                                            {pct}%
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                )}
            </div>
        );
    } else if (insightModal?.id === 'net-cash-in-hand') {
        const grossRev = (finalReportData as any)?.grossRevenue ?? (finalReportData?.totalRevenue ?? 0);
        const purchases = (finalReportData as any)?.totalPurchases ?? 0;
        const opex = (finalReportData as any)?.totalOperatingExpenses ?? 0;
        const reinvested = (finalReportData as any)?.totalProfitReinvested ?? 0;
        const totalOutflows = (finalReportData as any)?.totalOutflows ?? (purchases + opex + reinvested);
        const netCash = (finalReportData as any)?.netCashInHand ?? (grossRev - totalOutflows);

        tableContent = (
            <div className="flex flex-col h-full gap-4">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Cash Flow Component</TableHead>
                            <TableHead className="text-right">Amount</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        <TableRow>
                            <TableCell className="font-medium text-xs">Total Sales (Cash Inflow)</TableCell>
                            <TableCell className="text-right text-xs font-semibold text-emerald-600">+{formatAmount(grossRev)}</TableCell>
                        </TableRow>
                        <TableRow>
                            <TableCell className="font-medium text-xs">Less: Inventory Restock & Purchases</TableCell>
                            <TableCell className="text-right text-xs font-medium text-amber-600">-{formatAmount(purchases)}</TableCell>
                        </TableRow>
                        <TableRow>
                            <TableCell className="font-medium text-xs">Less: Operating Expenses (Fuel, Bills, Rent, Wages)</TableCell>
                            <TableCell className="text-right text-xs font-medium text-rose-600">-{formatAmount(opex)}</TableCell>
                        </TableRow>
                        {reinvested > 0 ? (
                            <TableRow>
                                <TableCell className="font-medium text-xs">Less: Capital Reinvestments & Drawings</TableCell>
                                <TableCell className="text-right text-xs font-medium text-purple-600">-{formatAmount(reinvested)}</TableCell>
                            </TableRow>
                        ) : null}
                        <TableRow className="border-t-2 bg-primary/5">
                            <TableCell className="font-bold text-xs text-foreground">Net Cash in Hand (Liquid Position)</TableCell>
                            <TableCell className={`text-right text-xs font-bold ${netCash >= 0 ? 'text-primary' : 'text-destructive'}`}>{formatAmount(netCash)}</TableCell>
                        </TableRow>
                    </TableBody>
                </Table>
                <p className="text-[11px] text-muted-foreground px-1 italic">
                    * Formula: Gross Sales Inflow ({formatAmount(grossRev)}) minus Total Cash Outflows ({formatAmount(totalOutflows)}). This reveals your real liquid balance left in hand.
                </p>
            </div>
        );
        totalItems = 1;
    } else if (insightModal?.id === 'net-profit') {
        const grossRev = (finalReportData as any)?.grossRevenue ?? (finalReportData?.totalRevenue ?? 0);
        const purchases = (finalReportData as any)?.totalPurchases ?? 0;
        const netRev = (finalReportData as any)?.netRevenue ?? (finalReportData?.totalRevenue ?? 0);
        const receiptCost = (finalReportData as any)?.receiptCost ?? 0;
        const grossProfit = (finalReportData as any)?.grossProfit ?? (purchases > 0 ? netRev : Math.max(0, netRev - receiptCost));
        const opex = (finalReportData as any)?.totalOperatingExpenses ?? 0;
        const operatingProfit = (finalReportData as any)?.operatingProfit ?? (grossProfit - opex);
        const reinvested = (finalReportData as any)?.totalProfitReinvested ?? 0;
        const profit = finalReportData?.totalProfit ?? (operatingProfit - reinvested);
        
        tableContent = (
            <div className="flex flex-col h-full gap-4">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Component</TableHead>
                            <TableHead className="text-right">Amount</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        <TableRow>
                            <TableCell className="font-medium text-xs">Gross Sales Revenue</TableCell>
                            <TableCell className="text-right text-xs font-semibold text-emerald-600">{formatAmount(grossRev)}</TableCell>
                        </TableRow>
                        <TableRow>
                            <TableCell className="font-medium text-xs">Less: Cost of Goods Sold (Unit Costs)</TableCell>
                            <TableCell className="text-right text-xs font-medium text-destructive">{formatAmount(receiptCost, { isDeduction: true })}</TableCell>
                        </TableRow>
                        <TableRow className="border-t bg-muted/10 font-semibold">
                            <TableCell className="text-xs text-foreground">Gross Profit from Sales</TableCell>
                            <TableCell className={`text-right text-xs font-semibold ${grossProfit >= 0 ? 'text-foreground' : 'text-destructive'}`}>{formatAmount(grossProfit)}</TableCell>
                        </TableRow>
                        <TableRow>
                            <TableCell className="font-medium text-xs">Less: Operating Expenses (Overheads)</TableCell>
                            <TableCell className="text-right text-xs font-medium text-destructive">{formatAmount(opex, { isDeduction: true })}</TableCell>
                        </TableRow>
                        <TableRow className="border-t bg-muted/10">
                            <TableCell className="font-semibold text-xs text-foreground">Operating Net Profit</TableCell>
                            <TableCell className={`text-right text-xs font-semibold ${operatingProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>{formatAmount(operatingProfit)}</TableCell>
                        </TableRow>
                        {reinvested > 0 ? (
                            <>
                                <TableRow>
                                    <TableCell className="font-medium text-xs">Less: Profit Reinvestments (Capital Outflow / Rent)</TableCell>
                                    <TableCell className="text-right text-xs font-medium text-purple-600">{formatAmount(reinvested, { isDeduction: true })}</TableCell>
                                </TableRow>
                                <TableRow className="border-t-2 bg-primary/5">
                                    <TableCell className="font-bold text-xs">Retained Net Profit</TableCell>
                                    <TableCell className={`text-right text-xs font-bold ${profit >= 0 ? 'text-primary' : 'text-destructive'}`}>{formatAmount(profit)}</TableCell>
                                </TableRow>
                            </>
                        ) : null}
                    </TableBody>
                </Table>
                {purchases > 0 && (
                    <p className="text-[11px] text-muted-foreground px-1 italic">
                        * Supplier stock procurement orders during this period totaled {formatAmount(purchases)}. Procurement restocks your inventory; sales profit is calculated on items actually sold (COGS: {formatAmount(receiptCost)}).
                    </p>
                )}
            </div>
        );
        totalItems = 1; 
    } else if (insightModal?.id === 'product-revenue' || insightModal?.id === 'service-revenue' || insightModal?.id === 'unique-products' || insightModal?.id === 'units-sold') {
        const itemMap = new Map<string, {name: string, qty: number, total: number}>();
        reportBatchReceipts.forEach(r => {
            (r.items || []).forEach(item => {
                const existing = itemMap.get(item.productId) || { name: item.name, qty: 0, total: 0 };
                existing.qty += item.quantity;
                existing.total += (item.price * item.quantity);
                itemMap.set(item.productId, existing);
            });
        });
        
        const sortByQty = insightModal?.id === 'units-sold';
        const itemsList = Array.from(itemMap.values()).sort((a, b) => sortByQty ? (b.qty - a.qty) : (b.total - a.total));
        totalItems = itemsList.length;
        const pageData = itemsList.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        tableHeaders = ['Product', 'Qty Sold', 'Revenue'];
        tableRows = pageData.map((item, idx) => (
            <TableRow key={idx}>
                <TableCell className="font-medium text-xs truncate max-w-[120px]" title={item.name}>{item.name}</TableCell>
                <TableCell className="text-xs">{item.qty}</TableCell>
                <TableCell className="text-right text-xs font-medium text-primary">{formatCurrency(item.total)}</TableCell>
            </TableRow>
        ));
    } else if (insightModal?.id === 'sales' || insightModal?.id === 'avg-order') {
        const sorted = [...reportBatchReceipts].sort((a, b) => b.total - a.total);
        totalItems = sorted.length;
        const pageData = sorted.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        tableHeaders = ['Receipt', 'Date', 'Total'];
        tableRows = pageData.map(r => (
            <TableRow key={r.id}>
                <TableCell className="font-medium text-xs">{r.receiptNumber || r.id.substring(0,8)}</TableCell>
                <TableCell className="text-xs">{format(safeToDate(r.createdAt), 'MMM d, h:mm a')}</TableCell>
                <TableCell className="text-right text-xs font-medium text-primary">{formatCurrency(r.total)}</TableCell>
            </TableRow>
        ));
    } else if (insightModal?.id === 'customers') {
        const customerMap = new Map<string, {name: string, phone: string, spent: number}>();
        reportBatchReceipts.forEach(r => {
            if (r.customerId && r.customerId !== 'walk-in') {
                const existing = customerMap.get(r.customerId) || { name: r.customerName || 'Unknown', phone: r.customerPhone || '', spent: 0 };
                existing.spent += r.total;
                customerMap.set(r.customerId, existing);
            }
        });
        const custList = Array.from(customerMap.values()).sort((a, b) => b.spent - a.spent);
        totalItems = custList.length;
        const pageData = custList.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        tableHeaders = ['Customer', 'Phone', 'Spent'];
        tableRows = pageData.map((c, idx) => (
            <TableRow key={idx}>
                <TableCell className="font-medium text-xs truncate max-w-[120px]">{c.name}</TableCell>
                <TableCell className="text-xs">{c.phone || '-'}</TableCell>
                <TableCell className="text-right text-xs font-medium text-primary">{formatCurrency(c.spent)}</TableCell>
            </TableRow>
        ));
    } else if (insightModal?.id === 'daily-velocity' || insightModal?.id === 'daily-revenue') {
        const dayMap = new Map<string, number>();
        reportBatchReceipts.forEach(r => {
            const dayOfWeek = format(safeToDate(r.createdAt), 'EEEE');
            dayMap.set(dayOfWeek, (dayMap.get(dayOfWeek) || 0) + 1);
        });
        const dayList = Array.from(dayMap.entries()).sort((a, b) => b[1] - a[1]);
        totalItems = dayList.length;
        const pageData = dayList.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        tableHeaders = ['Day of Week', 'Transactions'];
        tableRows = pageData.map(([day, count], idx) => (
            <TableRow key={idx}>
                <TableCell className="font-medium text-xs">{day}</TableCell>
                <TableCell className="text-right text-xs font-medium text-primary">{count}</TableCell>
            </TableRow>
        ));
    } else if (insightModal?.id === 'catalog-size') {
        const itemMap = new Map<string, {name: string, qty: number}>();
        reportBatchReceipts.forEach(r => {
            (r.items || []).forEach(item => {
                const existing = itemMap.get(item.productId) || { name: item.name, qty: 0 };
                existing.qty += item.quantity;
                itemMap.set(item.productId, existing);
            });
        });
        const deadStock: {name: string}[] = [];
        products.forEach(p => {
            if (!itemMap.has(p.id)) {
                deadStock.push({ name: p.name });
            }
        });
        
        totalItems = deadStock.length;
        const pageData = deadStock.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

        tableHeaders = ['Unsold Products (Dead Stock)'];
        tableRows = pageData.map((item, idx) => (
            <TableRow key={idx}>
                <TableCell className="font-medium text-xs text-muted-foreground">{item.name}</TableCell>
            </TableRow>
        ));
    }

    if (!tableContent && tableHeaders.length > 0) {
        tableContent = (
            <div className="flex flex-col h-full">
                <Table>
                    <TableHeader>
                        <TableRow>
                            {tableHeaders.map((th, i) => (
                                <TableHead key={i} className={i === tableHeaders.length - 1 && tableHeaders.length > 1 ? "text-right" : ""}>{th}</TableHead>
                            ))}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {tableRows}
                    </TableBody>
                </Table>
            </div>
        );
    }

    const totalPages = Math.ceil(totalItems / rowsPerPage);
    const hasData = totalItems > 0;

    return (
        <div className="py-4 space-y-6">
            <div className="space-y-2 flex flex-col items-center justify-center text-center p-4 bg-muted/20 rounded-xl border border-border/50">
                <h4 className="text-sm font-medium text-muted-foreground uppercase tracking-wider">{insightModal?.title}</h4>
                <div className="text-4xl font-bold text-primary">{insightModal?.value}</div>
                <p className="text-muted-foreground text-xs mt-2 max-w-sm">{insightModal?.description}</p>
            </div>

            {hasData ? (
                <div className="flex flex-col border rounded-lg bg-card overflow-hidden shadow-sm">
                    <div className="p-3 bg-muted/50 border-b text-sm font-medium flex items-center gap-2">
                        <BarChart2 className="h-4 w-4 text-primary" />
                        Data Breakdown {totalItems > 1 ? `(${totalItems})` : ''}
                    </div>
                    <div className="flex-1 overflow-auto min-h-[150px]">
                        {tableContent}
                    </div>
                    {totalPages > 1 && (
                        <div className="p-2 border-t flex items-center justify-between bg-muted/20">
                            <Button 
                                variant="outline" 
                                size="sm" 
                                className="h-7 text-xs" 
                                onClick={() => setPage(Math.max(0, page - 1))}
                                disabled={page === 0}
                            >
                                Previous
                            </Button>
                            <span className="text-xs text-muted-foreground">Page {page + 1} of {totalPages}</span>
                            <Button 
                                variant="outline" 
                                size="sm" 
                                className="h-7 text-xs" 
                                onClick={() => setPage(Math.min(totalPages - 1, page + 1))}
                                disabled={page === totalPages - 1}
                            >
                                Next
                            </Button>
                        </div>
                    )}
                </div>
            ) : (
                <div className="p-8 text-center bg-muted/20 border rounded-lg border-dashed">
                    <p className="text-sm text-muted-foreground">No transaction data available for this breakdown.</p>
                </div>
            )}
        </div>
    );
}

export default function ReportsDashboard() {
    const { currencySymbol, business, products, customers, isLoading: isPosLoading, receipts: allReceipts, stats, fetchReceiptsInRange, users, firestore, currentUserProfile } = usePOS();
    const isOwnerOrAdmin = isBusinessAdminOrOwner(currentUserProfile, business?.ownerId);
    const canExportData =
        hasUserPermission(currentUserProfile, 'export_data', { businessOwnerId: business?.ownerId }) &&
        business?.settings?.allowDataExport !== false;
    const { activeBranchId } = useBranch();
    const { t } = useI18n();
    const dashboardRef = React.useRef<HTMLDivElement>(null);
    const { toast } = useToast();
    const [reportBatchReceipts, setReportBatchReceipts] = React.useState<Receipt[]>([]);
    const [reportBatchExpenses, setReportBatchExpenses] = React.useState<Expense[]>([]);
    const [previousExpenses, setPreviousExpenses] = React.useState<Expense[]>([]);
    const [isFetchingBatch, setIsFetchingBatch] = React.useState(false);

    const formatKpiCurrency = React.useCallback((amount: number | null | undefined) => {
        if (amount === undefined || amount === null || isNaN(amount)) return `${currencySymbol || '₦'}0`;
        const isNegative = amount < 0;
        const abs = Math.abs(amount);
        const formatted = abs.toLocaleString(undefined, { maximumFractionDigits: 0 });
        return isNegative ? `-${currencySymbol || '₦'}${formatted}` : `${currencySymbol || '₦'}${formatted}`;
    }, [currencySymbol]);

    const [date, setDate] = React.useState<DateRange | undefined>({
        from: subDays(new Date(), 365), // Fallback initial
        to: new Date(),
    });

    // Auto-adjust to Business Lifetime once loaded
    const businessCreatedAtTime = business?.createdAt ? safeToDate(business.createdAt).getTime() : 0;
    React.useEffect(() => {
        if (businessCreatedAtTime) {
            const inception = new Date(businessCreatedAtTime);
            setDate(prev => {
                // Prevent infinite state updates if they already match
                if (prev?.from && prev.from.getTime() === inception.getTime()) {
                    return prev;
                }
                return { from: inception, to: new Date() };
            });
        }
    }, [businessCreatedAtTime]);

    React.useEffect(() => {
        const handleSetDateRange = (e: Event) => {
            const customEvent = e as CustomEvent;
            const days = customEvent.detail?.days;
            if (typeof days === 'number') {
                const now = new Date();
                const from = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
                from.setHours(0, 0, 0, 0);
                setDate({ from, to: now });
                toast({
                    title: "Date Range Updated",
                    description: `Filtered to the last ${days} days by Zen AI.`,
                });
            }
        };
        window.addEventListener('zen-set-date-range', handleSetDateRange);
        return () => window.removeEventListener('zen-set-date-range', handleSetDateRange);
    }, [toast]);



    const hasLifetimeAccess = business?.accessLevel === 'lifetime';

    const receipts = React.useMemo(() => {
        if (!allReceipts) return [];

        const fromDate = date?.from;
        const toDate = date?.to;

        return allReceipts.filter(receipt => {
            if (!receipt.createdAt) return false;
            const createdAt = safeToDate(receipt.createdAt);

            if (fromDate && createdAt < fromDate) return false;
            if (toDate) {
                const toDateEnd = new Date(toDate);
                toDateEnd.setHours(23, 59, 59, 999);
                if (createdAt > toDateEnd) return false;
            }
            return true;
        });
    }, [allReceipts, date]);

    const isNative = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
    const isBaseLoading = isNative
        ? (isPosLoading && (!allReceipts || allReceipts.length === 0))
        : isPosLoading;

    const hasDataToDisplay = (reportBatchReceipts && reportBatchReceipts.length > 0) || (receipts && receipts.length > 0);
    const showBlankScreenSpinner = (isBaseLoading || isFetchingBatch) && !hasDataToDisplay;

    // Opt-in Retail / Wholesale reporting controls (shown when Wholesale Mode is enabled
    // in Settings -> Appearance, or when wholesale receipts already exist in the store).
    const [tierFilter, setTierFilter] = React.useState<ReceiptTierFilter>('all');
    const isWholesaleEnabled = business?.settings?.wholesaleEnabled === true;
    const rawDeepReceipts = React.useMemo(
        () => (reportBatchReceipts.length > 0 ? reportBatchReceipts : (receipts || [])),
        [reportBatchReceipts, receipts],
    );
    const hasWholesaleReceipts = React.useMemo(
        () => rawDeepReceipts.some(isWholesaleReceipt) || (allReceipts || []).some(isWholesaleReceipt),
        [rawDeepReceipts, allReceipts],
    );
    const showWholesaleUi = isWholesaleEnabled || hasWholesaleReceipts;
    const effectiveTierFilter: ReceiptTierFilter = showWholesaleUi ? tierFilter : 'all';
    const deepReceipts = React.useMemo(
        () => filterReceiptsByTier(rawDeepReceipts, effectiveTierFilter),
        [rawDeepReceipts, effectiveTierFilter],
    );

    const reportData = React.useMemo(() => {
        const targetReceipts = deepReceipts;
        if (!targetReceipts || !products || !customers) return { totalRevenue: 0, totalSales: 0, averageOrderValue: 0, inventoryValue: 0, totalCustomers: 0, buyersInRange: 0, totalProductsSold: 0, totalServicesSold: 0, totalItemsSold: 0, totalProductRevenue: 0, totalServiceRevenue: 0, uniqueProductsSold: 0, catalogSize: 0, dailyAverageSales: 0, dailyAverageRevenue: 0, totalProfit: 0, totalCost: 0, receiptCost: 0, totalPurchases: 0, totalOperatingExpenses: 0, grossProfit: 0 };

        const totalRevenue = targetReceipts.reduce((sum, r) => sum + r.total, 0);
        const totalSales = targetReceipts.length;
        const averageOrderValue = totalSales > 0 ? totalRevenue / totalSales : 0;
        const inventoryValue = products.filter(p => p.categoryType !== 'service').reduce((sum, p) => sum + (p.price * (p.stock || 0)), 0);

        let totalProductsSold = 0;
        let totalServicesSold = 0;
        let totalProductRevenue = 0;
        let totalServiceRevenue = 0;
        const uniqueProductIds = new Set<string>();
        const uniqueCustomerIds = new Set<string>();

        const productById = new Map<string, Product>();
        products.forEach(p => productById.set(p.id, p));

        targetReceipts.forEach(r => {
            if (r.customer?.id) uniqueCustomerIds.add(r.customer.id);

            let receiptProductSum = 0;
            let receiptServiceSum = 0;

            r.items?.forEach(i => {
                uniqueProductIds.add(i.productId);
                const product = productById.get(i.productId);
                const itemRevenue = (Number(i.price) || 0) * (Number(i.quantity) || 0);

                if (product?.categoryType === 'service') {
                    totalServicesSold += i.quantity;
                    receiptServiceSum += itemRevenue;
                } else {
                    totalProductsSold += resolveBaseUnitsSold(i);
                    receiptProductSum += itemRevenue;
                }
            });

            const receiptTotalRaw = receiptProductSum + receiptServiceSum;
            const actualReceiptRevenue = Number(r.total) || 0;

            if (receiptTotalRaw > 0) {
                const pRatio = receiptProductSum / receiptTotalRaw;
                const sRatio = receiptServiceSum / receiptTotalRaw;
                totalProductRevenue += (pRatio * actualReceiptRevenue);
                totalServiceRevenue += (sRatio * actualReceiptRevenue);
            } else {
                totalProductRevenue += actualReceiptRevenue;
            }
        });

        const activeDays = new Set(targetReceipts.map(r => {
            const d = safeToDate(r.createdAt);
            return d.toISOString().split('T')[0];
        })).size || 1;

        const receiptCost = targetReceipts.reduce((sum, r) => {
            if (typeof r.totalCost === 'number' && Number.isFinite(r.totalCost)) return sum + r.totalCost;
            return sum + (r.items?.reduce((sumCost, item) => {
                const prod = productById.get(item.productId);
                const uCost = resolveReceiptLineUnitCost(item, prod, { treatZeroAsMissing: false }) ?? 0;
                return sumCost + (uCost * (Number(item.quantity) || 0));
            }, 0) ?? 0);
        }, 0);
        
        const isPurchaseExpense = (e: Expense) => {
            if (!e) return false;
            const cat = String(e.category || '').toLowerCase().trim();
            const type = String((e as any).type || '').toLowerCase().trim();
            const expType = String((e as any).expenseType || '').toLowerCase().trim();
            return (
                cat === 'supplier_payment' || 
                cat === 'procurement' || 
                cat === 'inventory_procurement' ||
                cat === 'purchase' ||
                cat === 'purchases' ||
                type === 'purchase' ||
                expType === 'purchase'
            );
        };

        const realizedExpenses = reportBatchExpenses.filter(e => (e as any)?.status !== 'pending');

        let totalPurchases = 0;
        let purchasesFromProfit = 0;
        let totalOperatingExpenses = 0;
        let expensesFromProfit = 0;

        for (const e of realizedExpenses) {
            const amt = Number(e.amount) || 0;
            const source = (e as any).deductionSource;
            // Excluded outflows (capital assets, owner drawings, stock procurement) never deduct from profit or revenue
            if (source === 'excluded') continue;

            const isProfit = source === 'net_profit';
            if (isPurchaseExpense(e)) {
                if (isProfit) purchasesFromProfit += amt;
                else totalPurchases += amt;
            } else {
                if (isProfit) expensesFromProfit += amt;
                else totalOperatingExpenses += amt;
            }
        }

        const grossSalesRevenue = totalRevenue;
        // Sales Revenue is the top-line turnover from customers. Operating expenses and purchases never reduce sales revenue.
        const netRevenue = grossSalesRevenue;
        // Cost of Goods Sold is unit costs of sold inventory items
        const cogs = receiptCost;
        const grossProfit = Math.max(0, netRevenue - cogs);
        const operatingProfit = grossProfit - totalOperatingExpenses;
        const totalProfitReinvested = purchasesFromProfit + expensesFromProfit;
        const totalProfit = operatingProfit - totalProfitReinvested;
        const totalOutflows = totalOperatingExpenses + totalPurchases + totalProfitReinvested;
        const netCashInHand = grossSalesRevenue - totalOutflows;

        return {
            totalRevenue: grossSalesRevenue,
            grossRevenue: grossSalesRevenue,
            netRevenue: grossSalesRevenue,
            totalSales,
            averageOrderValue,
            inventoryValue,
            /*
             * The size of the customer book — everybody on file, not everybody who
             * bought in this window.
             *
             * This used to read `uniqueCustomerIds.size || <the total below>`, so a
             * card titled "Customers" showed the number of distinct people who
             * appeared on a receipt inside the report range, and only fell back to
             * the real total when no receipt in range had a customer attached. One
             * card meant two different things depending on the data, and a shop with
             * 4,000 customers on file was shown the ~1,000 of them who happened to
             * buy that month. Both figures are worth knowing, so both are returned
             * and the card shows the total with the in-range count underneath.
             *
             * `stats.totalCustomers` is a `getAggregateFromServer` count over the
             * whole collection (pos-context.tsx:718), so it stays right even when
             * the locally synced array is short — which is exactly the case this
             * card has to survive. `Math.max` against `customers.length` covers the
             * other direction: a customer created moments ago is in the array
             * before the aggregate is recounted.
             *
             * With a single branch selected the aggregate is the wrong number —
             * it counts the whole business — so the branch-filtered array is the
             * only honest answer there.
             */
            totalCustomers: activeBranchId && activeBranchId !== 'all'
                ? customers.length
                : Math.max(stats?.totalCustomers || 0, customers.length),
            buyersInRange: uniqueCustomerIds.size,
            totalProductsSold,
            totalServicesSold,
            totalItemsSold: totalProductsSold + totalServicesSold,
            totalProductRevenue,
            totalServiceRevenue,
            uniqueProductsSold: uniqueProductIds.size,
            catalogSize: products.length,
            dailyAverageSales: activeDays > 0 ? totalSales / activeDays : 0,
            dailyAverageRevenue: activeDays > 0 ? totalRevenue / activeDays : 0,
            totalProfit,
            operatingProfit,
            totalProfitReinvested,
            purchasesFromProfit,
            expensesFromProfit,
            receiptCost,
            totalCost: totalPurchases > 0 ? totalPurchases : receiptCost,
            totalPurchases,
            totalOperatingExpenses,
            grossProfit,
            totalOutflows,
            netCashInHand
        };
    }, [deepReceipts, products, customers, reportBatchExpenses, activeBranchId, stats?.totalCustomers]);


    // Surgical Analytics
    const { fetchMonthlyAnalytics } = usePOS();
    /*
     * `rangeStats` and the effect that filled it are gone. It called
     * `fetchDetailedAnalytics` — a Firestore aggregate query — on every date-range
     * change and **nothing ever rendered the result**. So it was not merely dead
     * code: it was a read the owner paid for on every range change, for a figure
     * that never reached the screen.
     */
    const [monthlyStats, setMonthlyStats] = React.useState<{ month: string, sales: number, totalSales: number }[] | null>(null);
    const [activeTab, setActiveTab] = React.useState<string>('analytics');

    // AI Co-Pilot Page Action Listener
    React.useEffect(() => {
        const handlePageAction = (e: any) => {
            const { action, payload } = e.detail || {};
            if (!action) return;

            if (action === 'export_current_view') {
                if (!canExportData) {
                    toast({ variant: 'destructive', title: 'Permission Denied', description: 'You do not have permission to export business data.' });
                    return;
                }
                if (activeTab === 'analytics') {
                    // Try to trigger the analytics CSV export if available
                    const btn = document.querySelector('[data-export-analytics-csv]') as HTMLButtonElement;
                    if (btn) btn.click();
                    else {
                        const rows: (string | number)[][] = [
                            ['Receipt ID', 'Date', 'Total', 'Payment Method', 'Items Count'],
                            ...reportBatchReceipts.map(r => [
                                r.id || r.receiptNumber || '',
                                r.timestamp?.seconds ? new Date(r.timestamp.seconds * 1000).toISOString().split('T')[0] : '',
                                r.total || 0,
                                r.paymentMethod || '',
                                r.items?.length || 0
                            ])
                        ];
                        downloadCsv(`zeneva-report-receipts-${new Date().toISOString().slice(0, 10)}.csv`, rows);
                    }
                } else {
                    // Raw receipts data export (Daily Sales style)
                    const rows: (string | number)[][] = [
                        ['Receipt ID', 'Date', 'Total', 'Payment Method', 'Items Count'],
                        ...reportBatchReceipts.map(r => [
                            r.id || r.receiptNumber || '',
                            r.timestamp?.seconds ? new Date(r.timestamp.seconds * 1000).toISOString().split('T')[0] : '',
                            r.total || 0,
                            r.paymentMethod || '',
                            r.items?.length || 0
                        ])
                    ];
                    downloadCsv(`zeneva-report-receipts-${new Date().toISOString().slice(0, 10)}.csv`, rows);
                }
            } else if (action === 'switch_report_tab') {
                setActiveTab(payload || 'profit-loss');
            }
        };
        window.addEventListener('zen-page-action', handlePageAction);
        return () => window.removeEventListener('zen-page-action', handlePageAction);
    }, [activeTab, reportBatchReceipts, products, customers, canExportData, toast]);
    const [insightModal, setInsightModal] = React.useState<{
        id: string;
        title: string;
        value: string | number;
        description?: string;
    } | null>(null);

    React.useEffect(() => {
        if (typeof window !== 'undefined') {
            const params = new URLSearchParams(window.location.search);
            const tab = params.get('tab');
            if (tab && (tab === 'analytics' || tab === 'daily-sales' || tab === 'profit-loss' || (tab === 'business-rating' && isOwnerOrAdmin))) {
                setActiveTab(tab);
            }
        }
    }, [isOwnerOrAdmin]);

    React.useEffect(() => {
        if (activeTab === 'business-rating' && !isOwnerOrAdmin) {
            setActiveTab('analytics');
        }
    }, [activeTab, isOwnerOrAdmin]);

    const dateFromTime = date?.from ? safeToDate(date.from).getTime() : 0;
    const dateToTime = date?.to ? safeToDate(date.to).getTime() : 0;

    React.useEffect(() => {
        if (!dateFromTime || !dateToTime) return;
        let cancelled = false;
        // Clear stale data immediately so old branch data doesn't flash while loading
        setReportBatchReceipts([]);
        setReportBatchExpenses([]);
        setPreviousExpenses([]);
        const fetchBatch = async () => {
            setIsFetchingBatch(true);
            const timeout = setTimeout(() => {
                if (!cancelled) {
                    toast({
                        title: t('reports.loadingDataTitle'),
                        description: t('reports.loadingDataBody'),
                        variant: 'default'
                    });
                }
            }, 4000);

            try {
                const fromDate = startOfDay(new Date(dateFromTime));
                const toDate = endOfDay(new Date(dateToTime));
                const res = await fetchReceiptsInRange(fromDate, toDate);
                if (cancelled) return;
                setReportBatchReceipts(res);
                
                const prev = previousWindow(fromDate, toDate);
                
                const fetchAllExpensesInWindow = async (start: Date, end: Date): Promise<Expense[]> => {
                    if (!business?.id || !firestore) return [];
                    const PAGE_SIZE = 2000;
                    const collected: Expense[] = [];
                    let cursor: any = null;
                    const baseQ = query(
                        collection(firestore, 'expenses'),
                        where('businessId', '==', business.id),
                        where('date', '>=', Timestamp.fromDate(start)),
                        where('date', '<=', Timestamp.fromDate(end)),
                        orderBy('date', 'asc'),
                    );
                    while (true) {
                        const pagedQ = cursor
                            ? query(baseQ, startAfter(cursor), limit(PAGE_SIZE))
                            : query(baseQ, limit(PAGE_SIZE));
                        const snap = await getDocs(pagedQ);
                        if (snap.empty) break;
                        snap.docs.forEach(d => collected.push({ ...d.data(), id: d.id } as Expense));
                        if (snap.docs.length < PAGE_SIZE) break;
                        cursor = snap.docs[snap.docs.length - 1];
                    }
                    return collected;
                };

                if (business?.id && firestore) {
                    try {
                        const exps = await fetchAllExpensesInWindow(fromDate, toDate);
                        if (!cancelled) setReportBatchExpenses(exps);

                        // Skip querying expenses for an impossible window strictly before business inception
                        const prevHasRealHistory = prev && (!businessCreatedAtTime || prev.to.getTime() >= businessCreatedAtTime);
                        if (prevHasRealHistory) {
                            const pExps = await fetchAllExpensesInWindow(startOfDay(prev.from), endOfDay(prev.to));
                            if (!cancelled) setPreviousExpenses(pExps);
                        } else if (!cancelled) {
                            setPreviousExpenses([]);
                        }
                    } catch (expErr) {
                        console.warn('Reports expenses fetch failed:', expErr);
                        if (!cancelled) {
                            setReportBatchExpenses([]);
                            setPreviousExpenses([]);
                        }
                    }
                } else if (!cancelled) {
                    setReportBatchExpenses([]);
                    setPreviousExpenses([]);
                }
            } finally {
                clearTimeout(timeout);
                if (!cancelled) setIsFetchingBatch(false);
            }
        };
        fetchBatch();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dateFromTime, dateToTime, businessCreatedAtTime, fetchReceiptsInRange, business?.id, firestore]);

    /**
     * The equivalent window immediately before the selected one, so every headline
     * figure can say whether it went up or down.
     *
     * **Why this is gated rather than always fetched.** Firestore cost is a standing
     * constraint here, and this is a second range query on top of the one above. The
     * default range runs from business inception to today, so its previous period
     * sits entirely before the shop existed and cannot contain a single receipt —
     * fetching it would double the page's read cost to be told "nothing". So the
     * common case (page load, untouched range) costs nothing extra, and the query
     * only fires once the owner narrows the range to something with a real past.
     */
    const [previousReceipts, setPreviousReceipts] = React.useState<Receipt[] | null>(null);

    React.useEffect(() => {
        if (!dateFromTime || !dateToTime) {
            setPreviousReceipts(null);
            return;
        }
        const prev = previousWindow(new Date(dateFromTime), new Date(dateToTime));
        if (businessCreatedAtTime && prev.to.getTime() < businessCreatedAtTime) {
            setPreviousReceipts(null);
            return;
        }

        let cancelled = false;
        (async () => {
            try {
                const res = await fetchReceiptsInRange(startOfDay(prev.from), endOfDay(prev.to));
                if (!cancelled) setPreviousReceipts(res);
            } catch {
                // A failed comparison must never break the page it decorates.
                if (!cancelled) setPreviousReceipts(null);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dateFromTime, dateToTime, businessCreatedAtTime, fetchReceiptsInRange]);

    React.useEffect(() => {
        const fetchHistory = async () => {
            const res = await fetchMonthlyAnalytics(12);
            const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

            const dataMap: Record<string, number> = {};
            res.forEach(m => {
                let label = m.month;
                if (label.includes('-')) {
                    const monthIdx = parseInt(label.split('-')[1]) - 1;
                    label = monthNames[monthIdx] || label;
                }
                dataMap[label] = m.revenue;
            });

            const paddedStats = monthNames.map(m => ({
                month: m,
                sales: dataMap[m] || 0,
                totalSales: dataMap[m] || 0
            }));

            setMonthlyStats(paddedStats);
        }

        fetchHistory();
    }, [fetchMonthlyAnalytics]);



    const isTodayOnlyRange = React.useMemo(() => {
        if (!date?.from) return false;
        const today = new Date();
        const fromIsToday = isSameDay(date.from, today);
        const toIsToday = !date.to || isSameDay(date.to, today);
        return fromIsToday && toIsToday;
    }, [date]);

    const finalReportData = React.useMemo(() => {
        if (!reportData) return null;
        return reportData;
    }, [reportData]);

    const handleDownloadImage = async () => {
        const element = dashboardRef.current;
        if (!element) return;
        toast({ title: t('reports.generatingTitle'), description: t('reports.generatingBody') });
        try {
            const canvas = await html2canvas(element, {
                scale: 4,
                ignoreElements: (el) => el.classList.contains('no-capture')
            });
            const data = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.href = data;
            link.download = `zeneva-report-${new Date().toISOString().split('T')[0]}.png`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            // The body, and both failure strings below, are dashboard's: same widget, same words.
            toast({ variant: 'success', title: t('reports.downloadedTitle'), description: t('dashboard.downloadedDescription') });
        } catch (err) {
            toast({ variant: 'destructive', title: t('dashboard.downloadFailed'), description: t('dashboard.downloadFailedDescription') });
        }
    };

    const filteredPreviousReceipts = React.useMemo(
        () => (previousReceipts ? filterReceiptsByTier(previousReceipts, effectiveTierFilter) : null),
        [previousReceipts, effectiveTierFilter],
    );

    /**
     * The widest receipt set available, for the two panels whose conclusions get
     * *worse* the less history they see.
     *
     * `DeadStockAnalysis` says "no sale in 60+ days" and `DailySalesItemsTable`
     * answers "what sold on this date". Both were being handed `allReceipts` — the
     * listener's most recent **200** — while every other panel on the page got the
     * 5,000-row range query. A shop that turns over 200 receipts in a fortnight
     * therefore had healthy sellers reported as dead stock, and any day older than
     * its last 200 sales read as empty.
     *
     * The union rather than a straight swap: `rawDeepReceipts` follows the page's date
     * range, so narrowing the range on the Analytics tab would otherwise hide days
     * from the Daily Sales tab, which has its own independent date picker and does
     * not show the range control at all.
     */
    const widestReceipts = React.useMemo(() => {
        const seen = new Set<string>();
        const merged: typeof rawDeepReceipts = [];
        for (const r of [...(rawDeepReceipts || []), ...(allReceipts || [])]) {
            if (!r?.id || seen.has(r.id)) continue;
            seen.add(r.id);
            merged.push(r);
        }
        return merged;
    }, [rawDeepReceipts, allReceipts]);

    const filteredWidestReceipts = React.useMemo(
        () => filterReceiptsByTier(widestReceipts, effectiveTierFilter),
        [widestReceipts, effectiveTierFilter],
    );

    /**
     * Headline figures against the previous period. `null` when there is no previous
     * period to compare with, which the chips render as *nothing* rather than 0%.
     */
    const comparison = React.useMemo(() => {
        if (!filteredPreviousReceipts) return null;
        const current = summarisePeriod(deepReceipts, products || [], reportBatchExpenses);
        const prior = summarisePeriod(filteredPreviousReceipts, products || [], previousExpenses);

        let priorProductRevenue = 0;
        let priorServiceRevenue = 0;
        let priorCost = 0;

        filteredPreviousReceipts.forEach(r => {
            let receiptProductSum = 0;
            let receiptServiceSum = 0;
            
            r.items?.forEach(i => {
                const product = products?.find(p => p.id === i.productId);
                const itemRevenue = (Number(i.price) || 0) * (Number(i.quantity) || 0);
                if (product?.categoryType === 'service') {
                    receiptServiceSum += itemRevenue;
                } else {
                    receiptProductSum += itemRevenue;
                }
            });

            const receiptTotalRaw = receiptProductSum + receiptServiceSum;
            const actualReceiptRevenue = Number(r.total) || 0;

            if (receiptTotalRaw > 0) {
                priorProductRevenue += ((receiptProductSum / receiptTotalRaw) * actualReceiptRevenue);
                priorServiceRevenue += ((receiptServiceSum / receiptTotalRaw) * actualReceiptRevenue);
            } else {
                priorProductRevenue += actualReceiptRevenue;
            }
            
            priorCost += (r.totalCost ?? r.items?.reduce((sumCost, item) => sumCost + ((item.costPrice || 0) * (item.quantity || 0)), 0) ?? 0);
        });

        const isPurchase = (e: Expense) => {
            if (!e) return false;
            const cat = String(e.category || '').toLowerCase().trim();
            const type = String((e as any).type || '').toLowerCase().trim();
            const expType = String((e as any).expenseType || '').toLowerCase().trim();
            return (
                cat === 'supplier_payment' ||
                cat === 'procurement' ||
                cat === 'inventory_procurement' ||
                cat === 'purchase' ||
                cat === 'purchases' ||
                type === 'purchase' ||
                expType === 'purchase'
            );
        };
        const priorPurchases = (previousExpenses || [])
            .filter(e => (e as any)?.status !== 'pending')
            .filter(isPurchase)
            .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        const effectivePriorCost = priorPurchases > 0 ? priorPurchases : priorCost;

        return {
            revenue: periodDelta(current.revenue, prior.revenue),
            sales: periodDelta(current.sales, prior.sales),
            avgBasket: periodDelta(current.avgBasket, prior.avgBasket),
            units: periodDelta(current.units, prior.units),
            buyers: periodDelta(current.buyers, prior.buyers),
            // Profit is only comparable when both periods could be costed at all.
            profit:
                current.profit !== null && prior.profit !== null
                    ? periodDelta(current.profit, prior.profit)
                    : null,
            expenses: periodDelta(current.totalExpenses, prior.totalExpenses),
            netProfit: periodDelta(current.netProfit, prior.netProfit),
            productRevenue: periodDelta(finalReportData?.totalProductRevenue || 0, priorProductRevenue),
            serviceRevenue: periodDelta(finalReportData?.totalServiceRevenue || 0, priorServiceRevenue),
            cost: periodDelta(finalReportData?.totalCost || 0, effectivePriorCost),
            netCashInHand: periodDelta(finalReportData?.netCashInHand ?? 0, (prior.revenue - (prior.totalExpenses + (priorPurchases > 0 ? priorPurchases : 0) + prior.totalProfitReinvested))),
        };
    }, [filteredPreviousReceipts, deepReceipts, products, previousExpenses, reportBatchExpenses, finalReportData]);

    /**
     * Export the Analytics tab as data rather than as a picture.
     *
     * The tab carried thirteen KPIs and a dozen charts and could only be saved as a
     * screenshot, which is unusable for anyone who wants to check a figure or build
     * on it. One file, four sections, all from the same aggregates the panels render
     * so the numbers cannot disagree with the screen.
     */
    const handleExportAnalyticsCsv = React.useCallback(() => {
        const rows: (string | number)[][] = [];
        const period = `${date?.from ? safeToDate(date.from).toISOString().slice(0, 10) : '?'} to ${date?.to ? safeToDate(date.to).toISOString().slice(0, 10) : '?'}`;

        rows.push(['Zeneva analytics export']);
        rows.push(['Business', business?.name ?? '']);
        rows.push(['Period', period]);
        rows.push(['Generated', new Date().toISOString()]);
        rows.push(['Receipts in scope', deepReceipts.length]);
        rows.push([]);

        rows.push(['Headline figures']);
        rows.push(['Metric', `Value (${currencySymbol || 'currency'} where money)`, 'Previous period', 'Change %']);
        const kpi = (label: string, value: number, delta?: KpiDelta | null) => {
            rows.push([
                label,
                Math.round(value),
                delta && delta.previous !== null ? Math.round(delta.previous) : '',
                delta?.deltaPct !== null && delta?.deltaPct !== undefined ? delta.deltaPct.toFixed(1) : '',
            ]);
        };
        kpi('Revenue', finalReportData?.totalRevenue ?? 0, comparison?.revenue);
        kpi('Net cost', finalReportData?.totalCost ?? 0);
        kpi('Net profit', finalReportData?.totalProfit ?? 0, comparison?.profit);
        kpi('Sales', finalReportData?.totalSales ?? 0, comparison?.sales);
        kpi('Average order value', finalReportData?.averageOrderValue ?? 0, comparison?.avgBasket);
        kpi('Units sold', finalReportData?.totalItemsSold ?? 0, comparison?.units);
        kpi('Product revenue', finalReportData?.totalProductRevenue ?? 0);
        kpi('Service revenue', finalReportData?.totalServiceRevenue ?? 0);
        rows.push([]);

        const { items } = aggregateItems(deepReceipts, products || []);
        rows.push(['Items sold']);
        rows.push(['Item', 'SKU', 'Category', 'Kind', 'Units', 'Line revenue', 'Cost', 'Profit', 'Margin %', 'Share of revenue %']);
        for (const s of [...items].sort((a, b) => b.revenue - a.revenue)) {
            rows.push([
                s.name,
                s.sku ?? '',
                s.category,
                s.isService ? 'Service' : 'Product',
                s.units,
                Math.round(s.revenue),
                s.cost === null ? '' : Math.round(s.cost),
                s.profit === null ? '' : Math.round(s.profit),
                s.marginPct === null ? '' : s.marginPct.toFixed(1),
                (s.revenueShare * 100).toFixed(2),
            ]);
        }
        rows.push([]);

        rows.push(['Categories']);
        rows.push(['Category', 'Items', 'Units', 'Line revenue', 'Profit', 'Margin %', 'Share of revenue %']);
        for (const c of aggregateCategories(items)) {
            rows.push([
                c.category,
                c.items,
                c.units,
                Math.round(c.revenue),
                c.profit === null ? '' : Math.round(c.profit),
                c.marginPct === null ? '' : c.marginPct.toFixed(1),
                (c.revenueShare * 100).toFixed(2),
            ]);
        }
        rows.push([]);

        rows.push(['Team']);
        rows.push(['Member', 'Role', 'Sales', 'Receipt revenue', 'Average basket', 'Items per sale', 'Discounted sales', 'Discount total', 'Price overrides']);
        for (const s of aggregateStaff(deepReceipts, users || [])) {
            rows.push([
                s.name,
                s.role ?? '',
                s.sales,
                Math.round(s.revenue),
                Math.round(s.avgBasket),
                s.itemsPerSale.toFixed(1),
                s.discountedSales,
                Math.round(s.discountTotal),
                s.overriddenLines,
            ]);
        }
        rows.push([]);
        rows.push(['Note', 'Item and category revenue is the sum of price x quantity, so it excludes tax and is gross of receipt-level discounts. Headline revenue and team revenue are receipt totals. Blank cost, profit or margin means no cost price was recorded, which is unknown rather than zero.']);

        const filename = `zeneva-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
        downloadCsv(filename, rows);
        logExportEvent(firestore, {
            businessId: business?.id || '',
            businessName: business?.name,
            userId: currentUserProfile?.id || '',
            userName: currentUserProfile?.name || '',
            userEmail: currentUserProfile?.email || '',
            exportType: 'reports',
            filename,
            recordCount: rows.length,
        });
        trackFeature('reports_exported');
        toast({ variant: 'success', title: t('reports.exportedTitle'), description: t('reports.exportedBody') });
    }, [deepReceipts, products, users, finalReportData, comparison, currencySymbol, business, date, toast, t]);

    return (
        <div ref={dashboardRef} className="flex flex-col gap-6 bg-background p-1">
            <PageTitle title={t('reports.title')} subtitle={t('reports.subtitle')}>
                {isOwnerOrAdmin && (
                    <Button
                        asChild
                        size="sm"
                        className="no-capture rounded-full bg-gradient-to-r from-[#F47125] to-amber-500 hover:from-[#E05E14] hover:to-amber-600 text-white font-semibold shadow-sm gap-1.5"
                    >
                        <Link href="/year-wrap">
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>Year Wrapped</span>
                        </Link>
                    </Button>
                )}
            </PageTitle>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full flex flex-col flex-grow">
                <div className="flex flex-wrap items-center justify-between gap-4 no-capture border-b pb-4 mb-6">
                    <TabsList className="flex w-full justify-start overflow-x-auto overflow-y-hidden snap-x no-scrollbar md:w-[650px] h-auto gap-1">
                        <TabsTrigger value="analytics" className="text-sm font-semibold w-full">{t('reports.tabAnalytics')}</TabsTrigger>
                        <TabsTrigger value="profit-loss" className="text-sm font-semibold w-full">{t('reports.tabProfitLoss')}</TabsTrigger>
                        <TabsTrigger value="daily-sales" className="text-sm font-semibold w-full">{t('reports.tabDailySales')}</TabsTrigger>
                        {isOwnerOrAdmin && (
                            <TabsTrigger value="business-rating" className="text-sm font-semibold w-full">{t('reports.tabBusinessRating')}</TabsTrigger>
                        )}
                    </TabsList>
                    <div className="flex flex-wrap items-center gap-3">
                        {showWholesaleUi && activeTab !== 'business-rating' && (
                            <div
                                role="radiogroup"
                                aria-label={t('reports.tierFilterLabel')}
                                className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5 h-9 shrink-0"
                            >
                                {(['all', 'retail', 'wholesale'] as ReceiptTierFilter[]).map((option) => (
                                    <button
                                        key={option}
                                        type="button"
                                        role="radio"
                                        aria-checked={effectiveTierFilter === option}
                                        onClick={() => setTierFilter(option)}
                                        className={cn(
                                            "px-2.5 h-7 rounded-md text-xs font-semibold transition-all cursor-pointer",
                                            effectiveTierFilter === option
                                                ? (option === 'wholesale'
                                                    ? "bg-primary text-primary-foreground shadow-sm"
                                                    : "bg-background text-foreground shadow-sm border border-border/60")
                                                : "text-muted-foreground hover:text-foreground"
                                        )}
                                    >
                                        {option === 'all'
                                            ? t('reports.tierAll')
                                            : option === 'retail'
                                                ? t('pos.retailMode')
                                                : t('pos.wholesaleMode')}
                                    </button>
                                ))}
                            </div>
                        )}
                        {(activeTab === 'analytics' || activeTab === 'profit-loss') && (
                            <>
                                <DateRangePicker date={date} onDateChange={setDate} />
                                {isFetchingBatch && (
                                    <div className="flex items-center gap-2 bg-secondary/50 backdrop-blur-sm border rounded-lg py-1.5 px-3 text-xs font-medium text-muted-foreground animate-in fade-in zoom-in-95 duration-200">
                                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                                        <span>{t('reports.updatingMetrics')}</span>
                                    </div>
                                )}
                            </>
                        )}
                        {canExportData && (
                            <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                    <Button variant="outline" size="sm" className="h-9">
                                        <Download className="mr-2 h-4 w-4" />{t('reports.exportReport')}
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem data-export-analytics-csv onClick={handleExportAnalyticsCsv}>
                                        <FileText className="h-4 w-4 mr-2" />
                                        {t('reports.exportCsv')}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={handleDownloadImage}>
                                        <ImageIcon className="h-4 w-4 mr-2" />
                                        {t('reports.exportImage')}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => window.print()}>
                                        <Printer className="h-4 w-4 mr-2" />
                                        {t('reports.exportPdf')}
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                    </div>
                </div>

                {showBlankScreenSpinner ? (
                    <div className="flex h-64 items-center justify-center animate-pulse">
                        <div className="flex flex-col items-center gap-3">
                            <Loader2 className="h-10 w-10 animate-spin text-primary" />
                            <span className="text-sm font-medium text-muted-foreground">{t('reports.loadingDashboard')}</span>
                        </div>
                    </div>
                ) : (
                    <>
                        <TabsContent value="analytics" className="space-y-6 mt-0">
                            <Dialog open={!!insightModal} onOpenChange={(open) => !open && setInsightModal(null)}>
                                <DialogContent className={['sales', 'unique-products', 'customers', 'net-profit', 'net-cost', 'net-cash-in-hand'].includes(insightModal?.id || '') ? "max-w-4xl" : ""}>
                                    <DialogHeader>
                                        <DialogTitle>{insightModal?.title} Insights</DialogTitle>
                                    </DialogHeader>
                                    <DataInsightModalContent 
                                        insightModal={insightModal} 
                                        reportBatchReceipts={deepReceipts}
                                        customers={customers || []}
                                        products={products || []}
                                        finalReportData={finalReportData}
                                        comparison={comparison}
                                        currencySymbol={currencySymbol || '$'}
                                        expenses={reportBatchExpenses}
                                    />
                                </DialogContent>
                            </Dialog>
                            <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                                <ReportStatCard
                                    title={t('reports.kpiRevenue')}
                                    value={formatKpiCurrency(finalReportData?.totalRevenue)}
                                    icon={DollarSign}
                                    description={
                                        finalReportData && finalReportData.totalPurchases > 0
                                            ? `Gross: ${formatKpiCurrency(finalReportData.grossRevenue)} · Purchases: -${formatKpiCurrency(finalReportData.totalPurchases).replace('-', '')}`
                                            : t('reports.kpiRevenueHint')
                                    }
                                    delta={comparison?.revenue}
                                    onClick={() => setInsightModal({
                                        id: 'revenue',
                                        title: t('reports.kpiRevenue'),
                                        value: formatKpiCurrency(finalReportData?.totalRevenue),
                                        description: finalReportData && finalReportData.totalPurchases > 0
                                            ? `Net Revenue after deducting ${formatKpiCurrency(finalReportData.totalPurchases)} supplier purchases.`
                                            : t('reports.kpiRevenueHint')
                                    })}
                                />
                                {finalReportData && (finalReportData.totalOutflows || 0) > 0 && (
                                <ReportStatCard
                                    title={t('reports.kpiNetCashInHand')}
                                    value={formatKpiCurrency(finalReportData?.netCashInHand)}
                                    icon={Wallet}
                                    description="Net Liquid Cash (Sales minus all cash outflows)"
                                    delta={comparison?.netCashInHand}
                                    onClick={() => setInsightModal({
                                        id: 'net-cash-in-hand',
                                        title: t('reports.kpiNetCashInHand'),
                                        value: formatKpiCurrency(finalReportData?.netCashInHand),
                                        description: 'Detailed breakdown of how Net Cash in Hand is calculated.'
                                    })}
                                />
                                )}
                                <ReportStatCard
                                    title={t('reports.kpiNetCost')}
                                    value={formatKpiCurrency(finalReportData?.totalCost)}
                                    icon={FileText}
                                    description={
                                        finalReportData && finalReportData.totalPurchases > 0
                                            ? `Supplier purchases (Unit COGS: ${formatKpiCurrency(finalReportData.receiptCost)})`
                                            : `${t('reports.kpiNetCostHint')} (Click for breakdown)`
                                    }
                                    delta={comparison?.cost}
                                    onClick={() => setInsightModal({
                                        id: 'net-cost',
                                        title: t('reports.kpiNetCost'),
                                        value: formatKpiCurrency(finalReportData?.totalCost),
                                        description: finalReportData && finalReportData.totalPurchases > 0
                                            ? 'Detailed breakdown of inventory supplier restock and unit costs of goods sold.'
                                            : 'Detailed breakdown of unit costs of goods sold across items sold in this period.'
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiNetProfit')}
                                    value={formatKpiCurrency(finalReportData?.totalProfit)}
                                    icon={Coins}
                                    description={`${t('reports.kpiNetProfitHint')} (Click for analysis)`}
                                    delta={comparison?.profit}
                                    onClick={() => setInsightModal({
                                        id: 'net-profit',
                                        title: t('reports.kpiNetProfit'),
                                        value: formatKpiCurrency(finalReportData?.totalProfit),
                                        description: 'Breakdown of how your net profit is calculated.'
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiProductRevenue')}
                                    value={formatKpiCurrency(finalReportData?.totalProductRevenue)}
                                    icon={Package}
                                    description={t('reports.kpiProductRevenueHint')}
                                    delta={comparison?.productRevenue}
                                    onClick={() => setInsightModal({
                                        id: 'product-revenue',
                                        title: t('reports.kpiProductRevenue'),
                                        value: formatKpiCurrency(finalReportData?.totalProductRevenue),
                                        description: t('reports.kpiProductRevenueHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiServiceRevenue')}
                                    value={formatKpiCurrency(finalReportData?.totalServiceRevenue)}
                                    icon={TrendingUp}
                                    description={t('reports.kpiServiceRevenueHint')}
                                    delta={comparison?.serviceRevenue}
                                    onClick={() => setInsightModal({
                                        id: 'service-revenue',
                                        title: t('reports.kpiServiceRevenue'),
                                        value: formatKpiCurrency(finalReportData?.totalServiceRevenue),
                                        description: t('reports.kpiServiceRevenueHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiSales')}
                                    value={finalReportData?.totalSales.toLocaleString() || '0'}
                                    icon={ShoppingCart}
                                    description={t('reports.kpiSalesHint')}
                                    delta={comparison?.sales}
                                    onClick={() => setInsightModal({
                                        id: 'sales',
                                        title: t('reports.kpiSales'),
                                        value: finalReportData?.totalSales.toLocaleString() || '0',
                                        description: t('reports.kpiSalesHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiUniqueProducts')}
                                    value={finalReportData?.uniqueProductsSold?.toLocaleString() || '0'}
                                    icon={Package}
                                    description={t('reports.kpiUniqueProductsHint')}
                                    onClick={() => setInsightModal({
                                        id: 'unique-products',
                                        title: t('reports.kpiUniqueProducts'),
                                        value: finalReportData?.uniqueProductsSold?.toLocaleString() || '0',
                                        description: t('reports.kpiUniqueProductsHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiUnitsSold')}
                                    value={finalReportData?.totalItemsSold.toLocaleString() || '0'}
                                    icon={Layers}
                                    description={t('reports.kpiUnitsSoldHint')}
                                    delta={comparison?.units}
                                    onClick={() => setInsightModal({
                                        id: 'units-sold',
                                        title: t('reports.kpiUnitsSold'),
                                        value: finalReportData?.totalItemsSold.toLocaleString() || '0',
                                        description: t('reports.kpiUnitsSoldHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiDailyVelocity')}
                                    value={finalReportData?.dailyAverageSales?.toFixed(1) || '0'}
                                    icon={TrendingUp}
                                    description={t('reports.kpiDailyVelocityHint')}
                                    delta={comparison?.sales}
                                    onClick={() => setInsightModal({
                                        id: 'daily-velocity',
                                        title: t('reports.kpiDailyVelocity'),
                                        value: finalReportData?.dailyAverageSales?.toFixed(1) || '0',
                                        description: t('reports.kpiDailyVelocityHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiDailyRevenue')}
                                    value={formatKpiCurrency(finalReportData?.dailyAverageRevenue)}
                                    icon={DollarSign}
                                    description={t('reports.kpiDailyRevenueHint')}
                                    delta={comparison?.revenue}
                                    onClick={() => setInsightModal({
                                        id: 'daily-revenue',
                                        title: t('reports.kpiDailyRevenue'),
                                        value: formatKpiCurrency(finalReportData?.dailyAverageRevenue),
                                        description: t('reports.kpiDailyRevenueHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiCatalogSize')}
                                    value={finalReportData?.catalogSize?.toLocaleString() || '0'}
                                    icon={Package}
                                    description={t('reports.kpiCatalogSizeHint')}
                                    onClick={() => setInsightModal({
                                        id: 'catalog-size',
                                        title: t('reports.kpiCatalogSize'),
                                        value: finalReportData?.catalogSize?.toLocaleString() || '0',
                                        description: t('reports.kpiCatalogSizeHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiAvgOrder')}
                                    value={`${currencySymbol}${finalReportData?.averageOrderValue.toLocaleString(undefined, { maximumFractionDigits: 0 }) || '0'}`}
                                    icon={FileText}
                                    description={t('reports.kpiAvgOrderHint')}
                                    delta={comparison?.avgBasket}
                                    onClick={() => setInsightModal({
                                        id: 'avg-order',
                                        title: t('reports.kpiAvgOrder'),
                                        value: `${currencySymbol}${finalReportData?.averageOrderValue.toLocaleString(undefined, { maximumFractionDigits: 0 }) || '0'}`,
                                        description: t('reports.kpiAvgOrderHint')
                                    })}
                                />
                                <ReportStatCard
                                    title={t('reports.kpiCustomers')}
                                    value={finalReportData?.totalCustomers.toLocaleString() || '0'}
                                    icon={Users}
                                    delta={comparison?.buyers}
                                    onClick={() => setInsightModal({
                                        id: 'customers',
                                        title: t('reports.kpiCustomers'),
                                        value: finalReportData?.totalCustomers.toLocaleString() || '0',
                                        description: finalReportData ? t('reports.kpiCustomersBought', { count: finalReportData.buyersInRange, formatted: finalReportData.buyersInRange.toLocaleString() }) : t('reports.kpiCustomersHint')
                                    })}
                                    description={
                                        finalReportData
                                            ? t('reports.kpiCustomersBought', {
                                                count: finalReportData.buyersInRange,
                                                formatted: finalReportData.buyersInRange.toLocaleString(),
                                            })
                                            : t('reports.kpiCustomersHint')
                                    }
                                />
                            </div>
                            {showWholesaleUi && (
                                <WholesaleAnalyticsCard
                                    receipts={rawDeepReceipts}
                                    products={products || []}
                                    users={users || []}
                                    currencySymbol={currencySymbol}
                                    activeTier={effectiveTierFilter}
                                    onSelectTier={setTierFilter}
                                />
                            )}
                            <FeatureGate
                                requiredPlan="growth"
                                currentPlan={featurePlan(business)}
                                hasLifetimeAccess={hasLifetimeAccess}
                                bypass={isTodayOnlyRange}
                                featureName={t('reports.gateVisualName')}
                                featureDescription={t('reports.gateVisualBody')}
                            >
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                                    <RevenueForecastCard receipts={deepReceipts} currencySymbol={currencySymbol} />
                                    <DailyCustomerRetentionChart receipts={deepReceipts} customers={customers || []} />
                                </div>

                                <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 mt-6">
                                    <div className="lg:col-span-5">
                                        <OverviewChart receipts={deepReceipts} currencySymbol={currencySymbol} data={effectiveTierFilter === 'all' ? (monthlyStats || undefined) : undefined} />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                                    <TopItemsPanel receipts={deepReceipts} products={products || []} kind="product" currencySymbol={currencySymbol} />
                                    <TopItemsPanel receipts={deepReceipts} products={products || []} kind="service" currencySymbol={currencySymbol} />
                                </div>

                                {/*
                                    Where the money comes from and where it leaks out.
                                    Category money and per-person till activity had no home
                                    on this page at all; margin leaks is the only panel that
                                    reads receipt-line `priceOverridden`/`listPrice`, which is
                                    captured at the moment of sale and cannot be recomputed
                                    from a product's current price.
                                */}
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                                    <CategoryPerformance
                                        receipts={deepReceipts}
                                        previousReceipts={filteredPreviousReceipts}
                                        products={products || []}
                                        currencySymbol={currencySymbol}
                                    />
                                    <MarginLeaksPanel
                                        receipts={deepReceipts}
                                        products={products || []}
                                        currencySymbol={currencySymbol}
                                    />
                                </div>

                                <div className="mt-6">
                                    <StaffPerformance
                                        receipts={deepReceipts}
                                        users={users || []}
                                        currencySymbol={currencySymbol}
                                    />
                                </div>

                                <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 mt-6">
                                    <div className="lg:col-span-3">
                                        <SalesOverTimeChart receipts={deepReceipts} currencySymbol={currencySymbol} data={effectiveTierFilter === 'all' ? (monthlyStats || undefined) : undefined} />
                                    </div>
                                    <div className="lg:col-span-2">
                                        <ProfitLossChart receipts={deepReceipts} currencySymbol={currencySymbol} />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 mt-6">
                                    <div className="lg:col-span-3">
                                        <PaymentMethodDistribution receipts={deepReceipts} currencySymbol={currencySymbol} />
                                    </div>
                                    <div className="lg:col-span-2">
                                        <TopCustomersList receipts={deepReceipts} currencySymbol={currencySymbol} />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 gap-6 mt-6">
                                    <DeadStockAnalysis products={products || []} receipts={widestReceipts} currencySymbol={currencySymbol} />
                                    <HourlySalesHeatmap receipts={deepReceipts} />
                                    <BasketAnalysis receipts={deepReceipts} />
                                </div>
                                <FeatureGate
                                    requiredPlan="business"
                                    currentPlan={featurePlan(business)}
                                    hasLifetimeAccess={hasLifetimeAccess}
                                    featureName={t('reports.gateCustomerName')}
                                    featureDescription={t('reports.gateCustomerBody')}
                                >
                                    <div className="grid grid-cols-1 gap-6 mt-6">
                                        <CustomerAnalytics
                                            customers={customers || []}
                                            receipts={deepReceipts}
                                            currencySymbol={currencySymbol}
                                            totalBusinessCustomers={finalReportData?.totalCustomers}
                                        />
                                        <AbcAnalysis receipts={deepReceipts} products={products || []} currencySymbol={currencySymbol} />
                                    </div>
                                </FeatureGate>
                            </FeatureGate>
                        </TabsContent>
                        <TabsContent value="profit-loss" className="mt-0">
                            <FeatureGate
                                requiredPlan="growth"
                                currentPlan={featurePlan(business)}
                                hasLifetimeAccess={hasLifetimeAccess}
                                bypass={isTodayOnlyRange}
                                featureName={t('reports.gateProfitLossName')}
                                featureDescription={t('reports.gateProfitLossBody')}
                            >
                                <ProfitLossStatement 
                                    receipts={deepReceipts} 
                                    products={products || []} 
                                    expenses={reportBatchExpenses}
                                    currencySymbol={currencySymbol} 
                                />
                            </FeatureGate>
                        </TabsContent>
                        <TabsContent value="daily-sales" className="mt-0">
                            <FeatureGate
                                requiredPlan="pro"
                                currentPlan={featurePlan(business)}
                                hasLifetimeAccess={hasLifetimeAccess}
                                bypass={isTodayOnlyRange}
                                featureName={t('reports.tabDailySales')}
                                featureDescription={t('reports.gateDailySalesBody')}
                            >
                                <DailySalesItemsTable receipts={filteredWidestReceipts} products={products || []} currencySymbol={currencySymbol} />
                            </FeatureGate>
                        </TabsContent>
                        {isOwnerOrAdmin && (
                            <TabsContent value="business-rating" className="mt-0">
                                <BusinessRatingPanel />
                            </TabsContent>
                        )}
                    </>
                )}
            </Tabs>
        </div>
    );
}
