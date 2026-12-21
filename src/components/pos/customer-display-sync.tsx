'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowRight,
  BellRing,
  ExternalLink,
  Monitor,
  MonitorOff,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { usePOS } from '@/context/pos-context';
import { useBranch } from '@/context/branch-context';
import { formatCartItemDisplayName, getCartItemId, resolveBasePriceForTier } from '@/lib/uom';
import { hasGrowthFeatures, isCoreFeatureBlocked } from '@/lib/plan';
import {
  CFD_CHANNEL_NAME,
  CFD_PING_EVENT,
  CFD_PONG_EVENT,
  checkCustomerDisplayOpen,
  closeCustomerDisplayWindow,
  normalizeCustomerDisplaySettings,
  openCustomerDisplayWindow,
  playCustomerDisplayChime,
  publishCustomerDisplayState,
  resolveBankDetailsForDisplay,
  resolveStorefrontUrl,
  subscribeCustomerDisplayCommands,
  type CustomerDisplayCartItem,
  type CustomerDisplayCommand,
  type CustomerDisplayFeaturedProduct,
  type CustomerDisplayMode,
  type CustomerDisplayPayload,
  type CustomerDisplayThankYou,
} from '@/lib/customer-display';
import { cn } from '@/lib/utils';

const SALE_COMPLETE_DOM_EVENT = 'zeneva-cfd-sale-completed';

/**
 * Call right when a POS sale finishes in `/sales/pos/review` so the Customer-Facing
 * Display immediately transitions to the celebratory Thank-You & Receipt QR screen.
 */
export function dispatchCustomerDisplaySaleComplete(thankYou: CustomerDisplayThankYou): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<CustomerDisplayThankYou>(SALE_COMPLETE_DOM_EVENT, {
      detail: thankYou,
    }),
  );
}

/**
 * Invisible live publisher mounted once in the authenticated app shell.
 * Streams every POS cart scan, quantity tweak, customer change, payment method,
 * cash tendered/change, split tender, partial deposit, and sale completion to
 * `/customer-display` with zero extra clicks from the cashier.
 */
export function CustomerDisplaySyncBridge() {
  const pathname = usePathname();
  const router = useRouter();
  const { toast } = useToast();
  const {
    business,
    products,
    cart,
    addToCart,
    updateQuantity,
    removeFromCart,
    clearCart,
    pricingTier,
    selectedCustomer,
    subtotal,
    tax,
    taxRate,
    discount,
    total,
    paymentMethod,
    splitPayments = [],
    isPartialPaymentsEnabled,
    isPartialPayment,
    partialPaymentAmount,
    amountReceived,
    currencySymbol,
    currentUserProfile,
    isOnline,
  } = usePOS();
  const { activeBranchId, branches } = useBranch();
  const activeBranch = React.useMemo(
    () => (activeBranchId && activeBranchId !== 'all' ? branches.find((b) => b.id === activeBranchId) || null : null),
    [branches, activeBranchId],
  );

  const settings = React.useMemo(
    () =>
      normalizeCustomerDisplaySettings(
        business?.settings?.customerDisplay,
        business?.name,
      ),
    [business?.settings?.customerDisplay, business?.name],
  );
  const isDualScreenAllowed = settings.enabled && hasGrowthFeatures(business);

  // Track the exact line item that changed most recently so the customer screen
  // spotlights & auto-scrolls to every newly scanned barcode item.
  const prevCartMapRef = React.useRef<Map<string, string>>(new Map());
  const [lastUpdatedItemId, setLastUpdatedItemId] = React.useState<string | null>(null);
  const [activeThankYou, setActiveThankYou] = React.useState<CustomerDisplayThankYou | null>(null);
  const [placedOrderNotice, setPlacedOrderNotice] = React.useState<{
    itemCount: number;
    total: number;
    summary: string;
    placedAt: number;
  } | null>(null);
  const autoOpenedSessionRef = React.useRef(false);

  // Detect item additions / quantity increases / price overrides
  React.useEffect(() => {
    const nextMap = new Map<string, string>();
    let changedId: string | null = null;

    for (const item of cart) {
      const key = getCartItemId(item);
      const sig = `${item.quantity}|${item.product.price}|${item.unit || ''}|${item.priceTier || ''}`;
      nextMap.set(key, sig);
      if (prevCartMapRef.current.get(key) !== sig) {
        changedId = key;
      }
    }

    prevCartMapRef.current = nextMap;
    if (changedId) {
      setLastUpdatedItemId(changedId);
      // Instant transition out of Thank-You screen the moment cashier scans or customer taps next item!
      setActiveThankYou(null);
    } else if (cart.length === 0) {
      setLastUpdatedItemId(null);
      setPlacedOrderNotice(null);
    }
  }, [cart]);

  // Listen for completed sale events from `/sales/pos/review`
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<CustomerDisplayThankYou>).detail;
      if (detail) {
        setActiveThankYou(detail);
        setPlacedOrderNotice(null);
      }
    };
    window.addEventListener(SALE_COMPLETE_DOM_EVENT, handler);
    return () => window.removeEventListener(SALE_COMPLETE_DOM_EVENT, handler);
  }, []);

  // Auto-clear Thank-You state after configured duration
  React.useEffect(() => {
    if (!activeThankYou) return;
    const ms = Math.max(3, settings.thankYouDurationSec || 8) * 1000;
    const timer = setTimeout(() => {
      setActiveThankYou(null);
    }, ms + 400);
    return () => clearTimeout(timer);
  }, [activeThankYou, settings.thankYouDurationSec]);

  // Auto-open Customer Display window once per session when entering POS if enabled
  React.useEffect(() => {
    if (!isDualScreenAllowed || !settings.autoOpenOnPos) return;
    if (!pathname?.startsWith('/sales/pos')) return;
    if (autoOpenedSessionRef.current) return;
    autoOpenedSessionRef.current = true;

    checkCustomerDisplayOpen()
      .then((status) => {
        if (!status.open) {
          void openCustomerDisplayWindow({
            monitorIndex: settings.targetMonitorIndex,
            fullscreen: settings.fullscreen,
          });
        }
      })
      .catch(() => {});
  }, [
    pathname,
    isDualScreenAllowed,
    settings.autoOpenOnPos,
    settings.targetMonitorIndex,
    settings.fullscreen,
  ]);

  // Stream up to 120 real in-stock products (respecting the active retail/wholesale tier)
  // so buyers can search, filter by category, and tap any item directly into the POS cart.
  const featuredProducts = React.useMemo<CustomerDisplayFeaturedProduct[]>(() => {
    if (!Array.isArray(products) || products.length === 0) return [];
    const allowBackorders = business?.settings?.allowBackorders ?? true;
    const available = products.filter((p) => {
      if (!p || (p as any).status === 'deleted') return false;
      const tierPrice = resolveBasePriceForTier(p, pricingTier || 'retail');
      if (tierPrice <= 0) return false;
      if (p.categoryType === 'service') return true;
      return allowBackorders ? true : (p.stock || 0) > 0;
    });
    const sorted = [...available].sort((a, b) => {
      const aInStock = a.categoryType === 'service' || (a.stock || 0) > 0 ? 1 : 0;
      const bInStock = b.categoryType === 'service' || (b.stock || 0) > 0 ? 1 : 0;
      if (aInStock !== bInStock) return bInStock - aInStock;
      const aHasImg = a.imageUrl ? 1 : 0;
      const bHasImg = b.imageUrl ? 1 : 0;
      if (aHasImg !== bHasImg) return bHasImg - aHasImg;
      return (b.stock || 0) - (a.stock || 0);
    });
    return sorted.slice(0, 240).map((p) => ({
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

  const payload = React.useMemo<CustomerDisplayPayload | null>(() => {
    if (!business) return null;

    const mappedItems: CustomerDisplayCartItem[] = cart.map((item) => {
      const key = getCartItemId(item);
      const unitPrice = Number(item.product.price || 0);
      const listPrice =
        typeof item.originalPrice === 'number' && item.originalPrice > 0
          ? item.originalPrice
          : unitPrice;
      return {
        id: key,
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

    const lineSavings = mappedItems.reduce((acc, it) => {
      if (typeof it.listPrice === 'number' && it.listPrice > it.unitPrice) {
        return acc + (it.listPrice - it.unitPrice) * it.quantity;
      }
      return acc;
    }, 0);

    const savingsTotal = Math.max(0, Math.round((lineSavings + (discount || 0)) * 100) / 100);
    const itemCount = mappedItems.reduce((sum, it) => sum + it.quantity, 0);

    const step: CustomerDisplayPayload['step'] = pathname?.includes('/sales/pos/payment')
      ? 'payment'
      : pathname?.includes('/sales/pos/review')
        ? 'review'
        : pathname?.includes('/sales/pos/customer')
          ? 'customer'
          : pathname?.includes('/sales/pos/select-products')
            ? 'select-products'
            : 'other';

    let mode: CustomerDisplayMode = 'idle';
    if (activeThankYou && mappedItems.length === 0) {
      mode = 'thank_you';
    } else if (mappedItems.length > 0 && (step === 'payment' || step === 'review')) {
      mode = 'payment';
    } else if (mappedItems.length > 0) {
      mode = 'scanning';
    }

    const effectivePartial =
      isPartialPaymentsEnabled &&
      isPartialPayment &&
      partialPaymentAmount > 0 &&
      partialPaymentAmount < total - 0.01;

    const cleanBizName = (business.name || 'Zeneva Store').replace(/\s+Business$/i, '').trim();

    return {
      version: 1,
      businessId: business.id,
      businessName: cleanBizName || 'Zeneva Store',
      businessLogoUrl: business.settings?.logoUrl || null,
      businessPhone: business.settings?.phone || null,
      businessAddress: business.address || null,
      branchName: activeBranch?.name || null,
      storefrontUrl: resolveStorefrontUrl(business),
      currencySymbol: currencySymbol || '₦',
      mode,
      step,
      items: mappedItems,
      featuredProducts,
      lastUpdatedItemId,
      itemCount,
      subtotal,
      tax,
      taxRate,
      discount,
      total,
      savingsTotal,
      customer: selectedCustomer
        ? {
            name: selectedCustomer.name,
            loyaltyPoints: selectedCustomer.loyaltyPoints || 0,
          }
        : null,
      paymentMethod,
      splitPayments: paymentMethod === 'Split' ? splitPayments : undefined,
      isPartialPayment: effectivePartial,
      partialPaymentAmount: effectivePartial ? partialPaymentAmount : undefined,
      amountReceived: typeof amountReceived === 'number' ? amountReceived : undefined,
      changeDue:
        typeof amountReceived === 'number' && amountReceived > total
          ? Math.round((amountReceived - total) * 100) / 100
          : 0,
      bankDetails: resolveBankDetailsForDisplay(business),
      thankYou: mode === 'thank_you' ? activeThankYou : null,
      settings,
      allowBackorders: business.settings?.allowBackorders ?? true,
      cashierName: currentUserProfile?.name || null,
      isOnline,
      timestamp: Date.now(),
    };
  }, [
    business,
    cart,
    featuredProducts,
    pricingTier,
    selectedCustomer,
    subtotal,
    tax,
    taxRate,
    discount,
    total,
    paymentMethod,
    splitPayments,
    isPartialPaymentsEnabled,
    isPartialPayment,
    partialPaymentAmount,
    amountReceived,
    currencySymbol,
    currentUserProfile?.name,
    activeBranch?.name,
    pathname,
    lastUpdatedItemId,
    activeThankYou,
    settings,
    isOnline,
  ]);

  const latestPayloadRef = React.useRef<CustomerDisplayPayload | null>(null);
  latestPayloadRef.current = payload;

  // Keep latest cashier handlers & live catalog in a ref so the reverse command
  // listener stays mounted once and executes immediately against fresh POS state.
  const commandCtxRef = React.useRef({
    business,
    products,
    cart,
    total,
    currencySymbol,
    pathname,
    settings,
    addToCart,
    updateQuantity,
    removeFromCart,
    clearCart,
    toast,
  });
  commandCtxRef.current = {
    business,
    products,
    cart,
    total,
    currencySymbol,
    pathname,
    settings,
    addToCart,
    updateQuantity,
    removeFromCart,
    clearCart,
    toast,
  };

  // Two-way reverse sync: when a shopper taps a product or edits quantity on a touch
  // Customer Display, update the cashier's live POS cart automatically.
  React.useEffect(() => {
    if (!isDualScreenAllowed || !settings.allowCustomerTouch) return;

    const handleCustomerCommand = (cmd: CustomerDisplayCommand) => {
      const ctx = commandCtxRef.current;
      if (!ctx.settings.enabled || !ctx.settings.allowCustomerTouch) return;
      if (!ctx.business || isCoreFeatureBlocked(ctx.business) || !hasGrowthFeatures(ctx.business)) return;

      // Never let customer taps mutate the basket after the cashier enters Payment or Review
      const isLockedStep =
        ctx.pathname?.includes('/sales/pos/payment') ||
        ctx.pathname?.includes('/sales/pos/review');
      if (isLockedStep && cmd.type !== 'READY_TO_PAY' && cmd.type !== 'PLACE_ORDER') return;

      if (cmd.type === 'ADD_PRODUCT') {
        const product = (ctx.products || []).find(
          (p) => p && p.id === cmd.productId && (p as any).status !== 'deleted',
        );
        if (!product) return;
        setActiveThankYou(null);
        ctx.addToCart(product);
        ctx.toast({
          title: 'Picked on Customer Screen',
          description: `${product.name} added to the cashier POS cart.`,
        });
        return;
      }

      if (cmd.type === 'UPDATE_QTY') {
        const existing = ctx.cart.find((item) => getCartItemId(item) === cmd.cartItemId);
        if (!existing) return;
        const nextQty = Math.max(0, Math.floor(Number(cmd.quantity) || 0));
        ctx.updateQuantity(cmd.cartItemId, nextQty);
        return;
      }

      if (cmd.type === 'REMOVE_ITEM') {
        const existing = ctx.cart.find((item) => getCartItemId(item) === cmd.cartItemId);
        if (!existing) return;
        ctx.removeFromCart(cmd.cartItemId);
        ctx.toast({
          title: 'Removed on Customer Screen',
          description: `${existing.product.name} removed from the cashier POS cart.`,
        });
        return;
      }

      if (cmd.type === 'CLEAR_CART') {
        if (ctx.cart.length === 0) return;
        ctx.clearCart();
        ctx.toast({
          title: 'Basket Cleared on Customer Screen',
          description: 'Customer cleared their counter order.',
        });
        return;
      }

      if (cmd.type === 'PLACE_ORDER' || cmd.type === 'READY_TO_PAY') {
        if (ctx.cart.length === 0) return;
        const count = ctx.cart.reduce((sum, it) => sum + (it.quantity || 0), 0);
        const totalAmt = Number(ctx.total || 0);
        const formattedTotal = `${ctx.currencySymbol || '₦'}${totalAmt.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
        const summary = ctx.cart
          .slice(0, 3)
          .map((it) => `${it.product.name} ×${it.quantity}`)
          .join(', ') + (ctx.cart.length > 3 ? ` +${ctx.cart.length - 3} more` : '');

        playCustomerDisplayChime();
        setPlacedOrderNotice({
          itemCount: count,
          total: totalAmt,
          summary,
          placedAt: Date.now(),
        });
        ctx.toast({
          variant: 'success',
          title: 'Customer Placed Order',
          description: `${count} ${count === 1 ? 'item' : 'items'} (${formattedTotal}) ready for cashier checkout.`,
        });
      }
    };

    return subscribeCustomerDisplayCommands(handleCustomerCommand);
  }, [isDualScreenAllowed, settings.allowCustomerTouch]);

  // Broadcast whenever live POS state or settings change
  React.useEffect(() => {
    if (!isDualScreenAllowed || !payload) return;
    publishCustomerDisplayState(payload);
  }, [isDualScreenAllowed, payload]);

  // Re-broadcast immediately when a newly opened Customer Display announces itself (PONG)
  React.useEffect(() => {
    if (!isDualScreenAllowed || typeof BroadcastChannel === 'undefined') return;
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(CFD_CHANNEL_NAME);
      ch.onmessage = (ev) => {
        if (
          (ev.data?.type === CFD_PONG_EVENT || ev.data?.type === CFD_PING_EVENT) &&
          latestPayloadRef.current
        ) {
          publishCustomerDisplayState({
            ...latestPayloadRef.current,
            timestamp: Date.now(),
          });
        }
      };
    } catch {}
    return () => {
      try {
        ch?.close();
      } catch {}
    };
  }, [isDualScreenAllowed]);

  if (!isDualScreenAllowed || !placedOrderNotice || cart.length === 0) {
    return null;
  }

  const nextCheckoutHref = pathname?.startsWith('/sales/pos/select-products')
    ? '/sales/pos/customer'
    : '/sales/pos/select-products';

  return (
    <div className="no-print bg-emerald-600 text-white px-3 sm:px-5 py-2.5 flex items-center justify-between gap-3 z-30 shadow-md animate-in slide-in-from-top-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="h-7 w-7 rounded-full bg-white/15 flex items-center justify-center shrink-0">
          <BellRing className="h-4 w-4 animate-bounce" />
        </span>
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-bold leading-tight truncate">
            Customer Placed Order · {placedOrderNotice.itemCount}{' '}
            {placedOrderNotice.itemCount === 1 ? 'item' : 'items'} · {currencySymbol || '₦'}
            {placedOrderNotice.total.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </p>
          <p className="text-[11px] text-emerald-50/90 truncate">
            {placedOrderNotice.summary}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setPlacedOrderNotice(null);
            router.push(nextCheckoutHref);
          }}
          className="h-7 px-3 text-xs font-bold bg-white text-emerald-700 hover:bg-emerald-50 gap-1"
        >
          <span>{pathname?.startsWith('/sales/pos/select-products') ? 'Proceed to Checkout' : 'View Order in POS'}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
        <button
          type="button"
          onClick={() => setPlacedOrderNotice(null)}
          aria-label="Dismiss order alert"
          className="h-7 w-7 rounded-md inline-flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/**
 * Compact POS header button/pill shown in `/sales/pos/*` whenever Dual-Screen
 * Customer Display is switched on in Settings -> Personalization.
 */
export function CustomerDisplayPosControl() {
  const { business } = usePOS();
  const { toast } = useToast();
  const settings = React.useMemo(
    () =>
      normalizeCustomerDisplaySettings(
        business?.settings?.customerDisplay,
        business?.name,
      ),
    [business?.settings?.customerDisplay, business?.name],
  );
  const isDualScreenAllowed = settings.enabled && hasGrowthFeatures(business);

  const [isOpen, setIsOpen] = React.useState(false);
  const [isBusy, setIsBusy] = React.useState(false);

  const refreshStatus = React.useCallback(async () => {
    const status = await checkCustomerDisplayOpen();
    setIsOpen(status.open);
  }, []);

  React.useEffect(() => {
    if (!isDualScreenAllowed) return;
    refreshStatus();
    const id = setInterval(refreshStatus, 4000);
    return () => clearInterval(id);
  }, [isDualScreenAllowed, refreshStatus]);

  if (!isDualScreenAllowed) return null;

  const handleOpen = async () => {
    setIsBusy(true);
    try {
      const res = await openCustomerDisplayWindow({
        monitorIndex: settings.targetMonitorIndex,
        fullscreen: settings.fullscreen,
      });
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'Customer Screen Blocked',
          description: res.message || 'Allow pop-ups or check connected monitors.',
        });
        return;
      }
      setIsOpen(true);
      toast({
        variant: 'success',
        title: 'Customer Screen Active',
        description: 'Live cart, bank transfer details, and receipts are now syncing.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleClose = async () => {
    await closeCustomerDisplayWindow();
    setIsOpen(false);
  };

  if (!isOpen) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleOpen}
        disabled={isBusy}
        className="h-8 gap-1.5 text-xs font-semibold border-primary/40 text-primary hover:bg-primary/10 hover:text-primary shrink-0"
      >
        <Monitor className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Open Customer Screen</span>
        <span className="sm:hidden">2nd Screen</span>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            'h-8 gap-2 text-xs font-semibold shrink-0 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 hover:text-emerald-800 dark:hover:text-emerald-200',
          )}
        >
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="hidden sm:inline">Customer Screen Live</span>
          <span className="sm:hidden">Screen Live</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs flex items-center justify-between gap-2">
          <span>Dual-Screen Counter</span>
          <span className="text-[10px] font-medium text-muted-foreground">
            {settings.allowCustomerTouch ? 'Touch Sync On' : 'View-Only'}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleOpen} className="gap-2 text-xs cursor-pointer">
          <ExternalLink className="h-3.5 w-3.5" />
          Focus / Reposition Screen
        </DropdownMenuItem>
        <DropdownMenuItem onClick={refreshStatus} className="gap-2 text-xs cursor-pointer">
          <RefreshCw className="h-3.5 w-3.5" />
          Check Connection
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="gap-2 text-xs cursor-pointer">
          <Link href="/settings?tab=dual-screen">
            <Settings className="h-3.5 w-3.5" />
            Configure Dual Screen
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={handleClose}
          className="gap-2 text-xs text-destructive focus:text-destructive cursor-pointer"
        >
          <MonitorOff className="h-3.5 w-3.5" />
          Close Customer Screen
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
