'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import html2canvas from 'html2canvas';
import { collection, query } from 'firebase/firestore';
import {
    Award,
    Check,
    Copy,
    Download,
    Globe,
    Loader,
    Pencil,
    RefreshCw,
    RotateCcw,
    Sparkles,
    WifiOff,
    CreditCard,
    UserCheck,
    BookOpen,
    Layers,
    Eye,
} from 'lucide-react';
import { useFirestore, useCollection, useMemoFirebase } from '@/firebase';
import { isActiveRegisteredBusiness, isRegisteredUserAccount } from '@/lib/admin-metrics';
import type { BusinessInstance, Product, Receipt, UserProfile } from '@/types';
import { AppConfig } from '@/lib/config';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';

// ── Types & Config ────────────────────────────────────────────────────────────

type TemplateId = 'manifesto' | 'offline' | 'cashless' | 'customers' | 'migration' | 'custom';
type BackdropId = 'sunset' | 'rose' | 'emerald' | 'slate' | 'midnight' | 'none';
type SurfaceId = 'auto' | 'light' | 'linen' | 'dark';
type AccentId = 'orange' | 'pink' | 'emerald' | 'blue' | 'violet';
type AspectId = 'landscape' | 'square' | 'wide';

interface LiveProofMetrics {
    totalBusinesses: number;
    activeStores: number;
    totalUsers: number;
    countriesCount: number;
    industriesCount: number;
    totalProducts: number;
    totalReceipts: number;
    totalUnitsSold: number;
    platformGmv: number;
    platformAOV: number;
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
    avgUnitsPerSale: number;
}

const BACKDROPS: Record<BackdropId, { label: string; style: React.CSSProperties; swatch: string; captionLight: boolean }> = {
    sunset: {
        label: 'Zeneva Sunset',
        style: { background: 'linear-gradient(135deg, #fb923c 0%, #f47125 45%, #ec4899 100%)' },
        swatch: 'from-orange-400 via-[#F47125] to-pink-500',
        captionLight: true,
    },
    rose: {
        label: 'Rose Quartz',
        style: { background: 'linear-gradient(135deg, #f9a8d4 0%, #f472b6 50%, #e879f9 100%)' },
        swatch: 'from-pink-300 via-pink-400 to-fuchsia-400',
        captionLight: true,
    },
    emerald: {
        label: 'Emerald Mist',
        style: { background: 'linear-gradient(135deg, #34d399 0%, #10b981 50%, #0d9488 100%)' },
        swatch: 'from-emerald-400 via-emerald-500 to-teal-600',
        captionLight: true,
    },
    slate: {
        label: 'Clean Studio',
        style: { background: 'linear-gradient(135deg, #e2e8f0 0%, #cbd5e1 100%)' },
        swatch: 'from-slate-200 to-slate-300',
        captionLight: false,
    },
    midnight: {
        label: 'Midnight Carbon',
        style: { background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 55%, #020617 100%)' },
        swatch: 'from-slate-800 via-slate-900 to-black',
        captionLight: true,
    },
    none: {
        label: 'No Frame',
        style: { background: 'transparent' },
        swatch: 'from-transparent to-transparent border border-dashed border-muted-foreground/40',
        captionLight: false,
    },
};

const ACCENTS: Record<
    AccentId,
    {
        label: string;
        dot: string;
        pillLight: string;
        pillDark: string;
        boxLight: string;
        boxDark: string;
    }
> = {
    orange: {
        label: 'Zeneva Orange',
        dot: 'bg-[#F47125]',
        pillLight: 'bg-orange-500/10 text-[#E05A12]',
        pillDark: 'bg-orange-500/15 text-orange-300',
        boxLight: 'bg-orange-500/10 text-[#E05A12] border border-orange-500/25',
        boxDark: 'bg-orange-500/15 text-orange-300 border border-orange-400/30',
    },
    pink: {
        label: 'Orchid Pink',
        dot: 'bg-fuchsia-500',
        pillLight: 'bg-fuchsia-500/10 text-fuchsia-600',
        pillDark: 'bg-fuchsia-500/15 text-fuchsia-300',
        boxLight: 'bg-fuchsia-500/10 text-fuchsia-600 border border-fuchsia-400/30',
        boxDark: 'bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-400/30',
    },
    emerald: {
        label: 'Emerald',
        dot: 'bg-emerald-500',
        pillLight: 'bg-emerald-500/10 text-emerald-700',
        pillDark: 'bg-emerald-500/15 text-emerald-300',
        boxLight: 'bg-emerald-500/10 text-emerald-700 border border-emerald-500/25',
        boxDark: 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30',
    },
    blue: {
        label: 'Royal Blue',
        dot: 'bg-blue-500',
        pillLight: 'bg-blue-500/10 text-blue-700',
        pillDark: 'bg-blue-500/15 text-blue-300',
        boxLight: 'bg-blue-500/10 text-blue-700 border border-blue-500/25',
        boxDark: 'bg-blue-500/15 text-blue-300 border border-blue-400/30',
    },
    violet: {
        label: 'Violet',
        dot: 'bg-violet-500',
        pillLight: 'bg-violet-500/10 text-violet-700',
        pillDark: 'bg-violet-500/15 text-violet-300',
        boxLight: 'bg-violet-500/10 text-violet-700 border border-violet-500/25',
        boxDark: 'bg-violet-500/15 text-violet-300 border border-violet-400/30',
    },
};

const TEMPLATE_META: Array<{ id: TemplateId; label: string; shortDesc: string; icon: React.ElementType }> = [
    { id: 'manifesto', label: 'Zeneva Manifesto', shortDesc: 'Full platform traction story', icon: Sparkles },
    { id: 'offline', label: 'Offline-First Proof', shortDesc: 'Sales protected during outages', icon: WifiOff },
    { id: 'cashless', label: 'Cashless Commerce', shortDesc: 'Transfers & card checkout share', icon: CreditCard },
    { id: 'customers', label: 'Customer Memory', shortDesc: 'Named buyer profiles & AOV', icon: UserCheck },
    { id: 'migration', label: 'Paper-to-Digital', shortDesc: 'Basket depth & backdated catch-up', icon: BookOpen },
    { id: 'custom', label: 'Custom Composer', shortDesc: 'Write your own with live pills', icon: Pencil },
];

const DEFAULT_CUSTOM_STORY = {
    lead: 'Running a real store means every second at the counter counts. Downtime, guesswork, and leaky notebooks quietly drain margins.',
    body: 'Out of {{sales}} sales on Zeneva, {{offline_sales}} ({{offline_pct}}) were completed completely offline — protecting {{offline_gmv}} across {{offline_stores}} stores while total platform GMV crossed {{gmv}}.',
    closingLead: 'We are',
    closingMuted: 'building the local-first retail operating system so independent stores run with enterprise precision, online or offline.',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function AnimatedMetricPill({
    value,
    prefix = '',
    suffix = '',
    decimals = 0,
    featured = false,
    accent,
    isDarkSurface,
    playKey,
}: {
    value: number;
    prefix?: string;
    suffix?: string;
    decimals?: number;
    featured?: boolean;
    accent: AccentId;
    isDarkSurface: boolean;
    playKey: number;
}) {
    const [display, setDisplay] = useState<number>(value);

    useEffect(() => {
        if (value <= 0) {
            setDisplay(0);
            return;
        }

        if (
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ) {
            setDisplay(value);
            return;
        }

        let rafId = 0;
        const durationMs = 1100;
        const start = performance.now();
        const factor = Math.pow(10, decimals);

        const tick = (now: number) => {
            const progress = Math.min(1, (now - start) / durationMs);
            const eased = 1 - Math.pow(1 - progress, 4);
            setDisplay(Math.round(eased * value * factor) / factor);
            if (progress < 1) {
                rafId = requestAnimationFrame(tick);
            } else {
                setDisplay(value);
            }
        };

        setDisplay(0);
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [value, decimals, playKey]);

    const formatted =
        decimals > 0
            ? display.toLocaleString('en-US', {
                  minimumFractionDigits: decimals,
                  maximumFractionDigits: decimals,
              })
            : Math.round(display).toLocaleString('en-US');

    const themeClasses = featured
        ? isDarkSurface
            ? ACCENTS[accent].boxDark
            : ACCENTS[accent].boxLight
        : isDarkSurface
            ? ACCENTS[accent].pillDark
            : ACCENTS[accent].pillLight;

    return (
        <span
            className={cn(
                'inline-block px-2 py-[2px] mx-0.5 rounded-md font-medium tabular-nums align-baseline leading-[1.22]',
                themeClasses,
            )}
        >
            {prefix}
            {formatted}
            {suffix}
        </span>
    );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function AdminProofStudioPage() {
    const firestore = useFirestore();
    const { resolvedTheme } = useTheme();
    const { toast } = useToast();

    const captureRef = useRef<HTMLDivElement | null>(null);

    // Real-time Firestore collections — identical source of truth as /admin-imamshaffy
    const usersQuery = useMemoFirebase(() => query(collection(firestore, 'users')), [firestore]);
    const businessesQuery = useMemoFirebase(() => query(collection(firestore, 'businessInstances')), [firestore]);
    const productsQuery = useMemoFirebase(() => query(collection(firestore, 'products')), [firestore]);
    const receiptsQuery = useMemoFirebase(() => query(collection(firestore, 'receipts')), [firestore]);

    const { data: users, isLoading: usersLoading } = useCollection<UserProfile>(usersQuery);
    const { data: businesses, isLoading: businessesLoading } = useCollection<BusinessInstance>(businessesQuery);
    const { data: products, isLoading: productsLoading } = useCollection<Product>(productsQuery);
    const { data: receipts, isLoading: receiptsLoading } = useCollection<Receipt>(receiptsQuery);

    // Studio state
    const [templateId, setTemplateId] = useState<TemplateId>('manifesto');
    const [backdrop, setBackdrop] = useState<BackdropId>('sunset');
    const [surface, setSurface] = useState<SurfaceId>('auto');
    const [accent, setAccent] = useState<AccentId>('orange');
    const [aspect, setAspect] = useState<AspectId>('landscape');
    const [showTopBar, setShowTopBar] = useState<boolean>(true);
    const [playKey, setPlayKey] = useState<number>(1);
    const [isExporting, setIsExporting] = useState<boolean>(false);
    const [copiedText, setCopiedText] = useState<boolean>(false);

    // Custom composer fields
    const [customLead, setCustomLead] = useState<string>(DEFAULT_CUSTOM_STORY.lead);
    const [customBody, setCustomBody] = useState<string>(DEFAULT_CUSTOM_STORY.body);
    const [customClosingLead, setCustomClosingLead] = useState<string>(DEFAULT_CUSTOM_STORY.closingLead);
    const [customClosingMuted, setCustomClosingMuted] = useState<string>(DEFAULT_CUSTOM_STORY.closingMuted);

    const isLoading = usersLoading || businessesLoading || productsLoading || receiptsLoading;

    // Live verified metrics computed strictly from Firestore
    const metrics: LiveProofMetrics = useMemo(() => {
        const activeBusinesses = (businesses || []).filter(isActiveRegisteredBusiness);
        const bizById = new Map<string, BusinessInstance>();
        for (const b of activeBusinesses) bizById.set(b.id, b);

        const registeredUsers = (users || []).filter(isRegisteredUserAccount);

        const countrySet = new Set<string>();
        const industrySet = new Set<string>();
        for (const b of activeBusinesses) {
            const c = String((b.settings as any)?.country || '').trim();
            if (c && c.toLowerCase() !== 'unknown' && c.toLowerCase() !== 'pending onboarding') {
                countrySet.add(c.toLowerCase());
            }
            const ind = String((b.settings as any)?.industry || (b as any).category || '').trim();
            if (ind && ind.toLowerCase() !== 'other') {
                industrySet.add(ind.toLowerCase());
            }
        }
        for (const u of registeredUsers) {
            const c = String(u.country || '').trim();
            if (c && c.toLowerCase() !== 'unknown') {
                countrySet.add(c.toLowerCase());
            }
        }

        let platformGmv = 0;
        let totalUnitsSold = 0;
        let offlineSalesCount = 0;
        let offlineSalesGmv = 0;
        let bankTransferSalesCount = 0;
        let cardSalesCount = 0;
        let cashSalesCount = 0;
        let customerLinkedSalesCount = 0;
        let backdatedSalesCount = 0;

        const activeStoreIds = new Set<string>();
        const offlineStoreIds = new Set<string>();

        for (const r of receipts || []) {
            const biz = bizById.get(r.businessId);
            const rate = biz?.settings?.currency === 'USD' ? biz?.settings?.usdToNgnRate || 1500 : 1;
            const totalNgn = (Number(r.total) || 0) * rate;

            platformGmv += totalNgn;
            if (r.businessId) activeStoreIds.add(r.businessId);

            for (const item of r.items || []) {
                totalUnitsSold += Number(item.quantity) || 0;
            }

            if (r.isOffline) {
                offlineSalesCount += 1;
                offlineSalesGmv += totalNgn;
                if (r.businessId) offlineStoreIds.add(r.businessId);
            }
            if (r.isBackdated) {
                backdatedSalesCount += 1;
            }

            const pm = String(r.paymentMethod || '');
            if (pm === 'Bank Transfer') bankTransferSalesCount += 1;
            else if (pm === 'Card') cardSalesCount += 1;
            else if (pm === 'Cash') cashSalesCount += 1;

            const rawName = String(r.customer?.name || r.customerName || '').trim().toLowerCase();
            if (
                rawName &&
                rawName !== 'walk-in customer' &&
                rawName !== 'walk-in' &&
                rawName !== 'walk in' &&
                rawName !== 'guest' &&
                rawName !== 'n/a'
            ) {
                customerLinkedSalesCount += 1;
            }
        }

        const totalReceipts = (receipts || []).length;
        const cashlessSalesCount = bankTransferSalesCount + cardSalesCount;

        return {
            totalBusinesses: activeBusinesses.length,
            activeStores: activeStoreIds.size,
            totalUsers: registeredUsers.length,
            countriesCount: Math.max(countrySet.size, 1),
            industriesCount: Math.max(industrySet.size, 1),
            totalProducts: (products || []).length,
            totalReceipts,
            totalUnitsSold,
            platformGmv,
            platformAOV: totalReceipts > 0 ? platformGmv / totalReceipts : 0,
            offlineSalesCount,
            offlineSalesGmv,
            offlineSalesPct: totalReceipts > 0 ? (offlineSalesCount / totalReceipts) * 100 : 0,
            offlineBusinessesCount: offlineStoreIds.size,
            bankTransferSalesCount,
            cardSalesCount,
            cashSalesCount,
            cashlessSalesCount,
            cashlessSalesPct: totalReceipts > 0 ? (cashlessSalesCount / totalReceipts) * 100 : 0,
            customerLinkedSalesCount,
            customerLinkedSalesPct: totalReceipts > 0 ? (customerLinkedSalesCount / totalReceipts) * 100 : 0,
            backdatedSalesCount,
            avgUnitsPerSale: totalReceipts > 0 ? totalUnitsSold / totalReceipts : 0,
        };
    }, [businesses, users, products, receipts]);

    const isDarkSurface = surface === 'dark' || (surface === 'auto' && resolvedTheme === 'dark');

    const surfaceBgClass =
        surface === 'linen'
            ? 'bg-[#F9F8F6] text-zinc-900 border-stone-200/90'
            : isDarkSurface
                ? 'bg-[#0C0F14] text-zinc-100 border-zinc-800'
                : 'bg-white text-zinc-900 border-zinc-200/90';

    const mutedClosingClass = isDarkSurface ? 'text-zinc-500' : 'text-zinc-400';

    // Token registry for Custom Composer + plain text copy
    const tokenValues: Record<
        string,
        { label: string; value: number; prefix?: string; suffix?: string; decimals?: number; text: string }
    > = useMemo(
        () => ({
            businesses: {
                label: 'Businesses',
                value: metrics.totalBusinesses,
                text: metrics.totalBusinesses.toLocaleString('en-US'),
            },
            users: {
                label: 'Users',
                value: metrics.totalUsers,
                text: metrics.totalUsers.toLocaleString('en-US'),
            },
            countries: {
                label: 'Countries',
                value: metrics.countriesCount,
                text: metrics.countriesCount.toLocaleString('en-US'),
            },
            industries: {
                label: 'Industries',
                value: metrics.industriesCount,
                text: metrics.industriesCount.toLocaleString('en-US'),
            },
            products: {
                label: 'Products',
                value: metrics.totalProducts,
                text: metrics.totalProducts.toLocaleString('en-US'),
            },
            sales: {
                label: 'Sales',
                value: metrics.totalReceipts,
                text: metrics.totalReceipts.toLocaleString('en-US'),
            },
            units: {
                label: 'Units Sold',
                value: metrics.totalUnitsSold,
                text: metrics.totalUnitsSold.toLocaleString('en-US'),
            },
            gmv: {
                label: 'GMV',
                value: Math.round(metrics.platformGmv),
                prefix: '₦',
                text: `₦${Math.round(metrics.platformGmv).toLocaleString('en-US')}`,
            },
            aov: {
                label: 'Avg Checkout',
                value: Math.round(metrics.platformAOV),
                prefix: '₦',
                text: `₦${Math.round(metrics.platformAOV).toLocaleString('en-US')}`,
            },
            offline_sales: {
                label: 'Offline Sales',
                value: metrics.offlineSalesCount,
                text: metrics.offlineSalesCount.toLocaleString('en-US'),
            },
            offline_pct: {
                label: 'Offline %',
                value: metrics.offlineSalesPct,
                suffix: '%',
                decimals: 1,
                text: `${metrics.offlineSalesPct.toFixed(1)}%`,
            },
            offline_gmv: {
                label: 'Offline GMV',
                value: Math.round(metrics.offlineSalesGmv),
                prefix: '₦',
                text: `₦${Math.round(metrics.offlineSalesGmv).toLocaleString('en-US')}`,
            },
            offline_stores: {
                label: 'Offline Stores',
                value: metrics.offlineBusinessesCount,
                text: metrics.offlineBusinessesCount.toLocaleString('en-US'),
            },
            cashless_sales: {
                label: 'Cashless Sales',
                value: metrics.cashlessSalesCount,
                text: metrics.cashlessSalesCount.toLocaleString('en-US'),
            },
            cashless_pct: {
                label: 'Cashless %',
                value: metrics.cashlessSalesPct,
                suffix: '%',
                decimals: 1,
                text: `${metrics.cashlessSalesPct.toFixed(1)}%`,
            },
            crm_sales: {
                label: 'Named Buyers',
                value: metrics.customerLinkedSalesCount,
                text: metrics.customerLinkedSalesCount.toLocaleString('en-US'),
            },
            crm_pct: {
                label: 'CRM %',
                value: metrics.customerLinkedSalesPct,
                suffix: '%',
                decimals: 1,
                text: `${metrics.customerLinkedSalesPct.toFixed(1)}%`,
            },
            backdated: {
                label: 'Backdated',
                value: metrics.backdatedSalesCount,
                text: metrics.backdatedSalesCount.toLocaleString('en-US'),
            },
        }),
        [metrics],
    );

    const resolveCustomPlain = (text: string) =>
        text.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => tokenValues[key]?.text ?? `{{${key}}}`);

    const getPlainCaption = (): string => {
        const t = tokenValues;
        switch (templateId) {
            case 'manifesto':
                return [
                    "For years, retail businesses have had to choose: cheap or reliable, offline or cloud, simple or scalable. Every trade-off turns growth into guesswork. It doesn't have to be that way.",
                    `That's why ${t.businesses.text} businesses and ${t.users.text} retail operators across ${t.countries.text} countries now run on Zeneva. Their ${t.products.text} products have powered ${t.sales.text} checkouts, moved ${t.units.text} physical items, and processed ${t.gmv.text} in real commerce.`,
                    'We are building the local-first retail operating system: fast, offline-resilient, AI-assisted, and built so every merchant scales with zero leakage.',
                ].join('\n\n');
            case 'offline':
                return [
                    "A dropped internet connection shouldn't freeze a busy checkout counter. Every missed receipt costs trust, stock accuracy, and cash.",
                    `Out of ${t.sales.text} sales recorded on Zeneva, ${t.offline_sales.text} (${t.offline_pct.text}) were completed completely offline across ${t.offline_stores.text} stores — protecting ${t.offline_gmv.text} in live retail revenue during network outages.`,
                    'Every checkout writes straight to local SQLite first, reconciles stock atomically, and syncs to the cloud the moment signal returns.',
                ].join('\n\n');
            case 'cashless':
                return [
                    'Modern retail no longer lives inside a metal cash box. Customers pay by instant transfer, card, and split tenders — and every sale has to reconcile cleanly.',
                    `Out of ${t.sales.text} sales on Zeneva, ${t.cashless_sales.text} (${t.cashless_pct.text}) were paid cashlessly — ${metrics.bankTransferSalesCount.toLocaleString('en-US')} bank transfers and ${metrics.cardSalesCount.toLocaleString('en-US')} card payments, compared to ${metrics.cashSalesCount.toLocaleString('en-US')} cash checkouts.`,
                    'Real-time verification at the counter means cleaner books, faster close-of-day audits, and zero missing transfer alerts.',
                ].join('\n\n');
            case 'customers':
                return [
                    'Most POS tools treat every shopper like a stranger. Without customer memory, stores lose repeat buyers, credit balances, and lifetime loyalty.',
                    `Out of ${t.sales.text} checkouts on Zeneva, ${t.crm_sales.text} (${t.crm_pct.text}) were linked to named customer profiles across ${metrics.activeStores.toLocaleString('en-US')} active stores — moving ${t.units.text} items at an average checkout of ${t.aov.text}.`,
                    'Zeneva turns every receipt into a living relationship — tracking spend history, debt balances, and WhatsApp follow-ups automatically.',
                ].join('\n\n');
            case 'migration':
                return [
                    'Moving a busy physical store off handwritten ledgers takes software that matches real counter speed from day one.',
                    `Merchants across ${t.industries.text} retail sectors manage ${t.products.text} unique catalog variants on Zeneva, average ${metrics.avgUnitsPerSale.toFixed(1)} units per basket, and have cleanly brought over ${t.backdated.text} backdated sales from paper books.`,
                    'From single-counter neighborhood pharmacies to high-volume multi-branch stores, Zeneva meets merchants where they already work.',
                ].join('\n\n');
            case 'custom':
                return [
                    resolveCustomPlain(customLead),
                    resolveCustomPlain(customBody),
                    `${resolveCustomPlain(customClosingLead)} ${resolveCustomPlain(customClosingMuted)}`.trim(),
                ].join('\n\n');
        }
    };

    const renderRichCustomLine = (text: string) => {
        const parts = text.split(/(\{\{[a-z_]+\}\})/g);
        let firstHighlighted = false;
        return parts.map((part, idx) => {
            const match = part.match(/^\{\{([a-z_]+)\}\}$/);
            if (!match) return <React.Fragment key={idx}>{part}</React.Fragment>;
            const token = tokenValues[match[1]];
            if (!token) return <React.Fragment key={idx}>{part}</React.Fragment>;
            const isFeatured = !firstHighlighted;
            firstHighlighted = true;
            return (
                <AnimatedMetricPill
                    key={`${idx}-${match[1]}`}
                    value={token.value}
                    prefix={token.prefix}
                    suffix={token.suffix}
                    decimals={token.decimals}
                    featured={isFeatured}
                    accent={accent}
                    isDarkSurface={isDarkSurface}
                    playKey={playKey}
                />
            );
        });
    };

    const handleDownloadPng = async () => {
        if (!captureRef.current) return;
        setIsExporting(true);
        // Tailwind Preflight sets `img { display: block }`, which breaks html2canvas's
        // internal FontMetrics baseline probe (it appends an <img> next to a <span> on
        // document.body and expects them on the same line, pushing every exported glyph down).
        const fixStyle = document.createElement('style');
        fixStyle.id = 'zeneva-html2canvas-baseline-fix';
        fixStyle.textContent = 'body > div > img { display: inline !important; }';
        document.head.appendChild(fixStyle);
        try {
            if (typeof document !== 'undefined' && document.fonts?.ready) {
                await document.fonts.ready;
            }
            const canvas = await html2canvas(captureRef.current, {
                useCORS: true,
                scale: 3,
                backgroundColor: null,
            });
            const url = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.href = url;
            link.download = `zeneva-proof-${templateId}-${new Date().toISOString().slice(0, 10)}.png`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            toast({
                title: 'HD visual exported',
                description: 'Saved 3× retina PNG ready for X, LinkedIn, or investor decks.',
            });
        } catch (err) {
            console.error('Proof Studio export failed:', err);
            toast({
                variant: 'destructive',
                title: 'Export failed',
                description: 'Could not render the PNG card. Try again or screenshot the preview.',
            });
        } finally {
            fixStyle.remove();
            setIsExporting(false);
        }
    };

    const handleCopyCaption = () => {
        const caption = getPlainCaption();
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
            navigator.clipboard.writeText(caption).catch(() => {});
        }
        setCopiedText(true);
        setTimeout(() => setCopiedText(false), 1800);
        toast({
            title: 'Story text copied',
            description: 'Live-numbered caption copied to clipboard.',
        });
    };

    const insertToken = (key: string) => {
        setCustomBody((prev) => `${prev}${prev.endsWith(' ') || prev.length === 0 ? '' : ' '}{{${key}}}`);
    };

    const pillProps = { accent, isDarkSurface, playKey };

    if (isLoading) {
        return (
            <div className="flex min-h-[60vh] items-center justify-center gap-3 text-muted-foreground">
                <Loader className="h-6 w-6 animate-spin text-primary" />
                <span className="text-sm font-medium">Loading live platform telemetry…</span>
            </div>
        );
    }

    const aspectContainerClass =
        aspect === 'square'
            ? 'max-w-[680px]'
            : aspect === 'wide'
                ? 'max-w-[980px]'
                : 'max-w-[840px]';

    const storeWord = metrics.offlineBusinessesCount === 1 ? 'store' : 'stores';
    const countryWord = metrics.countriesCount === 1 ? 'country' : 'countries';

    return (
        <div className="w-full min-w-0 space-y-6">
            {/* Page Header */}
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div className="space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
                            <Award className="h-6 w-6 text-primary" />
                            Proof &amp; Manifesto Studio
                        </h1>
                        <Badge variant="outline" className="font-mono text-xs border-emerald-500/30 text-emerald-600 dark:text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1.5" />
                            Live Firestore Data
                        </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                        Turn verified real-time Zeneva milestones into clean, shareable manifesto &amp; proof visuals for X, LinkedIn, and decks.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPlayKey((k) => k + 1)}
                        className="gap-1.5"
                    >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Replay Count
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={handleCopyCaption}
                        className="gap-1.5"
                    >
                        {copiedText ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedText ? 'Copied' : 'Copy Text'}
                    </Button>
                    <Button
                        size="sm"
                        onClick={handleDownloadPng}
                        disabled={isExporting}
                        className="gap-1.5"
                    >
                        {isExporting ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                        {isExporting ? 'Exporting 3× PNG…' : 'Download HD PNG'}
                    </Button>
                </div>
            </div>

            {/* Template Switcher Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {TEMPLATE_META.map((item) => {
                    const Icon = item.icon;
                    const active = templateId === item.id;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                                setTemplateId(item.id);
                                setPlayKey((k) => k + 1);
                            }}
                            className={cn(
                                'text-left rounded-xl border p-3.5 transition-all bg-card hover:border-primary/40',
                                active
                                    ? 'border-primary ring-2 ring-primary/20 shadow-sm'
                                    : 'border-border',
                            )}
                        >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                                <Icon className={cn('h-4 w-4', active ? 'text-primary' : 'text-muted-foreground')} />
                                {active && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                            </div>
                            <p className="text-sm font-semibold leading-tight">{item.label}</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">{item.shortDesc}</p>
                        </button>
                    );
                })}
            </div>

            {/* Main Studio Workspace: Preview Canvas + Right Controls */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start w-full">
                {/* Left: Exportable Canvas Preview */}
                <div className="lg:col-span-2 min-w-0 w-full space-y-4">
                    <Card className="overflow-hidden w-full">
                        <CardHeader className="py-3 px-4 border-b bg-muted/30 flex flex-row items-center justify-between gap-3 space-y-0">
                            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground min-w-0">
                                <Eye className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">Live Export Preview — click &ldquo;Download HD PNG&rdquo; or screenshot directly</span>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                                {metrics.totalReceipts.toLocaleString('en-US')} receipts · {metrics.totalBusinesses.toLocaleString('en-US')} stores
                            </span>
                        </CardHeader>

                        <CardContent className="p-4 sm:p-8 bg-muted/20 overflow-x-auto">
                            {/* Captured Element */}
                            <div
                                ref={captureRef}
                                style={BACKDROPS[backdrop].style}
                                className={cn(
                                    'w-full transition-all duration-300 mx-auto',
                                    aspectContainerClass,
                                    backdrop === 'none'
                                        ? 'p-0 rounded-2xl'
                                        : 'p-5 sm:p-9 md:p-11 rounded-2xl shadow-xl',
                                )}
                            >
                                {/* Inner Editorial Card */}
                                <div
                                    className={cn(
                                        'rounded-xl border shadow-2xl overflow-hidden transition-colors duration-200',
                                        surfaceBgClass,
                                    )}
                                >
                                    {/* Minimal Brand Top Chrome (Pxxl-inspired header strip) */}
                                    {showTopBar && (
                                        <div
                                            className={cn(
                                                'px-5 sm:px-8 py-3.5 border-b flex items-center justify-between gap-4',
                                                isDarkSurface ? 'border-zinc-800/90' : 'border-zinc-100',
                                            )}
                                        >
                                            <div className="flex items-center gap-2.5">
                                                {/* eslint-disable-next-line @next/next/no-img-element -- inline data URI SVG logo for html2canvas */}
                                                <img
                                                    src={AppConfig.logoIconUrl}
                                                    alt="Zeneva"
                                                    className="h-6 w-6 object-contain"
                                                />
                                                <span className="text-xs font-bold tracking-tight uppercase">
                                                    Zeneva
                                                </span>
                                            </div>

                                            <div
                                                className={cn(
                                                    'hidden sm:flex items-center gap-5 text-[11px] font-medium',
                                                    isDarkSurface ? 'text-zinc-500' : 'text-zinc-400',
                                                )}
                                            >
                                                <span>POS</span>
                                                <span>Inventory</span>
                                                <span>Offline Sync</span>
                                                <span>Zen AI</span>
                                            </div>

                                            <span
                                                className={cn(
                                                    'inline-flex items-center justify-center text-[11px] leading-none font-semibold px-3 py-1.5 rounded-md',
                                                    isDarkSurface
                                                        ? 'bg-zinc-100 text-zinc-900'
                                                        : 'bg-zinc-900 text-white',
                                                )}
                                            >
                                                zeneva.space
                                            </span>
                                        </div>
                                    )}

                                    {/* Centered Manifesto Typography Body */}
                                    <div
                                        className={cn(
                                            'mx-auto max-w-[620px] px-7 sm:px-12 md:px-14 space-y-6 sm:space-y-7 font-dm-sans text-[19px] sm:text-[23px] md:text-[25px] leading-[1.52] tracking-[-0.02em] font-normal',
                                            aspect === 'square' ? 'py-12 sm:py-16' : 'py-10 sm:py-14',
                                        )}
                                    >
                                        {templateId === 'manifesto' && (
                                            <>
                                                <p>
                                                    For years, retail businesses have had to choose: cheap or reliable, offline or cloud, simple or scalable. Every trade-off turns growth into guesswork. It doesn&apos;t have to be that way.
                                                </p>
                                                <p>
                                                    That&apos;s why{' '}
                                                    <AnimatedMetricPill value={metrics.totalBusinesses} featured {...pillProps} />{' '}
                                                    businesses, and{' '}
                                                    <AnimatedMetricPill value={metrics.totalUsers} {...pillProps} />{' '}
                                                    retail operators across{' '}
                                                    <AnimatedMetricPill value={metrics.countriesCount} {...pillProps} />{' '}
                                                    {countryWord}, now run on Zeneva. Their{' '}
                                                    <AnimatedMetricPill value={metrics.totalProducts} {...pillProps} />{' '}
                                                    products have powered{' '}
                                                    <AnimatedMetricPill value={metrics.totalReceipts} {...pillProps} />{' '}
                                                    checkouts, moved{' '}
                                                    <AnimatedMetricPill value={metrics.totalUnitsSold} {...pillProps} />{' '}
                                                    items, and processed{' '}
                                                    <AnimatedMetricPill value={Math.round(metrics.platformGmv)} prefix="₦" {...pillProps} />{' '}
                                                    in commerce.
                                                </p>
                                                <p>
                                                    We are{' '}
                                                    <span className={mutedClosingClass}>
                                                        building the local-first retail operating system: fast, offline-resilient, AI-assisted, and ready to grow with every store from counter one to multi-branch scale.
                                                    </span>
                                                </p>
                                            </>
                                        )}

                                        {templateId === 'offline' && (
                                            <>
                                                <p>
                                                    A dropped internet connection shouldn&apos;t freeze a busy checkout counter. Every lost receipt costs trust, inventory accuracy, and hard-earned cash.
                                                </p>
                                                <p>
                                                    Out of{' '}
                                                    <AnimatedMetricPill value={metrics.totalReceipts} featured {...pillProps} />{' '}
                                                    sales recorded on Zeneva,{' '}
                                                    <AnimatedMetricPill value={metrics.offlineSalesCount} {...pillProps} />{' '}
                                                    (<AnimatedMetricPill value={metrics.offlineSalesPct} decimals={1} suffix="%" {...pillProps} />)
                                                    {' '}were completed completely offline across{' '}
                                                    <AnimatedMetricPill value={metrics.offlineBusinessesCount} {...pillProps} />{' '}
                                                    {storeWord} — protecting{' '}
                                                    <AnimatedMetricPill value={Math.round(metrics.offlineSalesGmv)} prefix="₦" {...pillProps} />{' '}
                                                    in live revenue during network outages.
                                                </p>
                                                <p>
                                                    Every sale{' '}
                                                    <span className={mutedClosingClass}>
                                                        writes directly to local SQLite first, reconciles stock atomically, and syncs cleanly to the cloud the moment signal returns.
                                                    </span>
                                                </p>
                                            </>
                                        )}

                                        {templateId === 'cashless' && (
                                            <>
                                                <p>
                                                    Modern retail no longer lives inside a metal cash box. Customers pay by instant transfer, card, and split tenders — and every sale has to reconcile.
                                                </p>
                                                <p>
                                                    Out of{' '}
                                                    <AnimatedMetricPill value={metrics.totalReceipts} featured {...pillProps} />{' '}
                                                    sales on Zeneva,{' '}
                                                    <AnimatedMetricPill value={metrics.cashlessSalesCount} {...pillProps} />{' '}
                                                    (<AnimatedMetricPill value={metrics.cashlessSalesPct} decimals={1} suffix="%" {...pillProps} />)
                                                    {' '}were paid cashlessly —{' '}
                                                    <AnimatedMetricPill value={metrics.bankTransferSalesCount} {...pillProps} />{' '}
                                                    bank transfers and{' '}
                                                    <AnimatedMetricPill value={metrics.cardSalesCount} {...pillProps} />{' '}
                                                    card checkouts, compared to{' '}
                                                    <AnimatedMetricPill value={metrics.cashSalesCount} {...pillProps} />{' '}
                                                    in cash.
                                                </p>
                                                <p>
                                                    Real-time checkout{' '}
                                                    <span className={mutedClosingClass}>
                                                        tracking means cleaner end-of-day audits, instant transfer reconciliation, and total visibility across every cashier lane.
                                                    </span>
                                                </p>
                                            </>
                                        )}

                                        {templateId === 'customers' && (
                                            <>
                                                <p>
                                                    Most POS systems treat every shopper like a stranger. Without customer memory, stores lose repeat buyers, credit balances, and lifetime loyalty.
                                                </p>
                                                <p>
                                                    Out of{' '}
                                                    <AnimatedMetricPill value={metrics.totalReceipts} featured {...pillProps} />{' '}
                                                    checkouts on Zeneva,{' '}
                                                    <AnimatedMetricPill value={metrics.customerLinkedSalesCount} {...pillProps} />{' '}
                                                    (<AnimatedMetricPill value={metrics.customerLinkedSalesPct} decimals={1} suffix="%" {...pillProps} />)
                                                    {' '}were tied to named customer profiles across{' '}
                                                    <AnimatedMetricPill value={metrics.activeStores} {...pillProps} />{' '}
                                                    active stores — averaging{' '}
                                                    <AnimatedMetricPill value={Math.round(metrics.platformAOV)} prefix="₦" {...pillProps} />{' '}
                                                    per receipt.
                                                </p>
                                                <p>
                                                    Zeneva turns{' '}
                                                    <span className={mutedClosingClass}>
                                                        every receipt into a living relationship — tracking purchase history, store credit, and WhatsApp follow-ups automatically.
                                                    </span>
                                                </p>
                                            </>
                                        )}

                                        {templateId === 'migration' && (
                                            <>
                                                <p>
                                                    Moving a real retail shop off handwritten notebooks takes software built around counter speed from day one.
                                                </p>
                                                <p>
                                                    Merchants across{' '}
                                                    <AnimatedMetricPill value={metrics.industriesCount} featured {...pillProps} />{' '}
                                                    industries manage{' '}
                                                    <AnimatedMetricPill value={metrics.totalProducts} {...pillProps} />{' '}
                                                    unique SKUs on Zeneva, move an average of{' '}
                                                    <AnimatedMetricPill value={metrics.avgUnitsPerSale} decimals={1} {...pillProps} />{' '}
                                                    units per checkout, and have cleanly migrated{' '}
                                                    <AnimatedMetricPill value={metrics.backdatedSalesCount} {...pillProps} />{' '}
                                                    backdated entries from paper books.
                                                </p>
                                                <p>
                                                    From neighborhood{' '}
                                                    <span className={mutedClosingClass}>
                                                        pharmacies and fashion boutiques to high-volume distributors, Zeneva meets retailers where they already work.
                                                    </span>
                                                </p>
                                            </>
                                        )}

                                        {templateId === 'custom' && (
                                            <>
                                                <p>{renderRichCustomLine(customLead)}</p>
                                                <p>{renderRichCustomLine(customBody)}</p>
                                                <p>
                                                    {renderRichCustomLine(customClosingLead)}{' '}
                                                    <span className={mutedClosingClass}>
                                                        {renderRichCustomLine(customClosingMuted)}
                                                    </span>
                                                </p>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Subtle Frame Footer Watermark (like "Captured with Arc") */}
                                {backdrop !== 'none' && (
                                    <div className="mt-4 flex items-center justify-center gap-2">
                                        <span
                                            className={cn(
                                                'text-[11px] font-medium tracking-wide flex items-center gap-1.5',
                                                BACKDROPS[backdrop].captionLight ? 'text-white/85' : 'text-slate-600',
                                            )}
                                        >
                                            <Globe className="h-3 w-3" />
                                            Verified live on zeneva.space
                                        </span>
                                    </div>
                                )}
                            </div>
                        </CardContent>
                    </Card>

                    {/* Custom Composer Editor (only when Custom template is active) */}
                    {templateId === 'custom' && (
                        <Card>
                            <CardHeader className="pb-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div>
                                        <CardTitle className="text-base flex items-center gap-2">
                                            <Pencil className="h-4 w-4 text-primary" />
                                            Custom Story Composer
                                        </CardTitle>
                                        <CardDescription>
                                            Click any live metric chip below to drop an auto-updating pill into your proof paragraph.
                                        </CardDescription>
                                    </div>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                            setCustomLead(DEFAULT_CUSTOM_STORY.lead);
                                            setCustomBody(DEFAULT_CUSTOM_STORY.body);
                                            setCustomClosingLead(DEFAULT_CUSTOM_STORY.closingLead);
                                            setCustomClosingMuted(DEFAULT_CUSTOM_STORY.closingMuted);
                                        }}
                                        className="gap-1.5 text-xs"
                                    >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Reset
                                    </Button>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                <div className="flex flex-wrap gap-1.5">
                                    {Object.entries(tokenValues).map(([key, info]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            onClick={() => insertToken(key)}
                                            className="px-2 py-1 rounded-md border bg-muted/50 hover:bg-primary/10 hover:border-primary/40 text-[11px] font-mono transition-colors"
                                            title={`Insert {{${key}}} (${info.text})`}
                                        >
                                            +{info.label}: <span className="font-semibold text-foreground">{info.text}</span>
                                        </button>
                                    ))}
                                </div>

                                <div className="space-y-1.5">
                                    <Label className="text-xs">Paragraph 1 — Opening Statement</Label>
                                    <Textarea
                                        value={customLead}
                                        onChange={(e) => setCustomLead(e.target.value)}
                                        rows={2}
                                        className="text-sm"
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <Label className="text-xs">Paragraph 2 — Live Proof Story (supports &#123;&#123;tokens&#125;&#125;)</Label>
                                    <Textarea
                                        value={customBody}
                                        onChange={(e) => setCustomBody(e.target.value)}
                                        rows={3}
                                        className="text-sm font-mono"
                                    />
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <div className="space-y-1.5">
                                        <Label className="text-xs">Closing Bold Lead</Label>
                                        <Textarea
                                            value={customClosingLead}
                                            onChange={(e) => setCustomClosingLead(e.target.value)}
                                            rows={2}
                                            className="text-sm"
                                        />
                                    </div>
                                    <div className="sm:col-span-2 space-y-1.5">
                                        <Label className="text-xs">Closing Muted Vision</Label>
                                        <Textarea
                                            value={customClosingMuted}
                                            onChange={(e) => setCustomClosingMuted(e.target.value)}
                                            rows={2}
                                            className="text-sm"
                                        />
                                    </div>
                                </div>
                            </CardContent>
                        </Card>
                    )}
                </div>

                {/* Right: Style & Frame Controls + Verified Metrics Ledger */}
                <div className="lg:col-span-1 min-w-0 w-full space-y-4">
                    <Card>
                        <CardHeader className="pb-3">
                            <CardTitle className="text-base flex items-center gap-2">
                                <Layers className="h-4 w-4 text-primary" />
                                Studio Styling
                            </CardTitle>
                            <CardDescription>Customize frame, paper tone, highlight pills, and layout.</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-5">
                            {/* Backdrop Frame */}
                            <div className="space-y-2">
                                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Backdrop Frame</Label>
                                <div className="grid grid-cols-2 gap-2">
                                    {(Object.keys(BACKDROPS) as BackdropId[]).map((id) => {
                                        const item = BACKDROPS[id];
                                        return (
                                            <button
                                                key={id}
                                                type="button"
                                                onClick={() => setBackdrop(id)}
                                                className={cn(
                                                    'flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors',
                                                    backdrop === id
                                                        ? 'border-primary bg-primary/5 text-foreground'
                                                        : 'border-border hover:bg-muted/50 text-muted-foreground',
                                                )}
                                            >
                                                <span
                                                    className={cn('h-4 w-4 rounded-full bg-gradient-to-br shrink-0', item.swatch)}
                                                />
                                                <span className="truncate">{item.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Card Surface */}
                            <div className="space-y-2">
                                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Card Surface</Label>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                    {([
                                        { id: 'auto', label: 'Auto' },
                                        { id: 'light', label: 'Light' },
                                        { id: 'linen', label: 'Linen' },
                                        { id: 'dark', label: 'Dark' },
                                    ] as const).map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => setSurface(item.id)}
                                            className={cn(
                                                'px-2 py-1.5 rounded-lg border text-xs font-medium transition-colors truncate',
                                                surface === item.id
                                                    ? 'border-primary bg-primary/10 text-primary'
                                                    : 'border-border hover:bg-muted/50 text-muted-foreground',
                                            )}
                                        >
                                            {item.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Highlight Pill Color */}
                            <div className="space-y-2">
                                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Number Pill Highlight</Label>
                                <div className="flex flex-wrap gap-2">
                                    {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
                                        <button
                                            key={id}
                                            type="button"
                                            onClick={() => setAccent(id)}
                                            className={cn(
                                                'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors',
                                                accent === id
                                                    ? 'border-primary bg-primary/5 text-foreground'
                                                    : 'border-border hover:bg-muted/50 text-muted-foreground',
                                            )}
                                        >
                                            <span className={cn('h-2.5 w-2.5 rounded-full', ACCENTS[id].dot)} />
                                            {ACCENTS[id].label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Aspect Ratio */}
                            <div className="space-y-2">
                                <Label className="text-xs text-muted-foreground uppercase tracking-wider">Card Proportions</Label>
                                <div className="grid grid-cols-3 gap-1.5">
                                    {([
                                        { id: 'landscape', label: 'Landscape' },
                                        { id: 'square', label: 'Square' },
                                        { id: 'wide', label: 'Wide' },
                                    ] as const).map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => setAspect(item.id)}
                                            className={cn(
                                                'py-1.5 rounded-lg border text-xs font-medium transition-colors',
                                                aspect === item.id
                                                    ? 'border-primary bg-primary/10 text-primary'
                                                    : 'border-border hover:bg-muted/50 text-muted-foreground',
                                            )}
                                        >
                                            {item.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Top Chrome Toggle */}
                            <div className="flex items-center justify-between pt-2 border-t">
                                <div className="space-y-0.5">
                                    <Label htmlFor="proof-top-bar" className="text-xs font-medium">
                                        Show Zeneva Header Bar
                                    </Label>
                                    <p className="text-[11px] text-muted-foreground">
                                        Include the minimal brand strip at the top of the card.
                                    </p>
                                </div>
                                <Switch
                                    id="proof-top-bar"
                                    checked={showTopBar}
                                    onCheckedChange={setShowTopBar}
                                />
                            </div>
                        </CardContent>
                    </Card>

                    {/* Live Verified Metrics Quick Reference */}
                    <Card>
                        <CardHeader className="pb-3">
                            <CardTitle className="text-base">Verified Live Counters</CardTitle>
                            <CardDescription>Computed directly from Firestore right now.</CardDescription>
                        </CardHeader>
                        <CardContent className="grid grid-cols-2 gap-2.5 text-xs">
                            {[
                                { label: 'Platform GMV', val: tokenValues.gmv.text },
                                { label: 'Total Sales', val: tokenValues.sales.text },
                                { label: 'Offline Sales', val: `${tokenValues.offline_sales.text} (${tokenValues.offline_pct.text})` },
                                { label: 'Offline GMV', val: tokenValues.offline_gmv.text },
                                { label: 'Cashless Share', val: `${tokenValues.cashless_pct.text} (${tokenValues.cashless_sales.text})` },
                                { label: 'Named Buyers', val: `${tokenValues.crm_pct.text} (${tokenValues.crm_sales.text})` },
                                { label: 'Units Moved', val: tokenValues.units.text },
                                { label: 'Catalog SKUs', val: tokenValues.products.text },
                                { label: 'Businesses', val: tokenValues.businesses.text },
                                { label: 'Countries', val: tokenValues.countries.text },
                            ].map((row) => (
                                <div key={row.label} className="rounded-lg border bg-muted/30 px-3 py-2">
                                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{row.label}</p>
                                    <p className="font-semibold text-foreground tabular-nums mt-0.5 truncate" title={row.val}>
                                        {row.val}
                                    </p>
                                </div>
                            ))}
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>
    );
}

