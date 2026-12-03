'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
    WifiOff,
    CreditCard,
    UserCheck,
    Clock,
    Download,
    Copy,
    Check,
    Sparkles,
    ArrowUpRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export interface OperationalProofStats {
    totalReceipts: number;
    platformGmv: number;
    platformAOV: number;
    totalProductsSold: number;
    revenueGeneratingBusinessesCount: number;
    offlineSalesCount: number;
    offlineSalesGmv: number;
    offlineSalesPct: number;
    offlineBusinessesCount: number;
    bankTransferSalesCount: number;
    cardSalesCount: number;
    cashSalesCount: number;
    cashlessSalesCount: number;
    cashlessSalesPct: number;
    customerLinkedSalesCount: number;
    customerLinkedSalesPct: number;
    backdatedSalesCount: number;
    backdatedSalesPct: number;
    avgUnitsPerSale: number;
}

interface CertificatePayload {
    title: string;
    description: string;
    value: string;
    icon: React.ElementType;
}

interface PlatformProofCardsProps {
    stats: OperationalProofStats;
    onDownloadVisual: (payload: CertificatePayload) => void;
    onCopyStatement?: (statement: string, label: string) => void;
}

function AnimatedStatNumber({
    target,
    decimals = 0,
    durationMs = 1500,
    started,
}: {
    target: number;
    decimals?: number;
    durationMs?: number;
    started: boolean;
}) {
    const [displayValue, setDisplayValue] = useState<number>(target);
    const hasAnimatedRef = useRef(false);

    useEffect(() => {
        if (!started) {
            setDisplayValue(target);
            return;
        }

        // Once the entrance roll-up has played, track live Firestore updates smoothly without restarting from 0.
        if (hasAnimatedRef.current) {
            setDisplayValue(target);
            return;
        }

        if (target <= 0) {
            setDisplayValue(0);
            return;
        }

        hasAnimatedRef.current = true;

        if (
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ) {
            setDisplayValue(target);
            return;
        }

        let rafId = 0;
        const startTime = performance.now();
        const factor = Math.pow(10, decimals);

        const tick = (now: number) => {
            const elapsed = now - startTime;
            const progress = Math.min(1, elapsed / durationMs);
            const eased = 1 - Math.pow(1 - progress, 4);
            const nextVal = Math.round(eased * target * factor) / factor;
            setDisplayValue(nextVal);

            if (progress < 1) {
                rafId = requestAnimationFrame(tick);
            } else {
                setDisplayValue(target);
            }
        };

        setDisplayValue(0);
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [started, target, decimals, durationMs]);

    const formatted =
        decimals > 0
            ? displayValue.toLocaleString('en-US', {
                  minimumFractionDigits: decimals,
                  maximumFractionDigits: decimals,
              })
            : Math.round(displayValue).toLocaleString('en-US');

    return <span className="tabular-nums">{formatted}</span>;
}

export default function PlatformProofCards({
    stats,
    onDownloadVisual,
    onCopyStatement,
}: PlatformProofCardsProps) {
    const sectionRef = useRef<HTMLDivElement | null>(null);
    const [inView, setInView] = useState(false);
    const [copiedId, setCopiedId] = useState<string | null>(null);

    useEffect(() => {
        const el = sectionRef.current;
        if (!el || typeof IntersectionObserver === 'undefined') {
            setInView(true);
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setInView(true);
                    observer.disconnect();
                }
            },
            { threshold: 0.15 },
        );

        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const totalSalesText = stats.totalReceipts.toLocaleString('en-US');
    const offlineCountText = stats.offlineSalesCount.toLocaleString('en-US');
    const offlineGmvText = `₦${Math.round(stats.offlineSalesGmv).toLocaleString('en-US')}`;
    const offlinePctText = `${stats.offlineSalesPct.toFixed(1)}%`;
    const offlineStoreLabel = stats.offlineBusinessesCount === 1 ? 'store' : 'stores';

    const cashlessCountText = stats.cashlessSalesCount.toLocaleString('en-US');
    const cashlessPctText = `${stats.cashlessSalesPct.toFixed(1)}%`;
    const transferCountText = stats.bankTransferSalesCount.toLocaleString('en-US');
    const cardCountText = stats.cardSalesCount.toLocaleString('en-US');
    const cashCountText = stats.cashSalesCount.toLocaleString('en-US');

    const crmCountText = stats.customerLinkedSalesCount.toLocaleString('en-US');
    const crmPctText = `${stats.customerLinkedSalesPct.toFixed(1)}%`;

    const avgUnitsText = stats.avgUnitsPerSale.toFixed(1);
    const aovText = `₦${Math.round(stats.platformAOV).toLocaleString('en-US')}`;
    const backdatedCountText = stats.backdatedSalesCount.toLocaleString('en-US');
    const unitsMovedText = stats.totalProductsSold.toLocaleString('en-US');

    const statements = {
        offline: `Out of ${totalSalesText} sales on Zeneva, ${offlineCountText} (${offlinePctText}) were made offline — protecting ${offlineGmvText} across ${stats.offlineBusinessesCount} ${offlineStoreLabel} during network outages.`,
        cashless: `Out of ${totalSalesText} sales on Zeneva, ${cashlessCountText} (${cashlessPctText}) were cashless — ${transferCountText} Bank Transfers & ${cardCountText} Cards vs ${cashCountText} Cash.`,
        crm: `Out of ${totalSalesText} sales on Zeneva, ${crmCountText} (${crmPctText}) were linked to named customer profiles — not anonymous walk-ins.`,
        basket: `${unitsMovedText} physical items moved across ${totalSalesText} Zeneva checkouts (${avgUnitsText} units/sale · ${aovText} AOV), including ${backdatedCountText} backdated sales synced from paper books.`,
    };

    const handleCopy = (e: React.MouseEvent, id: string, text: string, label: string) => {
        e.stopPropagation();
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
            navigator.clipboard.writeText(text).catch(() => {});
        }
        setCopiedId(id);
        setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
        onCopyStatement?.(text, label);
    };

    const handleCardKeyDown = (e: React.KeyboardEvent, action: () => void) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            action();
        }
    };

    const transferBarPct =
        stats.totalReceipts > 0 ? Math.min(100, (stats.bankTransferSalesCount / stats.totalReceipts) * 100) : 0;
    const cardBarPct =
        stats.totalReceipts > 0 ? Math.min(100 - transferBarPct, (stats.cardSalesCount / stats.totalReceipts) * 100) : 0;

    const triggerOfflineModal = () =>
        onDownloadVisual({
            title: 'Offline-First Sales Proof',
            description: statements.offline,
            value: `${offlineCountText} Offline Sales · ${offlineGmvText} Protected`,
            icon: WifiOff,
        });

    const triggerCashlessModal = () =>
        onDownloadVisual({
            title: 'Cashless Checkout Proof',
            description: statements.cashless,
            value: `${cashlessPctText} Cashless · ${cashlessCountText} Sales`,
            icon: CreditCard,
        });

    const triggerCrmModal = () =>
        onDownloadVisual({
            title: 'Named Customer Memory Proof',
            description: statements.crm,
            value: `${crmPctText} Named Customers · ${crmCountText} Sales`,
            icon: UserCheck,
        });

    const triggerBasketModal = () =>
        onDownloadVisual({
            title: 'Retail Basket & Catch-Up Proof',
            description: statements.basket,
            value: `${avgUnitsText} Units/Sale · ${backdatedCountText} Backdated`,
            icon: Clock,
        });

    return (
        <div ref={sectionRef}>
            <Card>
                <CardHeader>
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div className="space-y-1">
                            <CardTitle className="flex items-center gap-2">
                                <Sparkles className="h-5 w-5 text-primary" />
                                Platform Proof &amp; Operational Milestones
                            </CardTitle>
                            <CardDescription>
                                Live-computed traction highlights from {totalSalesText} verified sales across {stats.revenueGeneratingBusinessesCount} active stores.
                            </CardDescription>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <Badge variant="outline" className="w-fit font-mono text-xs text-muted-foreground">
                                Live Telemetry
                            </Badge>
                            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                                <Link href="/admin-imamshaffy/proof">
                                    Open Proof Studio
                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </Button>
                        </div>
                    </div>
                </CardHeader>

                <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* 1. Offline-First Sales Proof */}
                    <Card
                        role="button"
                        tabIndex={0}
                        onClick={triggerOfflineModal}
                        onKeyDown={(e) => handleCardKeyDown(e, triggerOfflineModal)}
                        className="group cursor-pointer hover:shadow-lg transition-transform hover:-translate-y-1 overflow-hidden relative border-orange-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
                    >
                        <div className="absolute inset-0 bg-gradient-to-br from-orange-500/10 to-transparent pointer-events-none" />
                        <CardHeader className="pb-2 relative z-10">
                            <CardTitle className="flex justify-between items-center gap-2 text-lg">
                                <span className="flex items-center gap-2 flex-wrap">
                                    Offline Sales Made
                                    <Badge
                                        variant="secondary"
                                        className="font-mono text-[11px] bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300 border-0"
                                    >
                                        {offlinePctText}
                                    </Badge>
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={(e) => handleCopy(e, 'offline', statements.offline, 'Offline Sales Proof')}
                                        title="Copy statement"
                                        className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                                    >
                                        {copiedId === 'offline' ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                        ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                        )}
                                    </button>
                                    <div className="p-2 bg-orange-100 dark:bg-orange-900/30 rounded-full group-hover:bg-orange-200 dark:group-hover:bg-orange-900/50 transition-colors">
                                        <WifiOff className="h-5 w-5 text-orange-600 dark:text-orange-400" />
                                    </div>
                                </div>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="relative z-10">
                            <div className="flex items-baseline gap-2 flex-wrap">
                                <p className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-orange-600 to-amber-500 dark:from-orange-400 dark:to-amber-300">
                                    <AnimatedStatNumber
                                        target={stats.offlineSalesCount}
                                        durationMs={1600}
                                        started={inView}
                                    />
                                </p>
                                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                                    / {totalSalesText} sales · {offlineGmvText} protected
                                </span>
                            </div>
                            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
                                Out of <span className="font-semibold text-foreground tabular-nums">{totalSalesText}</span> sales on Zeneva,{' '}
                                <span className="font-semibold text-foreground tabular-nums">{offlineCountText}</span> were made offline — protecting{' '}
                                <span className="font-semibold text-foreground tabular-nums">{offlineGmvText}</span> across{' '}
                                <span className="font-semibold text-foreground tabular-nums">
                                    {stats.offlineBusinessesCount} {offlineStoreLabel}
                                </span>{' '}
                                during network outages.
                            </p>
                            <p className="text-xs text-orange-600/80 dark:text-orange-400/90 font-semibold mt-4 flex items-center">
                                <Download className="h-3 w-3 mr-1" /> Click to download certified visual
                            </p>
                        </CardContent>
                    </Card>

                    {/* 2. Cashless Checkout Dominance */}
                    <Card
                        role="button"
                        tabIndex={0}
                        onClick={triggerCashlessModal}
                        onKeyDown={(e) => handleCardKeyDown(e, triggerCashlessModal)}
                        className="group cursor-pointer hover:shadow-lg transition-transform hover:-translate-y-1 overflow-hidden relative border-emerald-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                    >
                        <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/10 to-transparent pointer-events-none" />
                        <CardHeader className="pb-2 relative z-10">
                            <CardTitle className="flex justify-between items-center gap-2 text-lg">
                                <span className="flex items-center gap-2 flex-wrap">
                                    Cashless Checkouts
                                    <Badge
                                        variant="secondary"
                                        className="font-mono text-[11px] bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 border-0"
                                    >
                                        {cashlessPctText}
                                    </Badge>
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={(e) => handleCopy(e, 'cashless', statements.cashless, 'Cashless Proof')}
                                        title="Copy statement"
                                        className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                                    >
                                        {copiedId === 'cashless' ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                        ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                        )}
                                    </button>
                                    <div className="p-2 bg-emerald-100 dark:bg-emerald-900/30 rounded-full group-hover:bg-emerald-200 dark:group-hover:bg-emerald-900/50 transition-colors">
                                        <CreditCard className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                                    </div>
                                </div>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="relative z-10">
                            <div className="flex items-baseline gap-2 flex-wrap">
                                <p className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-emerald-600 to-teal-500 dark:from-emerald-400 dark:to-teal-300">
                                    <AnimatedStatNumber
                                        target={stats.cashlessSalesCount}
                                        durationMs={1500}
                                        started={inView}
                                    />
                                </p>
                                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                                    / {totalSalesText} sales
                                </span>
                            </div>
                            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
                                Out of <span className="font-semibold text-foreground tabular-nums">{totalSalesText}</span> sales on Zeneva,{' '}
                                <span className="font-semibold text-foreground tabular-nums">{cashlessCountText}</span> were cashless —{' '}
                                <span className="font-semibold text-foreground tabular-nums">{transferCountText}</span> Bank Transfers &amp;{' '}
                                <span className="font-semibold text-foreground tabular-nums">{cardCountText}</span> Cards (vs{' '}
                                <span className="font-semibold text-foreground tabular-nums">{cashCountText}</span> Cash).
                            </p>
                            <div className="mt-3 h-1.5 w-full rounded-full bg-muted overflow-hidden flex">
                                <div
                                    className="h-full bg-emerald-500 transition-all duration-700"
                                    style={{ width: `${transferBarPct}%` }}
                                    title={`Bank Transfer: ${transferCountText}`}
                                />
                                <div
                                    className="h-full bg-sky-500 transition-all duration-700"
                                    style={{ width: `${cardBarPct}%` }}
                                    title={`Card: ${cardCountText}`}
                                />
                            </div>
                            <p className="text-xs text-emerald-600/80 dark:text-emerald-400/90 font-semibold mt-4 flex items-center">
                                <Download className="h-3 w-3 mr-1" /> Click to download certified visual
                            </p>
                        </CardContent>
                    </Card>

                    {/* 3. Named Customer CRM Sales */}
                    <Card
                        role="button"
                        tabIndex={0}
                        onClick={triggerCrmModal}
                        onKeyDown={(e) => handleCardKeyDown(e, triggerCrmModal)}
                        className="group cursor-pointer hover:shadow-lg transition-transform hover:-translate-y-1 overflow-hidden relative border-blue-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
                    >
                        <div className="absolute inset-0 bg-gradient-to-br from-blue-500/10 to-transparent pointer-events-none" />
                        <CardHeader className="pb-2 relative z-10">
                            <CardTitle className="flex justify-between items-center gap-2 text-lg">
                                <span className="flex items-center gap-2 flex-wrap">
                                    Named Customer Sales
                                    <Badge
                                        variant="secondary"
                                        className="font-mono text-[11px] bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border-0"
                                    >
                                        {crmPctText}
                                    </Badge>
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={(e) => handleCopy(e, 'crm', statements.crm, 'Customer Memory Proof')}
                                        title="Copy statement"
                                        className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                                    >
                                        {copiedId === 'crm' ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                        ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                        )}
                                    </button>
                                    <div className="p-2 bg-blue-100 dark:bg-blue-900/30 rounded-full group-hover:bg-blue-200 dark:group-hover:bg-blue-900/50 transition-colors">
                                        <UserCheck className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                                    </div>
                                </div>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="relative z-10">
                            <div className="flex items-baseline gap-2 flex-wrap">
                                <p className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-sky-500 dark:from-blue-400 dark:to-sky-300">
                                    <AnimatedStatNumber
                                        target={stats.customerLinkedSalesCount}
                                        durationMs={1450}
                                        started={inView}
                                    />
                                </p>
                                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                                    / {totalSalesText} sales
                                </span>
                            </div>
                            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
                                Out of <span className="font-semibold text-foreground tabular-nums">{totalSalesText}</span> sales on Zeneva,{' '}
                                <span className="font-semibold text-foreground tabular-nums">{crmCountText}</span> were linked to named customer profiles — not anonymous walk-ins.
                            </p>
                            <p className="text-xs text-blue-600/80 dark:text-blue-400/90 font-semibold mt-4 flex items-center">
                                <Download className="h-3 w-3 mr-1" /> Click to download certified visual
                            </p>
                        </CardContent>
                    </Card>

                    {/* 4. Basket Depth & Backdated Ledger Catch-Up */}
                    <Card
                        role="button"
                        tabIndex={0}
                        onClick={triggerBasketModal}
                        onKeyDown={(e) => handleCardKeyDown(e, triggerBasketModal)}
                        className="group cursor-pointer hover:shadow-lg transition-transform hover:-translate-y-1 overflow-hidden relative border-purple-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50"
                    >
                        <div className="absolute inset-0 bg-gradient-to-br from-purple-500/10 to-transparent pointer-events-none" />
                        <CardHeader className="pb-2 relative z-10">
                            <CardTitle className="flex justify-between items-center gap-2 text-lg">
                                <span className="flex items-center gap-2 flex-wrap">
                                    Basket Depth &amp; Catch-Up
                                    <Badge
                                        variant="secondary"
                                        className="font-mono text-[11px] bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300 border-0"
                                    >
                                        {backdatedCountText} backdated
                                    </Badge>
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={(e) => handleCopy(e, 'basket', statements.basket, 'Basket & Catch-Up Proof')}
                                        title="Copy statement"
                                        className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                                    >
                                        {copiedId === 'basket' ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                        ) : (
                                            <Copy className="h-3.5 w-3.5" />
                                        )}
                                    </button>
                                    <div className="p-2 bg-purple-100 dark:bg-purple-900/30 rounded-full group-hover:bg-purple-200 dark:group-hover:bg-purple-900/50 transition-colors">
                                        <Clock className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                                    </div>
                                </div>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="relative z-10">
                            <div className="flex items-baseline gap-2 flex-wrap">
                                <p className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-purple-600 to-indigo-500 dark:from-purple-400 dark:to-indigo-300">
                                    <AnimatedStatNumber
                                        target={stats.avgUnitsPerSale}
                                        decimals={1}
                                        durationMs={1400}
                                        started={inView}
                                    />
                                </p>
                                <span className="text-xs font-medium text-muted-foreground">
                                    units / sale · {aovText} AOV
                                </span>
                            </div>
                            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
                                <span className="font-semibold text-foreground tabular-nums">{unitsMovedText}</span> physical items moved across{' '}
                                <span className="font-semibold text-foreground tabular-nums">{totalSalesText}</span> checkouts, including{' '}
                                <span className="font-semibold text-foreground tabular-nums">{backdatedCountText}</span> backdated sales synced from paper books.
                            </p>
                            <p className="text-xs text-purple-600/80 dark:text-purple-400/90 font-semibold mt-4 flex items-center">
                                <Download className="h-3 w-3 mr-1" /> Click to download certified visual
                            </p>
                        </CardContent>
                    </Card>
                </CardContent>
            </Card>
        </div>
    );
}
