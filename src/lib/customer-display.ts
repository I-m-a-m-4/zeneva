'use client';

import type {
  BusinessInstance,
  CustomerDisplayLayout,
  CustomerDisplaySettings,
  CustomerDisplayTheme,
} from '@/types';

export const CFD_CHANNEL_NAME = 'zeneva-customer-display-v1';
export const CFD_STORAGE_KEY = 'zeneva_cfd_snapshot_v1';
export const CFD_COMMAND_STORAGE_KEY = 'zeneva_cfd_command_v1';
export const CFD_PING_EVENT = 'CFD_PING';
export const CFD_PONG_EVENT = 'CFD_PONG';
export const CFD_STATE_EVENT = 'CFD_STATE';
export const CFD_COMMAND_EVENT = 'CFD_COMMAND';
export const CFD_TAURI_EVENT = 'zeneva://cfd-state';
export const CFD_TAURI_COMMAND_EVENT = 'zeneva://cfd-command';

export type CustomerDisplayCommandPayload =
  | { type: 'ADD_PRODUCT'; productId: string }
  | { type: 'UPDATE_QTY'; cartItemId: string; quantity: number }
  | { type: 'REMOVE_ITEM'; cartItemId: string }
  | { type: 'CLEAR_CART' }
  | { type: 'PLACE_ORDER' }
  | { type: 'READY_TO_PAY' };

export type CustomerDisplayCommand = CustomerDisplayCommandPayload & {
  id: string;
  timestamp: number;
};

export interface DisplayMonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scaleFactor: number;
  isPrimary: boolean;
}

export type CustomerDisplayMode = 'idle' | 'scanning' | 'payment' | 'thank_you';

export interface CustomerDisplayCartItem {
  id: string;
  productId: string;
  name: string;
  unit?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  listPrice?: number;
  imageUrl?: string | null;
  isPriceOverride?: boolean;
  priceTier?: 'retail' | 'wholesale';
  updatedAt?: number;
}

export interface CustomerDisplayBankDetails {
  bankName: string;
  accountNumber: string;
  accountName: string;
  isTerminal?: boolean;
  instructions?: string;
}

export interface CustomerDisplayThankYou {
  receiptId: string;
  receiptNumber: string;
  total: number;
  amountPaid: number;
  balanceDue: number;
  amountReceived?: number;
  changeDue?: number;
  paymentMethod: string;
  itemCount: number;
  loyaltyPointsEarned?: number;
  customerName?: string | null;
  receiptUrl?: string;
  completedAt: number;
}

export interface CustomerDisplayFeaturedProduct {
  id: string;
  name: string;
  category?: string | null;
  price: number;
  unit?: string | null;
  imageUrl?: string | null;
  stock?: number;
  isService?: boolean;
}

export interface CustomerDisplayPayload {
  version: 1;
  businessId: string;
  businessName: string;
  businessLogoUrl?: string | null;
  businessPhone?: string | null;
  businessAddress?: string | null;
  branchName?: string | null;
  storefrontUrl?: string | null;
  currencySymbol: string;
  mode: CustomerDisplayMode;
  step?: 'select-products' | 'customer' | 'payment' | 'review' | 'other';
  items: CustomerDisplayCartItem[];
  featuredProducts?: CustomerDisplayFeaturedProduct[];
  lastUpdatedItemId?: string | null;
  itemCount: number;
  subtotal: number;
  tax: number;
  taxRate: number;
  discount: number;
  total: number;
  savingsTotal: number;
  customer?: {
    name: string;
    loyaltyPoints?: number;
    previousBalance?: number;
  } | null;
  paymentMethod?: string;
  splitPayments?: { method: string; amount: number }[];
  isPartialPayment?: boolean;
  partialPaymentAmount?: number;
  amountReceived?: number;
  changeDue?: number;
  bankDetails?: CustomerDisplayBankDetails | null;
  thankYou?: CustomerDisplayThankYou | null;
  settings: CustomerDisplaySettings;
  allowBackorders?: boolean;
  cashierName?: string | null;
  isOnline: boolean;
  timestamp: number;
}

export const DEFAULT_CUSTOMER_DISPLAY_SETTINGS: CustomerDisplaySettings = {
  enabled: false,
  theme: 'auto',
  layout: 'split',
  welcomeHeadline: 'Welcome! Ready to serve you',
  welcomeSubtext: 'Fresh stock, transparent pricing & instant digital receipts.',
  thankYouHeadline: 'Thank you for shopping with us!',
  thankYouSubtext: 'We appreciate your patronage. See you again soon!',
  thankYouDurationSec: 8,
  promoMessages: [
    'Ask our cashier about bulk & carton discounts today.',
    'Scan the QR code to browse our live store catalog anytime.',
    'Every purchase comes with an instant verified receipt.',
  ],
  promoIntervalSec: 6,
  promoImageUrls: [],
  showItemImages: true,
  showFeaturedProducts: true,
  allowCustomerTouch: true,
  showUnitPrice: true,
  showSavingsBadge: true,
  showCustomerName: true,
  showCashChange: true,
  showBankTransferDetails: false,
  showStorefrontQr: true,
  showDigitalReceiptQr: true,
  showClock: true,
  soundChime: false,
  autoOpenOnPos: false,
  targetMonitorIndex: -1,
  fullscreen: true,
  footerNote: 'Powered by Zeneva POS',
};

export function normalizeCustomerDisplaySettings(
  raw?: Partial<CustomerDisplaySettings> | null,
  businessName?: string,
): CustomerDisplaySettings {
  const cleanName = (businessName || '').replace(/\s+Business$/i, '').trim();
  const baseWelcome = cleanName
    ? `Welcome to ${cleanName}`
    : DEFAULT_CUSTOMER_DISPLAY_SETTINGS.welcomeHeadline;

  const theme: CustomerDisplayTheme =
    raw?.theme === 'auto' || raw?.theme === 'light' || raw?.theme === 'brand' || raw?.theme === 'dark'
      ? raw.theme
      : DEFAULT_CUSTOMER_DISPLAY_SETTINGS.theme;

  const layout: CustomerDisplayLayout =
    raw?.layout === 'classic' || raw?.layout === 'compact' || raw?.layout === 'split'
      ? raw.layout
      : DEFAULT_CUSTOMER_DISPLAY_SETTINGS.layout;

  const promos = Array.isArray(raw?.promoMessages)
    ? raw.promoMessages.map((m) => String(m || '').trim()).filter(Boolean)
    : DEFAULT_CUSTOMER_DISPLAY_SETTINGS.promoMessages;

  const promoImages = Array.isArray(raw?.promoImageUrls)
    ? raw.promoImageUrls.map((u) => String(u || '').trim()).filter(Boolean)
    : [];

  return {
    enabled: raw?.enabled === true,
    theme,
    layout,
    welcomeHeadline: raw?.welcomeHeadline?.trim() || baseWelcome,
    welcomeSubtext: raw?.welcomeSubtext ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.welcomeSubtext,
    thankYouHeadline: raw?.thankYouHeadline?.trim() || DEFAULT_CUSTOMER_DISPLAY_SETTINGS.thankYouHeadline,
    thankYouSubtext: raw?.thankYouSubtext ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.thankYouSubtext,
    thankYouDurationSec: Math.max(3, Math.min(30, Number(raw?.thankYouDurationSec) || DEFAULT_CUSTOMER_DISPLAY_SETTINGS.thankYouDurationSec)),
    promoMessages: promos,
    promoIntervalSec: Math.max(3, Math.min(30, Number(raw?.promoIntervalSec) || DEFAULT_CUSTOMER_DISPLAY_SETTINGS.promoIntervalSec)),
    promoImageUrls: promoImages,
    showItemImages: raw?.showItemImages ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showItemImages,
    showFeaturedProducts: raw?.showFeaturedProducts ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showFeaturedProducts,
    allowCustomerTouch: raw?.allowCustomerTouch ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.allowCustomerTouch,
    showUnitPrice: raw?.showUnitPrice ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showUnitPrice,
    showSavingsBadge: raw?.showSavingsBadge ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showSavingsBadge,
    showCustomerName: raw?.showCustomerName ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showCustomerName,
    showCashChange: raw?.showCashChange ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showCashChange,
    showBankTransferDetails: raw?.showBankTransferDetails ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showBankTransferDetails,
    showStorefrontQr: raw?.showStorefrontQr ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showStorefrontQr,
    showDigitalReceiptQr: raw?.showDigitalReceiptQr ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showDigitalReceiptQr,
    showClock: raw?.showClock ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.showClock,
    soundChime: raw?.soundChime ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.soundChime,
    autoOpenOnPos: raw?.autoOpenOnPos ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.autoOpenOnPos,
    targetMonitorIndex:
      typeof raw?.targetMonitorIndex === 'number' && Number.isFinite(raw.targetMonitorIndex)
        ? raw.targetMonitorIndex
        : -1,
    fullscreen: raw?.fullscreen ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.fullscreen,
    footerNote: raw?.footerNote ?? DEFAULT_CUSTOMER_DISPLAY_SETTINGS.footerNote,
  };
}

export function resolveStorefrontUrl(
  business?: BusinessInstance | null,
): string | null {
  if (!business?.id) return null;
  const publicStore = business.settings?.publicStore;
  if (publicStore?.enabled !== true) return null;
  const storePath = (publicStore.slug || business.id).trim();
  if (!storePath) return null;

  if (typeof window !== 'undefined') {
    const origin = window.location.origin;
    const isTauri = isTauriDesktopEnv();
    if (!isTauri && (origin.includes('localhost') || origin.includes('127.0.0.1'))) {
      return `${origin}/store/${encodeURIComponent(storePath)}`;
    }
  }
  return `https://${encodeURIComponent(storePath)}.zeneva.space`;
}

export function resolveBankDetailsForDisplay(
  business?: BusinessInstance | null,
): CustomerDisplayBankDetails | null {
  const settings: any = business?.settings;
  if (!settings) return null;

  if (settings.terminalAccountNumber) {
    return {
      bankName: settings.terminalBankName || 'Wema Bank',
      accountNumber: String(settings.terminalAccountNumber),
      accountName: settings.terminalAccountName || `Zeneva - ${business?.name || 'Store'}`,
      isTerminal: true,
      instructions: 'Instant automated transfer confirmation active.',
    };
  }

  if (settings.paymentBankAccountId) {
    return {
      bankName: settings.paymentBankName || 'Bank Transfer',
      accountNumber: String(settings.paymentBankAccountId),
      accountName: settings.paymentAccountName || business?.name || 'Store Account',
      isTerminal: false,
      instructions: settings.paymentInstructions || 'Please show confirmation after transfer.',
    };
  }

  return null;
}

export function isTauriDesktopEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  if (isMobile) return false;
  return !!(
    (window as any).__TAURI__ ||
    (window as any).__TAURI_INTERNALS__ ||
    (window as any).isTauri ||
    window.location.origin.includes('tauri.localhost') ||
    window.location.origin.includes('tauri://')
  );
}

/** Singleton BroadcastChannel helper (safe in SSR and private windows). */
let sharedChannel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CFD_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return sharedChannel;
}

/** Module-level reference to browser popup window (non-Tauri web mode). */
let webPopupRef: Window | null = null;

/**
 * Broadcasts the latest POS snapshot to any listening Customer-Facing Display
 * over BroadcastChannel, localStorage (for late hydration), and Tauri IPC.
 */
export function publishCustomerDisplayState(payload: CustomerDisplayPayload): void {
  if (typeof window === 'undefined') return;

  let serialized = '';
  try {
    serialized = JSON.stringify(payload);
    localStorage.setItem(CFD_STORAGE_KEY, serialized);
  } catch {
    // Storage quota / restricted mode; BroadcastChannel and Tauri still run.
  }

  try {
    getChannel()?.postMessage({ type: CFD_STATE_EVENT, payload });
  } catch {
    // Ignore channel errors
  }

  if (isTauriDesktopEnv() && serialized) {
    import('@tauri-apps/api/core')
      .then(({ invoke }) => {
        invoke('emit_customer_display_state', { payload: serialized }).catch(() => {});
      })
      .catch(() => {});
  }
}

export function readStoredCustomerDisplayState(): CustomerDisplayPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CFD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 1) return parsed as CustomerDisplayPayload;
  } catch {
    // Corrupted snapshot
  }
  return null;
}

/**
 * Subscribe to live Customer-Facing Display state payloads inside `/customer-display`.
 * Listens across BroadcastChannel, localStorage storage events, and Tauri IPC.
 */
export function subscribeCustomerDisplayState(
  onPayload: (payload: CustomerDisplayPayload) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const cleanups: (() => void)[] = [];

  // 1. BroadcastChannel
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(CFD_CHANNEL_NAME);
      ch.onmessage = (ev) => {
        if (ev.data?.type === CFD_STATE_EVENT && ev.data.payload) {
          onPayload(ev.data.payload as CustomerDisplayPayload);
        } else if (ev.data?.type === CFD_PING_EVENT) {
          ch.postMessage({ type: CFD_PONG_EVENT, at: Date.now() });
        }
      };
      // Announce presence right away so cashier UI switches to "Live"
      ch.postMessage({ type: CFD_PONG_EVENT, at: Date.now() });
      cleanups.push(() => {
        try {
          ch.close();
        } catch {}
      });
    } catch {}
  }

  // 2. localStorage cross-window fallback
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === CFD_STORAGE_KEY && ev.newValue) {
      try {
        const parsed = JSON.parse(ev.newValue);
        if (parsed?.version === 1) onPayload(parsed as CustomerDisplayPayload);
      } catch {}
    }
  };
  window.addEventListener('storage', onStorage);
  cleanups.push(() => window.removeEventListener('storage', onStorage));

  // 3. Tauri native IPC event listener
  if (isTauriDesktopEnv()) {
    let unlistenFn: (() => void) | null = null;
    let disposed = false;
    import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<string>(CFD_TAURI_EVENT, (event) => {
          if (disposed || !event.payload) return;
          try {
            const parsed = JSON.parse(event.payload);
            if (parsed?.version === 1) onPayload(parsed as CustomerDisplayPayload);
          } catch {}
        }),
      )
      .then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      })
      .catch(() => {});

    cleanups.push(() => {
      disposed = true;
      unlistenFn?.();
    });
  }

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

/**
 * Sends a customer interaction (tap product, change quantity, remove item) from
 * `/customer-display` back to the cashier's main Zeneva POS window across all
 * transports (BroadcastChannel, localStorage fallback, and Tauri native IPC).
 */
export function sendCustomerDisplayCommand(payload: CustomerDisplayCommandPayload): void {
  if (typeof window === 'undefined') return;

  const command: CustomerDisplayCommand = {
    ...payload,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    timestamp: Date.now(),
  };

  let serialized = '';
  try {
    serialized = JSON.stringify(command);
    localStorage.setItem(CFD_COMMAND_STORAGE_KEY, serialized);
  } catch {
    // Ignore quota / storage errors
  }

  try {
    getChannel()?.postMessage({ type: CFD_COMMAND_EVENT, command });
  } catch {
    // Ignore channel errors
  }

  if (isTauriDesktopEnv() && serialized) {
    import('@tauri-apps/api/core')
      .then(({ invoke }) => {
        invoke('emit_customer_display_command', { payload: serialized }).catch(() => {});
      })
      .catch(() => {});
  }
}

/**
 * Subscribes inside the cashier's main window to commands coming back from a
 * touch-enabled Customer-Facing Display. Deduplicates by `command.id` so multi-
 * transport delivery never double-adds an item to the cart.
 */
export function subscribeCustomerDisplayCommands(
  onCommand: (command: CustomerDisplayCommand) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const seenIds = new Set<string>();
  const dispatchOnce = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const cmd = raw as Partial<CustomerDisplayCommand>;
    if (!cmd.id || typeof cmd.id !== 'string' || !cmd.type) return;
    if (seenIds.has(cmd.id)) return;
    // Drop stale leftovers older than 15 seconds
    if (typeof cmd.timestamp === 'number' && Math.abs(Date.now() - cmd.timestamp) > 15_000) {
      return;
    }
    seenIds.add(cmd.id);
    if (seenIds.size > 200) {
      const oldest = seenIds.values().next().value;
      if (oldest) seenIds.delete(oldest);
    }
    onCommand(cmd as CustomerDisplayCommand);
  };

  const cleanups: (() => void)[] = [];

  // 1. BroadcastChannel (instant in same-origin tabs / WebView2)
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(CFD_CHANNEL_NAME);
      ch.onmessage = (ev) => {
        if (ev.data?.type === CFD_COMMAND_EVENT && ev.data.command) {
          dispatchOnce(ev.data.command);
        }
      };
      cleanups.push(() => {
        try {
          ch.close();
        } catch {}
      });
    } catch {}
  }

  // 2. localStorage cross-window fallback
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === CFD_COMMAND_STORAGE_KEY && ev.newValue) {
      try {
        dispatchOnce(JSON.parse(ev.newValue));
      } catch {}
    }
  };
  window.addEventListener('storage', onStorage);
  cleanups.push(() => window.removeEventListener('storage', onStorage));

  // 3. Tauri native IPC listener
  if (isTauriDesktopEnv()) {
    let unlistenFn: (() => void) | null = null;
    let disposed = false;
    import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<string>(CFD_TAURI_COMMAND_EVENT, (event) => {
          if (disposed || !event.payload) return;
          try {
            dispatchOnce(JSON.parse(event.payload));
          } catch {}
        }),
      )
      .then((unlisten) => {
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      })
      .catch(() => {});

    cleanups.push(() => {
      disposed = true;
      unlistenFn?.();
    });
  }

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

/**
 * Queries connected displays.
 * - On Windows/macOS Tauri desktop: returns physical monitors via Rust `list_display_monitors`.
 * - On Chromium browsers with Window Management API: uses `window.getScreenDetails()` if already granted,
 *   otherwise returns the current screen so the UI stays responsive.
 */
export async function listConnectedMonitors(): Promise<DisplayMonitorInfo[]> {
  if (typeof window === 'undefined') return [];

  if (isTauriDesktopEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const monitors = await invoke<DisplayMonitorInfo[]>('list_display_monitors');
      if (Array.isArray(monitors)) return monitors;
    } catch (err) {
      console.warn('[CFD] Failed to list Tauri monitors:', err);
    }
  }

  // Browser Window Management API (Chrome/Edge multi-screen)
  try {
    const anyWin = window as any;
    if (typeof anyWin.getScreenDetails === 'function') {
      const details = await anyWin.getScreenDetails();
      if (Array.isArray(details?.screens) && details.screens.length > 0) {
        return details.screens.map((s: any, idx: number) => ({
          index: idx,
          name: s.label || (s.isPrimary ? 'Primary Display' : `Display ${idx + 1}`),
          width: s.width || window.screen.width,
          height: s.height || window.screen.height,
          x: s.left || 0,
          y: s.top || 0,
          scaleFactor: s.devicePixelRatio || 1,
          isPrimary: !!s.isPrimary,
        }));
      }
    }
  } catch {
    // Permission declined or unsupported — fall back to single current screen
  }

  return [
    {
      index: 0,
      name: 'Primary Screen',
      width: window.screen?.width || 1280,
      height: window.screen?.height || 800,
      x: 0,
      y: 0,
      scaleFactor: window.devicePixelRatio || 1,
      isPrimary: true,
    },
  ];
}

/**
 * Opens or repositions the Customer-Facing Display window.
 * On Tauri desktop, places it natively on the chosen (or auto-secondary) monitor
 * without stealing keyboard/barcode focus from the cashier window.
 * On web browsers, opens a clean popup window (positioned on secondary monitor if available).
 */
export async function openCustomerDisplayWindow(options?: {
  monitorIndex?: number;
  fullscreen?: boolean;
}): Promise<{ ok: boolean; mode: 'tauri' | 'browser'; message?: string }> {
  if (typeof window === 'undefined') {
    return { ok: false, mode: 'browser', message: 'Not in browser environment.' };
  }

  const monitorIdx =
    typeof options?.monitorIndex === 'number' && options.monitorIndex >= 0
      ? options.monitorIndex
      : null;
  const fullscreen = options?.fullscreen ?? true;

  if (isTauriDesktopEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_customer_display_window', {
        monitorIndex: monitorIdx,
        fullscreen,
      });
      return { ok: true, mode: 'tauri' };
    } catch (err: any) {
      console.error('[CFD] Failed to open Tauri customer display:', err);
      return {
        ok: false,
        mode: 'tauri',
        message: err?.message || String(err) || 'Could not open Customer Display window.',
      };
    }
  }

  // Browser mode: try placing on secondary screen if Window Management API is available
  let left = window.screenX + 60;
  let top = window.screenY + 40;
  let width = Math.min(1280, window.screen.availWidth || 1280);
  let height = Math.min(800, window.screen.availHeight || 800);

  try {
    const anyWin = window as any;
    if (typeof anyWin.getScreenDetails === 'function') {
      const details = await anyWin.getScreenDetails();
      const screens: any[] = details?.screens || [];
      const chosen =
        monitorIdx !== null && screens[monitorIdx]
          ? screens[monitorIdx]
          : screens.find((s) => !s.isPrimary) || screens[0];
      if (chosen) {
        left = chosen.availLeft ?? chosen.left ?? left;
        top = chosen.availTop ?? chosen.top ?? top;
        width = chosen.availWidth ?? chosen.width ?? width;
        height = chosen.availHeight ?? chosen.height ?? height;
      }
    }
  } catch {
    // Fallback to standard popup placement
  }

  const features = `popup=yes,width=${Math.round(width)},height=${Math.round(height)},left=${Math.round(left)},top=${Math.round(top)},menubar=no,toolbar=no,location=no,status=no`;
  const win = window.open('/customer-display', 'zeneva_customer_display', features);
  if (!win) {
    return {
      ok: false,
      mode: 'browser',
      message: 'Pop-up blocked by browser. Allow pop-ups for Zeneva to open the Customer Display.',
    };
  }
  webPopupRef = win;
  return { ok: true, mode: 'browser' };
}

export async function closeCustomerDisplayWindow(): Promise<void> {
  if (typeof window === 'undefined') return;

  if (isTauriDesktopEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('close_customer_display_window');
      return;
    } catch {}
  }

  try {
    if (webPopupRef && !webPopupRef.closed) {
      webPopupRef.close();
    }
    webPopupRef = null;
  } catch {}
}

export async function checkCustomerDisplayOpen(): Promise<{
  open: boolean;
  monitorCount: number;
}> {
  if (typeof window === 'undefined') return { open: false, monitorCount: 1 };

  if (isTauriDesktopEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const status = await invoke<{ open: boolean; monitorCount: number }>(
        'customer_display_status',
      );
      return status;
    } catch {}
  }

  // Ping over BroadcastChannel for browser mode
  const openViaPopup = !!(webPopupRef && !webPopupRef.closed);
  if (openViaPopup) return { open: true, monitorCount: 1 };

  const pongReceived = await new Promise<boolean>((resolve) => {
    if (typeof BroadcastChannel === 'undefined') {
      resolve(false);
      return;
    }
    try {
      const ch = new BroadcastChannel(CFD_CHANNEL_NAME);
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ch.close();
          } catch {}
          resolve(false);
        }
      }, 280);
      ch.onmessage = (ev) => {
        if (!settled && ev.data?.type === CFD_PONG_EVENT) {
          settled = true;
          clearTimeout(timer);
          try {
            ch.close();
          } catch {}
          resolve(true);
        }
      };
      ch.postMessage({ type: CFD_PING_EVENT, at: Date.now() });
    } catch {
      resolve(false);
    }
  });

  return { open: pongReceived, monitorCount: 1 };
}

/** Synthesizes a clean two-note retail register chime using Web Audio API (100% offline). */
export function playCustomerDisplayChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, dur: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    playTone(587.33, now, 0.18, 0.14); // D5
    playTone(880.0, now + 0.12, 0.3, 0.16); // A5

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 650);
  } catch {
    // Audio playback blocked before user gesture
  }
}

/** Triggers the active POS Sync Bridge to broadcast the latest real live POS snapshot immediately. */
export function requestLiveCustomerDisplaySync(): void {
  if (typeof window === 'undefined') return;
  try {
    getChannel()?.postMessage({ type: CFD_PING_EVENT, at: Date.now() });
  } catch {}
}

/** Computes a mathematically accurate cash-tendered amount above `total` for realistic previews. */
function computeRealisticCashTendered(total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const step = total >= 20000 ? 5000 : total >= 2000 ? 1000 : total >= 200 ? 100 : 10;
  const roundedUp = Math.ceil(total / step) * step;
  return roundedUp > total ? roundedUp : roundedUp + step;
}

export interface PreviewContextData {
  branchName?: string | null;
  cashierName?: string | null;
  sampleCustomer?: { name: string; loyaltyPoints?: number } | null;
  liveCartItems?: CustomerDisplayCartItem[];
  liveTotals?: {
    subtotal: number;
    tax: number;
    taxRate: number;
    discount: number;
    total: number;
  } | null;
}

/**
 * Builds a truthful, zero-hardcoded-fake preview payload for the Settings Live Studio
 * using the merchant's own business profile, real catalog, real bank account, real tax rate,
 * real branch, and real cashier name.
 */
export function buildSamplePreviewPayload(
  mode: CustomerDisplayMode,
  settings: CustomerDisplaySettings,
  business?: BusinessInstance | null,
  currencySymbol = '₦',
  liveFeaturedProducts?: CustomerDisplayFeaturedProduct[],
  ctx?: PreviewContextData,
): CustomerDisplayPayload {
  const bizName =
    (business?.name || 'Your Store').replace(/\s+Business$/i, '').trim() || 'Your Store';
  const featuredProducts = Array.isArray(liveFeaturedProducts) ? liveFeaturedProducts : [];

  const hasLiveCart = Array.isArray(ctx?.liveCartItems) && ctx!.liveCartItems.length > 0;
  const derivedPreviewItems: CustomerDisplayCartItem[] = hasLiveCart
    ? ctx!.liveCartItems!
    : featuredProducts.slice(0, 3).map((p, idx) => {
        const qty = idx === 0 ? 2 : 1;
        const unitPrice = Number(p.price || 0);
        return {
          id: p.id,
          productId: p.id,
          name: p.name,
          unit: p.unit || null,
          quantity: qty,
          unitPrice,
          lineTotal: Math.round(unitPrice * qty * 100) / 100,
          listPrice: unitPrice,
          imageUrl: p.imageUrl || null,
          isPriceOverride: false,
          priceTier: 'retail' as const,
          updatedAt: Date.now() - (2 - idx) * 2000,
        };
      });

  const activeItems = mode === 'idle' ? [] : derivedPreviewItems;
  const taxRate = Number(ctx?.liveTotals?.taxRate ?? business?.settings?.defaultTaxRate ?? 0) || 0;
  const subtotal =
    mode === 'idle'
      ? 0
      : hasLiveCart && ctx?.liveTotals
        ? ctx.liveTotals.subtotal
        : activeItems.reduce((sum, it) => sum + it.lineTotal, 0);
  const discount =
    mode === 'idle' ? 0 : hasLiveCart && ctx?.liveTotals ? ctx.liveTotals.discount : 0;
  const tax =
    mode === 'idle'
      ? 0
      : hasLiveCart && ctx?.liveTotals
        ? ctx.liveTotals.tax
        : Math.round(subtotal * (taxRate / 100) * 100) / 100;
  const total =
    mode === 'idle'
      ? 0
      : hasLiveCart && ctx?.liveTotals
        ? ctx.liveTotals.total
        : Math.max(0, Math.round((subtotal + tax - discount) * 100) / 100);
  const itemCount = activeItems.reduce((sum, it) => sum + it.quantity, 0);
  const lineSavings = activeItems.reduce((acc, it) => {
    if (typeof it.listPrice === 'number' && it.listPrice > it.unitPrice) {
      return acc + (it.listPrice - it.unitPrice) * it.quantity;
    }
    return acc;
  }, 0);
  const savingsTotal = Math.max(0, Math.round((lineSavings + discount) * 100) / 100);
  const lastPreviewId = activeItems[activeItems.length - 1]?.id ?? null;

  // NEVER fabricate fake bank accounts — show only the store's real configured account.
  const bankDetails = resolveBankDetailsForDisplay(business);
  const storefrontUrl = resolveStorefrontUrl(business);

  const cashTendered = total > 0 ? computeRealisticCashTendered(total) : 0;
  const cashChange = Math.max(0, Math.round((cashTendered - total) * 100) / 100);
  const loyaltyPointsEarned =
    business?.settings?.loyaltyProgramEnabled && business?.settings?.pointsPerUnit
      ? Math.floor(total * business.settings.pointsPerUnit)
      : 0;

  return {
    version: 1,
    businessId: business?.id || 'preview',
    businessName: bizName,
    businessLogoUrl: business?.settings?.logoUrl || null,
    businessPhone: business?.settings?.phone || null,
    businessAddress: business?.address || null,
    branchName: ctx?.branchName || null,
    storefrontUrl,
    currencySymbol,
    mode,
    step: mode === 'payment' ? 'payment' : mode === 'scanning' ? 'select-products' : 'other',
    items: activeItems,
    featuredProducts,
    lastUpdatedItemId: mode === 'scanning' ? lastPreviewId : null,
    itemCount,
    subtotal,
    tax,
    taxRate,
    discount,
    total,
    savingsTotal,
    customer: mode === 'idle' ? null : ctx?.sampleCustomer || null,
    paymentMethod: mode === 'payment' ? (bankDetails ? 'Bank Transfer' : 'Cash') : 'Cash',
    amountReceived: mode === 'thank_you' || (mode === 'payment' && !bankDetails) ? cashTendered : undefined,
    changeDue: mode === 'thank_you' || (mode === 'payment' && !bankDetails) ? cashChange : undefined,
    bankDetails,
    thankYou:
      mode === 'thank_you'
        ? {
            receiptId: 'preview',
            receiptNumber: 'PREVIEW',
            total,
            amountPaid: total,
            balanceDue: 0,
            amountReceived: cashTendered || undefined,
            changeDue: cashChange || undefined,
            paymentMethod: bankDetails ? 'Bank Transfer' : 'Cash',
            itemCount,
            loyaltyPointsEarned,
            customerName: ctx?.sampleCustomer?.name || null,
            receiptUrl: business?.id ? `https://zeneva.space/receipts/details?id=preview` : undefined,
            completedAt: Date.now(),
          }
        : null,
    settings,
    allowBackorders: business?.settings?.allowBackorders ?? true,
    cashierName: ctx?.cashierName || null,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    timestamp: Date.now(),
  };
}
