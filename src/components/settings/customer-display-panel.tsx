'use client';

import * as React from 'react';
import {
  Check,
  Clock,
  ExternalLink,
  Hand,
  Image as ImageIcon,
  Landmark,
  LayoutGrid,
  Maximize2,
  Monitor,
  MonitorOff,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Store,
  Trash2,
  Volume2,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { usePOS } from '@/context/pos-context';
import { useBranch } from '@/context/branch-context';
import { formatCartItemDisplayName, getCartItemId, resolveBasePriceForTier } from '@/lib/uom';
import { cn } from '@/lib/utils';
import type {
  BusinessInstance,
  CustomerDisplayLayout,
  CustomerDisplaySettings,
  CustomerDisplayTheme,
} from '@/types';
import {
  buildSamplePreviewPayload,
  checkCustomerDisplayOpen,
  closeCustomerDisplayWindow,
  isTauriDesktopEnv,
  listConnectedMonitors,
  openCustomerDisplayWindow,
  playCustomerDisplayChime,
  publishCustomerDisplayState,
  requestLiveCustomerDisplaySync,
  resolveBankDetailsForDisplay,
  type CustomerDisplayCartItem,
  type CustomerDisplayCommandPayload,
  type CustomerDisplayFeaturedProduct,
  type CustomerDisplayMode,
  type CustomerDisplayPayload,
  type DisplayMonitorInfo,
} from '@/lib/customer-display';
import { ScaledCustomerDisplayPreview } from '@/components/pos/customer-display-screen';
import { CURRENCY_SYMBOLS } from '@/lib/constants';

interface CustomerDisplayPanelProps {
  settings: CustomerDisplaySettings;
  business?: BusinessInstance | null;
  onUpdate: (next: CustomerDisplaySettings) => void;
}

const THEME_OPTIONS: {
  id: CustomerDisplayTheme;
  label: string;
  desc: string;
  swatch: string;
}[] = [
  {
    id: 'auto',
    label: 'Match App',
    desc: 'Light on Light · Dark on Dark',
    swatch: 'bg-gradient-to-r from-[#F5F5F2] via-[#F5F5F2] to-[#111114] border-stone-300',
  },
  {
    id: 'light',
    label: 'Pure Light',
    desc: 'Crisp white & warm alabaster',
    swatch: 'bg-[#F5F5F2] border-stone-300',
  },
  {
    id: 'brand',
    label: 'Warm Linen',
    desc: 'Editorial cream & dashed cards',
    swatch: 'bg-[#F8F5EE] border-dashed border-[#F47125]/60',
  },
  {
    id: 'dark',
    label: 'Obsidian',
    desc: 'Low-glare dark counter mode',
    swatch: 'bg-[#0B0B0E] border-zinc-700',
  },
];

const LAYOUT_OPTIONS: {
  id: CustomerDisplayLayout;
  label: string;
  desc: string;
}[] = [
  {
    id: 'split',
    label: 'POS Split (Recommended)',
    desc: 'POS product grid on the left · live Cart & Place Order on the right',
  },
  {
    id: 'classic',
    label: 'Standard POS Split',
    desc: '4-column product cards alongside the customer cart & Place Order',
  },
  {
    id: 'compact',
    label: 'Large-Font Compact',
    desc: 'Wider cart rail with larger totals for 7"–10" counter touchscreens',
  },
];

type ConfigSection = 'display' | 'checkout' | 'branding';

export function CustomerDisplayPanel({
  settings,
  business,
  onUpdate,
}: CustomerDisplayPanelProps) {
  const { toast } = useToast();
  const {
    products,
    customers,
    cart,
    subtotal,
    tax,
    taxRate,
    discount,
    total,
    pricingTier,
    selectedCustomer,
    currentUserProfile,
  } = usePOS();
  const { activeBranchId, branches } = useBranch();
  const activeBranch = React.useMemo(
    () => (activeBranchId && activeBranchId !== 'all' ? branches.find((b) => b.id === activeBranchId) || null : null),
    [branches, activeBranchId],
  );
  const [previewMode, setPreviewMode] = React.useState<CustomerDisplayMode>('scanning');
  const [activeSection, setActiveSection] = React.useState<ConfigSection>('display');
  const [monitors, setMonitors] = React.useState<DisplayMonitorInfo[]>([]);
  const [isLoadingMonitors, setIsLoadingMonitors] = React.useState(false);
  const [isDisplayOpen, setIsDisplayOpen] = React.useState(false);
  const [isLaunching, setIsLaunching] = React.useState(false);
  const [newPromoText, setNewPromoText] = React.useState('');
  const [newPromoImage, setNewPromoImage] = React.useState('');
  const [isDesktop, setIsDesktop] = React.useState(false);

  const currencySymbol = business?.settings?.currency
    ? CURRENCY_SYMBOLS[business.settings.currency] || '₦'
    : '₦';
  const bankDetails = React.useMemo(
    () => resolveBankDetailsForDisplay(business),
    [business],
  );

  // Pull real in-stock store products (respecting retail/wholesale tier) for the interactive preview
  const liveFeaturedProducts = React.useMemo<CustomerDisplayFeaturedProduct[]>(() => {
    if (!Array.isArray(products) || products.length === 0) return [];
    const allowBackorders = business?.settings?.allowBackorders ?? true;
    const available = products.filter((p) => {
      if (!p || (p as any).status === 'deleted') return false;
      const tierPrice = resolveBasePriceForTier(p, pricingTier || 'retail');
      if (tierPrice <= 0) return false;
      if (p.categoryType === 'service') return true;
      return allowBackorders ? true : (p.stock || 0) > 0;
    });
    return [...available]
      .sort((a, b) => (b.imageUrl ? 1 : 0) - (a.imageUrl ? 1 : 0))
      .slice(0, 60)
      .map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category || null,
        price: resolveBasePriceForTier(p, pricingTier || 'retail'),
        unit: p.baseUnit || null,
        imageUrl: p.imageUrl || null,
        stock: Number(p.stock || 0),
        isService: p.categoryType === 'service',
      }));
  }, [products, pricingTier, business?.settings?.allowBackorders]);

  const liveCartItemsForPreview = React.useMemo<CustomerDisplayCartItem[]>(() => {
    if (!Array.isArray(cart) || cart.length === 0) return [];
    return cart.map((item) => {
      const unitPrice = Number(item.product.price || 0);
      const listPrice =
        typeof item.originalPrice === 'number' && item.originalPrice > 0
          ? item.originalPrice
          : unitPrice;
      return {
        id: getCartItemId(item),
        productId: item.product.id,
        name: formatCartItemDisplayName(item.product.name, item.unit),
        unit: item.unit || null,
        quantity: item.quantity,
        unitPrice,
        lineTotal: Math.round(unitPrice * item.quantity * 100) / 100,
        listPrice,
        imageUrl: item.product.imageUrl || null,
        isPriceOverride: !!item.isPriceOverride,
        priceTier: item.priceTier || pricingTier || 'retail',
      };
    });
  }, [cart, pricingTier]);

  const realPreviewCustomer = React.useMemo(() => {
    const cust = selectedCustomer || (Array.isArray(customers) && customers.length > 0 ? customers[0] : null);
    if (!cust?.name) return null;
    return { name: cust.name, loyaltyPoints: cust.loyaltyPoints || 0 };
  }, [selectedCustomer, customers]);

  const refreshDisplays = React.useCallback(async () => {
    setIsLoadingMonitors(true);
    try {
      const [foundMonitors, status] = await Promise.all([
        listConnectedMonitors(),
        checkCustomerDisplayOpen(),
      ]);
      setMonitors(foundMonitors);
      setIsDisplayOpen(status.open);
    } finally {
      setIsLoadingMonitors(false);
    }
  }, []);

  React.useEffect(() => {
    setIsDesktop(isTauriDesktopEnv());
    refreshDisplays();
    const id = setInterval(() => {
      checkCustomerDisplayOpen()
        .then((s) => setIsDisplayOpen(s.open))
        .catch(() => {});
    }, 4000);
    return () => clearInterval(id);
  }, [refreshDisplays]);

  const patch = (partial: Partial<CustomerDisplaySettings>) => {
    onUpdate({ ...settings, ...partial });
  };

  const baseSamplePayload = React.useMemo(
    () =>
      buildSamplePreviewPayload(
        previewMode,
        settings,
        business,
        currencySymbol,
        liveFeaturedProducts,
        {
          branchName: activeBranch?.name || null,
          cashierName: currentUserProfile?.name || null,
          sampleCustomer: realPreviewCustomer,
          liveCartItems: liveCartItemsForPreview,
          liveTotals:
            liveCartItemsForPreview.length > 0
              ? { subtotal, tax, taxRate, discount, total }
              : null,
        },
      ),
    [
      previewMode,
      settings,
      business,
      currencySymbol,
      liveFeaturedProducts,
      activeBranch?.name,
      currentUserProfile?.name,
      realPreviewCustomer,
      liveCartItemsForPreview,
      subtotal,
      tax,
      taxRate,
      discount,
      total,
    ],
  );

  // Interactive sandbox basket inside the Settings preview so merchants can test
  // clicking product `+` buttons and `-` / `+` / trash right inside Settings!
  const [previewOverrideItems, setPreviewOverrideItems] = React.useState<
    CustomerDisplayCartItem[] | null
  >(null);
  const [previewLastItemId, setPreviewLastItemId] = React.useState<string | null>(null);

  const samplePayload = React.useMemo<CustomerDisplayPayload>(() => {
    if (!previewOverrideItems || previewMode === 'thank_you') {
      return baseSamplePayload;
    }
    const items = previewOverrideItems;
    const subtotal = items.reduce((sum, it) => sum + it.lineTotal, 0);
    const itemCount = items.reduce((sum, it) => sum + it.quantity, 0);
    const lineSavings = items.reduce((acc, it) => {
      if (typeof it.listPrice === 'number' && it.listPrice > it.unitPrice) {
        return acc + (it.listPrice - it.unitPrice) * it.quantity;
      }
      return acc;
    }, 0);
    const discount = items.length > 0 ? Math.min(baseSamplePayload.discount, subtotal) : 0;
    const tax =
      items.length > 0
        ? Math.round(subtotal * ((baseSamplePayload.taxRate || 0) / 100) * 100) / 100
        : 0;
    const total = Math.max(0, Math.round((subtotal - discount + tax) * 100) / 100);
    const nextMode: CustomerDisplayMode =
      previewMode === 'payment'
        ? 'payment'
        : items.length > 0
          ? 'scanning'
          : 'idle';

    return {
      ...baseSamplePayload,
      mode: nextMode,
      items,
      itemCount,
      subtotal,
      tax,
      discount,
      total,
      savingsTotal: Math.max(0, Math.round((lineSavings + discount) * 100) / 100),
      lastUpdatedItemId: previewLastItemId || (items[items.length - 1]?.id ?? null),
    };
  }, [baseSamplePayload, previewOverrideItems, previewLastItemId, previewMode]);

  const handlePreviewCommand = React.useCallback(
    (cmd: CustomerDisplayCommandPayload) => {
      const catalog = samplePayload.featuredProducts || [];
      if (cmd.type === 'ADD_PRODUCT') {
        const prod = catalog.find((p) => p.id === cmd.productId);
        if (!prod) return;
        if (previewMode === 'idle') setPreviewMode('scanning');
        setPreviewOverrideItems((prev) => {
          const base = prev ?? (previewMode === 'idle' ? [] : baseSamplePayload.items);
          const existing = base.find((it) => it.productId === prod.id);
          if (existing) {
            const nextQty = existing.quantity + 1;
            setPreviewLastItemId(existing.id);
            return base.map((it) =>
              it.id === existing.id
                ? { ...it, quantity: nextQty, lineTotal: Math.round(it.unitPrice * nextQty * 100) / 100 }
                : it,
            );
          }
          const created: CustomerDisplayCartItem = {
            id: prod.id,
            productId: prod.id,
            name: prod.name,
            unit: prod.unit || null,
            quantity: 1,
            unitPrice: prod.price,
            lineTotal: prod.price,
            listPrice: prod.price,
            imageUrl: prod.imageUrl || null,
            updatedAt: Date.now(),
          };
          setPreviewLastItemId(created.id);
          return [...base, created];
        });
        return;
      }

      if (cmd.type === 'UPDATE_QTY') {
        setPreviewOverrideItems((prev) => {
          const base = prev ?? baseSamplePayload.items;
          if (cmd.quantity <= 0) {
            return base.filter((it) => it.id !== cmd.cartItemId);
          }
          setPreviewLastItemId(cmd.cartItemId);
          return base.map((it) =>
            it.id === cmd.cartItemId
              ? { ...it, quantity: cmd.quantity, lineTotal: Math.round(it.unitPrice * cmd.quantity * 100) / 100 }
              : it,
          );
        });
        return;
      }

      if (cmd.type === 'REMOVE_ITEM') {
        setPreviewOverrideItems((prev) => {
          const base = prev ?? baseSamplePayload.items;
          return base.filter((it) => it.id !== cmd.cartItemId);
        });
        return;
      }

      if (cmd.type === 'CLEAR_CART') {
        setPreviewOverrideItems([]);
        setPreviewLastItemId(null);
        return;
      }

      if (cmd.type === 'PLACE_ORDER' || cmd.type === 'READY_TO_PAY') {
        toast({
          variant: 'success',
          title: 'Preview: Order Sent to Cashier',
          description: 'On a live counter, the cashier immediately sees an Order Placed banner + chime on their POS screen.',
        });
      }
    },
    [samplePayload.featuredProducts, baseSamplePayload.items, previewMode, toast],
  );

  const handleToggleMaster = (checked: boolean) => {
    patch({ enabled: checked });
    if (!checked) {
      void closeCustomerDisplayWindow();
      setIsDisplayOpen(false);
    }
  };

  const handleLaunchDisplay = async () => {
    if (!settings.enabled) {
      patch({ enabled: true });
    }
    setIsLaunching(true);
    try {
      const res = await openCustomerDisplayWindow({
        monitorIndex: settings.targetMonitorIndex,
        fullscreen: settings.fullscreen,
      });
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'Could Not Open Customer Screen',
          description: res.message || 'Check pop-up or display permissions and try again.',
        });
        return;
      }
      setIsDisplayOpen(true);
      // Request the real live POS state from CustomerDisplaySyncBridge instead of pushing sample data
      setTimeout(() => {
        requestLiveCustomerDisplaySync();
      }, 450);
      toast({
        variant: 'success',
        title: 'Customer Display Launched',
        description:
          res.mode === 'tauri'
            ? monitors.length > 1
              ? 'Placed onto your secondary display while keeping barcode focus on your cashier screen.'
              : 'Opened in a separate window. Connect a second screen (Extend mode) for automatic kiosk placement.'
            : 'Opened in a second window — drag it onto your rear customer screen and toggle Fullscreen.',
      });
    } finally {
      setIsLaunching(false);
    }
  };

  const handleCloseDisplay = async () => {
    await closeCustomerDisplayWindow();
    setIsDisplayOpen(false);
    toast({
      title: 'Customer Display Closed',
      description: 'Reopen anytime from Dual Screen settings or the POS top bar.',
    });
  };

  const handlePushSampleToLive = () => {
    publishCustomerDisplayState(samplePayload);
    toast({
      variant: 'success',
      title: 'Preview Sent to Live Screen',
      description: `Displayed "${previewMode.replace('_', ' ')}" view on your connected customer screen.`,
    });
  };

  const handleAddPromo = () => {
    const cleaned = newPromoText.trim();
    if (!cleaned) return;
    if ((settings.promoMessages || []).length >= 8) {
      toast({
        variant: 'destructive',
        title: 'Promo Limit Reached',
        description: 'You can keep up to 8 rotating store messages.',
      });
      return;
    }
    patch({ promoMessages: [...(settings.promoMessages || []), cleaned] });
    setNewPromoText('');
  };

  const handleRemovePromo = (idx: number) => {
    patch({
      promoMessages: (settings.promoMessages || []).filter((_, i) => i !== idx),
    });
  };

  const handleAddPromoImage = () => {
    const cleaned = newPromoImage.trim();
    if (!cleaned) return;
    if (!/^https?:\/\//i.test(cleaned)) {
      toast({
        variant: 'destructive',
        title: 'Invalid Image URL',
        description: 'Enter a valid https:// image link.',
      });
      return;
    }
    patch({ promoImageUrls: [...(settings.promoImageUrls || []), cleaned] });
    setNewPromoImage('');
  };

  const handleRemovePromoImage = (idx: number) => {
    patch({
      promoImageUrls: (settings.promoImageUrls || []).filter((_, i) => i !== idx),
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. Master Activation & Hardware Launch Card */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Monitor className="h-5 w-5 text-primary" />
                  Dual-Screen Customer Display
                </CardTitle>
                <Badge
                  variant="outline"
                  className={cn(
                    'gap-1.5 text-[11px] font-medium',
                    isDisplayOpen
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : settings.enabled
                        ? 'border-primary/30 bg-primary/5 text-primary'
                        : 'text-muted-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      isDisplayOpen
                        ? 'bg-emerald-500 animate-pulse'
                        : settings.enabled
                          ? 'bg-primary'
                          : 'bg-muted-foreground/50',
                    )}
                  />
                  {isDisplayOpen ? 'Screen Live' : settings.enabled ? 'Ready' : 'Disabled'}
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  {monitors.length} {monitors.length === 1 ? 'Display' : 'Displays'} ·{' '}
                  {isDesktop ? 'Desktop Native' : 'Web'}
                </Badge>
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[10px] gap-1',
                    settings.allowCustomerTouch
                      ? 'border-[#F47125]/35 bg-[#F47125]/5 text-[#D95915] dark:text-[#FF9B62]'
                      : 'text-muted-foreground',
                  )}
                >
                  <Hand className="h-3 w-3" />
                  {settings.allowCustomerTouch ? 'Two-Way Touch On' : 'View-Only Mode'}
                </Badge>
              </div>
              <CardDescription>
                Connect a customer-facing second screen to show live scanned items, featured store
                products, bank transfer account details, cash change, and digital receipt QR codes.
              </CardDescription>
            </div>

            <div className="flex items-center gap-3 shrink-0 border rounded-xl px-3.5 py-2 bg-muted/20">
              <div className="text-right">
                <Label htmlFor="cfd-master-switch" className="text-xs font-semibold cursor-pointer block">
                  {settings.enabled ? 'Enabled' : 'Disabled'}
                </Label>
                <span className="text-[10px] text-muted-foreground">Auto-saves</span>
              </div>
              <Switch
                id="cfd-master-switch"
                checked={settings.enabled}
                onCheckedChange={handleToggleMaster}
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-0">
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t">
            <p className="text-xs text-muted-foreground max-w-xl">
              Tip for dual-screen Windows terminals: set Windows Display Settings to{' '}
              <strong className="text-foreground">Extend these displays</strong>. Zeneva snaps the
              customer view onto the rear monitor automatically without taking focus away from your
              barcode scanner.
            </p>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={refreshDisplays}
                disabled={isLoadingMonitors}
                className="gap-1.5"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isLoadingMonitors && 'animate-spin')} />
                Detect Screens
              </Button>

              {isDisplayOpen && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCloseDisplay}
                  className="gap-1.5 text-destructive hover:text-destructive"
                >
                  <MonitorOff className="h-3.5 w-3.5" />
                  Close Screen
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                onClick={handleLaunchDisplay}
                disabled={isLaunching}
                className="gap-1.5"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {isDisplayOpen ? 'Focus / Reposition Screen' : 'Launch Customer Screen'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. Live Preview + Clean 3-Tab Configurator */}
      <div className={cn('grid grid-cols-1 xl:grid-cols-12 gap-6 items-start', !settings.enabled && 'opacity-65')}>
        {/* Left: Live Counter Screen Preview */}
        <Card className="xl:col-span-7 overflow-hidden">
          <CardHeader className="pb-3 border-b bg-muted/15">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold">Live Screen Preview</CardTitle>
                <CardDescription className="text-xs">
                  Preview how shoppers see your counter in each stage of checkout.
                </CardDescription>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'idle', label: 'Storefront' },
                    { id: 'scanning', label: 'Live Basket' },
                    { id: 'payment', label: 'Checkout' },
                    { id: 'thank_you', label: 'Thank You' },
                  ] as { id: CustomerDisplayMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setPreviewMode(m.id);
                      if (m.id === 'idle' || m.id === 'thank_you') {
                        setPreviewOverrideItems(null);
                      }
                    }}
                    className={cn(
                      'px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer border',
                      previewMode === m.id
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-border hover:bg-muted',
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-5 sm:p-6 bg-[#ECEBE7]/80 dark:bg-zinc-950/60">
            {/* Airy Apple/Zeneva Hardware Studio Mockup Frame (matches uploaded reference!) */}
            <div className="rounded-[22px] bg-white dark:bg-zinc-900 p-2.5 shadow-[0_14px_40px_rgba(15,23,42,0.08)] border border-black/[0.06] dark:border-zinc-800">
              <ScaledCustomerDisplayPreview
                payload={samplePayload}
                onCommand={settings.allowCustomerTouch ? handlePreviewCommand : undefined}
                onThankYouExpire={() => setPreviewMode('idle')}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 mt-3.5 px-1">
              <span className="text-[11px] text-muted-foreground">
                {settings.allowCustomerTouch && previewMode !== 'payment' && previewMode !== 'thank_you'
                  ? 'Interactive preview — tap products, adjust cart quantities, or click Place Order above.'
                  : 'Pixel-accurate 16:10 preview · '}
                {(!settings.allowCustomerTouch || previewMode === 'payment' || previewMode === 'thank_you') && (
                  <>
                    {liveFeaturedProducts.length > 0 ? `${liveFeaturedProducts.length} live store items` : 'add products in Inventory to preview catalog'} ·{' '}
                    <span className="capitalize">{settings.theme === 'auto' ? 'Match App Theme' : settings.theme}</span>
                  </>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                {previewOverrideItems !== null && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPreviewOverrideItems(null);
                      setPreviewLastItemId(null);
                    }}
                    className="h-7 text-xs gap-1 text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Preview
                  </Button>
                )}
                {isDisplayOpen && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handlePushSampleToLive}
                    className="h-7 text-xs gap-1.5 text-primary hover:text-primary"
                  >
                    <Send className="h-3 w-3" />
                    Push Preview to Live Screen
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Right: Streamlined 3-Section Settings Panel */}
        <Card className="xl:col-span-5">
          <CardHeader className="pb-3 border-b">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-muted/60 border">
              {(
                [
                  { id: 'display', label: 'Display', icon: Palette },
                  { id: 'checkout', label: 'Checkout', icon: QrCode },
                  { id: 'branding', label: 'Branding', icon: Sparkles },
                ] as { id: ConfigSection; label: string; icon: any }[]
              ).map((sec) => {
                const Icon = sec.icon;
                const active = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setActiveSection(sec.id)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-all cursor-pointer',
                      active
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {sec.label}
                  </button>
                );
              })}
            </div>
          </CardHeader>

          <CardContent className="p-5 space-y-5">
            {activeSection === 'display' && (
              <>
                {/* Monitor Picker */}
                <div className="space-y-1.5">
                  <Label htmlFor="cfd-target-monitor" className="text-xs font-semibold flex items-center gap-1.5">
                    <Maximize2 className="h-3.5 w-3.5 text-primary" />
                    Target Counter Monitor
                  </Label>
                  <Select
                    value={String(settings.targetMonitorIndex)}
                    onValueChange={(v) => patch({ targetMonitorIndex: Number(v) })}
                  >
                    <SelectTrigger id="cfd-target-monitor" className="h-9 text-xs">
                      <SelectValue placeholder="Auto (Secondary Display)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="-1">Auto — Secondary Screen (Recommended)</SelectItem>
                      {monitors.map((m) => (
                        <SelectItem key={m.index} value={String(m.index)}>
                          {m.name} ({m.width}×{m.height}){m.isPrimary ? ' · Primary' : ' · Secondary'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Window Behavior */}
                <div className="space-y-3 rounded-xl border p-3.5 bg-muted/15">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor="cfd-fullscreen" className="text-xs font-semibold cursor-pointer">
                        Fullscreen Kiosk Mode
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Borderless edge-to-edge display on secondary monitors.
                      </p>
                    </div>
                    <Switch
                      id="cfd-fullscreen"
                      checked={settings.fullscreen}
                      onCheckedChange={(checked) => patch({ fullscreen: checked })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-2 border-t">
                    <div>
                      <Label htmlFor="cfd-auto-open" className="text-xs font-semibold cursor-pointer">
                        Auto-Open on POS Launch
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Open the rear screen automatically when entering POS.
                      </p>
                    </div>
                    <Switch
                      id="cfd-auto-open"
                      checked={settings.autoOpenOnPos}
                      onCheckedChange={(checked) => patch({ autoOpenOnPos: checked })}
                    />
                  </div>
                </div>

                {/* Theme Picker */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <Palette className="h-3.5 w-3.5 text-primary" />
                    Color Theme
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    {THEME_OPTIONS.map((opt) => {
                      const active = settings.theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => patch({ theme: opt.id })}
                          className={cn(
                            'rounded-xl border p-2.5 text-left transition-all cursor-pointer flex flex-col gap-1.5',
                            active
                              ? 'border-primary ring-1 ring-primary/25 bg-primary/[0.04]'
                              : 'border-border bg-card hover:border-primary/40',
                          )}
                        >
                          <div className={cn('h-6 w-full rounded-md border flex items-center justify-end px-1.5', opt.swatch)}>
                            {active && (
                              <span className="h-3.5 w-3.5 rounded-full bg-primary text-white flex items-center justify-center">
                                <Check className="h-2.5 w-2.5" />
                              </span>
                            )}
                          </div>
                          <span className="text-xs font-semibold leading-tight">{opt.label}</span>
                          <span className="text-[10px] text-muted-foreground leading-tight">
                            {opt.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Layout Picker */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <LayoutGrid className="h-3.5 w-3.5 text-primary" />
                    Screen Layout
                  </Label>
                  <div className="space-y-2">
                    {LAYOUT_OPTIONS.map((opt) => {
                      const active = settings.layout === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => patch({ layout: opt.id })}
                          className={cn(
                            'w-full rounded-xl border p-3 text-left transition-all cursor-pointer flex items-center justify-between gap-3',
                            active
                              ? 'border-primary ring-1 ring-primary/25 bg-primary/[0.04]'
                              : 'border-border bg-card hover:border-primary/40',
                          )}
                        >
                          <div>
                            <p className="text-xs font-semibold">{opt.label}</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5">{opt.desc}</p>
                          </div>
                          {active && <Check className="h-4 w-4 text-primary shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {activeSection === 'checkout' && (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                {[
                  {
                    id: 'cfd-customer-touch',
                    icon: Hand,
                    label: 'Interactive Touch Ordering (Tap-to-Add)',
                    desc: 'Let customers tap products (+) and edit quantities on touch rear displays — updates the cashier POS cart automatically. Turn off for view-only monitors.',
                    checked: settings.allowCustomerTouch,
                    onToggle: (v: boolean) => patch({ allowCustomerTouch: v }),
                  },
                  {
                    id: 'cfd-featured-products',
                    icon: Store,
                    label: 'In-Store Product Highlights Grid',
                    desc: 'Show featured in-stock items & prices on the left showcase panel.',
                    checked: settings.showFeaturedProducts,
                    onToggle: (v: boolean) => patch({ showFeaturedProducts: v }),
                  },
                  {
                    id: 'cfd-bank-details',
                    icon: Landmark,
                    label: 'Bank Transfer Payment Card',
                    desc: bankDetails
                      ? `Displays ${bankDetails.bankName} · ${bankDetails.accountNumber} during transfer checkout.`
                      : 'Displays your bank account during Bank Transfer checkout (set in Financials).',
                    checked: settings.showBankTransferDetails,
                    onToggle: (v: boolean) => patch({ showBankTransferDetails: v }),
                  },
                  {
                    id: 'cfd-cash-change',
                    label: 'Cash Tendered & Change Due',
                    desc: 'Show cash received and exact change due clearly for cash sales.',
                    checked: settings.showCashChange,
                    onToggle: (v: boolean) => patch({ showCashChange: v }),
                  },
                  {
                    id: 'cfd-receipt-qr',
                    label: 'Digital Receipt QR Code',
                    desc: 'Let shoppers scan their receipt directly off the thank-you screen.',
                    checked: settings.showDigitalReceiptQr,
                    onToggle: (v: boolean) => patch({ showDigitalReceiptQr: v }),
                  },
                  {
                    id: 'cfd-storefront-qr',
                    label: 'Online Storefront QR Code',
                    desc: 'Show scannable online catalog QR when the counter is idle.',
                    checked: settings.showStorefrontQr,
                    onToggle: (v: boolean) => patch({ showStorefrontQr: v }),
                  },
                  {
                    id: 'cfd-item-images',
                    label: 'Basket Product Thumbnails',
                    desc: 'Display product images beside each scanned item in Order Details.',
                    checked: settings.showItemImages,
                    onToggle: (v: boolean) => patch({ showItemImages: v }),
                  },
                  {
                    id: 'cfd-unit-price',
                    label: 'Unit Price & Discount Breakdown',
                    desc: 'Show per-unit price and strikethrough original price per line.',
                    checked: settings.showUnitPrice,
                    onToggle: (v: boolean) => patch({ showUnitPrice: v }),
                  },
                  {
                    id: 'cfd-savings',
                    label: 'Total Savings Pill',
                    desc: 'Show total discount savings above Total Payment.',
                    checked: settings.showSavingsBadge,
                    onToggle: (v: boolean) => patch({ showSavingsBadge: v }),
                  },
                  {
                    id: 'cfd-customer-name',
                    label: 'Customer Name & Loyalty Points',
                    desc: 'Display attached customer greeting in Order Details header.',
                    checked: settings.showCustomerName,
                    onToggle: (v: boolean) => patch({ showCustomerName: v }),
                  },
                  {
                    id: 'cfd-clock',
                    label: 'Date & Live Clock',
                    desc: 'Show live date and time in the display top bar.',
                    checked: settings.showClock,
                    onToggle: (v: boolean) => patch({ showClock: v }),
                  },
                  {
                    id: 'cfd-chime',
                    icon: Volume2,
                    label: 'Sale Complete Chime',
                    desc: 'Play a subtle chime when a transaction completes.',
                    checked: settings.soundChime,
                    onToggle: (v: boolean) => {
                      patch({ soundChime: v });
                      if (v) playCustomerDisplayChime();
                    },
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border bg-muted/15 px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <Label htmlFor={item.id} className="text-xs font-semibold cursor-pointer flex items-center gap-1.5">
                          {Icon && <Icon className="h-3.5 w-3.5 text-primary shrink-0" />}
                          <span>{item.label}</span>
                        </Label>
                        <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                          {item.desc}
                        </p>
                      </div>
                      <Switch
                        id={item.id}
                        checked={item.checked}
                        onCheckedChange={item.onToggle}
                        className="scale-90 origin-right shrink-0"
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {activeSection === 'branding' && (
              <div className="space-y-4 max-h-[520px] overflow-y-auto pr-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-welcome-headline" className="text-xs font-semibold">
                      Welcome Headline
                    </Label>
                    <Input
                      id="cfd-welcome-headline"
                      value={settings.welcomeHeadline}
                      onChange={(e) => patch({ welcomeHeadline: e.target.value })}
                      placeholder="Welcome to our store"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-welcome-subtext" className="text-xs font-semibold">
                      Welcome Subtitle
                    </Label>
                    <Input
                      id="cfd-welcome-subtext"
                      value={settings.welcomeSubtext}
                      onChange={(e) => patch({ welcomeSubtext: e.target.value })}
                      placeholder="Fresh stock & transparent pricing"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-ty-headline" className="text-xs font-semibold">
                      Thank-You Headline
                    </Label>
                    <Input
                      id="cfd-ty-headline"
                      value={settings.thankYouHeadline}
                      onChange={(e) => patch({ thankYouHeadline: e.target.value })}
                      placeholder="Thank you for shopping with us!"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-ty-subtext" className="text-xs font-semibold">
                      Thank-You Subtitle
                    </Label>
                    <Input
                      id="cfd-ty-subtext"
                      value={settings.thankYouSubtext}
                      onChange={(e) => patch({ thankYouSubtext: e.target.value })}
                      placeholder="See you again soon"
                      className="h-9 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-ty-duration" className="text-xs font-semibold flex items-center gap-1">
                      <Clock className="h-3 w-3 text-muted-foreground" />
                      Reset After
                    </Label>
                    <Select
                      value={String(settings.thankYouDurationSec)}
                      onValueChange={(v) => patch({ thankYouDurationSec: Number(v) })}
                    >
                      <SelectTrigger id="cfd-ty-duration" className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="5">5s</SelectItem>
                        <SelectItem value="8">8s</SelectItem>
                        <SelectItem value="12">12s</SelectItem>
                        <SelectItem value="15">15s</SelectItem>
                        <SelectItem value="20">20s</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-promo-interval" className="text-xs font-semibold">
                      Promo Speed
                    </Label>
                    <Select
                      value={String(settings.promoIntervalSec)}
                      onValueChange={(v) => patch({ promoIntervalSec: Number(v) })}
                    >
                      <SelectTrigger id="cfd-promo-interval" className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="4">4s</SelectItem>
                        <SelectItem value="6">6s</SelectItem>
                        <SelectItem value="10">10s</SelectItem>
                        <SelectItem value="15">15s</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cfd-footer-note" className="text-xs font-semibold">
                      Idle Pill Text
                    </Label>
                    <Input
                      id="cfd-footer-note"
                      value={settings.footerNote || ''}
                      onChange={(e) => patch({ footerNote: e.target.value })}
                      placeholder="Ready for Next Customer"
                      className="h-9 text-xs"
                    />
                  </div>
                </div>

                {/* Rotating Store Promos */}
                <div className="rounded-xl border bg-muted/15 p-3 space-y-2.5">
                  <Label className="text-xs font-semibold">
                    Rotating Promo Messages ({(settings.promoMessages || []).length}/8)
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      value={newPromoText}
                      onChange={(e) => setNewPromoText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddPromo();
                        }
                      }}
                      placeholder="e.g. Weekend Deal: 5% off carton orders!"
                      className="h-8 text-xs"
                    />
                    <Button type="button" size="sm" variant="secondary" onClick={handleAddPromo} className="h-8 px-2.5 text-xs gap-1 shrink-0">
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                  {(settings.promoMessages || []).length > 0 && (
                    <div className="space-y-1.5">
                      {(settings.promoMessages || []).map((msg, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate">{msg}</span>
                          <button
                            type="button"
                            onClick={() => handleRemovePromo(idx)}
                            className="text-muted-foreground hover:text-destructive p-0.5 shrink-0 cursor-pointer"
                            aria-label="Remove promo"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Optional Promo Images */}
                <div className="rounded-xl border bg-muted/15 p-3 space-y-2.5">
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5 text-primary" />
                    Optional Banner Image URLs
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      value={newPromoImage}
                      onChange={(e) => setNewPromoImage(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddPromoImage();
                        }
                      }}
                      placeholder="https://..."
                      className="h-8 text-xs"
                    />
                    <Button type="button" size="sm" variant="secondary" onClick={handleAddPromoImage} className="h-8 px-2.5 text-xs gap-1 shrink-0">
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                  {(settings.promoImageUrls || []).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {(settings.promoImageUrls || []).map((url, idx) => (
                        <div key={idx} className="relative group h-11 w-16 rounded-lg overflow-hidden border bg-muted">
                          <img src={url} alt={`Banner ${idx + 1}`} className="h-full w-full object-cover" />
                          <button
                            type="button"
                            onClick={() => handleRemovePromoImage(idx)}
                            className="absolute inset-0 bg-black/60 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity cursor-pointer"
                            aria-label="Remove banner"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
