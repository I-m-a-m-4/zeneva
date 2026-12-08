/**
 * Business-first notification engine.
 *
 * Ensures the notification bell and /notifications centre are ~90% focused on
 * actionable alerts about the owner's own business (expired stock, negative stock,
 * out-of-stock, low stock, unpaid debtors, pending online orders, audit events,
 * stuck offline queue) while keeping Zeneva platform announcements cleanly
 * accessible at ~10% share (never drowning out store operations).
 *
 * Pure and read-only: derives live store alerts from data already held in POS
 * context so it adds zero extra Firestore reads and never writes during
 * impersonation.
 */

import type {
  AdminNotification,
  AuditLog,
  Customer,
  OnlineOrder,
  Product,
  QueuedAction,
  Receipt,
  UserNotification,
} from '@/types';
import { summarizeInventoryExpiry } from '@/lib/expiry';
import { collapseDuplicateNotifications } from '@/lib/lifecycle-notifications';
import { safeToDate } from '@/lib/utils';

export type NotificationOrigin = 'business' | 'zeneva';
export type NotificationSeverity = 'critical' | 'warning' | 'info';
export type NotificationCategory =
  | 'sync'
  | 'expiry'
  | 'inventory'
  | 'debt'
  | 'order'
  | 'audit'
  | 'payment'
  | 'summary'
  | 'achievement'
  | 'zeneva';

export interface UnifiedNotification {
  id: string;
  title: string;
  body: string;
  createdAt: any;
  read: boolean;
  isGlobal: boolean;
  /** True for alerts computed live from current POS store state. */
  isLive?: boolean;
  /** Day-scoped key used to persist read/dismiss state for live alerts locally. */
  ackKey?: string;
  origin: NotificationOrigin;
  category: NotificationCategory;
  severity: NotificationSeverity;
  type?: string;
  link?: string | null;
  url?: string | null;
  sentBy?: string;
}

const ZENEVA_TYPES = new Set([
  'ceo_chat',
  'app_download',
  'promo',
  'system',
  'broadcast',
  'announcement',
  'update',
  'feature',
  'referral',
  'marketing',
  'release',
]);

const ZENEVA_COPY_SIGNALS = [
  'meet zen ai',
  'zeneva on android',
  'zeneva on windows',
  'message the founder',
  'ceo direct line',
  'microsoft store',
  'google play',
  'zeneva desktop',
  'platform upgrade',
  'new version',
  'refer and earn',
  'zeneva invoicing',
];

const QUEUE_STUCK_MS = 15 * 60 * 1000;
const AUDIT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const DEBT_OVERDUE_MS = 7 * 24 * 60 * 60 * 1000;

const isServiceProduct = (p: Product): boolean =>
  p.categoryType === 'service' ||
  p.category?.toLowerCase() === 'service' ||
  p.category?.toLowerCase() === 'services';

export function localDayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function money(symbol: string, value: number): string {
  return `${symbol}${Math.round(value).toLocaleString()}`;
}

/**
 * Classify whether a persisted notification is a Zeneva platform message or an
 * operational alert about the merchant's own business.
 */
export function isZenevaPlatformNotification(notif: {
  isGlobal?: boolean;
  type?: string | null;
  title?: string | null;
  body?: string | null;
  sentBy?: string | null;
}): boolean {
  if (notif.isGlobal) return true;
  const type = (notif.type || '').trim().toLowerCase();
  if (ZENEVA_TYPES.has(type)) return true;
  if ((notif.sentBy || '').trim().toLowerCase() === 'system') return true;

  // Untyped legacy docs written before `type` was standardized: inspect copy
  if (!type) {
    const combined = `${notif.title || ''} ${notif.body || ''}`.toLowerCase();
    if (ZENEVA_COPY_SIGNALS.some((needle) => combined.includes(needle))) {
      return true;
    }
  }
  return false;
}

export function classifyNotificationCategory(notif: {
  isGlobal?: boolean;
  type?: string | null;
  title?: string | null;
  body?: string | null;
}): NotificationCategory {
  if (isZenevaPlatformNotification(notif)) return 'zeneva';

  const type = (notif.type || '').trim().toLowerCase();
  const text = `${notif.title || ''} ${notif.body || ''}`.toLowerCase();

  if (type === 'sync' || text.includes('waiting to sync')) return 'sync';
  if (type === 'expiry' || text.includes('expir')) return 'expiry';
  if (type === 'inventory' || type === 'stock' || text.includes('stock') || text.includes('sold out')) {
    return 'inventory';
  }
  if (type === 'debt' || type === 'invoice' || text.includes('owed') || text.includes('unpaid') || text.includes('invoice')) {
    return 'debt';
  }
  if (type === 'order' || text.includes('online order')) return 'order';
  if (type === 'audit' || text.includes('audit') || text.includes('voided')) return 'audit';
  if (type === 'payment' || text.includes('payment received')) return 'payment';
  if (type === 'achievement' || type === 'milestone') return 'achievement';
  if (type === 'summary' || type === 'report') return 'summary';
  return 'summary';
}

export function loadAcknowledgedLiveAlerts(businessId?: string | null): Set<string> {
  if (typeof window === 'undefined' || !businessId) return new Set();
  try {
    const raw = localStorage.getItem(`zeneva_ack_live_alerts_${businessId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const today = localDayKey();
    // Prune stale keys from previous days so recurring business issues resurface tomorrow
    const valid = parsed.filter((k) => typeof k === 'string' && k.endsWith(`:${today}`));
    return new Set(valid);
  } catch {
    return new Set();
  }
}

export function saveAcknowledgedLiveAlerts(businessId: string | null | undefined, keys: Iterable<string>): void {
  if (typeof window === 'undefined' || !businessId) return;
  try {
    const today = localDayKey();
    const valid = Array.from(new Set(keys)).filter((k) => k.endsWith(`:${today}`));
    localStorage.setItem(`zeneva_ack_live_alerts_${businessId}`, JSON.stringify(valid));
  } catch {
    // Ignore private-mode / quota storage errors
  }
}

export interface LiveBusinessAlertInput {
  products: Product[] | null | undefined;
  receipts: Receipt[] | null | undefined;
  customers?: Customer[] | null | undefined;
  onlineOrders?: OnlineOrder[] | null | undefined;
  auditLogs?: AuditLog[] | null | undefined;
  queuedActions?: QueuedAction[] | null | undefined;
  isOnline?: boolean;
  currencySymbol: string;
  /** True when the viewer lacks financial/report permissions (hides money/audit alerts). */
  isRestricted?: boolean;
  acknowledgedKeys?: Set<string>;
  now?: Date;
}

/**
 * Compute real-time operational alerts directly from the business's live data.
 * Ordered worst-consequence first so the most urgent store issues sit at the top.
 */
export function buildLiveBusinessAlerts(input: LiveBusinessAlertInput): UnifiedNotification[] {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const day = localDayKey(now);
  const symbol = input.currencySymbol || '₦';
  const ack = input.acknowledgedKeys ?? new Set<string>();
  const alerts: UnifiedNotification[] = [];

  const pushAlert = (
    id: string,
    payload: Omit<UnifiedNotification, 'id' | 'isGlobal' | 'isLive' | 'origin' | 'createdAt' | 'read' | 'ackKey'>,
  ) => {
    const ackKey = `${id}:${day}`;
    alerts.push({
      id,
      ...payload,
      isGlobal: false,
      isLive: true,
      origin: 'business',
      ackKey,
      read: ack.has(ackKey),
      createdAt: now,
    });
  };

  // 1. Unsynced / failed offline queue items while online
  if (input.isOnline !== false && input.queuedActions && input.queuedActions.length > 0) {
    const cutoff = nowMs - QUEUE_STUCK_MS;
    const stuck = input.queuedActions.filter(
      (a) => a.status === 'failed' || (a.status === 'pending' && a.timestamp < cutoff),
    );
    if (stuck.length > 0) {
      const failedCount = stuck.filter((a) => a.status === 'failed').length;
      pushAlert('live-sync-stuck', {
        title: `${stuck.length} ${stuck.length === 1 ? 'sale' : 'actions'} waiting to sync`,
        body:
          failedCount > 0
            ? `${failedCount} failed to sync while online. Open the cloud queue in the top bar and retry so nothing is lost.`
            : `${stuck.length} queued ${stuck.length === 1 ? 'item has' : 'items have'} been waiting over 15 minutes while online. Check the sync queue.`,
        category: 'sync',
        severity: 'critical',
        type: 'sync',
        link: '/dashboard',
      });
    }
  }

  const allProducts = input.products || [];
  const parentIdsWithChildren = new Set<string>();
  for (const p of allProducts) {
    if (p?.parentId) parentIdsWithChildren.add(p.parentId);
  }
  const activeStockProducts = allProducts.filter(
    (p) => p && !p.isArchived && !isServiceProduct(p) && !parentIdsWithChildren.has(p.id),
  );

  // 2. Expired stock still on hand
  const expirySummary = summarizeInventoryExpiry(allProducts, now);
  const expiredOnShelf = expirySummary.entries.filter((e) => e.bucket === 'expired' && e.stock > 0);
  if (expiredOnShelf.length > 0) {
    const sample = expiredOnShelf.slice(0, 3).map((e) => e.product.name).join(', ');
    const more = expiredOnShelf.length > 3 ? ` +${expiredOnShelf.length - 3} more` : '';
    const valueAtRisk = expiredOnShelf.reduce((sum, e) => sum + (e.costValue || e.retailValue), 0);
    pushAlert('live-expiry-expired', {
      title:
        expiredOnShelf.length === 1
          ? `Expired stock: ${expiredOnShelf[0].product.name}`
          : `${expiredOnShelf.length} expired products still in stock`,
      body:
        `${sample}${more} ${expiredOnShelf.length === 1 ? 'is' : 'are'} past expiry with stock on hand` +
        (!input.isRestricted && valueAtRisk > 0 ? ` (${money(symbol, valueAtRisk)} at risk)` : '') +
        `. Pull off shelves immediately.`,
      category: 'expiry',
      severity: 'critical',
      type: 'expiry',
      link: '/inventory?tab=expiry',
    });
  }

  // 3. Negative stock / backordered items
  const negativeItems = activeStockProducts
    .filter((p) => (Number(p.stock) || 0) < 0)
    .sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));
  if (negativeItems.length > 0) {
    const sample = negativeItems
      .slice(0, 3)
      .map((p) => `${p.name} (${p.stock})`)
      .join(', ');
    const more = negativeItems.length > 3 ? ` +${negativeItems.length - 3} more` : '';
    pushAlert('live-stock-negative', {
      title:
        negativeItems.length === 1
          ? `Negative stock: ${negativeItems[0].name}`
          : `${negativeItems.length} products have negative stock`,
      body: `${sample}${more}. Recount and reconcile inventory to keep margins accurate.`,
      category: 'inventory',
      severity: 'critical',
      type: 'inventory',
      link: '/inventory?stockFilter=debt',
    });
  }

  // 4. Unpaid customer invoices / debtors (financial — gated by !isRestricted)
  if (!input.isRestricted && input.receipts && input.receipts.length > 0) {
    const unpaid = input.receipts.filter((r) => {
      if (!r) return false;
      const status = r.status || (r.paymentMethod === 'Invoice' ? 'unpaid' : 'paid');
      return (status === 'unpaid' || status === 'pending') && (Number(r.total) || 0) > 0;
    });

    if (unpaid.length > 0) {
      const totalOwed = unpaid.reduce((sum, r) => sum + (Number(r.total) || 0), 0);
      const overdueCount = unpaid.filter((r) => {
        const at = r.createdAt ? safeToDate(r.createdAt).getTime() : NaN;
        return Number.isFinite(at) && nowMs - at >= DEBT_OVERDUE_MS;
      }).length;

      const byDebtor = new Map<string, { name: string; due: number }>();
      for (const r of unpaid) {
        const key = r.customer?.id || r.customerId || (r.customer?.name || r.customerName || 'Walk-in').toLowerCase();
        const name = r.customer?.name || r.customerName || 'Walk-in';
        const prev = byDebtor.get(key);
        if (prev) prev.due += Number(r.total) || 0;
        else byDebtor.set(key, { name, due: Number(r.total) || 0 });
      }

      const topDebtors = Array.from(byDebtor.values())
        .sort((a, b) => b.due - a.due)
        .slice(0, 2);

      const debtorCount = byDebtor.size;
      pushAlert('live-debt-unpaid', {
        title: `${money(symbol, totalOwed)} owed across ${debtorCount} ${debtorCount === 1 ? 'debtor' : 'debtors'}`,
        body:
          `${unpaid.length} unpaid ${unpaid.length === 1 ? 'invoice' : 'invoices'}` +
          (overdueCount > 0 ? ` (${overdueCount} overdue > 7d)` : '') +
          (topDebtors.length > 0
            ? ` — top: ${topDebtors.map((d) => `${d.name} (${money(symbol, d.due)})`).join(', ')}.`
            : '.'),
        category: 'debt',
        severity: overdueCount > 0 ? 'critical' : 'warning',
        type: 'invoice',
        link: '/invoices?tab=debtors',
      });
    }
  }

  // 5. Pending online orders waiting fulfillment
  if (input.onlineOrders && input.onlineOrders.length > 0) {
    const pendingOrders = input.onlineOrders.filter((o) => o && o.status === 'pending');
    if (pendingOrders.length > 0) {
      const totalOrdersVal = pendingOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
      const latestNames = pendingOrders
        .slice(0, 2)
        .map((o) => o.customerName)
        .filter(Boolean)
        .join(', ');
      pushAlert('live-orders-pending', {
        title: `${pendingOrders.length} pending online ${pendingOrders.length === 1 ? 'order' : 'orders'}`,
        body:
          `${money(symbol, totalOrdersVal)} awaiting confirmation` +
          (latestNames ? ` from ${latestNames}${pendingOrders.length > 2 ? ' and others' : ''}.` : '.'),
        category: 'order',
        severity: 'warning',
        type: 'order',
        link: '/online-orders',
      });
    }
  }

  // 6. Out-of-stock products (stock === 0)
  const outOfStock = activeStockProducts.filter((p) => (Number(p.stock) || 0) === 0);
  if (outOfStock.length > 0) {
    const sample = outOfStock.slice(0, 3).map((p) => p.name).join(', ');
    const more = outOfStock.length > 3 ? ` +${outOfStock.length - 3} more` : '';
    pushAlert('live-stock-oos', {
      title:
        outOfStock.length === 1
          ? `Out of stock: ${outOfStock[0].name}`
          : `${outOfStock.length} products are out of stock`,
      body: `${sample}${more} ${outOfStock.length === 1 ? 'has' : 'have'} 0 units remaining. Reorder to avoid lost sales.`,
      category: 'inventory',
      severity: 'warning',
      type: 'inventory',
      link: '/inventory?stockFilter=out-of-stock',
    });
  }

  // 7. Low-stock products (0 < stock <= threshold)
  const lowStock = activeStockProducts
    .filter((p) => {
      const stock = Number(p.stock) || 0;
      const threshold = Number(p.lowStockThreshold) || 0;
      return stock > 0 && threshold > 0 && stock <= threshold;
    })
    .sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));
  if (lowStock.length > 0) {
    const sample = lowStock
      .slice(0, 3)
      .map((p) => `${p.name} (${p.stock})`)
      .join(', ');
    const more = lowStock.length > 3 ? ` +${lowStock.length - 3} more` : '';
    pushAlert('live-stock-low', {
      title:
        lowStock.length === 1
          ? `Running low: ${lowStock[0].name}`
          : `${lowStock.length} products running low on stock`,
      body: `${sample}${more} ${lowStock.length === 1 ? 'is' : 'are'} at or below reorder threshold.`,
      category: 'inventory',
      severity: 'warning',
      type: 'inventory',
      link: '/inventory?stockFilter=low-stock',
    });
  }

  // 8. Stock expiring soon (prefer <= 30d; fallback to <= 90d if none in 30d)
  const expiring30 = expirySummary.entries.filter((e) => e.bucket === 'critical_30' && e.stock > 0);
  const expiring90 = expirySummary.entries.filter((e) => e.bucket === 'warning_90' && e.stock > 0);
  if (expiring30.length > 0) {
    const sample = expiring30.slice(0, 3).map((e) => e.product.name).join(', ');
    const more = expiring30.length > 3 ? ` +${expiring30.length - 3} more` : '';
    const valueAtRisk = expiring30.reduce((sum, e) => sum + (e.costValue || e.retailValue), 0);
    pushAlert('live-expiry-30d', {
      title: `${expiring30.length} ${expiring30.length === 1 ? 'product expires' : 'products expire'} within 30 days`,
      body:
        `${sample}${more}` +
        (!input.isRestricted && valueAtRisk > 0 ? ` — ${money(symbol, valueAtRisk)} at risk.` : '.') +
        ` Consider discounting to clear stock.`,
      category: 'expiry',
      severity: 'warning',
      type: 'expiry',
      link: '/inventory?tab=expiry',
    });
  } else if (expiring90.length > 0) {
    const sample = expiring90.slice(0, 3).map((e) => e.product.name).join(', ');
    const more = expiring90.length > 3 ? ` +${expiring90.length - 3} more` : '';
    pushAlert('live-expiry-90d', {
      title: `${expiring90.length} ${expiring90.length === 1 ? 'product expires' : 'products expire'} within 90 days`,
      body: `${sample}${more}. Review Expiry Tracker to plan promotions early.`,
      category: 'expiry',
      severity: 'info',
      type: 'expiry',
      link: '/inventory?tab=expiry',
    });
  }

  // 9. Recent high-risk audit events in last 24h (owner/admin/manager with report permissions)
  if (!input.isRestricted && input.auditLogs && input.auditLogs.length > 0) {
    const cutoff = nowMs - AUDIT_LOOKBACK_MS;
    const risky = input.auditLogs.filter((log) => {
      if (!log?.action) return false;
      const at = log.createdAt ? safeToDate(log.createdAt).getTime() : NaN;
      if (!Number.isFinite(at) || at < cutoff) return false;
      if (log.action === 'sale.void') return true;
      if (log.action === 'product.delete') return (log.details?.stockAtDeletion || 0) > 0;
      if (log.action === 'product.update') {
        const changes = log.details?.changes || {};
        return 'price' in changes || 'costPrice' in changes;
      }
      return false;
    });
    if (risky.length > 0) {
      pushAlert('live-audit-24h', {
        title: `${risky.length} sensitive ${risky.length === 1 ? 'action' : 'actions'} in the last 24h`,
        body: `Includes sale voids, price changes, or stocked deletions. Open Audit Log to review.`,
        category: 'audit',
        severity: 'warning',
        type: 'audit',
        link: '/audit-log',
      });
    }
  }

  return alerts;
}

export interface BalancedFeedResult {
  /** Combined 90/10 feed (business alerts first, Zeneva updates capped to ~10%). */
  balanced: UnifiedNotification[];
  /** All business alerts (live + persisted operational notifications). */
  business: UnifiedNotification[];
  /** All Zeneva platform updates & announcements (for the Zeneva tab). */
  zeneva: UnifiedNotification[];
  /** Unread count driven primarily by actionable business notifications. */
  unreadCount: number;
  /** Unread count of business notifications only. */
  businessUnreadCount: number;
}

/**
 * Check if a persisted trigger doc duplicates a live business alert already shown
 * for today, so the user never sees both "live-stock-oos" and "trg-oos-digest-...".
 */
function isSupersededByLiveAlert(notifId: string, activeLiveIds: Set<string>): boolean {
  if (!notifId.startsWith('trg-')) return false;
  if (notifId.startsWith('trg-expired-') && activeLiveIds.has('live-expiry-expired')) return true;
  if (notifId.startsWith('trg-expiring-') && (activeLiveIds.has('live-expiry-30d') || activeLiveIds.has('live-expiry-90d'))) return true;
  if (notifId.startsWith('trg-negstock-') && activeLiveIds.has('live-stock-negative')) return true;
  if (notifId.startsWith('trg-oos-') && activeLiveIds.has('live-stock-oos')) return true;
  if (notifId.startsWith('trg-lowstock-') && activeLiveIds.has('live-stock-low')) return true;
  if (notifId.startsWith('trg-debt-') && activeLiveIds.has('live-debt-unpaid')) return true;
  if (notifId.startsWith('trg-queue-') && activeLiveIds.has('live-sync-stuck')) return true;
  if (notifId.startsWith('trg-audit-') && activeLiveIds.has('live-audit-24h')) return true;
  return false;
}

/**
 * Merge live business alerts, per-user notifications, and platform announcements
 * into a 90% business / 10% Zeneva balanced feed.
 */
export function composeBalancedNotificationFeed(input: {
  liveBusinessAlerts: UnifiedNotification[];
  userNotifications: UserNotification[] | null | undefined;
  visibleAnnouncements: AdminNotification[] | null | undefined;
  /** Maximum items in the balanced feed (e.g. 10 for header bell, 50 for full page). */
  maxBalanced?: number;
  /** Hard cap on Zeneva platform updates inside the balanced feed (default 1 for bell, 3 for page). */
  maxZenevaInBalanced?: number;
}): BalancedFeedResult {
  const maxBalanced = input.maxBalanced ?? 30;
  const maxZenevaInBalanced = input.maxZenevaInBalanced ?? 2;

  const activeLiveIds = new Set(input.liveBusinessAlerts.map((a) => a.id));

  const persistedUser: UnifiedNotification[] = (input.userNotifications || [])
    .filter((n) => n && !isSupersededByLiveAlert(n.id, activeLiveIds))
    .map((n: any) => {
      const isZeneva = isZenevaPlatformNotification({ ...n, isGlobal: false });
      const category = classifyNotificationCategory({ ...n, isGlobal: false });
      return {
        ...n,
        isGlobal: false,
        isLive: false,
        origin: isZeneva ? 'zeneva' : 'business',
        category,
        severity: category === 'sync' || category === 'audit' ? 'warning' : 'info',
      } as UnifiedNotification;
    });

  const persistedGlobal: UnifiedNotification[] = (input.visibleAnnouncements || []).map((n: any) => ({
    ...n,
    isGlobal: true,
    isLive: false,
    read: true,
    origin: 'zeneva' as const,
    category: 'zeneva' as const,
    severity: 'info' as const,
  }));

  const collapsedUser = collapseDuplicateNotifications(persistedUser);
  const collapsedGlobal = collapseDuplicateNotifications(persistedGlobal);

  const persistedBusiness = collapsedUser
    .filter((n) => n.origin === 'business')
    .sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime());

  // Live operational alerts come first (ordered critical -> warning -> info), followed by historical business notifications
  const business = [...input.liveBusinessAlerts, ...persistedBusiness];

  const zeneva = [
    ...collapsedUser.filter((n) => n.origin === 'zeneva'),
    ...collapsedGlobal,
  ].sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime());

  // Enforce the ~90% Business / ~10% Zeneva composition on the combined feed
  let zenevaAllowed: number;
  if (business.length === 0) {
    // Brand-new shop with zero business alerts yet: show at most 2 recent Zeneva notes
    zenevaAllowed = Math.min(2, maxZenevaInBalanced, zeneva.length);
  } else {
    // ~10% ratio: 1 Zeneva notice per ~9 business alerts, always keeping at least 1 recent Zeneva update if available
    const ratioAllowance = Math.max(1, Math.floor(business.length / 9));
    zenevaAllowed = Math.min(ratioAllowance, maxZenevaInBalanced, zeneva.length);
  }

  const businessSlots = Math.max(0, maxBalanced - zenevaAllowed);
  const selectedBusiness = business.slice(0, businessSlots);
  const selectedZeneva = zeneva.slice(0, zenevaAllowed);

  const balanced = [...selectedBusiness, ...selectedZeneva];

  const businessUnreadCount = business.filter((n) => !n.read).length;
  // Unread badge focuses on business alerts (+ at most 1 unread Zeneva notice if present in balanced feed)
  const zenevaUnreadInFeed = selectedZeneva.filter((n) => !n.isGlobal && !n.read).length;
  const unreadCount = businessUnreadCount + zenevaUnreadInFeed;

  return {
    balanced,
    business,
    zeneva,
    unreadCount,
    businessUnreadCount,
  };
}
