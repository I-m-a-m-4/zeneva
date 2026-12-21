'use client';

import * as React from 'react';
import { useTheme } from 'next-themes';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  Banknote,
  Check,
  CheckCircle2,
  CreditCard,
  Landmark,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Package,
  Plus,
  QrCode,
  Search,
  ShoppingCart,
  Split,
  Star,
  Tag,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type {
  CustomerDisplayCommandPayload,
  CustomerDisplayFeaturedProduct,
  CustomerDisplayPayload,
} from '@/lib/customer-display';
import {
  closeCustomerDisplayWindow,
  isTauriDesktopEnv,
  playCustomerDisplayChime,
} from '@/lib/customer-display';

interface CustomerDisplayScreenProps {
  payload: CustomerDisplayPayload;
  /** True when rendered inside the Settings scaled preview frame (hides operator corner buttons & disables audio). */
  preview?: boolean;
  /** Optional callback when thank-you timer expires naturally in live mode. */
  onThankYouExpire?: () => void;
  /**
   * Two-way interactive command handler:
   * - Customer taps products to add to order
   * - Adjusts quantities (`-` / `+` / remove) within available stock
   * - Taps `Place Order` to notify the cashier's POS screen
   */
  onCommand?: (command: CustomerDisplayCommandPayload) => void;
}

function formatMoney(symbol: string, value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${symbol}${safe.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCompactMoney(symbol: string, value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const hasDecimals = Math.abs(safe - Math.round(safe)) > 0.001;
  return `${symbol}${safe.toLocaleString(undefined, {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function formatAccountNumberSpaced(raw: string): string {
  const digits = raw.replace(/\s+/g, '');
  if (/^\d{10}$/.test(digits)) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return raw;
}

/**
 * Renders a 1280x800 pixel-accurate Customer Display smoothly scaled
 * inside the Settings preview container.
 */
export function ScaledCustomerDisplayPreview({
  payload,
  onCommand,
  onThankYouExpire,
}: {
  payload: CustomerDisplayPayload;
  onCommand?: (command: CustomerDisplayCommandPayload) => void;
  onThankYouExpire?: () => void;
}) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = React.useState(0.5);

  React.useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(w / 1280);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={hostRef}
      className="relative w-full aspect-[16/10] overflow-hidden rounded-[14px] bg-[#F8F7F4]"
    >
      <div
        style={{
          width: 1280,
          height: 800,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
        className="select-none"
      >
        <CustomerDisplayScreen
          payload={payload}
          preview
          onCommand={onCommand}
          onThankYouExpire={onThankYouExpire}
        />
      </div>
    </div>
  );
}

export function CustomerDisplayScreen({
  payload,
  preview = false,
  onThankYouExpire,
  onCommand,
}: CustomerDisplayScreenProps) {
  const { resolvedTheme } = useTheme();
  const { settings } = payload;
  const rawTheme = settings.theme || 'auto';
  const layout = settings.layout || 'split';

  const effectiveTheme: 'light' | 'brand' | 'dark' =
    rawTheme === 'auto'
      ? resolvedTheme === 'dark'
        ? 'dark'
        : 'light'
      : rawTheme;

  const isDark = effectiveTheme === 'dark';
  const isEditorial = effectiveTheme === 'brand';

  const [now, setNow] = React.useState<Date | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [selectedCategory, setSelectedCategory] = React.useState<string>('All');
  const [searchQuery, setSearchQuery] = React.useState<string>('');
  const [orderPlaced, setOrderPlaced] = React.useState(false);
  const [confirmClearArmed, setConfirmClearArmed] = React.useState(false);
  const [justTappedId, setJustTappedId] = React.useState<string | null>(null);
  const tapTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearConfirmTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastChimedReceiptRef = React.useRef<string | null>(null);
  const lastScannedRowRef = React.useRef<HTMLDivElement | null>(null);

  const thankYouDurationSec = Math.max(3, settings.thankYouDurationSec || 8);
  const [thankYouRemainingSec, setThankYouRemainingSec] = React.useState<number>(thankYouDurationSec);

  const canInteract =
    settings.allowCustomerTouch !== false &&
    !!onCommand &&
    payload.mode !== 'payment' &&
    payload.mode !== 'thank_you';

  // Reset placed-order screen if cart empties or mode advances to payment / thank_you
  React.useEffect(() => {
    if (payload.items.length === 0 || payload.mode === 'payment' || payload.mode === 'thank_you') {
      setOrderPlaced(false);
      setConfirmClearArmed(false);
    }
  }, [payload.items.length, payload.mode]);

  React.useEffect(() => {
    return () => {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      if (clearConfirmTimerRef.current) clearTimeout(clearConfirmTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (!settings.showClock) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [settings.showClock]);

  React.useEffect(() => {
    if (payload.lastUpdatedItemId && lastScannedRowRef.current) {
      lastScannedRowRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [payload.lastUpdatedItemId, payload.items.length, payload.itemCount]);

  const thankYouReceiptId = payload.thankYou?.receiptId || null;
  const thankYouCompletedAt = payload.thankYou?.completedAt || 0;

  React.useEffect(() => {
    if (payload.mode !== 'thank_you' || !thankYouReceiptId) {
      setThankYouRemainingSec(thankYouDurationSec);
      return;
    }

    if (
      !preview &&
      settings.soundChime &&
      lastChimedReceiptRef.current !== thankYouReceiptId
    ) {
      lastChimedReceiptRef.current = thankYouReceiptId;
      playCustomerDisplayChime();
    }

    if (preview) {
      setThankYouRemainingSec(thankYouDurationSec);
      return;
    }

    const computeRemaining = () => {
      const elapsedSec = (Date.now() - (thankYouCompletedAt || Date.now())) / 1000;
      return Math.max(0, Math.ceil(thankYouDurationSec - elapsedSec));
    };

    setThankYouRemainingSec(computeRemaining());
    const id = setInterval(() => {
      const left = computeRemaining();
      setThankYouRemainingSec(left);
      if (left <= 0) {
        clearInterval(id);
        onThankYouExpire?.();
      }
    }, 250);

    return () => clearInterval(id);
  }, [
    payload.mode,
    thankYouReceiptId,
    thankYouCompletedAt,
    thankYouDurationSec,
    preview,
    settings.soundChime,
    onThankYouExpire,
  ]);

  React.useEffect(() => {
    if (preview || typeof document === 'undefined') return;
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [preview]);

  const triggerAddProduct = React.useCallback(
    (productId: string) => {
      if (!canInteract || !onCommand) return;
      setOrderPlaced(false);
      onCommand({ type: 'ADD_PRODUCT', productId });
      setJustTappedId(productId);
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      tapTimerRef.current = setTimeout(() => {
        setJustTappedId((prev) => (prev === productId ? null : prev));
      }, 380);
    },
    [canInteract, onCommand],
  );

  const handleClearBasketTap = React.useCallback(() => {
    if (!canInteract || !onCommand || payload.items.length === 0) return;
    if (!confirmClearArmed) {
      setConfirmClearArmed(true);
      if (clearConfirmTimerRef.current) clearTimeout(clearConfirmTimerRef.current);
      clearConfirmTimerRef.current = setTimeout(() => setConfirmClearArmed(false), 3500);
      return;
    }
    setConfirmClearArmed(false);
    setOrderPlaced(false);
    if (clearConfirmTimerRef.current) clearTimeout(clearConfirmTimerRef.current);
    onCommand({ type: 'CLEAR_CART' });
  }, [canInteract, onCommand, payload.items.length, confirmClearArmed]);

  const handlePlaceOrder = React.useCallback(() => {
    if (payload.items.length === 0) return;
    setOrderPlaced(true);
    if (canInteract && onCommand) {
      onCommand({ type: 'PLACE_ORDER' });
    }
  }, [canInteract, onCommand, payload.items.length]);

  const handleToggleFullscreen = async () => {
    if (preview) return;
    if (isTauriDesktopEnv()) {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        const current = await win.isFullscreen();
        await win.setFullscreen(!current);
        await win.setDecorations(current);
        setIsFullscreen(!current);
        return;
      } catch {}
    }
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {}
  };

  const handleClose = async () => {
    if (preview) return;
    if (isTauriDesktopEnv()) {
      await closeCustomerDisplayWindow();
    } else {
      window.close();
    }
  };

  // Clean Zeneva POS design tokens
  const canvasBg = isDark
    ? 'bg-[#0B0B0E] text-zinc-50'
    : isEditorial
      ? 'bg-[#F9F8F6] text-slate-900'
      : 'bg-[#F8F9FA] text-slate-900';

  const surfaceBg = isDark
    ? 'bg-[#141418] border-zinc-800 text-zinc-50'
    : 'bg-white border-slate-200/80 text-slate-900';

  const cardBg = isDark
    ? 'bg-[#17171C] border-zinc-800 text-zinc-50'
    : isEditorial
      ? 'bg-white border-dashed border-slate-200 text-slate-900'
      : 'bg-white border-slate-200/80 text-slate-900';

  const wellBg = isDark ? 'bg-[#1E1E25]' : 'bg-slate-100/70';
  const mutedText = isDark ? 'text-zinc-400' : 'text-slate-500';
  const hairline = isDark ? 'border-zinc-800' : 'border-slate-200/80';

  const featuredProducts: CustomerDisplayFeaturedProduct[] = payload.featuredProducts || [];

  const inCartQtyByProductId = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const item of payload.items) {
      map.set(item.productId, (map.get(item.productId) || 0) + item.quantity);
    }
    return map;
  }, [payload.items]);

  const categoryChips = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of featuredProducts) {
      const cat = (p.category || 'General').trim();
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
  }, [featuredProducts]);

  React.useEffect(() => {
    if (
      selectedCategory !== 'All' &&
      !categoryChips.some(([cat]) => cat === selectedCategory)
    ) {
      setSelectedCategory('All');
    }
  }, [categoryChips, selectedCategory]);

  const filteredProducts = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return featuredProducts.filter((p) => {
      if (selectedCategory !== 'All' && (p.category || 'General').trim() !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.unit || '').toLowerCase().includes(q)
      );
    });
  }, [featuredProducts, selectedCategory, searchQuery]);

  const isCompact = layout === 'compact';
  const showCatalogGrid = settings.showFeaturedProducts !== false;

  const showBankCard =
    settings.showBankTransferDetails &&
    !!payload.bankDetails &&
    (payload.mode !== 'payment' ||
      payload.paymentMethod === 'Bank Transfer' ||
      (payload.paymentMethod === 'Split' &&
        (payload.splitPayments || []).some(
          (s) => s.method === 'Bank Transfer' && s.amount > 0,
        )));

  const transferDueAmount =
    payload.paymentMethod === 'Split'
      ? (payload.splitPayments || []).find((s) => s.method === 'Bank Transfer')
          ?.amount || payload.total
      : payload.isPartialPayment && payload.partialPaymentAmount
        ? payload.partialPaymentAmount
        : payload.total;

  /* ────────────────────────────── Minimal Top Header ────────────────────────────── */
  const renderHeader = () => (
    <header
      className={cn(
        'h-14 px-5 pr-6 flex items-center justify-between gap-4 border-b shrink-0 w-full box-border',
        surfaceBg,
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        {payload.businessLogoUrl ? (
          <img
            src={payload.businessLogoUrl}
            alt={payload.businessName}
            className={cn(
              'h-8 w-8 rounded-lg object-contain bg-white p-0.5 border shrink-0',
              hairline,
            )}
          />
        ) : (
          <div className="h-8 w-8 rounded-lg bg-[#F47125] text-white font-bricolage font-bold text-sm flex items-center justify-center shrink-0">
            {(payload.businessName || 'Z').charAt(0).toUpperCase()}
          </div>
        )}
        <span className="font-bricolage font-bold text-base tracking-tight truncate">
          {payload.businessName || 'Zeneva Store'}
        </span>
        {payload.branchName &&
          payload.branchName.trim().toLowerCase() !== (payload.businessName || '').trim().toLowerCase() && (
          <span
            className={cn(
              'text-xs font-medium px-2 py-0.5 rounded-md border shrink-0',
              isDark ? 'bg-zinc-900 border-zinc-800 text-zinc-400' : 'bg-slate-50 border-slate-200 text-slate-500',
            )}
          >
            {payload.branchName}
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {!payload.isOnline && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400">
            <WifiOff className="h-3.5 w-3.5" />
            Offline
          </span>
        )}
        {settings.showClock && now && (
          <span className={cn('text-xs font-medium tabular-nums whitespace-nowrap', mutedText)}>
            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>
    </header>
  );

  /* ────────────────────────────── Bank Transfer Card ────────────────────────────── */
  const renderBankCard = () => {
    if (!payload.bankDetails) return null;
    return (
      <div className={cn('rounded-2xl border p-6 w-full max-w-lg mx-auto', cardBg)}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-orange-500/10 text-[#F47125] flex items-center justify-center shrink-0">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider font-bold text-[#F47125]">
                Bank Transfer
              </p>
              <h3 className="font-bricolage font-bold text-lg">{payload.bankDetails.bankName}</h3>
            </div>
          </div>
          {payload.bankDetails.isTerminal && (
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Auto-Confirm
            </span>
          )}
        </div>

        <div
          className={cn(
            'rounded-xl border text-center py-5 px-4 my-5',
            isDark ? 'bg-[#0E0E12] border-zinc-800' : 'bg-slate-50 border-slate-200/80',
          )}
        >
          <p className={cn('text-[11px] uppercase tracking-widest font-semibold', mutedText)}>
            Account Number
          </p>
          <p className="font-mono font-extrabold text-3xl tracking-[0.14em] tabular-nums mt-1">
            {formatAccountNumberSpaced(payload.bankDetails.accountNumber)}
          </p>
          <p className={cn('text-xs font-semibold mt-1.5 truncate', mutedText)}>
            {payload.bankDetails.accountName}
          </p>
        </div>

        <div className={cn('flex items-center justify-between pt-3 border-t', hairline)}>
          <span className={cn('text-sm font-medium', mutedText)}>Amount to Pay</span>
          <span className="font-bricolage font-extrabold text-2xl tabular-nums text-[#F47125]">
            {formatMoney(payload.currencySymbol, transferDueAmount)}
          </span>
        </div>
      </div>
    );
  };

  /* ────────────────────────────── Left Pane: Products / Status ────────────────────────────── */
  const renderLeftPane = () => {
    // 1. Thank You Screen after sale completes
    if (payload.mode === 'thank_you' && payload.thankYou) {
      const ty = payload.thankYou;
      const progressPct = Math.max(0, Math.min(100, (thankYouRemainingSec / thankYouDurationSec) * 100));
      const hasReceiptQr = settings.showDigitalReceiptQr && !!ty.receiptUrl;

      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 min-h-0">
          <div className={cn('w-full max-w-xl rounded-2xl border p-8 shadow-sm', cardBg)}>
            <div className={cn('flex items-center gap-6', !hasReceiptQr && 'flex-col text-center')}>
              <div className={cn('flex-1 min-w-0', !hasReceiptQr && 'flex flex-col items-center')}>
                <div className="h-12 w-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-4">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="font-bricolage font-bold text-2xl tracking-tight">
                  {settings.thankYouHeadline || 'Thank you for shopping with us!'}
                </h2>
                {settings.thankYouSubtext && (
                  <p className={cn('text-sm mt-1.5', mutedText)}>{settings.thankYouSubtext}</p>
                )}

                <div className="grid grid-cols-2 gap-3 mt-5 w-full">
                  <div className={cn('rounded-xl border p-3.5', isDark ? 'bg-[#101014] border-zinc-800' : 'bg-slate-50 border-slate-200/80')}>
                    <p className={cn('text-[11px] font-medium', mutedText)}>Amount Paid</p>
                    <p className="font-bricolage font-bold text-xl tabular-nums mt-0.5">
                      {formatMoney(payload.currencySymbol, ty.amountPaid)}
                    </p>
                    <p className={cn('text-[11px] mt-0.5', mutedText)}>
                      {ty.paymentMethod} · #{ty.receiptNumber}
                    </p>
                  </div>

                  {settings.showCashChange && (ty.changeDue || 0) > 0 && (
                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5">
                      <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Your Change
                      </p>
                      <p className="font-bricolage font-bold text-xl tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {formatMoney(payload.currencySymbol, ty.changeDue || 0)}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {hasReceiptQr && ty.receiptUrl && (
                <div className={cn('flex flex-col items-center shrink-0 rounded-xl border p-3.5', isDark ? 'bg-[#101014] border-zinc-800' : 'bg-slate-50 border-slate-200/80')}>
                  <div className="bg-white p-2 rounded-lg border border-slate-200">
                    <QRCodeSVG value={ty.receiptUrl} size={132} level="M" bgColor="#ffffff" fgColor="#111827" />
                  </div>
                  <span className="mt-2 text-xs font-semibold flex items-center gap-1">
                    <QrCode className="h-3.5 w-3.5 text-[#F47125]" />
                    Digital Receipt
                  </span>
                </div>
              )}
            </div>

            <div className={cn('mt-6 pt-4 border-t', hairline)}>
              <div className={cn('h-1.5 w-full rounded-full overflow-hidden', isDark ? 'bg-zinc-800' : 'bg-slate-100')}>
                <div className="h-full bg-[#F47125] transition-all duration-300" style={{ width: `${progressPct}%` }} />
              </div>
              <p className={cn('mt-2 flex items-center justify-between text-xs', mutedText)}>
                <span>Ready for next order shortly</span>
                <span className="tabular-nums font-semibold">{thankYouRemainingSec}s</span>
              </p>
            </div>
          </div>
        </div>
      );
    }

    // 2. Payment Stage (Cashier moved to Payment/Review)
    if (payload.mode === 'payment') {
      return (
        <div className="flex-1 flex flex-col justify-center p-8 min-h-0 overflow-y-auto">
          {showBankCard ? (
            renderBankCard()
          ) : (
            <div className={cn('rounded-2xl border w-full max-w-lg mx-auto p-8 text-center shadow-sm', cardBg)}>
              <div className="mx-auto h-12 w-12 rounded-2xl bg-orange-500/10 text-[#F47125] flex items-center justify-center mb-4">
                {payload.paymentMethod === 'Cash' ? (
                  <Banknote className="h-6 w-6" />
                ) : payload.paymentMethod === 'Card' ? (
                  <CreditCard className="h-6 w-6" />
                ) : payload.paymentMethod === 'Split' ? (
                  <Split className="h-6 w-6" />
                ) : (
                  <Landmark className="h-6 w-6" />
                )}
              </div>
              <p className="text-xs uppercase tracking-wider font-bold text-[#F47125]">
                Checkout · {payload.paymentMethod || 'Payment'}
              </p>
              <h2 className="font-bricolage font-bold text-2xl mt-1.5">
                {payload.paymentMethod === 'Card'
                  ? 'Tap or Insert Card on Terminal'
                  : payload.paymentMethod === 'Cash'
                    ? 'Completing Cash Payment'
                    : payload.paymentMethod === 'Split'
                      ? 'Split Payment'
                      : 'Completing Your Order'}
              </h2>
              <p className={cn('text-sm mt-2', mutedText)}>
                Total Due:{' '}
                <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                  {formatMoney(payload.currencySymbol, payload.total)}
                </strong>
              </p>

              {settings.showCashChange &&
                payload.paymentMethod === 'Cash' &&
                (payload.amountReceived || 0) > 0 && (
                  <div className="grid grid-cols-2 gap-3 mt-5 text-left">
                    <div className={cn('rounded-xl border p-3.5', isDark ? 'bg-[#101014] border-zinc-800' : 'bg-slate-50 border-slate-200')}>
                      <p className={cn('text-xs', mutedText)}>Cash Tendered</p>
                      <p className="font-bricolage font-bold text-xl tabular-nums mt-0.5">
                        {formatMoney(payload.currencySymbol, payload.amountReceived || 0)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5">
                      <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Change Due</p>
                      <p className="font-bricolage font-bold text-xl tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {formatMoney(
                          payload.currencySymbol,
                          Math.max(0, payload.changeDue ?? (payload.amountReceived || 0) - payload.total),
                        )}
                      </p>
                    </div>
                  </div>
                )}

              {payload.paymentMethod === 'Split' && (payload.splitPayments || []).length > 0 && (
                <div className="mt-5 space-y-2 text-left">
                  {payload.splitPayments!.map((sp, i) => (
                    <div
                      key={`${sp.method}-${i}`}
                      className={cn(
                        'flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm',
                        isDark ? 'bg-[#101014] border-zinc-800' : 'bg-slate-50 border-slate-200',
                      )}
                    >
                      <span className="font-semibold">{sp.method}</span>
                      <span className="font-bricolage font-bold tabular-nums">
                        {formatMoney(payload.currencySymbol, sp.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    // 3. Customer tapped "Place Order" — clear handoff screen while cashier sees the order
    if (orderPlaced && payload.items.length > 0) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 min-h-0 overflow-y-auto gap-5">
          <div className={cn('rounded-2xl border w-full max-w-lg mx-auto p-7 text-center shadow-sm', cardBg)}>
            <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-4">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="font-bricolage font-bold text-2xl tracking-tight">
              Order Sent to Cashier
            </h2>
            <p className={cn('text-sm mt-1.5', mutedText)}>
              The cashier can now see your {payload.itemCount}{' '}
              {payload.itemCount === 1 ? 'item' : 'items'} totaling{' '}
              <strong className={isDark ? 'text-white' : 'text-slate-900'}>
                {formatMoney(payload.currencySymbol, payload.total)}
              </strong>
              . Please proceed to payment.
            </p>
            <button
              type="button"
              onClick={() => setOrderPlaced(false)}
              className={cn(
                'mt-5 inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-semibold cursor-pointer transition-colors',
                isDark
                  ? 'bg-zinc-900 border-zinc-700 text-zinc-200 hover:border-[#F47125]'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-[#F47125]',
              )}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Products
            </button>
          </div>
          {showBankCard && renderBankCard()}
        </div>
      );
    }

    // 4. Default POS-style Product Selection Grid (Always beside Cart, matching POS product cards)
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden p-5 gap-3.5">
        {/* Search Bar + Category Filter Pills (just like POS page) */}
        {showCatalogGrid && featuredProducts.length > 0 && (
          <div className="flex flex-col gap-2.5 shrink-0">
            <div className="relative">
              <Search className={cn('h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none', mutedText)} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search products..."
                aria-label="Search products"
                className={cn(
                  'w-full h-10 rounded-xl border pl-10 pr-9 text-sm outline-none transition-colors select-text',
                  isDark
                    ? 'bg-[#17171C] border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-[#F47125]'
                    : 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-[#F47125]',
                )}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className={cn(
                    'absolute right-2.5 top-1/2 -translate-y-1/2 h-6 w-6 rounded-md inline-flex items-center justify-center cursor-pointer',
                    mutedText,
                  )}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {categoryChips.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('All')}
                  className={cn(
                    'rounded-full px-3.5 py-1.5 text-xs font-semibold border transition-colors shrink-0 cursor-pointer',
                    selectedCategory === 'All'
                      ? 'bg-[#F47125] border-[#F47125] text-white'
                      : isDark
                        ? 'bg-[#17171C] border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300',
                  )}
                >
                  All Items
                </button>
                {categoryChips.map(([cat]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={cn(
                      'rounded-full px-3.5 py-1.5 text-xs font-semibold border transition-colors shrink-0 cursor-pointer',
                      selectedCategory === cat
                        ? 'bg-[#F47125] border-[#F47125] text-white'
                        : isDark
                          ? 'bg-[#17171C] border-zinc-800 text-zinc-300 hover:border-zinc-600'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300',
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Product Grid matching POS product cards (wrapped in dedicated scroll container so grid rows never collapse) */}
        {showCatalogGrid && filteredProducts.length > 0 ? (
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 pb-4">
            <div
              className={cn(
                'grid gap-3',
                isCompact ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4',
              )}
            >
              {filteredProducts.map((prod) => {
                const qtyInCart = inCartQtyByProductId.get(prod.id) || 0;
                const isJustTapped = justTappedId === prod.id;
                const stockCount = typeof prod.stock === 'number' ? prod.stock : 0;
                const isAtStockCap =
                  payload.allowBackorders === false &&
                  !prod.isService &&
                  qtyInCart >= stockCount;

                const content = (
                  <>
                    {/* POS-Style Product Image Well */}
                    <div className={cn('relative aspect-[4/3] w-full shrink-0 flex items-center justify-center p-2.5 overflow-hidden', wellBg)}>
                      {!prod.isService && typeof prod.stock === 'number' && (
                        <span
                          className={cn(
                            'absolute top-2 left-2 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums border',
                            stockCount <= 0
                              ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800'
                              : isDark
                                ? 'bg-zinc-900/90 text-zinc-300 border-zinc-700'
                                : 'bg-white/95 text-slate-700 border-slate-200/80',
                          )}
                        >
                          {stockCount.toLocaleString()} {prod.unit || 'pcs'}
                        </span>
                      )}

                      {qtyInCart > 0 && (
                        <span className="absolute top-2 right-2 rounded-full bg-[#F47125] text-white px-2 py-0.5 text-[10px] font-bold tabular-nums shadow-xs">
                          ×{qtyInCart}
                        </span>
                      )}

                      {prod.imageUrl ? (
                        <img
                          src={prod.imageUrl}
                          alt={prod.name}
                          loading="lazy"
                          className="max-h-full max-w-full object-contain transition-transform duration-150 group-hover:scale-105"
                        />
                      ) : (
                        <Package className={cn('h-8 w-8 opacity-35', mutedText)} />
                      )}
                    </div>

                    {/* POS-Style Name + Price + Add Footer */}
                    <div className="p-3 flex flex-col flex-1 justify-between gap-2 w-full">
                      <p className="text-sm font-medium leading-snug line-clamp-2 min-h-[2.5rem]">
                        {prod.name}
                      </p>
                      <div className="flex items-end justify-between gap-2 mt-auto">
                        <div className="flex flex-col min-w-0">
                          <span className="font-bricolage font-bold text-base tabular-nums truncate">
                            {formatCompactMoney(payload.currencySymbol, prod.price)}
                          </span>
                          {prod.unit && (
                            <span className={cn('text-[10px] truncate', mutedText)}>
                              per {prod.unit}
                            </span>
                          )}
                        </div>

                        {canInteract && (
                          <span
                            aria-hidden="true"
                            className={cn(
                              'h-8 w-8 rounded-lg inline-flex items-center justify-center shrink-0 transition-colors',
                              isAtStockCap
                                ? isDark
                                  ? 'bg-zinc-800 text-zinc-500'
                                  : 'bg-slate-100 text-slate-400'
                                : isJustTapped
                                  ? 'bg-emerald-500 text-white'
                                  : qtyInCart > 0
                                    ? 'bg-[#F47125] text-white'
                                    : 'bg-[#F47125]/10 text-[#F47125] group-hover:bg-[#F47125] group-hover:text-white',
                            )}
                          >
                            {isJustTapped ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                );

                if (canInteract) {
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      disabled={isAtStockCap}
                      onClick={() => triggerAddProduct(prod.id)}
                      aria-label={`Add ${prod.name}`}
                      className={cn(
                        'group rounded-xl border overflow-hidden flex flex-col text-left transition-all h-full shadow-2xs',
                        cardBg,
                        isAtStockCap
                          ? 'opacity-55 cursor-not-allowed'
                          : 'cursor-pointer active:scale-[0.98] hover:border-[#F47125]/60 hover:shadow-sm',
                        qtyInCart > 0 && 'border-[#F47125]/60 ring-1 ring-[#F47125]/20',
                      )}
                    >
                      {content}
                    </button>
                  );
                }

                return (
                  <div
                    key={prod.id}
                    className={cn('rounded-xl border overflow-hidden flex flex-col h-full shadow-2xs', cardBg)}
                  >
                    {content}
                  </div>
                );
              })}
            </div>
          </div>
        ) : showCatalogGrid && featuredProducts.length > 0 && searchQuery.trim() ? (
          <div className={cn('flex-1 rounded-2xl border flex flex-col items-center justify-center text-center p-8 gap-3', cardBg)}>
            <Search className={cn('h-7 w-7 opacity-40', mutedText)} />
            <p className="font-semibold text-base">No products matching “{searchQuery.trim()}”</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All');
              }}
              className="rounded-lg bg-[#F47125] text-white px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              Clear Search
            </button>
          </div>
        ) : (
          <div className={cn('flex-1 rounded-2xl border flex flex-col items-center justify-center text-center p-8 gap-3', cardBg)}>
            <Package className={cn('h-9 w-9 opacity-35', mutedText)} />
            <h3 className="font-bricolage font-bold text-2xl">
              {settings.welcomeHeadline || `Welcome to ${payload.businessName}`}
            </h3>
            {settings.welcomeSubtext && (
              <p className={cn('text-sm max-w-md', mutedText)}>{settings.welcomeSubtext}</p>
            )}
          </div>
        )}
      </div>
    );
  };

  /* ────────────────────────────── Right Pane: POS-Style Cart & Place Order ────────────────────────────── */
  const renderCartPane = (fullWidth = false) => (
    <aside
      className={cn(
        'flex-1 h-full flex flex-col min-h-0 overflow-hidden',
        fullWidth
          ? cn('max-w-3xl w-full mx-auto my-5 rounded-2xl border', cardBg)
          : cn('border-l', surfaceBg),
      )}
    >
      {/* Cart Header (mirrors POS Cart card) */}
      <div className={cn('px-5 py-3.5 flex items-center justify-between gap-2 border-b shrink-0', hairline)}>
        <div className="flex items-center gap-2 min-w-0">
          <ShoppingCart className="h-4 w-4 text-[#F47125] shrink-0" />
          <span className="font-bricolage font-bold text-base">Cart</span>
          {payload.itemCount > 0 && (
            <span className="rounded-full bg-[#F47125]/10 text-[#F47125] px-2 py-0.5 text-xs font-bold tabular-nums">
              {payload.itemCount}
            </span>
          )}
        </div>

        {payload.mode === 'payment' ? (
          <span className={cn('inline-flex items-center gap-1 text-xs font-medium', mutedText)}>
            <Lock className="h-3.5 w-3.5 text-[#F47125]" />
            Checking out
          </span>
        ) : canInteract && payload.items.length > 0 ? (
          <button
            type="button"
            onClick={handleClearBasketTap}
            className={cn(
              'inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-md cursor-pointer transition-colors',
              confirmClearArmed
                ? 'bg-rose-600 text-white'
                : 'text-rose-500 hover:bg-rose-500/10',
            )}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmClearArmed ? 'Confirm clear?' : 'Clear cart'}
          </button>
        ) : null}
      </div>

      {/* Customer Name Strip (only when attached) */}
      {settings.showCustomerName && payload.customer?.name && (
        <div
          className={cn(
            'px-5 py-2 border-b flex items-center justify-between gap-2 text-xs shrink-0',
            hairline,
            isDark ? 'bg-zinc-900/50' : 'bg-slate-50/80',
          )}
        >
          <span className="inline-flex items-center gap-1.5 font-semibold truncate">
            <Star className="h-3.5 w-3.5 text-[#F47125] fill-[#F47125] shrink-0" />
            <span className="truncate">{payload.customer.name}</span>
          </span>
          {typeof payload.customer.loyaltyPoints === 'number' && payload.customer.loyaltyPoints > 0 && (
            <span className={cn('tabular-nums font-medium shrink-0', mutedText)}>
              {payload.customer.loyaltyPoints.toLocaleString()} pts
            </span>
          )}
        </div>
      )}

      {/* Scrollable Cart Items (exact POS cart rhythm: name, price, - qty +, trash) */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2.5">
        {payload.items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-2.5">
            <div className={cn('h-12 w-12 rounded-2xl flex items-center justify-center', wellBg)}>
              <ShoppingCart className={cn('h-5 w-5 opacity-50', mutedText)} />
            </div>
            <p className="font-semibold text-sm">Cart is empty</p>
            <p className={cn('text-xs max-w-[220px]', mutedText)}>
              {canInteract
                ? 'Select items on the left to build your order.'
                : 'Items scanned by the cashier will show here.'}
            </p>
          </div>
        ) : (
          payload.items.map((item) => {
            const isLatest = item.id === payload.lastUpdatedItemId;
            const catalogMatch = featuredProducts.find((p) => p.id === item.productId);
            const maxStockReached =
              payload.allowBackorders === false &&
              catalogMatch &&
              !catalogMatch.isService &&
              typeof catalogMatch.stock === 'number' &&
              item.quantity >= catalogMatch.stock;

            return (
              <div
                key={item.id}
                ref={isLatest ? lastScannedRowRef : undefined}
                className={cn(
                  'rounded-xl border p-3 flex items-center justify-between gap-3 transition-colors',
                  isLatest
                    ? isDark
                      ? 'bg-[#F47125]/10 border-[#F47125]/50'
                      : 'bg-orange-50/60 border-[#F47125]/40'
                    : isDark
                      ? 'bg-[#17171C] border-zinc-800'
                      : 'bg-white border-slate-200/80',
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className={cn('font-semibold leading-snug truncate', isCompact ? 'text-lg' : 'text-sm')}>
                    {item.name}
                  </p>
                  <div className="flex items-center gap-2 mt-0.5 text-xs tabular-nums">
                    {settings.showUnitPrice && (
                      <span className={mutedText}>
                        {formatCompactMoney(payload.currencySymbol, item.unitPrice)}
                      </span>
                    )}
                    <span className="font-bold text-[#F47125]">
                      {formatCompactMoney(payload.currencySymbol, item.lineTotal)}
                    </span>
                  </div>
                </div>

                {canInteract ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div
                      className={cn(
                        'inline-flex items-center rounded-lg border',
                        isDark ? 'bg-zinc-900 border-zinc-700' : 'bg-slate-50 border-slate-200',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOrderPlaced(false);
                          onCommand?.({
                            type: 'UPDATE_QTY',
                            cartItemId: item.id,
                            quantity: item.quantity - 1,
                          });
                        }}
                        aria-label={`Decrease quantity of ${item.name}`}
                        className="h-7 w-7 inline-flex items-center justify-center rounded-l-lg hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-[26px] text-center text-xs font-bold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={!!maxStockReached}
                        onClick={() => {
                          setOrderPlaced(false);
                          onCommand?.({
                            type: 'UPDATE_QTY',
                            cartItemId: item.id,
                            quantity: item.quantity + 1,
                          });
                        }}
                        aria-label={`Increase quantity of ${item.name}`}
                        title={maxStockReached ? 'Maximum available stock reached' : undefined}
                        className={cn(
                          'h-7 w-7 inline-flex items-center justify-center rounded-r-lg',
                          maxStockReached
                            ? 'opacity-30 cursor-not-allowed'
                            : 'hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer',
                        )}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setOrderPlaced(false);
                        onCommand?.({ type: 'REMOVE_ITEM', cartItemId: item.id });
                      }}
                      aria-label={`Remove ${item.name}`}
                      className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <span
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-xs font-bold tabular-nums shrink-0',
                      isDark ? 'bg-zinc-800 border-zinc-700' : 'bg-slate-100 border-slate-200',
                    )}
                  >
                    × {item.quantity}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Pinned Cart Summary + Place Order CTA */}
      <div className={cn('border-t px-5 py-4 space-y-2 shrink-0', hairline, surfaceBg)}>
        <div className={cn('flex items-center justify-between text-xs tabular-nums', mutedText)}>
          <span>Subtotal</span>
          <span className={cn('font-semibold', isDark ? 'text-zinc-200' : 'text-slate-700')}>
            {formatMoney(payload.currencySymbol, payload.subtotal)}
          </span>
        </div>

        {payload.discount > 0 && (
          <div className="flex items-center justify-between text-xs tabular-nums">
            <span className={mutedText}>Discount</span>
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              -{formatMoney(payload.currencySymbol, payload.discount)}
            </span>
          </div>
        )}

        {payload.tax > 0 && (
          <div className={cn('flex items-center justify-between text-xs tabular-nums', mutedText)}>
            <span>Tax{payload.taxRate > 0 ? ` (${payload.taxRate}%)` : ''}</span>
            <span className={cn('font-semibold', isDark ? 'text-zinc-200' : 'text-slate-700')}>
              {formatMoney(payload.currencySymbol, payload.tax)}
            </span>
          </div>
        )}

        {settings.showSavingsBadge && payload.savingsTotal > 0 && (
          <div className="flex items-center justify-between rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            <span className="flex items-center gap-1">
              <Tag className="h-3 w-3" />
              Savings
            </span>
            <span className="tabular-nums">{formatMoney(payload.currencySymbol, payload.savingsTotal)}</span>
          </div>
        )}

        <div className={cn('pt-2.5 border-t flex items-baseline justify-between gap-3', hairline)}>
          <span className="text-sm font-bold">Total</span>
          <span className={cn('font-bricolage font-extrabold tabular-nums', isCompact ? 'text-3xl' : 'text-2xl')}>
            {formatMoney(payload.currencySymbol, payload.total)}
          </span>
        </div>

        {/* Single Clean Primary CTA matching POS Page */}
        <div className="pt-2">
          {payload.mode === 'thank_you' ? (
            <button
              type="button"
              onClick={() => onThankYouExpire?.()}
              className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <CheckCircle2 className="h-4 w-4" />
              Payment Complete · New Order
            </button>
          ) : payload.mode === 'payment' ? (
            <div className="w-full h-11 rounded-xl bg-[#F47125] text-white font-semibold text-sm flex items-center justify-center gap-2">
              {payload.isPartialPayment && payload.partialPaymentAmount
                ? `Paying ${formatMoney(payload.currencySymbol, payload.partialPaymentAmount)}`
                : `Checkout · ${formatMoney(payload.currencySymbol, payload.total)}`}
            </div>
          ) : (
            <button
              type="button"
              disabled={payload.items.length === 0}
              onClick={handlePlaceOrder}
              className={cn(
                'w-full h-11 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all',
                payload.items.length === 0
                  ? isDark
                    ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  : orderPlaced
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-[#F47125] hover:bg-[#E05E14] text-white shadow-sm cursor-pointer active:scale-[0.99]',
              )}
            >
              {orderPlaced ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  Order Placed · Sent to Cashier
                </>
              ) : (
                <>
                  <span>Place Order</span>
                  {payload.items.length > 0 && (
                    <span className="tabular-nums opacity-95">
                      · {formatMoney(payload.currencySymbol, payload.total)}
                    </span>
                  )}
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <div
      className={cn(
        'relative flex flex-col select-none overflow-hidden font-dm-sans',
        canvasBg,
        preview ? 'h-full w-full' : 'h-screen w-screen',
      )}
    >
      {!preview && (
        <div className="fixed top-2.5 right-3 z-50 flex items-center gap-1 opacity-0 hover:opacity-100 focus-within:opacity-100 transition-opacity bg-slate-900/90 backdrop-blur-md border border-white/15 rounded-full px-1.5 py-1 text-white shadow-lg">
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            className="p-1.5 rounded-full hover:bg-white/15 transition-colors cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="Close Customer Display"
            className="p-1.5 rounded-full hover:bg-red-500/80 transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {renderHeader()}

      <main className="flex-1 grid grid-cols-12 min-h-0 overflow-hidden">
        <div className={cn('flex flex-col min-h-0 overflow-hidden', isCompact ? 'col-span-7' : 'col-span-8')}>
          {renderLeftPane()}
        </div>
        <div className={cn('flex flex-col min-h-0 overflow-hidden', isCompact ? 'col-span-5' : 'col-span-4')}>
          {renderCartPane(false)}
        </div>
      </main>
    </div>
  );
}
