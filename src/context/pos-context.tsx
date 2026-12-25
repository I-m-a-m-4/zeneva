'use client';

import { createContext, useContext, useState, ReactNode, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Customer, Product, ProductBatch, CartItem, BusinessInstance, Receipt, UserProfile, OnlineOrder, QueuedAction, BusinessStats, AuditLog, HeldSale, PricingTier, RefundMethod, RefundSettlementMode, SaleRefundRecord, PaymentRecordMethod, SalePaymentRecord } from '@/types';
import { buildRefundPlan, receiptRefundedAmount, type RefundLineRequest } from '@/lib/refunds';
import { buildPaymentPlan, receiptAmountPaid, receiptBalanceDue, receiptPaymentStatus } from '@/lib/payments';
import { addBatchToProduct, deductBatchesFEFO, hasActiveBatches, restoreBatchesOnReturn } from '@/lib/batches';
import { useToast } from '@/hooks/use-toast';
import { useUser, useFirestore, useDoc, useMemoFirebase, useCollection } from '@/firebase';
import { getAuth } from 'firebase/auth';
import { collection, doc, query, where, orderBy, limit, addDoc, updateDoc, deleteDoc, writeBatch, runTransaction, serverTimestamp, increment, getDoc, getDocFromServer, setDoc, getDocs, startAfter, getAggregateFromServer, count, sum, Timestamp, type Transaction } from 'firebase/firestore';
import { v4 as uuidv4 } from 'uuid';
import { logAuditEvent } from '@/lib/audit';
import { secureStorage } from '@/lib/secure-storage';
import { safeSetLocalStorage } from '@/lib/storage-hygiene';
import { idb } from '@/lib/idb';
import {   syncProductsToOffline, 
  syncProductToOffline,
  deleteMultipleProductsFromOffline,
  getCachedProductsResult,
  getCachedCustomers,
  getCachedCustomersResult,
  syncCustomersToOffline,
  syncReceiptsToOffline,
  getCachedReceipts,
  getCachedReceiptsInRange,
  getCachedBusiness,
  syncBusinessToOffline,
  syncStatsToOffline,
  getCachedStats,
  getLastSyncMetadata, 
  setLastSyncMetadata,
  saveActionToOfflineQueue,
  getOfflineQueue,
  removeActionFromOfflineQueue,
  removeActionsFromOfflineQueue,
  updateOfflineQueueActionStatus,
  getMonthlyRevenue,
  clearAllTables,
  deleteReceiptFromOffline,
  syncProfileToOffline,
  getCachedProfile,
  syncUsersToOffline,
  getCachedUsers,
  syncAuditLogsToOffline,
  getCachedAuditLogs,
  purgeForeignRows,
  offlineDbUsable
} from '@/lib/sqlite-sync';
import { isNativeApp, isMobileApp, apiBase } from '@/lib/platform';
import { hasUserPermission } from '@/lib/permissions';
import {
  getCartItemId,
  getProductCartBaseUnits,
  isWholesaleCustomer,
  normalizeMultiplier,
  repriceCartForTier,
  resolveCatalogUnitPrice,
  sanitizeOptionalUomPrice,
} from '@/lib/uom';
import { reportAnomaly } from '@/lib/error-logger';
import {
  classifyProductSyncFailure,
  describeRefusal,
  isServerRefusal,
  PRODUCT_SYNC_RETRY_POLICY,
  type ProductSyncErrorKind,
  type RefusalProbe,
} from '@/lib/product-catalog-state';
import {
  applyQueuedProductActions,
  resolveQueuedProductUpdate,
} from '@/lib/product-write-guards';
import {
  normalizeName,
  normalizePhone,
  normalizeCode,
  realEmail,
  type CustomerDuplicateMatch,
} from '@/lib/customer-health';
import { advanceReferralPhase } from '@/actions/referral';

import { 
  POS_CART_KEY, 
  POS_CUSTOMER_KEY, 
  POS_TAX_RATE_KEY, 
  POS_DISCOUNT_KEY, 
  POS_PAYMENT_METHOD_KEY, 
  POS_AUTO_PRINT_KEY, 
  CURRENCY_SYMBOLS,
  USER_PROFILE_KEY,
  BUSINESS_INSTANCE_KEY,
  POS_HELD_SALES_KEY
} from '@/lib/constants';
import { safeToDate, smartSearchMatch } from '@/lib/utils';
import { isSubscriptionActive as resolveSubscriptionActive, isCoreFeatureBlocked, productLimit } from '@/lib/plan';
import { trackFeature } from '@/lib/product-telemetry';
import { useBranch } from './branch-context';
import { recordBelongsToBranch } from '@/lib/branches';
import {
  computeCartSubtotal,
  safeNonNegativeNumber,
  sanitizeCartItems,
  sanitizeHeldSales,
} from '@/lib/pos-sanitization';

/*
 * ── Whose data is in the local cache? ──────────────────────────────────────
 *
 * `pos_synced_products` and friends are **single, global keys** — they carry no
 * businessId, unlike the SQLite mirror which is keyed by one throughout. That is
 * fine for the ordinary case, where a device only ever holds one business, and
 * it is why a super-admin impersonating a tenant used to see the *previous*
 * business's products, customers and receipts: the state initialisers below read
 * those blobs synchronously at first render, long before anyone knows which
 * business is now in scope, and the backfills are deliberately gated on "the
 * cache is empty" to save Firestore reads — so a populated-but-wrong cache is
 * never corrected, it is trusted.
 *
 * Rather than rename the keys (which would orphan every existing install and
 * trigger a full re-sync for all of them), the owner is recorded alongside and
 * checked. Two rules:
 *
 *   - A marker that disagrees with the current business means the cache is
 *     someone else's: do not adopt it, and clear it.
 *   - **A missing marker means a legacy install**, not a mismatch. Those are
 *     adopted once and stamped, so nobody pays a re-sync for this change.
 */
const CACHE_OWNER_KEY = 'pos_cache_owner_business_id';
const POS_PRICING_TIER_KEY = 'pos_pricing_tier';

/** Global-key caches that are only ever valid for one business at a time. */
const OWNED_CACHE_KEYS = [
  'pos_synced_products',
  'pos_synced_customers',
  'pos_synced_receipts',
  'pos_synced_users',
  'pos_synced_audit_logs',
  'pos_offline_stats',
  BUSINESS_INSTANCE_KEY,
];

/**
 * Products fetched when a super-admin is impersonating rather than trading.
 *
 * A full catalogue sync exists so a shop can sell offline. An admin looking at
 * someone else's account is not going to sell anything, so paging through a
 * 12,000-product catalogue spends the owner's Firestore budget on nothing. A
 * slice is enough to see that inventory is present and healthy.
 *
 * Everything else — customers, receipts, users, audit log, stats, settings —
 * still syncs in full: those are what an admin is usually there to look at, they
 * are far smaller, and a truncated receipt history would make the reports and the
 * loss-prevention scan silently wrong.
 */
const IMPERSONATION_PRODUCT_CAP = 500;

/** Is this page load happening inside an impersonation session? */
function isImpersonationBoot(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return !!sessionStorage.getItem('zeneva_impersonated_user_id');
  } catch {
    return false;
  }
}

/**
 * Seed a state initialiser from the local cache, unless we are booting into an
 * impersonation session.
 *
 * While impersonating, the impersonated business's id is not knowable
 * synchronously — sessionStorage holds a *user* id — so there is nothing to
 * validate the blob against at this point. Seeding empty costs the admin a
 * moment of skeleton and is the only way to guarantee they are never shown
 * another tenant's figures. Outside impersonation this behaves exactly as before.
 */
function bootCache<T>(key: string): T | null {
  if (isImpersonationBoot()) return null;
  return secureStorage.getItem<T>(key);
}

/** Drop every global-key cache blob, on both storage backends. */
function purgeOwnedCaches() {
  for (const key of OWNED_CACHE_KEYS) {
    secureStorage.removeItem(key);
    idb.remove(key).catch(() => {});
  }
}

/**
 * Tenant that produced a queued action, when its payload names one.
 *
 * The queue is machine-wide, so pending work from the previous session survives
 * a login switch. It used to be replayed under whoever signed in next, against
 * that session's `businessId` — a sale queued while impersonating tenant A became
 * a write in tenant B's books. Actions that name their tenant are therefore
 * filtered by it; legacy actions with no marker are still processed, because
 * dropping them would lose a sale that never reached the server.
 */
function queueActionBusinessId(action: any): string | null {
  const payload = action?.payload;
  return (
    payload?.businessId ||
    payload?.receiptData?.businessId ||
    payload?.product?.businessId ||
    payload?.customer?.businessId ||
    null
  );
}

function actionBelongsToBusiness(action: any, businessId: string | null | undefined): boolean {
  if (!businessId) return true;
  const owner = queueActionBusinessId(action);
  return !owner || owner === businessId;
}

const QUEUE_REQUEST_TIMEOUT_MS = 25_000;
const QUEUE_SECONDARY_TIMEOUT_MS = 10_000;
const QUEUE_SALE_CHUNK_SIZE = 3;
const QUEUE_AUDIT_BATCH_SIZE = 25;
const QUEUE_BACKOFF_SCHEDULE_MS = [3_000, 6_000, 12_000, 24_000, 30_000];
const PERMANENT_FIRESTORE_CODES = new Set([
  'permission-denied',
  'not-found',
  'already-exists',
  'invalid-argument',
  'failed-precondition',
  'out-of-range',
]);
const TRANSIENT_FIRESTORE_CODES = new Set([
  'unavailable',
  'deadline-exceeded',
  'aborted',
  'resource-exhausted',
  'cancelled',
  'unknown',
  'internal',
  'timeout',
]);

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err: any = new Error(`${label} timed out after ${Math.round(ms / 1000)}s`);
      err.code = 'timeout';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function yieldToMainThread(ms = 24): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeQueueError(err: any): string {
  const code = err?.code ? String(err.code) : '';
  const msg = err?.message ? String(err.message) : String(err || 'Sync failed');
  const compact = msg.length > 140 ? `${msg.slice(0, 140)}…` : msg;
  return code && !compact.toLowerCase().includes(code.toLowerCase()) ? `${compact} (${code})` : compact;
}

export interface QueueSyncProgress {
  total: number;
  synced: number;
  lastError: string | null;
  nextRetryAt: number | null;
}

interface POSContextType {
  business: BusinessInstance | null;
  products: Product[] | null;
  receipts: Receipt[] | null;
  customers: Customer[] | null;
  onlineOrders: OnlineOrder[] | null;
  stats: BusinessStats | null;
  searchCustomers: (term: string) => Promise<Customer[]>;
  searchCustomersByField: (field: string, value: string) => Promise<Customer[]>;
  refreshCustomers: () => Promise<void>;
  /**
   * Every customer in the business, before the active branch filters any out.
   *
   * The integrity check on the customers page needs this and cannot use
   * `customers`. Branch filtering drops a customer with no `branchId` from every
   * specific branch's view — which is precisely the defect the "no branch" check
   * reports, so running it on the filtered list finds nothing, every time. Two
   * duplicate records sitting in different branches are also still one duplicated
   * person, and merging them is still the right fix.
   *
   * `null` while the list is still coming, exactly as `customers` is.
   */
  allCustomersUnfiltered: Customer[] | null;
  /** Unfiltered across branches — used by Branch Management stats & catalog cloning. */
  allProductsUnfiltered: Product[] | null;
  /** Unfiltered across branches — used by Branch Management per-branch revenue stats. */
  allReceiptsUnfiltered: Receipt[] | null;
  /**
   * Ask the server whether this person is already on file, before creating them.
   *
   * The local array can be stale — there is no realtime listener on customers —
   * so a purely local check is exactly what let two tills each create their own
   * copy of the same walk-in. This asks Firestore.
   */
  findExistingCustomer: (candidate: {
    name?: string;
    phone?: string;
    email?: string;
    code?: string;
  }) => Promise<CustomerDuplicateMatch[]>;
  searchReceipts: (term: string) => Promise<Receipt[]>;
  fetchReceiptsInRange: (from: Date, to: Date, limitCount?: number) => Promise<Receipt[]>;
  searchProducts: (term: string) => Promise<Product[]>;
  searchProductsByField: (field: string, value: string) => Promise<Product[]>;
  findProductBySku: (sku: string) => Promise<Product | null>;
  fetchDetailedAnalytics: (from: Date, to: Date) => Promise<{ revenue: number, count: number, customers: number }>;
  fetchMonthlyAnalytics: (months: number) => Promise<{ month: string, revenue: number, count: number }[]>;
  fetchMoreReceipts: () => Promise<number>;
  fetchMoreCustomers: () => Promise<number>;
  fetchMoreProducts: () => Promise<number>;
  currentUserProfile: UserProfile | null;
  isLoading: boolean;
  isUserLoading: boolean;
  user: any;
  cart: CartItem[];
  pricingTier: PricingTier;
  setPricingTier: (tier: PricingTier) => void;
  isWholesaleEnabled: boolean;
  canUseWholesalePricing: boolean;
  isPartialPaymentsEnabled: boolean;
  isPartialPayment: boolean;
  setIsPartialPayment: (enabled: boolean) => void;
  partialPaymentAmount: number;
  setPartialPaymentAmount: (amount: number) => void;
  includePreviousBalance: boolean;
  setIncludePreviousBalance: (include: boolean) => void;
  addToCart: (product: Product, unitName?: string, multiplier?: number, priceOverride?: number, selectedSerialNumber?: string) => void;
  removeFromCart: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateCartItemPrice: (cartItemId: string, newPrice?: number, newCostPrice?: number, overrideNote?: string) => void;
  clearCart: () => void;
  selectedCustomer: Customer | null;
  selectCustomer: (customer: Customer | null) => void;
  subtotal: number;
  tax: number;
  taxRate: number;
  discount: number;
  total: number;
  setTax: (taxRate: number) => void;
  setDiscount: (discountAmount: number) => void;
  paymentMethod: string;
  setPaymentMethod: (method: string) => void;
  splitPayments?: { method: string; amount: number }[];
  setSplitPayments?: (splits: { method: string; amount: number }[]) => void;
  amountReceived: number;
  setAmountReceived: (amount: number) => void;
  autoPrint: boolean;
  setAutoPrint: (autoPrint: boolean) => void;
  resetPOS: () => void;
  currencySymbol: string;
  currencyCode: string;
  triggerRefresh: () => void;
  isConfettiActive: boolean;
  triggerConfetti: () => void;
  setIsConfettiActive: (active: boolean) => void;
  queuedActions: QueuedAction[];
  isQueueProcessing: boolean;
  addToQueue: (action: Omit<QueuedAction, 'id' | 'timestamp' | 'status' | 'description'>, description: string) => string | null;
  mutateBusiness: (data?: any) => Promise<any> | void;
  isSyncing: boolean;
  isFullSyncingCustomers: boolean;
  isFullSyncingProducts: boolean;
  isFullSyncingReceipts: boolean;
  /**
   * True while the product catalogue is still arriving and there is nothing to
   * show yet. Surfaces that list products must hold their loading skeleton on
   * this — `products.length === 0` cannot tell an empty shop from a catalogue
   * that has not loaded, which is how the POS came to show "No products found"
   * to shops with a full catalogue.
   */
  isProductCatalogPending: boolean;
  /**
   * Why the catalogue is unavailable, when it is unavailable for a reason other
   * than the shop being empty. `'access'` — the server refused to release the
   * catalogue to this device; `'cache'` — the local mirror could not be read;
   * `'network'` — the sync could not reach the server and its retries are spent.
   *
   * There is deliberately no `'permission'` member any more. The rules gate the
   * product list on tenancy alone, so a refusal never establishes that this
   * account lacks a permission — and the app told people it did. See
   * `src/lib/product-catalog-state.ts`.
   */
  productSyncError: ProductSyncErrorKind | null;
  /**
   * True when there are no products *and* the emptiness cannot be trusted —
   * either a sync failure was recorded, or the device is offline with nothing
   * cached, where an empty shop and a catalogue that never arrived are
   * indistinguishable. Surfaces must show a reason and a Retry on this rather
   * than an empty-shop state; `productSyncError` says which reason.
   */
  isCatalogUnverified: boolean;
  /** Re-runs the full product sync from a failed state. */
  retryProductSync: () => void;
  processQueue: (options?: { manual?: boolean }) => Promise<void>;
  clearFailedActions: () => void;
  retryFailedActions: () => void;
  queueSyncProgress: QueueSyncProgress;
  optimisticProducts: Product[];
  updateQueuedAction: (id: string, updates: Partial<QueuedAction>) => void;
  addProductWithImage: (productData: any, imageFile: File | null) => Promise<void>;
  removeFromQueue: (id: string) => void;
  impersonatedUserId: string | null;
  impersonateUser: (userId: string) => void;
  stopImpersonation: () => void;
  isImpersonating: boolean;
  isSubscriptionActive: boolean;
  isReadOnly: boolean;
  firestore: any;
  heldSales: HeldSale[];
  holdCurrentSale: (notes?: string) => void;
  resumeHeldSale: (heldSaleId: string) => void;
  deleteHeldSale: (heldSaleId: string) => void;
  voidReceipt: (receiptId: string) => Promise<void>;
  refundReceipt: (params: {
    receipt: Receipt;
    items?: RefundLineRequest[] | 'full';
    method: RefundMethod;
    settlementMode?: RefundSettlementMode;
    reason: string;
    restock?: boolean;
    via?: 'pos' | 'zen-ai';
  }) => Promise<{ ok: boolean; refundRecord?: SaleRefundRecord; updatedReceipt?: Receipt; reason?: string }>;
  recordReceiptPayment: (params: {
    receipt: Receipt;
    amount: number;
    method: PaymentRecordMethod;
    note?: string;
    via?: 'pos' | 'invoices' | 'receipts' | 'customers' | 'zen-ai';
  }) => Promise<{ ok: boolean; paymentRecord?: SalePaymentRecord; updatedReceipt?: Receipt; reason?: string }>;
  users: UserProfile[];
  auditLogs: AuditLog[];
  isOnline: boolean;
  isDesktopApp?: boolean;
}

export type POSCatalogContextType = Omit<
  POSContextType,
  | 'cart'
  | 'pricingTier'
  | 'setPricingTier'
  | 'isPartialPayment'
  | 'setIsPartialPayment'
  | 'partialPaymentAmount'
  | 'setPartialPaymentAmount'
  | 'includePreviousBalance'
  | 'setIncludePreviousBalance'
  | 'addToCart'
  | 'removeFromCart'
  | 'updateQuantity'
  | 'updateCartItemPrice'
  | 'clearCart'
  | 'selectedCustomer'
  | 'selectCustomer'
  | 'subtotal'
  | 'tax'
  | 'taxRate'
  | 'discount'
  | 'total'
  | 'setTax'
  | 'setDiscount'
  | 'paymentMethod'
  | 'setPaymentMethod'
  | 'splitPayments'
  | 'setSplitPayments'
  | 'amountReceived'
  | 'setAmountReceived'
  | 'autoPrint'
  | 'setAutoPrint'
  | 'resetPOS'
  | 'heldSales'
  | 'holdCurrentSale'
  | 'resumeHeldSale'
  | 'deleteHeldSale'
>;

const POSCatalogContext = createContext<POSCatalogContextType | undefined>(undefined);
const POSContext = createContext<POSContextType | undefined>(undefined);

/**
 * How many of the newest online orders the context's real-time listener holds.
 *
 * The consumers only ever look at a slice: the layout's new-order alert wants
 * the latest pending order, the dashboard sums the range it has selected, and
 * the online-orders page runs its own query for the table. Pulling the entire
 * subcollection on every attach re-billed the store's whole order history each
 * time the listener (re)connected; keeping the newest 200 keeps any realistically
 * open order visible while capping the read.
 */
const ONLINE_ORDERS_LISTENER_LIMIT = 200;

/*
 * A failed product sync leaves the POS with nothing to sell, and there is no
 * realtime listener to fill the gap, so it retries instead of waiting out the
 * 24-hour window. Bounded, because the usual cause of a *repeated* failure is
 * not something a fourth attempt fixes, and each attempt is billed reads.
 *
 * The ladder is per failure kind and lives in
 * `PRODUCT_SYNC_RETRY_POLICY` — a refusal gets a shorter one than a dropped
 * connection, for the reason given there.
 */

/*
 * How often connectivity is probed while the OS insists there is no network.
 *
 * `verifyConnectivity` no longer takes `navigator.onLine === false` as final in
 * the native shells (see the comment there), so the probes have to run even when
 * the OS says not to bother. This keeps that from costing a genuinely offline
 * phone three 8.5-second timeouts every 16 seconds all day.
 */
const OFFLINE_PROBE_INTERVAL_MS = 60_000;

/**
 * How often the delta sync re-runs while the app is in the foreground.
 *
 * Before this existed, the delta sync ran **once per online session**, 2 seconds
 * after mount, and nothing ever ran it again — there is no realtime listener on
 * products or customers (`customersQuery` is deliberately `null` to save reads)
 * and the full sync is gated to once per 24 hours. So a till that had been open
 * since morning had no mechanism at all to learn about a customer another till
 * created at 10am. Staff reported exactly that: a colleague adds a customer, the
 * second device cannot find them, so it creates its own copy, and the shop ends
 * up with two records for one person. The duplicate was the symptom; the missing
 * poll was the cause.
 *
 * The cost, stated plainly because the comment on `lastSyncedTimestampRef`
 * documents a loop that billed reads all day. Firestore charges a minimum of one
 * document read per query even when nothing matches, and a pass is three
 * queries, so an idle foreground device costs 3 reads per interval:
 *
 *   60s interval  →  180 reads/hour  →  ~1,800 over a 10-hour trading day
 *
 * Three tills is ~5,400 reads/day against a 50,000/day free allowance — about
 * 11% — and that is the whole bill when nothing changes. It buys a shop that
 * stops inventing duplicate customers, which is worth more than the reads.
 *
 * Two things keep it honest. It is skipped entirely when the document is hidden,
 * so a backgrounded tab or a phone in a pocket costs nothing; and every trigger
 * goes through `DELTA_MIN_GAP_MS`, so the burst of visibility/focus/online
 * events that a single alt-tab produces cannot turn into three passes.
 */
const DELTA_POLL_MS = 60_000;

/**
 * Floor between two delta syncs, whatever asked for one.
 *
 * Alt-tabbing back to the app fires `visibilitychange` and `focus` together, and
 * reconnecting fires `online` alongside both. Without a floor that is three
 * passes — nine queries — for one user action.
 */
const DELTA_MIN_GAP_MS = 20_000;

/**
 * How far the delta window is rewound past the last successful sync.
 *
 * Guards against clock skew between this device and Firestore's servers — see
 * the long comment at the `lastCheck` computation in `refreshData`. Two minutes
 * is generous for the drift a consumer device actually shows while staying small
 * enough that the re-read is a handful of documents, not a page.
 */
const DELTA_OVERLAP_MS = 120_000;

/*
 * ── What to say when the server refuses a queued write ─────────────────────
 *
 * The old copy printed the raw Firestore message — "Server rejected: ... Reason:
 * Missing or insufficient permissions." — which tells a shopkeeper nothing about
 * what state their shop is now in. That matters most for a delete: the product is
 * still there, and the previous behaviour had already removed it from the screen,
 * so the toast was the only clue and it did not say so.
 *
 * These say what did *not* happen, in the shop's terms. English to match the
 * other hardcoded toasts in this file; the error code is appended by the caller
 * so a support conversation has something to grep for.
 */
function rejectionTitle(actionType: string): string {
  switch (actionType) {
    case 'delete-product': return 'Product not deleted';
    case 'add-product':
    case 'bulk-add-products': return 'Product not saved';
    case 'update-product':
    case 'adjust-stock':
    case 'bulk-update-products': return 'Changes not saved';
    case 'add-customer': return 'Customer not saved';
    case 'update-customer': return 'Customer not updated';
    case 'delete-customer': return 'Customer not deleted';
    case 'delete-receipt': return 'Sale not voided';
    case 'refund-receipt': return 'Refund not processed';
    case 'record-payment': return 'Payment not recorded';
    case 'mark-receipt-paid': return 'Invoice not marked paid';
    case 'add-expense': return 'Expense not saved';
    case 'update-settings': return 'Settings not saved';
    default: return 'Action not completed';
  }
}

function rejectionBody(actionType: string): string {
  switch (actionType) {
    case 'delete-product': return 'The server would not accept this deletion, so the product is still in your inventory.';
    case 'add-product':
    case 'bulk-add-products': return 'The server would not accept this product, so it has not been added.';
    case 'update-product':
    case 'adjust-stock':
    case 'bulk-update-products': return 'The server would not accept these changes, so the product is unchanged.';
    case 'add-customer': return 'The server would not accept this customer, so they have not been added.';
    case 'update-customer': return 'The server would not accept these changes, so the customer is unchanged.';
    case 'delete-customer': return 'The server would not accept this deletion, so the customer is still on file.';
    case 'delete-receipt': return 'The server would not accept this void, so the sale still stands.';
    case 'refund-receipt': return 'The server would not accept this refund, so the sale and stock were not changed.';
    case 'record-payment': return 'The server would not accept this payment, so the remaining balance is unchanged.';
    case 'mark-receipt-paid': return 'The server would not accept marking this invoice paid, so its status is unchanged.';
    case 'add-expense': return 'The server would not accept this expense, so it has not been saved.';
    case 'update-settings': return 'The server would not accept these settings changes.';
    default: return 'The server would not accept this action, so nothing was changed.';
  }
}

export function POSProvider({ children }: { children: ReactNode }) {
  const { toast } = useToast();
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const [refreshKey, setRefreshKey] = useState(0);
  const { activeBranchId, branches } = useBranch();

  // --- States ---
  const [impersonatedUserId, setImpersonatedUserId] = useState<string | null>(() => (typeof window !== 'undefined' ? sessionStorage.getItem('zeneva_impersonated_user_id') : null));
  const isImpersonating = !!impersonatedUserId;
  const effectiveUserId = impersonatedUserId || user?.uid;

  const [isMounted, setIsMounted] = useState(false);
  const [isConfettiActive, setIsConfettiActive] = useState(false);
  const hasShownSyncToast = useRef(false);
  const hydratedBusinessIdRef = useRef<string | null>(null);
  const [offlineProfileSettled, setOfflineProfileSettled] = useState(false);
  /**
   * True while a cache wipe is in flight.
   *
   * The wipe and the SQLite continuity effect can run in the same commit (a
   * business switch changes `businessId` before React has applied the state
   * resets), so the effect has to stand down or it re-persists the outgoing
   * tenant's rows after the delete.
   */
  const isResettingRef = useRef(false);
  /**
   * True once the local cache reads have settled, whatever they returned.
   *
   * hasHydratedRef flips synchronously at the top of the hydration effect, so it
   * says "hydration started", not "finished". Anything that has to distinguish a
   * genuinely empty cache from one that simply has not loaded yet - the receipt
   * backfill below - needs this instead.
   */
  const [isCacheHydrated, setIsCacheHydrated] = useState(false);
  /** refreshKey value the receipt backfill last ran for; -1 means never. */
  const lastReceiptBackfillKeyRef = useRef(-1);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isFullSyncingCustomers, setIsFullSyncingCustomers] = useState(false);
  const [isFullSyncingProducts, setIsFullSyncingProducts] = useState(false);
  const [isFullSyncingReceipts, setIsFullSyncingReceipts] = useState(false);
  const [hasFullSyncedProducts, setHasFullSyncedProducts] = useState(false);
  const [hasFullSyncedReceipts, setHasFullSyncedReceipts] = useState(false);
  const [hasFullSyncedCustomers, setHasFullSyncedCustomers] = useState(false);
  /**
   * Why the catalogue is empty, when it is empty for a reason other than the
   * shop having no products.
   *
   * There is no realtime products listener (see `productsQuery` below), so the
   * catalogue exists only if `fetchFullProducts` succeeded or the local mirror
   * held it. When neither is true the POS must say so and offer a retry — the
   * screen it used to show was "No products found", which reads as an empty shop
   * and sent owners looking for a category filter that was never set.
   */
  const [productSyncError, setProductSyncError] = useState<ProductSyncErrorKind | null>(null);
  /**
   * The server has been asked for this business's catalogue and answered "none".
   *
   * This is the only thing that can turn "there are no products" from a guess
   * into a fact, and without it every later doubt — going offline, a failed
   * retry — reopened the question and put "Couldn't load your products" in front
   * of a shop that genuinely has none. A brand-new shop is the common case in
   * this app, so that mattered more than the edge it was protecting.
   *
   * Session-scoped and never persisted, on purpose. A stamp for this would be one
   * more claim that outlives what it certifies (see `full_products_sync`), and
   * "we asked the server this session and it said zero" is a claim that cannot
   * rot. It is cleared when `businessId` changes so an impersonation peek or a
   * tenant switch cannot carry it across.
   */
  const [catalogConfirmedEmpty, setCatalogConfirmedEmpty] = useState(false);
  /**
   * True between a failed sync and its scheduled retry. It is state, not a ref,
   * because the POS holds its loading skeleton on it — a retry that is about to
   * happen is still "loading", and the whole point of this is that the grid must
   * not fall through to an empty state while the catalogue is still coming.
   */
  const [isProductRetryScheduled, setIsProductRetryScheduled] = useState(false);
  /** Counts consecutive failed full-product syncs; drives the bounded retry. */
  const productSyncAttemptsRef = useRef(0);
  const productRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Holds the latest `fetchFullProducts` so the retry can re-enter it. */
  const fetchFullProductsRef = useRef<((options?: { force?: boolean }) => Promise<void>) | null>(null);
  /** Set once per session when a forced re-sync has already been spent on a stamp/store disagreement. */
  const forcedProductResyncRef = useRef(false);
  /**
   * The synced catalogue as of the last render, for code that must read it
   * synchronously rather than through a state updater.
   *
   * `fetchFullProducts`'s deletion reconciliation needs the local id set at the
   * moment it computes the purge, and it cannot get that from inside a
   * `setSyncedProducts` updater: an updater runs during the render phase, not at
   * call time, so anything it collects is still empty on the next line. It also
   * cannot close over `syncedProducts` directly — that callback deliberately does
   * not list it as a dependency, so the value would be from whenever the callback
   * was last built.
   */
  const syncedProductsRef = useRef<Product[]>([]);
  /**
   * One server-side profile read per session is enough to diagnose a refusal, and
   * the retry ladder would otherwise pay for it on every attempt.
   */
  const refusalProbedRef = useRef(false);
  const [extraStats, setExtraStats] = useState({ totalProducts: 0, totalStockValue: 0, lowStockCount: 0 });

  const [queuedActions, setQueuedActions] = useState<QueuedAction[]>(() => secureStorage.getItem<QueuedAction[]>('pos_queued_actions') || []);
  const queuedActionsRef = useRef<QueuedAction[]>(queuedActions);
  /**
   * Queue-durability bookkeeping. See the two `pos_queued_actions` effects below.
   *
   * `queueMirrorReadRef` latches the one-shot fallback read; `queueMirrorChecked`
   * is what gates the persistence effect from touching the fallback key before
   * that read has happened; `queueFallbackActiveRef` remembers that a fallback
   * copy is currently on disk, so it is removed exactly once — when localStorage
   * starts accepting the queue again — rather than on every queue change.
   */
  const queueMirrorReadRef = useRef(false);
  const queueFallbackActiveRef = useRef(false);
  const [queueMirrorChecked, setQueueMirrorChecked] = useState(false);
  const [isQueueProcessing, setIsQueueProcessing] = useState(false);
  const isProcessingQueueRef = useRef(false);
  const queueRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueBackoffAttemptRef = useRef<number>(0);
  const queueStallPassesRef = useRef<number>(0);
  const queueActionFailuresRef = useRef<Map<string, number>>(new Map());
  const processQueueRef = useRef<((options?: { manual?: boolean }) => Promise<void>) | null>(null);
  const [queueSyncProgress, setQueueSyncProgress] = useState<QueueSyncProgress>({
    total: 0,
    synced: 0,
    lastError: null,
    nextRetryAt: null,
  });
  const lastPresenceTouchRef = useRef<number>(0);
  const [syncedProducts, setSyncedProducts] = useState<Product[]>(() => bootCache<Product[]>('pos_synced_products') || []);
  const [syncedCustomers, setSyncedCustomers] = useState<Customer[]>(() => bootCache<Customer[]>('pos_synced_customers') || []);
  const [syncedReceipts, setSyncedReceipts] = useState<Receipt[]>(() => bootCache<Receipt[]>('pos_synced_receipts') || []);
  const [syncedUsers, setSyncedUsers] = useState<UserProfile[]>(() => bootCache<UserProfile[]>('pos_synced_users') || []);
  const [syncedAuditLogs, setSyncedAuditLogs] = useState<AuditLog[]>(() => bootCache<AuditLog[]>('pos_synced_audit_logs') || []);
  const [offlineProfile, setOfflineProfile] = useState<UserProfile | null>(() => secureStorage.getItem<UserProfile>(USER_PROFILE_KEY));
  const [offlineBusiness, setOfflineBusiness] = useState<BusinessInstance | null>(() => bootCache<BusinessInstance>(BUSINESS_INSTANCE_KEY));
  const [offlineStats, setOfflineStats] = useState<BusinessStats | null>(() => bootCache<BusinessStats>('pos_offline_stats'));
  const [lastSyncedTimestamp, setLastSyncedTimestamp] = useState<number>(() => {
    const stored = secureStorage.getItem<number>('pos_last_synced_timestamp');
    // If no previous sync, default to 24 hours ago to catch recent changes on first load
    return stored || (Date.now() - 24 * 60 * 60 * 1000);
  });

  /**
   * Delta-sync bookkeeping, held in refs rather than read out of state.
   *
   * `refreshData` used to list `lastSyncedTimestamp` in its dependency array
   * while also calling `setLastSyncedTimestamp` on every successful pass. That
   * handed the callback a fresh identity after each sync — and the "Initial
   * Delta Sync" effect further down lists `refreshData` as a dependency, so it
   * tore down, re-armed its 2s timer and synced again. Forever, for as long as
   * the app stayed open.
   *
   * The old `isSyncing` guard could not stop it, because the silent path skips
   * `setIsSyncing` entirely (both calls are behind `if (!silent)`), so the flag
   * never became true on the path that was looping. `syncInFlightRef` is set on
   * both paths and is what actually prevents overlapping runs.
   *
   * This mattered financially: Firestore bills a minimum of one document read
   * per query even when the query matches nothing, so three delta queries every
   * ~2.5s charged reads all day on a session that was doing nothing at all.
   */
  const lastSyncedTimestampRef = useRef(lastSyncedTimestamp);
  const syncInFlightRef = useRef(false);

  /*
   * When a delta sync was last *attempted*, as opposed to last succeeded.
   *
   * `lastSyncedTimestampRef` above only advances on success — it is the delta
   * window boundary, and moving it after a failed pass would skip whatever
   * changed while the pass was failing. So it cannot double as the throttle for
   * the foreground poll: a failing sync would leave the ref stale and every
   * trigger would be let through, hammering a Firestore that is already
   * refusing. This one advances on every attempt.
   */
  const lastDeltaAttemptRef = useRef(0);

  /*
   * The live `refreshData` and `isRealOnline`, reachable from an effect that
   * must not list them as dependencies — see the loop described above. The
   * foreground poll re-arms a `setInterval`, so a changing dependency there
   * costs a torn-down interval per render rather than one extra query.
   */
  const refreshDataRef = useRef<((silent?: boolean) => Promise<void>) | null>(null);
  const isRealOnlineRef = useRef(true);

  // 🌐 INTELLIGENT CONNECTIVITY ENGINE
  // navigator.onLine can give false positives (e.g. connected to a WiFi hotspot with no cellular data)
  // We solve this by performing a direct lightweight WAN ping in the background to guarantee REAL internet!
  const [isRealOnline, setIsRealOnline] = useState<boolean>(() => {
    if (typeof navigator !== 'undefined') return navigator.onLine;
    return true;
  });

  const consecutiveFailuresRef = useRef<number>(0);
  /** When the probes last ran while the OS claimed there was no network. */
  const lastOfflineProbeRef = useRef<number>(0);

  /**
   * Resolves whether there is really a network.
   *
   * `options.force` is for an explicit user action ("Try again"): it bypasses both
   * the web-only OS veto and the slow-cadence throttle below, because somebody
   * pressing a retry button is asking for a probe *now* and would otherwise be
   * handed a cached "no" — which is the dead button this was meant to fix.
   */
  const verifyConnectivity = useCallback(async (options?: { force?: boolean }) => {
    if (typeof window === 'undefined') return;

    /*
     * 1. The OS connectivity flag is a hint here, not a verdict.
     *
     * This used to force `consecutiveFailuresRef` to the ceiling, declare the app
     * offline and return *before running any of the probes below*. In a browser
     * that is correct and saves three pointless requests. In the Tauri shells it
     * is the bug that emptied paying users' tills: WebView2 and Android WebView
     * derive this flag from OS connectivity state and report `false` on a machine
     * whose Firestore listeners are streaming happily — business doc loaded,
     * notifications arriving, top bar saying OFFLINE. And because the probes were
     * skipped there was nothing left that could ever flip it back, so it was a
     * permanent pin rather than a transient state: `fetchFullProducts` declines
     * to run (it requires `isRealOnline`), the SQLite mirror stays empty, and
     * every surface that lists products reports an empty shop.
     *
     * So a native shell distrusts the flag and lets the three-endpoint race below
     * decide. On the web it keeps its authority — the value is reliable there.
     */
    const osSaysOffline = !navigator.onLine;
    if (osSaysOffline && !isNativeApp() && !options?.force) {
      consecutiveFailuresRef.current = 2; // Force threshold ceiling
      setIsRealOnline(false);
      return false;
    }

    /*
     * Cost control for what the veto used to cover for free: probe on a slower
     * cadence while the OS claims there is no network, rather than not at all.
     */
    if (osSaysOffline && !options?.force) {
      if (Date.now() - lastOfflineProbeRef.current < OFFLINE_PROBE_INTERVAL_MS) return false;
      lastOfflineProbeRef.current = Date.now();
    }

    // Channel 1: Micro-fetch sensor (Routed through whitelisted CSP endpoint)
    const checkFetch = async (): Promise<boolean> => {
      try {
        const controller = new AbortController();
        // INCREASE TIMEOUT WINDOW TO 8.5 SECONDS TO ACCOMMODATE WEAK/SLUGGISH CELLULAR LINKS
        const id = setTimeout(() => controller.abort(), 8500);
        await fetch("https://fonts.googleapis.com/css2?family=Inter", {
          mode: "no-cors",
          cache: "no-store",
          signal: controller.signal,
        });

        clearTimeout(id);
        return true;
      } catch {
        return false;
      }
    };

    // Channel 2 & 3: Browser-native Image Beaconing (bypasses ALL CORS/CORB/CSP limitations)
    const checkImage = (url: string): Promise<boolean> => {
      return new Promise((resolve) => {
        const img = new Image();
        const timer = setTimeout(() => {
          img.onload = null;
          img.onerror = null;
          img.src = "";
          resolve(false);
        }, 8500); // Expanded timeout to 8.5s
        
        img.onload = () => {
          clearTimeout(timer);
          resolve(true);
        };
        img.onerror = () => {
          clearTimeout(timer);
          resolve(false);
        };
        // Force bypass local cache with timestamp query
        img.src = `${url}?cacheBust=${Date.now()}`;
      });
    };

    // Define multiple disparate endpoints to bypass any regional or provider blocks
    const tasks = [
      checkFetch(),
      checkImage("https://www.google.com/favicon.ico"),
      checkImage("https://www.cloudflare.com/favicon.ico")
    ];

    // Custom Race: Resolve to TRUE immediately on the FIRST successful probe.
    let finishedCount = 0;
    const hasConnection = await new Promise<boolean>((resolve) => {
      let resolved = false;
      tasks.forEach(task => {
        task.then(isSuccessful => {
          if (resolved) return;
          if (isSuccessful) {
            resolved = true;
            resolve(true);
          } else {
            finishedCount++;
            if (finishedCount === tasks.length) {
              resolved = true;
              resolve(false);
            }
          }
        });
      });
    });

    if (hasConnection) {
      /*
       * The OS said there was no network and the network disagreed. Worth exactly
       * one document: this is the condition that stopped the shells syncing, it
       * throws nothing so no crash log would ever carry it, and `reportAnomaly`
       * already throttles to one per code per device per day. `userId` and
       * `businessId` are deliberately omitted so this callback can keep empty
       * deps — re-creating it would tear down and re-arm the probe interval.
       */
      if (osSaysOffline) {
        reportAnomaly(
          'false_offline_signal',
          'navigator.onLine reported no network but a live WAN probe succeeded, so connectivity was resolved from the probes instead. The OS flag is unreliable in this shell; obeying it would have blocked the product sync and shown the shop an empty catalogue.',
          { details: { platform: isNativeApp() ? 'native' : 'web', userAgent: navigator.userAgent } }
        );
      }
      // SUCCESS: Instantly restore connection and reset fails!
      consecutiveFailuresRef.current = 0;
      setIsRealOnline(true);
    } else {
      // PROBE FAILURE: Log it, but BUFFER the decision!
      consecutiveFailuresRef.current += 1;

      /*
       * Two signals agreeing needs no buffering.
       *
       * The 2-strike buffer exists for the *opposite* case — the OS reports a
       * network but a probe failed — which is where flicker on weak or
       * high-latency links comes from. When the OS and all three probes agree
       * there is nothing there, waiting for a second run just delays the truth:
       * because the probes now run on the slow cadence while the OS says offline,
       * buffering here would have left up to a minute between a real disconnect
       * and the app noticing. This cannot re-create the old pin — a single
       * successful probe still flips straight back to online above.
       */
      if (osSaysOffline || consecutiveFailuresRef.current >= 2) {
        setIsRealOnline(false);
      }
    }
    
    return hasConnection;
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    
    const handleOnlineEvent = () => {
      // Wait 500ms to allow interface initialization, then execute WAN ping
      setTimeout(verifyConnectivity, 500);
    };
    const handleOfflineEvent = () => {
      /*
       * Same distrust as in `verifyConnectivity`: in a native shell this event is
       * raised from the same unreliable OS signal, so re-verify instead of taking
       * its word. Setting the flag directly here would re-pin the app offline the
       * moment the probes had cleared it, which is the loop that made the bug
       * survive every relaunch.
       */
      if (isNativeApp()) {
        verifyConnectivity();
        return;
      }
      setIsRealOnline(false);
    };

    window.addEventListener('online', handleOnlineEvent);
    window.addEventListener('offline', handleOfflineEvent);
    
    // Periodic background check every 16 seconds to balance cellular data usage and responsiveness
    const interval = setInterval(verifyConnectivity, 16000);
    
    // Perform verification on component load
    verifyConnectivity();

    return () => {
      window.removeEventListener('online', handleOnlineEvent);
      window.removeEventListener('offline', handleOfflineEvent);
      clearInterval(interval);
    };
  }, [verifyConnectivity]);

  // --- POS Local States ---
  const [cart, setCart] = useState<CartItem[]>(() => sanitizeCartItems(secureStorage.getItem<CartItem[]>(POS_CART_KEY)));
  const [pricingTier, setPricingTierState] = useState<PricingTier>(() => {
    const saved = secureStorage.getItem<PricingTier>(POS_PRICING_TIER_KEY);
    return saved === 'wholesale' ? 'wholesale' : 'retail';
  });
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(() => secureStorage.getItem<Customer>(POS_CUSTOMER_KEY));
  const [taxRate, setTaxRateState] = useState<number>(() => safeNonNegativeNumber(secureStorage.getItem<number>(POS_TAX_RATE_KEY), 0));
  const [discount, setDiscountState] = useState<number>(() => safeNonNegativeNumber(secureStorage.getItem<number>(POS_DISCOUNT_KEY), 0));
  const setTaxRate = useCallback((next: number) => setTaxRateState(safeNonNegativeNumber(next, 0)), []);
  const setDiscount = useCallback((next: number) => setDiscountState(safeNonNegativeNumber(next, 0)), []);
  const [paymentMethod, setPaymentMethod] = useState<string>(() => secureStorage.getItem<string>(POS_PAYMENT_METHOD_KEY) || 'Cash');
  const [splitPayments, setSplitPayments] = useState<{ method: string; amount: number }[]>([]);
  const [amountReceived, setAmountReceived] = useState<number>(0);
  const [isPartialPayment, setIsPartialPayment] = useState<boolean>(false);
  const [partialPaymentAmount, setPartialPaymentAmount] = useState<number>(0);
  const [includePreviousBalance, setIncludePreviousBalance] = useState<boolean>(true);
  const [autoPrint, setAutoPrint] = useState<boolean>(() => {
    const s = secureStorage.getItem<boolean>(POS_AUTO_PRINT_KEY);
    return s === null ? true : s;
  });
  const [heldSales, setHeldSales] = useState<HeldSale[]>(() => sanitizeHeldSales(secureStorage.getItem<HeldSale[]>(POS_HELD_SALES_KEY)));
  const [lastUserId, setLastUserId] = useState<string | null>(null);
  const [isSubscriptionActiveFromRust, setIsSubscriptionActiveFromRust] = useState(true);

  // --- Firebase Queries ---
  const userDocRef = useMemoFirebase(() => (user && effectiveUserId && (!isUserLoading || isImpersonating) ? doc(firestore, 'users', effectiveUserId) : null), [user, effectiveUserId, isUserLoading, isImpersonating, firestore, refreshKey]);
  const { data: currentUserProfile } = useDoc<UserProfile>(userDocRef);
  const isProfileReady = !!(user && currentUserProfile && (currentUserProfile.id === user.uid || currentUserProfile.id === impersonatedUserId));
  /*
   * The offline profile is only a valid fallback for the person who actually
   * signed in.
   *
   * `offlineProfile` is the cached profile of the *logged-in* account, so while
   * impersonating it names the admin's own business. Letting it supply the
   * businessId meant that reloading the page mid-impersonation resolved to the
   * admin's business for the first few hundred milliseconds — long enough for the
   * hydration effect to latch (`hasHydratedRef` never unsets on its own) and load
   * the admin's own products, which then stayed on screen after the impersonated
   * profile arrived. Holding at null instead makes hydration wait: the effect
   * returns early on a null businessId *before* setting that ref, so it re-runs
   * once the impersonated profile lands.
   */
  const businessId = isProfileReady
    ? currentUserProfile.businessId
    : (isImpersonating ? null : (offlineProfile?.businessId || null));

  const businessDocRef = useMemoFirebase(() => (user && businessId ? doc(firestore, 'businessInstances', businessId) : null), [user, businessId, firestore]);
  const { data: initialBusiness, isLoading: isLoadingBusiness, mutate: mutateBusiness } = useDoc<BusinessInstance>(businessDocRef);

  /*
   * "The business document does not exist" and "we have not looked at it yet"
   * both arrive from `useDoc` as `data === null` with `isLoading === false` —
   * the null-ref branch settles synchronously while the profile is still
   * resolving a businessId. Treating that as deletion made every login flash
   * the "Business Deleted" card until the real snapshot landed.
   *
   * Deletion is now asserted only after a direct read of the resolved
   * businessId says the document is gone. A failed read asserts nothing, and
   * the result is keyed by businessId so a switch cannot inherit it.
   */
  const [businessLookup, setBusinessLookup] = useState<{ businessId: string; exists: boolean } | null>(null);

  useEffect(() => {
    if (!businessId || !firestore || !isRealOnline || isLoadingBusiness || initialBusiness) return;
    let alive = true;
    getDoc(doc(firestore, 'businessInstances', businessId))
      .then((snap) => { if (alive) setBusinessLookup({ businessId, exists: snap.exists() }); })
      .catch(() => { if (alive) setBusinessLookup({ businessId, exists: true }); });
    return () => { alive = false; };
  }, [businessId, firestore, isRealOnline, isLoadingBusiness, initialBusiness]);

  // Sync to local storage for fast subsequent loads
  /**
   * On desktop, SQLite is the durable store - so the bulk collections do not go
   * to localStorage at all.
   *
   * Writing them there was what broke offline launch for larger businesses: the
   * encrypted product/customer/receipt blobs exhausted the ~5MB origin quota,
   * secureStorage swallows the resulting QuotaExceededError, and the small
   * profile write that carries businessId failed silently. Without businessId
   * nothing can address the SQLite cache, so a fully-populated database looked
   * empty until a reconnect refetched the profile.
   *
   * Mobile is also Tauri and hydrates from the same SQLite tables, but it keeps
   * writing localStorage too: that is the path the user confirmed still loads
   * offline, and its datasets are the ones that fit today.
   */
  const isDesktopApp = isNativeApp() && !isMobileApp();

  /**
   * Whether the local SQLite store has proven itself usable this session.
   *
   * `null` until hydration has actually tried it, and **`null` deliberately
   * behaves like `false`** at the write sites below: a store that has not yet
   * answered is not a store you may rely on, and the cost of being wrong is
   * asymmetric — a redundant IndexedDB write costs nothing, whereas skipping it
   * against a dead SQLite leaves the catalogue with nowhere to live at all.
   *
   * That is not hypothetical. The desktop shell had *three* stores and every one
   * of them was off: SQLite because the Rust crate was built with no database
   * driver (see `src-tauri/Cargo.toml`), localStorage because the write is gated
   * on `!isDesktopApp`, and IndexedDB because it was gated on `!isNativeApp()`.
   * So a desktop till relaunched offline had an empty catalogue, and the only
   * reason it ever worked was that the localStorage write used to be
   * unconditional. Gating the mirror on a *proven* store rather than on the
   * platform is what stops one silent failure emptying a till again.
   */
  const [sqliteOk, setSqliteOk] = useState<boolean | null>(() => offlineDbUsable());

  useEffect(() => {
    if (currentUserProfile) {
      secureStorage.setItem(USER_PROFILE_KEY, currentUserProfile);
      idb.set(USER_PROFILE_KEY, currentUserProfile).catch(() => {});
      if (isNativeApp()) syncProfileToOffline(currentUserProfile);
    }
  }, [currentUserProfile]);

  // Restores businessId & role offline. The main hydration effect below returns early
  // on a null businessId *before* setting hydratedBusinessIdRef, so it re-runs on its
  // own once this lands.
  useEffect(() => {
    if (!user?.uid || offlineProfile?.id === user.uid) {
      setOfflineProfileSettled(true);
      return;
    }
    let cancelled = false;
    setOfflineProfileSettled(false);
    (async () => {
      try {
        if (isNativeApp()) {
          const fromSqlite = await getCachedProfile(user.uid);
          if (!cancelled && fromSqlite) {
            setOfflineProfile(fromSqlite);
            if (!isImpersonationBoot()) {
              secureStorage.setItem(USER_PROFILE_KEY, fromSqlite);
            }
            return;
          }
        }
        const fromIdb = await idb.get<UserProfile>(USER_PROFILE_KEY).catch(() => null);
        if (!cancelled && fromIdb && (fromIdb.id === user.uid || (fromIdb as any).uid === user.uid)) {
          setOfflineProfile(fromIdb);
          if (!isImpersonationBoot()) {
            secureStorage.setItem(USER_PROFILE_KEY, fromIdb);
          }
        }
      } finally {
        if (!cancelled) setOfflineProfileSettled(true);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.uid, offlineProfile?.id]);

  useEffect(() => {
    queuedActionsRef.current = queuedActions;

    // On Desktop Tauri with a healthy SQLite database, `sync_queue` in zeneva.db
    // ALREADY persists every queued action atomically on enqueue/dequeue. Skipping
    // synchronous pure-JS `CryptoJS.AES.encrypt(JSON.stringify(364_actions))` on the
    // main thread eliminates the multi-second UI freeze while syncing large backlogs.
    if (isDesktopApp && sqliteOk === true) {
      if (queueMirrorChecked) {
        try {
          if (typeof window !== 'undefined' && localStorage.getItem('pos_queued_actions') !== null) {
            secureStorage.removeItem('pos_queued_actions');
          }
        } catch {}
        if (queueFallbackActiveRef.current) {
          queueFallbackActiveRef.current = false;
          idb.remove('pos_queued_actions').catch(() => {});
        }
      }
      return;
    }

    const persistToWebStorage = () => {
      const latest = queuedActionsRef.current;
      const stored = secureStorage.setItem('pos_queued_actions', latest);
      if (!queueMirrorChecked) return;
      if (!stored) {
        queueFallbackActiveRef.current = true;
        idb.set('pos_queued_actions', latest).catch(() => {});
      } else if (queueFallbackActiveRef.current) {
        queueFallbackActiveRef.current = false;
        idb.remove('pos_queued_actions').catch(() => {});
      }
    };

    // Small queues persist immediately; large backlogs debounce 300ms so rapid
    // progress ticks never block clicks/typing with repeated AES encryption.
    if (queuedActions.length <= 5) {
      persistToWebStorage();
      return;
    }

    const timer = setTimeout(persistToWebStorage, 300);
    const flushNow = () => persistToWebStorage();
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flushNow);
      window.addEventListener('beforeunload', flushNow);
    }
    return () => {
      clearTimeout(timer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', flushNow);
        window.removeEventListener('beforeunload', flushNow);
      }
    };
  }, [queuedActions, queueMirrorChecked, isDesktopApp, sqliteOk]);

  /**
   * Adopts pending writes that only ever reached the IndexedDB fallback.
   *
   * Runs once, as early as possible, and deliberately does not wait for
   * `businessId` — the effect above must not touch the fallback key until this has
   * read it. The key's mere existence means a localStorage write failed while
   * holding these actions, so everything in it is work that was never persisted
   * anywhere else; union by id and let the queue commit it.
   */
  useEffect(() => {
    if (queueMirrorReadRef.current) return;
    queueMirrorReadRef.current = true;

    let cancelled = false;
    idb.get<QueuedAction[]>('pos_queued_actions')
      .then(mirrored => {
        if (cancelled || !mirrored || mirrored.length === 0) return;

        /*
         * Set whether or not anything is adopted, so the stale key is cleaned up
         * the moment localStorage accepts the queue again. Without this, a
         * fallback whose contents are already in state would sit on disk
         * indefinitely.
         */
        queueFallbackActiveRef.current = true;

        const have = new Set(queuedActionsRef.current.map(a => a.id));
        const recovered = mirrored.filter(a => !have.has(a.id));
        if (recovered.length === 0) return;

        setQueuedActions(prev => {
          const seen = new Set(prev.map(a => a.id));
          return [...prev, ...recovered.filter(a => !seen.has(a.id))];
        });

        /*
         * No `userId`/`businessId` in the context: this runs before auth has
         * resolved, by design. The actions carry their own tenant, which is the
         * more accurate answer anyway.
         */
        reportAnomaly(
          'queue_recovered_from_fallback',
          `${recovered.length} pending write(s) were missing from the localStorage queue and recovered from the IndexedDB fallback — the localStorage write had failed, most likely on quota. Without the fallback these writes would have been lost silently.`,
          {
            details: {
              recovered: recovered.length,
              types: recovered.map(a => a.type),
              businessIds: Array.from(new Set(recovered.map(a => a.payload?.businessId).filter(Boolean))),
            },
          }
        );
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setQueueMirrorChecked(true); });

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    // Large collections belong strictly in IndexedDB (idb) or SQLite, never in localStorage
    if (!isNativeApp() || !sqliteOk) idb.set('pos_synced_products', syncedProducts);
  }, [syncedProducts, sqliteOk]);

  useEffect(() => {
    if (!isNativeApp() || !sqliteOk) idb.set('pos_synced_customers', syncedCustomers);
  }, [syncedCustomers, sqliteOk]);

  useEffect(() => {
    if (!isNativeApp() || !sqliteOk) idb.set('pos_synced_receipts', syncedReceipts);
  }, [syncedReceipts, sqliteOk]);

  useEffect(() => {
    if (!isNativeApp() || !sqliteOk) idb.set('pos_synced_users', syncedUsers);
  }, [syncedUsers, sqliteOk]);

  useEffect(() => {
    if (!isNativeApp() || !sqliteOk) idb.set('pos_synced_audit_logs', syncedAuditLogs);
  }, [syncedAuditLogs, sqliteOk]);

  useEffect(() => {
    if (initialBusiness) {
      secureStorage.setItem(BUSINESS_INSTANCE_KEY, initialBusiness);
      idb.set(BUSINESS_INSTANCE_KEY, initialBusiness).catch(() => {});
    }
  }, [initialBusiness]);

  const canFetchSubData = !!businessId && !!initialBusiness && initialBusiness.status !== 'deleted' && !!user && isProfileReady;

  // Optimized: Disabled real-time listener for large collection to cut Firestore read costs. 
  // System relies on fast local SQLite cache (syncedProducts) and periodic background/delta syncs.
  const productsQuery = useMemoFirebase(() => null, []);
  const { data: initialProducts, isLoading: isLoadingProducts, mutate: mutateProducts } = useCollection<Product>(productsQuery);

  const statsDocRef = useMemoFirebase(() => (canFetchSubData ? doc(firestore, 'businessInstances', businessId, 'stats', 'overall') : null), [canFetchSubData, businessId, firestore]);
  const { data: initialStats } = useDoc<BusinessStats>(statsDocRef);

  useEffect(() => {
    if (initialStats) secureStorage.setItem('pos_offline_stats', initialStats);
  }, [initialStats]);

  // Background Stats Reconciliation
  useEffect(() => {
    if (!canFetchSubData || !firestore || !businessId || !initialStats) return;
    
    const reconcileStats = async () => {
      try {
        if (!getAuth().currentUser) return;
        const customersCount = await getAggregateFromServer(query(collection(firestore, "customers"), where("businessId", "==", businessId)), { total: count() });
        if (!getAuth().currentUser) return;
        const productsCount = await getAggregateFromServer(query(collection(firestore, "products"), where("businessId", "==", businessId)), { total: count() });
        if (!getAuth().currentUser) return;

        const realTotalCustomers = customersCount.data().total;
        const realTotalProducts = productsCount.data().total;

        // Isolate receipt aggregate so a missing index or transient error never aborts
        // customer/product count reconciliation. Uses `createdAt >= epoch` so it hits the
        // already-deployed `(businessId ASC, createdAt ASC, total ASC)` composite index.
        let realTotalSales: number | null = null;
        let realTotalRevenue: number | null = null;
        try {
          const receiptsAgg = await getAggregateFromServer(
            query(
              collection(firestore, "receipts"),
              where("businessId", "==", businessId),
              where("createdAt", ">=", Timestamp.fromMillis(0)),
            ),
            { totalSales: count(), totalRevenue: sum('total') }
          );
          if (!getAuth().currentUser) return;
          realTotalSales = receiptsAgg.data().totalSales || 0;
          realTotalRevenue = receiptsAgg.data().totalRevenue || 0;
        } catch (receiptAggErr) {
          try {
            const countOnly = await getAggregateFromServer(
              query(collection(firestore, "receipts"), where("businessId", "==", businessId)),
              { totalSales: count() }
            );
            realTotalSales = countOnly.data().totalSales || 0;
          } catch {
            console.warn('[POS] Receipt stats reconciliation skipped:', receiptAggErr);
          }
        }

        const updates: Record<string, number> = {};
        if (realTotalCustomers !== initialStats.totalCustomers) updates.totalCustomers = realTotalCustomers;
        if (realTotalProducts !== initialStats.totalProducts) updates.totalProducts = realTotalProducts;
        if (realTotalSales !== null && realTotalSales !== (initialStats.totalSales || 0)) {
          updates.totalSales = realTotalSales;
        }
        if (realTotalRevenue !== null && Math.abs(realTotalRevenue - (initialStats.totalRevenue || 0)) > 0.01) {
          updates.totalRevenue = realTotalRevenue;
        }

        if (Object.keys(updates).length > 0) {
          await setDoc(statsDocRef!, updates, { merge: true });
        }
      } catch (e: any) {
        // Only log error if the user is actually still logged in (to suppress normal abort/logout permission errors)
        if (getAuth().currentUser) {
          if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota exceeded') || e?.message?.includes('429')) {
            console.warn('[POS] Stats reconciliation deferred: Daily Firestore quota reached.');
          } else {
            console.error("Failed to reconcile stats:", e);
          }
        }
      }
    };

    // Run reconciliation 5 seconds after load to avoid initial contention
    const timer = setTimeout(reconcileStats, 5000);
    return () => clearTimeout(timer);
  }, [canFetchSubData, businessId, !!initialStats]);

  // Optimized: Disabled real-time listener to avoid quadratic listener scaling cost.
  const receiptsQuery = useMemoFirebase(() => null, []);
  const { data: initialReceipts, isLoading: isLoadingReceipts, mutate: mutateReceipts } = useCollection<Receipt>(receiptsQuery);

  // Optimized: Disabled real-time listener for customers to minimize daily reads.
  const customersQuery = useMemoFirebase(() => null, []);
  const { data: initialCustomers, isLoading: isLoadingCustomers, mutate: mutateCustomers } = useCollection<Customer>(customersQuery);


  // Online orders are the last remaining real-time listener on this context —
  // its three siblings above are all disabled. Bounded to the newest
  // ONLINE_ORDERS_LISTENER_LIMIT instead of the whole subcollection: the layout's
  // alert effect only needs the latest pending order, the dashboard only counts
  // orders inside the selected date range, and the online-orders page runs its
  // own (also bounded) query for the full table. A status filter cannot be
  // added here — it would need a composite index and would miss orders whose
  // status the snapshot page is about to flip.
  const onlineOrdersQuery = useMemoFirebase(() => (canFetchSubData ? query(collection(firestore, 'businessInstances', businessId, 'onlineOrders'), orderBy('createdAt', 'desc'), limit(ONLINE_ORDERS_LISTENER_LIMIT)) : null), [canFetchSubData, businessId, firestore]);
  const { data: initialOnlineOrders } = useCollection<OnlineOrder>(onlineOrdersQuery);

  /**
   * True while the catalogue is still on its way and there is nothing to show.
   *
   * This is the single answer to "skeleton, or empty state?" — every surface that
   * lists products should hold its skeleton on this rather than inferring it from
   * `products.length === 0`, which cannot tell an empty shop from a catalogue
   * that has not arrived. It stays true across the local-mirror hydration, the
   * full sync, and the gap before a scheduled retry, and goes false only when
   * something terminal has happened: a completed sync, a recorded failure, or
   * going offline (where whatever is cached is all there will be).
   */
  const isProductCatalogPending = useMemo(() => {
    if (!businessId) return false;
    if (syncedProducts.length > 0) return false;
    if (initialProducts && initialProducts.length > 0) return false;
    /*
     * The server already answered "no products" for this business this session, so
     * there is nothing still coming. Sitting above the sync checks keeps the
     * empty-shop state steady through the next daily re-sync instead of flashing
     * a skeleton over a shop we know is empty.
     */
    if (catalogConfirmedEmpty) return false;
    /*
     * The local mirror has not been read yet, so nothing can be concluded about
     * the catalogue either way. This has to sit *above* the offline check: with
     * the two the other way round, every offline launch resolved to "terminal"
     * before hydration had returned a single row, so `allProducts` handed out
     * `[]` instead of `null` and the whole hydration window became an empty-shop
     * claim. Offline with an unread mirror is "still coming", not "there are
     * none".
     */
    if (!isCacheHydrated) return true;
    // Offline with a hydrated mirror: whatever is cached is all there will be.
    if (!isRealOnline) return false;
    if (isFullSyncingProducts || isProductRetryScheduled) return true;
    if (productSyncError) return false; // terminal — the page shows the reason and a retry
    return !hasFullSyncedProducts;
  }, [
    businessId, isRealOnline, syncedProducts, initialProducts, isCacheHydrated, catalogConfirmedEmpty,
    isFullSyncingProducts, isProductRetryScheduled, productSyncError, hasFullSyncedProducts,
  ]);

  /**
   * True when there is nothing to show and we cannot honestly say the shop has
   * nothing.
   *
   * `products.length === 0` carries two completely different meanings, and
   * conflating them is what put "Empty Inventory" in front of a shop with a full
   * catalogue. `isProductCatalogPending` answers "still coming?"; this answers
   * the other half — hydration has finished, nothing came back, and there is a
   * reason to doubt that this is the truth.
   *
   * Being offline is such a reason. An offline device cannot tell a shop with no
   * products from a catalogue that never reached this machine, and the two ways
   * of being wrong do not cost the same: telling a stocked shop it is empty sends
   * the owner to Add Product while their till cannot sell, whereas telling a
   * genuinely empty shop we could not load it costs one puzzled look at a Retry
   * button. So where it cannot be known, do not assert empty.
   *
   * `hasFullSyncedProducts` deliberately does not appear here as an "it really is
   * empty" witness: the effect that sets it from the `full_products_sync` stamp
   * is itself gated on `isRealOnline`, so it is always false offline — and per
   * CLAUDE.md that stamp can outlive the rows it certifies anyway.
   *
   * `catalogConfirmedEmpty` *is* such a witness, and it is the only one. It means
   * the server was asked for this business's products in this session and
   * answered with none, which settles the question for good: no later doubt can
   * unsettle a fact. Without it, a shop that genuinely has no products was told
   * "Couldn't load your products" the moment it went offline or a retry failed —
   * and a shop with no products yet is the commonest shop in this app.
   */
  const isCatalogUnverified = useMemo(() => {
    if (!businessId || !isCacheHydrated) return false;
    if (syncedProducts.length > 0) return false;
    if (initialProducts && initialProducts.length > 0) return false;
    if (catalogConfirmedEmpty) return false;
    if (productSyncError) return true;
    return !isRealOnline;
  }, [businessId, isCacheHydrated, syncedProducts, initialProducts, catalogConfirmedEmpty, productSyncError, isRealOnline]);

  /*
   * A confirmed-empty catalogue is a statement about one business, so it cannot
   * survive a switch to another. `businessId` moves on impersonation, on stopping
   * it, and on a profile that resolves late — all three would otherwise let one
   * shop's emptiness vouch for another's.
   *
   * `hasFullSyncedProducts` is the same kind of statement: "the catalogue is in
   * hand". Left standing across a switch, the admin's own completed sync would
   * certify a tenant's emptied cache, and `isProductCatalogPending` would resolve
   * to false over zero rows — a silent empty inventory instead of a skeleton.
   *
   * The forced-resync guards belong here too. They are "already repaired this
   * session" markers for a *different* business, so a switch must re-arm them:
   * one repair in the owner's catalogue used to be enough to suppress the repair
   * an impersonated tenant needed, leaving the admin on an empty screen.
   */
  useEffect(() => {
    setCatalogConfirmedEmpty(false);
    setHasFullSyncedProducts(false);
    expectedProductCountRef.current = 0;
    setExpectedProductCount(0);
    refusalProbedRef.current = false;
    forcedProductResyncRef.current = false;
    forcedCustomerResyncRef.current = false;
  }, [businessId]);

  const allProducts = useMemo(() => {
    if (initialProducts === null && syncedProducts.length === 0 && isProductCatalogPending) return null;
    /*
     * Merged through a Map keyed by id, because the previous version snapshotted
     * `existingIds` from `initialProducts` *before* the loop and never updated it
     * inside. `initialProducts` is always empty — that listener is disabled — so
     * the set was empty, every `syncedProducts` row took the "not seen yet"
     * branch, and a cache holding the same id twice rendered two table rows.
     */
    const byId = new Map<string, Product>();
    (initialProducts || []).forEach(p => byId.set(p.id, p));
    syncedProducts.forEach(p => byId.set(p.id, { ...(byId.get(p.id) || {}), ...p }));
    const merged = applyQueuedProductActions(Array.from(byId.values()), queuedActions);
    /*
     * Newest first — through `safeToDate`, which is the only thing here that
     * reads all four shapes `createdAt` arrives in.
     *
     * The old expression was `createdAt?.toMillis?.() || createdAt?.seconds || 0`.
     * A product this device just created carries `createdAt: Date.now()` — a plain
     * number, since the `serverTimestamp()` only exists on the server copy — and a
     * number has neither `toMillis` nor `seconds`, so it scored 0 and sorted as the
     * oldest thing in the shop. Adding a product sent it to the bottom of a
     * "newest first" list, which is what "I added it and can't see it" looks like
     * on a shop with a few hundred products.
     */
    return merged.sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime());
  }, [initialProducts, syncedProducts, queuedActions, isRealOnline, businessId, isProductCatalogPending]);

  /*
   * A branch id belongs to the business that issued it, but
   * `zeneva_active_branch` is one global key: it survives impersonation and
   * business switches. The admin's own branch id then narrowed a tenant's
   * catalogue to the few rows that happened to match — or to nothing at all.
   * Narrow only when the selected id is one this business's branch list actually
   * contains, so an unverified selection cannot masquerade as an empty store.
   */
  const branchScopesBusiness = useMemo(() => {
    if (!activeBranchId || activeBranchId === 'all') return false;
    return branches.some(b => b.id === activeBranchId && b.businessId === businessId);
  }, [activeBranchId, branches, businessId]);

  const products = useMemo(() => {
    if (!allProducts) return null;
    if (!branchScopesBusiness) return allProducts;
    return allProducts.filter(p => {
      if (activeBranchId === businessId) {
        return !p.branchId || p.branchId === businessId || p.branchId === 'all';
      }
      return p.branchId === activeBranchId;
    });
  }, [allProducts, activeBranchId, businessId, branchScopesBusiness]);

  const profile = useMemo(() => {
    if (currentUserProfile) return currentUserProfile;
    if (offlineProfile && user && (offlineProfile.id === user.uid || (offlineProfile as any).uid === user.uid)) {
      return offlineProfile;
    }
    if (user && syncedUsers.length > 0) {
      const fromTeam = syncedUsers.find(u => u.id === user.uid);
      if (fromTeam) return fromTeam;
    }
    return null;
  }, [currentUserProfile, offlineProfile, syncedUsers, user?.uid]);

  const business = useMemo(() => {
    // Deleted only when a direct read of this exact businessId found no document.
    const confirmedMissing = !!businessId && businessLookup?.businessId === businessId && businessLookup.exists === false;
    if (!isLoadingBusiness && initialBusiness === null && isRealOnline && confirmedMissing) {
      return { ...(offlineBusiness || {}), status: 'deleted' } as BusinessInstance;
    }

    const base = initialBusiness || offlineBusiness;
    if (!base) return null;
    const settingsUpdates = queuedActions.filter(
      a => a.type === 'update-settings' && actionBelongsToBusiness(a, businessId)
    );
    if (settingsUpdates.length === 0) return base;
    let result = { ...base };
    settingsUpdates.forEach(action => {
      Object.keys(action.payload).forEach(key => {
        if (key.includes('.')) {
          const parts = key.split('.'); let curr: any = result;
          for (let i = 0; i < parts.length - 1; i++) { curr[parts[i]] = { ...curr[parts[i]] }; curr = curr[parts[i]]; }
          curr[parts[parts.length - 1]] = action.payload[key];
        } else (result as any)[key] = action.payload[key];
      });
    });
    return result;
  }, [initialBusiness, offlineBusiness, queuedActions, businessId, isLoadingBusiness, isRealOnline, businessLookup]);

  const allReceipts = useMemo(() => {
    const queuedSales = queuedActions.filter(
      a => a.type === 'complete-sale' && actionBelongsToBusiness(a, businessId)
    );
    if (initialReceipts === null && syncedReceipts.length === 0 && queuedSales.length === 0 && !hasFullSyncedReceipts && isRealOnline && !!businessId) return null;
    
    let merged = [...(initialReceipts || [])];
    const existingIds = new Set(merged.map(r => r.id));
    syncedReceipts.forEach(r => { 
      if (!existingIds.has(r.id)) {
        merged.push(r); 
        existingIds.add(r.id);
      }
    });
    queuedSales.forEach(action => {
      const receipt = action.payload.receiptData;
      if (receipt && !existingIds.has(receipt.id)) {
        merged.push({ 
          ...receipt, 
          isOptimistic: true, 
          createdAt: receipt.createdAt || new Date(action.timestamp) 
        });
        existingIds.add(receipt.id);
      }
    });
    
    // Filter out voided receipts currently in the sync queue
    const voidedIds = new Set(
      queuedActions
        .filter(a => a.type === 'delete-receipt' && actionBelongsToBusiness(a, businessId))
        .map(a => a.payload.receiptId)
    );
    if (voidedIds.size > 0) {
      merged = merged.filter(r => !voidedIds.has(r.id));
    }

    // Overlay pending refunds, partial payments & invoice paid transitions for instant UI accuracy
    const receiptMutations = queuedActions.filter(
      a => (a.type === 'refund-receipt' || a.type === 'record-payment' || a.type === 'mark-receipt-paid') && actionBelongsToBusiness(a, businessId)
    );
    if (receiptMutations.length > 0) {
      merged = merged.map(r => {
        let next = r;
        for (const act of receiptMutations) {
          if (act.payload?.receiptId !== next.id) continue;
          if (act.type === 'mark-receipt-paid') {
            next = { ...next, status: 'paid', amountPaid: Number(next.total) || 0, balanceDue: 0 };
          } else if (act.type === 'record-payment' && act.payload?.paymentRecord) {
            const existing = Array.isArray(next.payments) ? next.payments : [];
            if (!existing.some((entry: any) => entry?.id === act.payload.paymentRecord.id)) {
              const plan = buildPaymentPlan({
                receipt: next,
                amount: Number(act.payload.paymentRecord.amount) || 0,
                method: act.payload.paymentRecord.method || 'Cash',
                note: act.payload.paymentRecord.note,
                paymentId: act.payload.paymentRecord.id,
                actor: {
                  id: act.payload.paymentRecord.recordedBy,
                  name: act.payload.paymentRecord.recordedByName,
                },
                via: act.payload.paymentRecord.via,
                now: safeToDate(act.payload.paymentRecord.createdAt),
              });
              if (plan.ok) {
                next = plan.updatedReceipt;
              }
            }
          } else if (act.type === 'refund-receipt' && act.payload?.refundRecord) {
            const existing = Array.isArray(next.refunds) ? next.refunds : [];
            if (!existing.some((entry: any) => entry?.id === act.payload.refundRecord.id)) {
              const updatedRefunds = [...existing, act.payload.refundRecord];
              const nextRefunded = Math.min(
                Number(next.total) || 0,
                Math.round((receiptRefundedAmount(next) + (Number(act.payload.refundRecord.amount) || 0)) * 100) / 100,
              );
              const candidate: Receipt = {
                ...next,
                refundedAmount: nextRefunded,
                refunds: updatedRefunds,
                lastRefundedAt: act.payload.refundRecord.createdAt,
              };
              const nextBalanceDue = receiptBalanceDue(candidate);
              const nextAmountPaid = receiptAmountPaid(candidate);
              const nextStatus = receiptPaymentStatus({ ...candidate, balanceDue: nextBalanceDue, amountPaid: nextAmountPaid });
              next = {
                ...candidate,
                status: nextStatus,
                amountPaid: nextAmountPaid,
                balanceDue: nextBalanceDue,
              };
            }
          }
        }
        return next;
      });
    }
    
    // Client-side sort by createdAt desc
    return merged.sort((a, b) => {
      const getMillis = (dateVal: any) => {
        const date = safeToDate(dateVal);
        return date.getTime();
      };
      return getMillis(b.createdAt) - getMillis(a.createdAt);
    });
  }, [initialReceipts, syncedReceipts, queuedActions, isRealOnline, businessId, hasFullSyncedReceipts]);

  const receipts = useMemo(() => {
    if (!allReceipts) return null;
    if (!branchScopesBusiness) return allReceipts;
    return allReceipts.filter(r => {
      if (activeBranchId === businessId) {
        return !r.branchId || r.branchId === businessId || r.branchId === 'all';
      }
      return r.branchId === activeBranchId;
    });
  }, [allReceipts, activeBranchId, businessId, branchScopesBusiness]);

  const allCustomers = useMemo(() => {
    let merged = [...(initialCustomers || [])];
    const existingIds = new Set(merged.map(c => c.id));
    syncedCustomers.forEach(c => { 
      if (!existingIds.has(c.id)) {
        merged.push(c); 
      } else { 
        // Only overwrite if the local data is actually newer (using updatedAt)
        const idx = merged.findIndex(m => m.id === c.id); 
        if (idx !== -1) {
          const serverDate = safeToDate(merged[idx].updatedAt).getTime();
          const localDate = safeToDate(c.updatedAt).getTime();
          if (localDate > serverDate) {
            merged[idx] = { ...merged[idx], ...c };
          }
        }
      } 
    });
    const deletedIds = new Set(queuedActions.filter(a => a.type === 'delete-customer').map(a => a.payload.id));
    merged = merged.filter(c => !deletedIds.has(c.id));
    queuedActions.forEach(action => {
      if (action.type === 'update-customer') { 
        const idx = merged.findIndex(c => c.id === action.payload.id); 
        if (idx !== -1) merged[idx] = { ...merged[idx], ...action.payload.values }; 
      }
      else if (action.type === 'add-customer') { 
        if (!merged.find(c => c.id === action.payload.id)) merged.push({ ...action.payload, isOptimistic: true }); 
      }
      else if (action.type === 'complete-sale') {
        const { selectedCustomer, secureTotal } = action.payload;
        if (selectedCustomer?.id) {
          const idx = merged.findIndex(c => c.id === selectedCustomer.id);
          if (idx !== -1) {
            const current = merged[idx];
            merged[idx] = {
              ...current,
              totalSpent: (Number(current.totalSpent) || 0) + secureTotal,
              loyaltyPoints: (current.loyaltyPoints || 0) + (action.payload.pointsEarned || 0),
              lastPurchaseDate: action.timestamp
            };
          }
        }
      }
    });
    return merged.sort((a, b) => (Number(b.totalSpent) || 0) - (Number(a.totalSpent) || 0));
  }, [initialCustomers, syncedCustomers, queuedActions]);

  const customers = useMemo(() => {
    if (!allCustomers) return null;
    if (!branchScopesBusiness) return allCustomers;
    return allCustomers.filter(c => {
      if (activeBranchId === businessId) {
        return !c.branchId || c.branchId === businessId || c.branchId === 'all';
      }
      return c.branchId === activeBranchId;
    });
  }, [allCustomers, activeBranchId, businessId, branchScopesBusiness]);

  const onlineOrders = useMemo(() => {
    if (!initialOnlineOrders) return [];
    if (!branchScopesBusiness) return initialOnlineOrders;
    return initialOnlineOrders.filter(o => {
      if (activeBranchId === businessId) {
        return !o.branchId || o.branchId === businessId || o.branchId === 'all';
      }
      return o.branchId === activeBranchId;
    });
  }, [initialOnlineOrders, activeBranchId, businessId, branchScopesBusiness]);

  const users = useMemo(() => {
    if (syncedUsers.length > 0) return syncedUsers;
    return [];
  }, [syncedUsers]);

  const auditLogs = useMemo(() => {
    if (syncedAuditLogs.length > 0) return syncedAuditLogs;
    return [];
  }, [syncedAuditLogs]);

  const stats = useMemo(() => {
    const baseStats = initialStats || offlineStats;
    if (!baseStats) return null;

    const queuedSales = queuedActions.filter(
      a => a.type === 'complete-sale' && a.status === 'pending' && actionBelongsToBusiness(a, businessId)
    );
    if (queuedSales.length === 0) return baseStats;

    // Optimistically apply pending offline sales to display metrics
    let pendingRevenue = 0;
    let pendingUnits = 0;
    
    queuedSales.forEach(sale => {
      const data = sale.payload.receiptData || sale.payload;
      pendingRevenue += Number(data.total) || 0;
      const items = data.items || [];
      items.forEach((i: any) => pendingUnits += (Number(i.quantity) || 0));
    });

    return {
      ...baseStats,
      totalRevenue: (baseStats.totalRevenue || 0) + pendingRevenue,
      totalSales: (baseStats.totalSales || 0) + queuedSales.length,
      totalUnitsSold: (baseStats.totalUnitsSold || 0) + pendingUnits,
    };
  }, [initialStats, offlineStats, queuedActions, businessId]);

  // --- Functions ---
  const refreshData = useCallback(async (silent = false) => {
    const isOnline = isRealOnline;
    if (!user || !businessId || !firestore || !isOnline) return;
    // Guards on the ref, not on `isSyncing`: the silent path never sets that
    // state, so it was unprotected against overlapping runs.
    if (syncInFlightRef.current) return;

    syncInFlightRef.current = true;
    lastDeltaAttemptRef.current = Date.now();
    if (!silent) setIsSyncing(true);
    try {
      // Delta Sync: Only fetch documents updated since our last check
      // This turns 10,000 reads into 1-10 reads.
      /*
       * Rewound by a small overlap, deliberately.
       *
       * `updatedAt` is a `serverTimestamp()`, resolved by Firestore when the
       * write lands; `lastSyncedTimestampRef` is stamped from `Date.now()` on
       * this device. The two clocks are not the same clock. If the device runs
       * even slightly ahead of the server, a write that happened moments before
       * this pass gets a server timestamp *below* our boundary and is skipped —
       * and because the boundary then advances past it, it is skipped by every
       * later pass too. The record is invisible until the 24-hour full sync.
       *
       * That is the failure the duplicate-customer reports describe, and an
       * overlap is the cheap fix: re-reading a handful of documents that were
       * already merged costs a few reads, while missing one costs the shop a
       * duplicated customer. Merging is idempotent — every branch below matches
       * on id and replaces in place — so a re-read is harmless by construction.
       */
      const lastCheck = new Date(Math.max(0, lastSyncedTimestampRef.current - DELTA_OVERLAP_MS));
      
      // Paginate delta reads so high-volume stores (100+ sales or 500+ product/customer edits
      // between syncs) never silently drop records when advancing `lastSyncedTimestamp`.
      const fetchAllDelta = async <T,>(baseQuery: any, pageSize: number): Promise<T[]> => {
        const collected: T[] = [];
        let cursor: any = null;
        while (true) {
          const pagedQ = cursor
            ? query(baseQuery, startAfter(cursor), limit(pageSize))
            : query(baseQuery, limit(pageSize));
          const snap = await getDocs(pagedQ);
          if (snap.empty) break;
          snap.docs.forEach((d: any) => collected.push({ ...d.data(), id: d.id } as T));
          if (snap.docs.length < pageSize) break;
          cursor = snap.docs[snap.docs.length - 1];
        }
        return collected;
      };

      const pBase = query(collection(firestore, "products"), where("businessId", "==", businessId), where("updatedAt", ">", lastCheck), orderBy("updatedAt", "asc"));
      const cBase = query(collection(firestore, "customers"), where("businessId", "==", businessId), where("updatedAt", ">", lastCheck), orderBy("updatedAt", "asc"));
      const rBase = query(collection(firestore, "receipts"), where("businessId", "==", businessId), where("createdAt", ">", lastCheck), orderBy("createdAt", "asc"));
      
      /*
       * `allSettled`, not `all`.
       *
       * These three are independent questions, and under `Promise.all` one
       * rejection threw away the two answers that had come back fine. A cashier
       * without `view_customers` is refused on the customer query as a matter of
       * design — so on that device the products and receipts deltas never applied
       * either, and nothing another till did ever arrived. Each collection now
       * stands or falls alone.
       */
      const [pRes, cRes, rRes] = await Promise.allSettled([
        fetchAllDelta<Product>(pBase, 500),
        fetchAllDelta<Customer>(cBase, 500),
        fetchAllDelta<Receipt>(rBase, 500),
      ]);

      const failures: Array<{ name: string; reason: any }> = [];
      if (pRes.status === 'rejected') failures.push({ name: 'products', reason: pRes.reason });
      if (cRes.status === 'rejected') failures.push({ name: 'customers', reason: cRes.reason });
      if (rRes.status === 'rejected') failures.push({ name: 'receipts', reason: rRes.reason });

      /*
       * A refusal is not a fault, and must not hold the delta window hostage.
       *
       * The rules legitimately refuse `customers` to a role without
       * `view_customers`, and that is a *stable* condition — re-reading the same
       * span tomorrow will be refused too. If a refusal blocked the window from
       * advancing, that device would re-query an ever-widening span forever and
       * bill the shop for it. So refusals are tolerated (the window moves, that
       * collection simply stays as it is) while a real failure holds the window
       * where it is so the next pass retries the same span.
       */
      const hardFailures = failures.filter(f => !isServerRefusal(f.reason));

      const newProducts = pRes.status === 'fulfilled' ? pRes.value : [];
      const newCustomers = cRes.status === 'fulfilled' ? cRes.value : [];
      const newReceipts = rRes.status === 'fulfilled' ? rRes.value : [];

      // Anti-Ghosting Guard: Prevent network delta-sync from re-injecting items currently pending deletion
      const deletedProductIds = new Set(queuedActionsRef.current.filter(a => a.type === 'delete-product').flatMap(a => a.payload.productIds));
      const deletedCustomerIds = new Set(queuedActionsRef.current.filter(a => a.type === 'delete-customer').map(a => a.payload.id));
      const voidedReceiptIds = new Set(queuedActionsRef.current.filter(a => a.type === 'delete-receipt').map(a => a.payload.receiptId));

      const filteredProducts = newProducts.filter(p => !deletedProductIds.has(p.id));
      const filteredCustomers = newCustomers.filter(c => !deletedCustomerIds.has(c.id));
      const filteredReceipts = newReceipts.filter(r => !voidedReceiptIds.has(r.id));

      if (filteredProducts.length > 0) {
        setSyncedProducts(prev => {
          const merged = [...prev];
          filteredProducts.forEach(np => {
            const idx = merged.findIndex(p => p.id === np.id);
            if (idx !== -1) merged[idx] = np;
            else merged.push(np);
          });
          return merged;
        });
      }

      if (filteredCustomers.length > 0) {
        setSyncedCustomers(prev => {
          const merged = [...prev];
          filteredCustomers.forEach(nc => {
            const idx = merged.findIndex(c => c.id === nc.id);
            if (idx !== -1) merged[idx] = nc;
            else merged.push(nc);
          });
          return merged;
        });
      }
      if (filteredReceipts.length > 0) {
        setSyncedReceipts(prev => {
          const merged = [...prev];
          filteredReceipts.forEach(nr => {
            const idx = merged.findIndex(r => r.id === nr.id);
            if (idx !== -1) merged[idx] = nr;
            else merged.push(nr);
          });
          return merged;
        });
      }
      if (hardFailures.length === 0) {
        const now = Date.now();
        // Ref first so the next call reads the new window even within this tick;
        // the state copy is kept for anything rendering the last-sync time.
        lastSyncedTimestampRef.current = now;
        setLastSyncedTimestamp(now);
        secureStorage.setItem('pos_last_synced_timestamp', now);
      } else {
        /*
         * The delta poll is the *only* thing that carries another user's write to
         * this device — all three realtime listeners on this context are disabled
         * — and every automatic caller passes `silent: true`, which used to route
         * a failure into total silence: no log, no toast, nothing logged for the
         * owner. A shop whose delta had been failing for weeks simply never saw
         * each other's products, stock or customers, and there was no way to find
         * that out. Report it once per collection per day and leave the window
         * where it is so the next pass retries the same span.
         */
        hardFailures.forEach(({ name, reason }) => {
          reportAnomaly(
            `delta_sync_failed_${name}`,
            `The ${name} delta sync failed with code "${reason?.code || 'unknown'}": ${reason?.message || 'no message'}. Until it succeeds, this device will not see ${name} changes made by other users.`,
            { userId: user?.uid, businessId, details: { collection: name, errorCode: reason?.code || 'unknown' } }
          );
        });
        if (!silent) console.error('Delta Sync partially failed:', hardFailures.map(f => f.name).join(', '));
      }
      if ((newProducts.length > 0 || newCustomers.length > 0 || newReceipts.length > 0) && !hasShownSyncToast.current && !silent) {
        toast({ title: "Operational Sync Complete", description: `Successfully synchronized inventory, customer, and recent sales data.` });
        hasShownSyncToast.current = true;
      }
    } catch (error: any) {
      if (isServerRefusal(error)) return;
      if (!silent) console.error("Delta Sync Failed:", error);
    } finally {
      syncInFlightRef.current = false;
      if (!silent) setIsSyncing(false);
    }
  }, [businessId, firestore, toast, isRealOnline, user]);

  const fetchInitialReceipts = useCallback(async () => {
    if (!user || !businessId || !firestore || !isRealOnline) return;
    try {
      const q = query(collection(firestore, "receipts"), where("businessId", "==", businessId), orderBy("createdAt", "desc"), limit(200));
      const snap = await getDocs(q);
      const fetchedRecs = snap.docs.map(d => ({ ...d.data(), id: d.id } as Receipt));
      
      // 1. Anti-Ghosting Guard: Prevent re-injecting receipts that this CLIENT has queued for deletion
      const voidedReceiptIds = new Set(queuedActionsRef.current.filter(a => a.type === 'delete-receipt').map(a => a.payload.receiptId));
      const filteredRecs = fetchedRecs.filter(r => !voidedReceiptIds.has(r.id));
      
      // 2. Server Deletion Reconciliation: Detect and purge items deleted from Firestore by OTHER clients
      const serverIds = new Set(fetchedRecs.map(r => r.id));
      const purgedLocalIds: string[] = [];

      setSyncedReceipts(prev => {
        if (fetchedRecs.length === 0) return prev;
        
        // Extract the timestamp of the oldest server document in our top 200 retrieval window
        const oldestFetchedDate = safeToDate(fetchedRecs[fetchedRecs.length - 1].createdAt).getTime();
        
        const prunedPrev = prev.filter(localR => {
          // If it exists in the fetched payload, keep it (it will be updated below)
          if (serverIds.has(localR.id)) return true;
          
          // If the local client is actively pending a write/complete-sale for this receipt, DO NOT delete it
          const pendingSale = queuedActionsRef.current.some(a => a.type === 'complete-sale' && (a.payload.receiptData?.id === localR.id || a.payload.id === localR.id));
          if (pendingSale) return true;
          
          const localTime = safeToDate(localR.createdAt).getTime();
          
          // If the receipt timestamp is newer than the oldest retrieved document BUT the document is MISSING
          // from the server payload, it must have been deleted from Firestore by another client!
          if (localTime >= oldestFetchedDate) {
            purgedLocalIds.push(localR.id);
            return false; // Prune it from the array!
          }
          
          // Keep older historical records that are beyond the 200-item retrieval window limit
          return true;
        });

        const merged = [...prunedPrev];
        filteredRecs.forEach(nr => {
          const idx = merged.findIndex(r => r.id === nr.id);
          if (idx !== -1) {
            merged[idx] = nr;
          } else {
            merged.push(nr);
          }
        });
        
        return merged
          .sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime());
      });
      
      // 3. Sync changes and propagate deletions down to offline SQLite storage if in Tauri desktop environment
      if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
        await syncReceiptsToOffline(businessId, fetchedRecs);
        
        for (const idToPurge of purgedLocalIds) {
          await deleteReceiptFromOffline(idToPurge);
        }
      }
    } catch (error: any) {
      if (isServerRefusal(error)) return;
      console.error("Failed to fetch initial receipts:", error);
    }
  }, [businessId, firestore, user, isRealOnline]);

  /**
   * Backfill historical receipts, but only when the local cache is genuinely empty.
   *
   * The comment always said "once on startup if the local array is empty" - the
   * emptiness check was just never there, so every launch spent 200 reads
   * re-fetching receipts SQLite already held. refreshData's delta sync picks up
   * anything new and the daily full sync keeps history complete, so this is only
   * needed for a first login or a cleared cache. An explicit refresh
   * (refreshKey > 0) still forces it.
   */
  useEffect(() => {
    if (!user || !businessId || !firestore || !isRealOnline) return;
    if (!isCacheHydrated) return;
    // At most one backfill per refreshKey: the fetch itself changes
    // syncedReceipts.length, which re-runs this effect.
    if (lastReceiptBackfillKeyRef.current === refreshKey) return;
    if (syncedReceipts.length > 0 && refreshKey === 0) return;
    lastReceiptBackfillKeyRef.current = refreshKey;
    fetchInitialReceipts();
  }, [businessId, firestore, fetchInitialReceipts, refreshKey, user, isRealOnline, isCacheHydrated, syncedReceipts.length]);

  const fetchInitialUsers = useCallback(async () => {
    const isOnline = isRealOnline;
    if (!user || !businessId || !firestore || !isOnline) return;
    try {
      const snap = await getDocs(query(collection(firestore, "users"), where("businessId", "==", businessId)));
      const fetched = snap.docs.map(d => ({ ...d.data(), id: d.id } as UserProfile));
      if (fetched.length > 0) {
        setSyncedUsers(fetched);
      }
    } catch (e: any) { 
      if (isServerRefusal(e)) return;
      console.error("Fetch initial users failed:", e); 
    }
  }, [businessId, firestore, user, isRealOnline]);

  const fetchInitialAuditLogs = useCallback(async () => {
    const isOnline = isRealOnline;
    if (!user || !businessId || !firestore || !isOnline) return;
    try {
      const snap = await getDocs(query(collection(firestore, 'businessInstances', businessId, 'auditLogs'), orderBy('createdAt', 'desc'), limit(50)));
      const fetched = snap.docs.map(d => ({ ...d.data(), id: d.id } as AuditLog));
      if (fetched.length > 0) {
        setSyncedAuditLogs(fetched.sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime()));
      }
    } catch (e: any) { 
      if (isServerRefusal(e)) return;
      console.error("Fetch initial audit logs failed:", e); 
    }
  }, [businessId, firestore, user, isRealOnline]);

  useEffect(() => {
    const isOnline = isRealOnline;
    if (user && businessId && firestore && isOnline) {
      fetchInitialUsers();
      fetchInitialAuditLogs();
    }
  }, [businessId, firestore, fetchInitialUsers, fetchInitialAuditLogs, refreshKey, user, isRealOnline]);

  const fetchFullCustomers = useCallback(async () => {
    const isOnline = isRealOnline;
    if (!user || !businessId || !firestore || isFullSyncingCustomers || !isOnline) return;
    
    setIsFullSyncingCustomers(true);
    let allFetched: Customer[] = [];
    let lastDoc: any = null;
    let hasMore = true;
    const BATCH_SIZE = 5000;
    /*
     * Whether every page reached SQLite. `syncCustomersToOffline` returns
     * `boolean` now; before it did not, and the stamp below was written over
     * failed writes — see that function's comment for what that cost.
     */
    let persisted = true;

    try {
      while (hasMore) {
        /*
         * No `orderBy`, so Firestore orders by `__name__` ascending and
         * `startAfter(lastDoc)` walks document ids. That is deliberate: it needs
         * no composite index, and unlike a sort on `name` or `createdAt` it
         * cannot skip or repeat a row when a customer is edited mid-walk.
         */
        let q = query(
          collection(firestore, "customers"),
          where("businessId", "==", businessId),
          limit(BATCH_SIZE)
        );

        if (lastDoc) q = query(q, startAfter(lastDoc));

        const snap = await getDocs(q);
        if (snap.empty) {
          hasMore = false;
        } else {
          const batch = snap.docs.map(d => ({ ...d.data(), id: d.id } as Customer));
          allFetched = [...allFetched, ...batch];

          // Persist each page as it lands, the way fetchFullReceipts does. State
          // alone is not durable, and the full_customers_sync stamp below would
          // otherwise certify a sync that never reached disk - the 24h gate then
          // suppresses the re-sync that would have fixed it.
          if (!(await syncCustomersToOffline(businessId, batch))) persisted = false;

          setSyncedCustomers(prev => {
            const merged = [...prev];
            batch.forEach(nc => {
              const idx = merged.findIndex(c => c.id === nc.id);
              if (idx !== -1) merged[idx] = nc;
              else merged.push(nc);
            });
            return merged;
          });

          lastDoc = snap.docs[snap.docs.length - 1];
          if (snap.docs.length < BATCH_SIZE) hasMore = false;
        }
      }

      /*
       * Stamp only what actually happened — and only here, on the success path.
       *
       * This assignment and `setHasFullSyncedCustomers(true)` both used to sit in
       * the `finally` below, so a throw anywhere in the walk still recorded a
       * successful full sync. Two separate harms from that, and products already
       * had both fixed:
       *
       *  - The durable stamp suppressed the retry for 24 hours, so a shop that
       *    lost its connection halfway through a sync kept a partial customer
       *    book for a day. That is one shape of "I have 4,000 customers and only
       *    see 1,000".
       *  - The in-memory flag is what the customers page reads to decide the list
       *    is settled, so flipping it after a failure turns the skeleton into an
       *    empty state — the `null` vs `[]` collapse that put "No products found"
       *    on a POS whose catalogue had merely failed to load.
       */
      /*
       * During impersonation, local storage belongs to the admin machine, not the
       * tenant. Recording full_customers_sync would suppress the owner's or next
       * session's fetch, so use an impersonation peek stamp instead.
       */
      if (isImpersonating) {
        setLastSyncMetadata(businessId, 'impersonation_customers_peek', Date.now());
        setHasFullSyncedCustomers(true);
        return;
      }

      if (persisted) {
        setLastSyncMetadata(businessId, 'full_customers_sync', Date.now());
      } else {
        reportAnomaly(
          'customer_cache_write_failed',
          'Customers were fetched but could not be written to the offline store; withholding the sync stamp so the next launch retries.',
          { businessId, details: { fetched: allFetched.length } },
        );
      }
      setHasFullSyncedCustomers(true);

      // Only show the toast if it's been more than 24 hours since the last success
      // to avoid annoying the user on every app start.
      const lastToast = Number(localStorage.getItem('last_sync_toast_time') || 0);
      if (Date.now() - lastToast > 24 * 60 * 60 * 1000) {
        toast({ title: "Full Sync Successful", description: `Synchronized ${allFetched.length} customers for offline access.` });
        safeSetLocalStorage('last_sync_toast_time', Date.now().toString());
      }
    } catch (error: any) {
      if (isServerRefusal(error)) {
        /*
         * A cashier without `view_customers` is refused by the rules, and that is
         * the correct outcome, not a fault. Settle the flag so the page stops
         * waiting; the list stays at whatever this role is allowed to see.
         */
        setHasFullSyncedCustomers(true);
        return;
      }
      console.warn("Full Customer Sync Failed:", error);
      reportAnomaly('customer_sync_failed', `Full customer sync failed: ${error?.message || error}`, {
        businessId,
        details: { fetched: allFetched.length },
      });
      /*
       * Deliberately no `setHasFullSyncedCustomers(true)` and no stamp here. The
       * fetch failed, so the next `checkFullSyncStatus` pass must try again — and
       * anything reading the flag must keep showing a pending state rather than
       * an empty book.
       */
    } finally {
      setIsFullSyncingCustomers(false);
    }
  }, [businessId, firestore, isFullSyncingCustomers, toast, user, isRealOnline, isImpersonating]);

  const fetchFullProducts = useCallback(async (options?: { force?: boolean }) => {
    if (!user || !businessId || !firestore || isFullSyncingProducts) return;
    /*
     * `force` exists for the manual retry, which has just re-verified
     * connectivity itself. `isRealOnline` read here is still the stale
     * pre-verification value — `setIsRealOnline` does not apply synchronously and
     * this callback is captured per render — so without the bypass "Try again"
     * would be a dead button on exactly the shells that need it.
     */
    if (!isRealOnline && !options?.force) return;

    setIsFullSyncingProducts(true);
    let allFetched: Product[] = [];
    let lastDoc: any = null;
    let hasMore = true;
    /**
     * Every page must reach the local mirror before the run may claim the
     * catalogue is persisted. `syncProductsToOffline` used to swallow its write
     * error, so a run that wrote nothing to disk still stamped
     * `full_products_sync` — and the stamp is what suppresses the next 24 hours
     * of syncing.
     */
    let persisted = true;
    /**
     * When this run started asking. Pagination walks `orderBy('name')` with
     * `startAfter`, so a product created while the walk is in progress can land
     * at a name behind the cursor and never appear in `allFetched` — present on
     * the server, absent from the answer. Anything touched locally at or after
     * this instant is therefore exempt from the deletion reconciliation below.
     */
    const runStartedAt = Date.now();
    const BATCH_SIZE = 2000; // Smaller batch for products due to potential image data/complexity
    const cap = isImpersonating ? IMPERSONATION_PRODUCT_CAP : Infinity;

    try {
      while (hasMore) {
        let q = query(
          collection(firestore, "products"),
          where("businessId", "==", businessId),
          orderBy("name", "asc"),
          limit(Math.min(BATCH_SIZE, cap - allFetched.length))
        );

        if (lastDoc) q = query(q, startAfter(lastDoc));

        const snap = await getDocs(q);
        if (snap.empty) {
          hasMore = false;
        } else {
          const batch = snap.docs.map(d => ({ ...d.data(), id: d.id } as Product));
          allFetched = [...allFetched, ...batch];

          // Same reason as the customer loop: persist the page before the
          // full_products_sync stamp can claim it was persisted.
          if (!(await syncProductsToOffline(businessId, batch))) persisted = false;

          setSyncedProducts(prev => {
            const merged = [...prev];
            batch.forEach(np => {
              const idx = merged.findIndex(p => p.id === np.id);
              if (idx !== -1) merged[idx] = np;
              else merged.push(np);
            });
            return merged;
          });

          lastDoc = snap.docs[snap.docs.length - 1];
          if (snap.docs.length < BATCH_SIZE) hasMore = false;
          if (allFetched.length >= cap) hasMore = false;
        }
      }

      /*
       * Products the server no longer has must leave this device.
       *
       * Every merge in this file is an upsert — this loop, the delta sync, and
       * `syncProductsToOffline`'s `upsertRows` — and the delta query can only
       * ever return documents that still exist. So nothing, anywhere, removed a
       * product that another till had deleted: it stayed in this device's cache
       * and mirror indefinitely, and this device's own full sync would not drop
       * it either. That is the other half of "I deleted it and it came back" —
       * the delete worked, it just never travelled.
       *
       * `fetchInitialReceipts` has done exactly this for receipts all along;
       * products never got the equivalent. This is the simpler case: a complete
       * uncapped run holds the authoritative id set, where the receipt version
       * has to reason about its 200-document window.
       *
       * Reaching this line is itself the proof that the run was complete: it sits
       * inside the `try`, directly after the loop, so a throw anywhere in
       * pagination skips it entirely. That matters more than anything else here —
       * pruning against a partial `allFetched` would wipe most of the catalogue
       * off the device, which is far worse than the bug being fixed. Never move
       * this below a `catch` boundary or into the `finally`.
       *
       * Three exemptions, all load-bearing:
       *  - a capped impersonation peek is 500 of 12,000 products, not a catalogue;
       *  - a product with a queued create or update is *meant* not to be on the
       *    server yet, exactly as the receipt version spares a pending sale;
       *  - anything written locally since `runStartedAt`, for the pagination race
       *    described where that constant is declared.
       */
      if (!isImpersonating) {
        /*
         * A walk that returned a fraction of the catalogue is not an
         * authoritative id set, and pruning against it deletes real products
         * from the device. `stats` is the independent witness: a run that
         * returns 24 of 221 is a bad answer (index, rules, a query that silently
         * skips documents), not 197 deletions. Keep everything and let the
         * shortfall check re-fetch; rows the server really dropped will leave on
         * the next run, when the aggregate agrees.
         */
        const expectedProducts = expectedProductCountRef.current;
        const looksTruncated =
          expectedProducts > 0 &&
          allFetched.length < expectedProducts * 0.9;

        if (looksTruncated) {
          reportAnomaly(
            'product_prune_skipped_short_catalog',
            `A full product walk returned ${allFetched.length} rows where the business aggregate says ${expectedProducts}. Skipped the local prune so a truncated answer cannot delete the rest of the catalogue.`,
            { userId: user.uid, businessId, details: { fetched: allFetched.length, expected: expectedProducts } },
          );
        }

        const serverIds = new Set(allFetched.map(p => p.id));
        const inFlightIds = new Set<string>(
          queuedActionsRef.current.flatMap(a => {
            if (a.type === 'add-product') return [a.payload?.id].filter(Boolean) as string[];
            if (a.type === 'update-product' || a.type === 'adjust-stock') return [a.payload?.productId].filter(Boolean) as string[];
            if (a.type === 'bulk-update-products' || a.type === 'delete-product') return (a.payload?.productIds || []) as string[];
            if (a.type === 'bulk-add-products') return ((a.payload?.products || []) as any[]).map(p => p?.id).filter(Boolean) as string[];
            return [];
          })
        );

        /*
         * The list is computed from the ref, not inside the `setSyncedProducts`
         * updater. An updater runs during React's render phase, not at call time,
         * so collecting ids into an array from inside one leaves that array empty
         * on the very next line — the mirror purge below would never have run.
         * Keeping the updater pure also keeps it safe to invoke twice, which
         * StrictMode does.
         */
        const purgedIds = syncedProductsRef.current
          .filter(local => {
            if (serverIds.has(local.id)) return false;
            if (inFlightIds.has(local.id)) return false;
            const touched = Math.max(
              safeToDate(local.updatedAt).getTime(),
              safeToDate(local.createdAt).getTime(),
            );
            return touched < runStartedAt;
          })
          .map(local => local.id);

        if (!looksTruncated && purgedIds.length > 0) {
          const drop = new Set(purgedIds);
          setSyncedProducts(prev => prev.filter(p => !drop.has(p.id)));
          if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
            await deleteMultipleProductsFromOffline(purgedIds);
          }
        }
      }

      const syncTarget = Math.min(expectedProductCountRef.current, cap);
      if (syncTarget > 0 && allFetched.length < syncTarget * 0.9) {
        if (isImpersonating) {
          reportAnomaly(
            'product_peek_truncated',
            `An impersonation read returned ${allFetched.length} products where the aggregate expects ${syncTarget} (cap ${IMPERSONATION_PRODUCT_CAP}). The server answer itself is short.`,
            { userId: user.uid, businessId, details: { fetched: allFetched.length, expected: syncTarget, impersonating: true } },
          );
        }
        // A contradicted answer must enter bounded retry before claiming completion or stamping disk.
        throw Object.assign(new Error(`Incomplete product catalogue: received ${allFetched.length} of ${syncTarget} expected products.`), { code: 'unavailable' });
      }

      // The catalogue is in memory, so this session can sell either way.
      productSyncAttemptsRef.current = 0;
      setProductSyncError(null);
      setIsProductRetryScheduled(false);
      setHasFullSyncedProducts(true);

      /*
       * The server answered, so "this shop has no products" stops being a guess.
       *
       * This is the fix for the complaint that started this: a shop that has
       * genuinely added nothing yet was shown "Couldn't load your products" the
       * moment anything cast doubt on the emptiness — going offline, a retry that
       * failed — because nothing anywhere recorded that we had *asked* and been
       * told zero. Recorded only on a run that was not capped: an impersonation
       * peek that returns nothing proves nothing about the real catalogue.
       */
      if (!isImpersonating) setCatalogConfirmedEmpty(allFetched.length === 0);

      /*
       * A capped run must not claim the catalogue is complete.
       *
       * `full_products_sync` is what tells this device it may skip the daily
       * product sync, and it is keyed by business — not by who fetched it. Writing
       * it after an impersonation slice would leave the *real* owner skipping
       * their own full sync on this device and trying to sell from 500 of their
       * 12,000 products. So the stamp, the toast and the completion flag are all
       * withheld, and the owner's next login syncs as though this never ran.
       */
      if (isImpersonating) {
        /*
         * The peek stamp suppresses the next visit's fetch, so it is a claim
         * about *disk* exactly like `full_products_sync` below — and it used to
         * be written even when the mirror rejected every page, then returned
         * before the failure could be reported. One locked write bought 24 hours
         * of empty impersonated catalogues with nothing logged.
         */
        if (persisted) {
          setLastSyncMetadata(businessId, 'impersonation_products_peek', Date.now());
        } else {
          reportAnomaly(
            'product_cache_write_failed',
            `Fetched ${allFetched.length} products while impersonating but the local mirror rejected the write. The peek stamp is withheld so the next visit re-fetches.`,
            { userId: user.uid, businessId, details: { fetched: allFetched.length, impersonating: true } },
          );
        }

        return;
      }

      if (!persisted) {
        /*
         * Same rule as impersonation, different reason: the stamp is a claim
         * about *disk*, and the disk write failed. Withhold it so the next
         * launch re-fetches instead of hydrating an empty mirror and believing
         * it is up to date.
         */
        reportAnomaly(
          'product_cache_write_failed',
          `Fetched ${allFetched.length} products but the local SQLite mirror rejected the write. full_products_sync withheld so the next launch re-syncs.`,
          { userId: user.uid, businessId, details: { fetched: allFetched.length } }
        );
      } else {
        setLastSyncMetadata(businessId, 'full_products_sync', Date.now());
      }

      const lastToast = Number(localStorage.getItem('last_product_sync_toast_time') || 0);
      if (Date.now() - lastToast > 24 * 60 * 60 * 1000) {
        toast({ title: "Product Catalog Synced", description: `Synchronized ${allFetched.length} products for offline access.` });
        safeSetLocalStorage('last_product_sync_toast_time', Date.now().toString());
      }
    } catch (error: any) {
      /*
       * This block used to end in a `finally` that ran
       * `setHasFullSyncedProducts(true)` unconditionally. That flag is what makes
       * `allProducts` return `[]` instead of `null`, so any failure here — a
       * dropped connection mid-pagination, a request aborted by navigation —
       * turned the loading skeleton into "No products found" for the rest of the
       * session on a shop with a full catalogue. It is now set only on the
       * success path above.
       */
      console.warn("Full Product Sync Failed:", error);

      /*
       * A refusal is retried, and it is never reported as a missing permission.
       *
       * It used to be the opposite of both. `permission-denied` returned here
       * immediately with `productSyncError: 'permission'`, which rendered "This
       * account isn't allowed to view the product list. Ask the business owner to
       * grant inventory access." with no Retry button — a dead end, shown to
       * owners, saying something `firestore.rules` cannot make true: the
       * `products` `list` rule tests tenancy only and has no permission or role
       * term in it at all. Meanwhile the cause it *does* usually indicate — the
       * signed-in account's `users/{uid}` document not being readable on the
       * server yet, which is a brand-new shop's normal first few hundred
       * milliseconds — is precisely the sort of thing one more attempt clears.
       *
       * So a refusal joins the same bounded ladder as a dropped connection, on a
       * shorter fuse (see `PRODUCT_SYNC_RETRY_POLICY`), and settles as `'access'`:
       * the server would not release the catalogue and we did not establish why.
       * The why is measured once, below, and sent to the platform owner.
       */
      const kind = classifyProductSyncFailure(error);
      const { maxRetries, baseDelayMs } = PRODUCT_SYNC_RETRY_POLICY[kind];

      setProductSyncError(kind);
      productSyncAttemptsRef.current += 1;

      if (productSyncAttemptsRef.current <= maxRetries) {
        // Back off and try again — the common cause is a connection that dropped
        // mid-pagination, which the next attempt clears. Without this the shop
        // waited for the 24-hour window even though nothing was cached.
        const delay = baseDelayMs * productSyncAttemptsRef.current;
        if (productRetryTimerRef.current) clearTimeout(productRetryTimerRef.current);
        setIsProductRetryScheduled(true);
        productRetryTimerRef.current = setTimeout(() => {
          productRetryTimerRef.current = null;
          setIsProductRetryScheduled(false);
          fetchFullProductsRef.current?.();
        }, delay);
      } else {
        setIsProductRetryScheduled(false);
        const attempts = productSyncAttemptsRef.current;

        if (kind === 'access') {
          /*
           * One server read turns "refused, cause unknown" into a named cause in
           * `error_logs`. `getDocFromServer` and not `getDoc` on purpose: the whole
           * question is whether the *server* can see this profile, and the cached
           * read the app is already running on answers yes either way.
           *
           * Latched to once per business per session, and the *whole* report is
           * inside the latch. Skipping only the read and reporting anyway would
           * file every repeat as `probe-failed` — a cause that means "the follow-up
           * read failed", which would not have been true. A diagnosis nobody
           * measured is the thing this change exists to stop shipping.
           */
          if (!refusalProbedRef.current) {
            refusalProbedRef.current = true;

            void (async () => {
              let probe: RefusalProbe = { reachedServer: false, profileExists: false, profileBusinessId: null };
              try {
                const snap = await getDocFromServer(doc(firestore, 'users', user.uid));
                probe = {
                  reachedServer: true,
                  profileExists: snap.exists(),
                  profileBusinessId: snap.exists() ? ((snap.data() as any)?.businessId ?? null) : null,
                };
              } catch {
                // Left as reachedServer: false — `describeRefusal` reports that.
              }

              const { cause, message } = describeRefusal(probe, {
                queriedBusinessId: businessId,
                authUid: user.uid,
                isImpersonating,
                code: error?.code || null,
                attempts,
              });

              reportAnomaly('product_sync_permission_denied', message, {
                userId: user.uid,
                businessId,
                details: {
                  cause,
                  code: error?.code || null,
                  attempts,
                  serverProfileExists: probe.profileExists,
                  serverBusinessId: probe.profileBusinessId,
                  probeReachedServer: probe.reachedServer,
                  isImpersonating,
                },
              });
            })();
          }
        } else {
          reportAnomaly(
            'product_sync_failed',
            `Product sync failed ${attempts} times in a row: ${error?.message || String(error)}. The POS has no catalogue on this device.`,
            { userId: user.uid, businessId, details: { code: error?.code || null, attempts } }
          );
        }
      }
    } finally {
      setIsFullSyncingProducts(false);
    }
  }, [businessId, firestore, isFullSyncingProducts, toast, user, isRealOnline, isImpersonating]);

  /**
   * Lets the bounded retry above re-enter the latest `fetchFullProducts` without
   * putting the callback in its own dependency list.
   */
  useEffect(() => {
    fetchFullProductsRef.current = fetchFullProducts;
  }, [fetchFullProducts]);

  useEffect(() => () => {
    if (productRetryTimerRef.current) clearTimeout(productRetryTimerRef.current);
  }, []);

  /** Manual retry for the POS's "couldn't load your products" state. */
  const retryProductSync = useCallback(async () => {
    productSyncAttemptsRef.current = 0;
    setProductSyncError(null);
    setIsProductRetryScheduled(false);
    if (productRetryTimerRef.current) {
      clearTimeout(productRetryTimerRef.current);
      productRetryTimerRef.current = null;
    }

    /*
     * Re-verify before re-fetching. Pressing "Try again" is the user asserting the
     * connection is back, and the shells can be pinned offline by a bad OS flag
     * (see `verifyConnectivity`) — while `fetchFullProducts` refuses to run at all
     * without `isRealOnline`. So a retry that skipped this would silently do
     * nothing on the one platform where the button matters.
     */
    const online = await verifyConnectivity({ force: true });
    if (online === false) {
      // Genuinely unreachable. Put the reason back rather than leaving the
      // surface to fall through to an empty-shop state on a cleared error.
      setProductSyncError('network');
      return;
    }
    fetchFullProductsRef.current?.({ force: true });
  }, [verifyConnectivity]);

  const fetchFullReceipts = useCallback(async () => {
    const isOnline = isRealOnline;
    if (!user || !businessId || !firestore || isFullSyncingReceipts || !isOnline) return;
    
    setIsFullSyncingReceipts(true);
    let allFetched: Receipt[] = [];
    let lastDoc: any = null;
    let hasMore = true;
    /**
     * Whether every page reached the local mirror. The `full_receipts_sync` stamp
     * suppresses the next 24 hours of syncing, so it must describe a write that
     * actually happened - otherwise a device whose database was locked shows an
     * empty sales history and refuses to re-fetch it for a day.
     */
    let persisted = true;
    const BATCH_SIZE = 2500; 

    try {
      while (hasMore) {
        let q = query(
          collection(firestore, "receipts"),
          where("businessId", "==", businessId),
          orderBy("createdAt", "desc"),
          limit(BATCH_SIZE)
        );
        
        if (lastDoc) q = query(q, startAfter(lastDoc));
        
        const snap = await getDocs(q);
        if (snap.empty) {
          hasMore = false;
        } else {
          const batch = snap.docs.map(d => ({ ...d.data(), id: d.id } as Receipt));
          allFetched = [...allFetched, ...batch];
          
          setSyncedReceipts(prev => {
            const merged = [...prev];
            batch.forEach(nr => {
              const idx = merged.findIndex(r => r.id === nr.id);
              if (idx !== -1) merged[idx] = nr;
              else merged.push(nr);
            });
            return merged.sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime());
          });

          if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
             if (!(await syncReceiptsToOffline(businessId, batch))) persisted = false;
          } else {
             const cumulative = await idb.get<Receipt[]>('pos_synced_receipts') || [];
             const mergedIndexed = [...cumulative];
             batch.forEach(nr => {
                const idx = mergedIndexed.findIndex(r => r.id === nr.id);
                if (idx !== -1) mergedIndexed[idx] = nr;
                else mergedIndexed.push(nr);
             });
             await idb.set('pos_synced_receipts', mergedIndexed);
          }

          lastDoc = snap.docs[snap.docs.length - 1];
          if (snap.docs.length < BATCH_SIZE) hasMore = false;
        }
      }
      
      if (persisted) {
        setLastSyncMetadata(businessId, 'full_receipts_sync', Date.now());
      } else {
        reportAnomaly(
          'receipt_cache_write_failed',
          'Receipts were fetched but could not be written to the offline store; withholding the sync stamp so the next launch retries.',
          { userId: user?.uid, businessId, details: { fetched: allFetched.length } },
        );
      }
      setHasFullSyncedReceipts(true);
      
      const lastToast = Number(localStorage.getItem('last_receipt_sync_toast_time') || 0);
      if (Date.now() - lastToast > 24 * 60 * 60 * 1000) {
        toast({ title: "Sales History Synced", description: `Synchronized ${allFetched.length} receipts and invoices for full offline access.` });
        safeSetLocalStorage('last_receipt_sync_toast_time', Date.now().toString());
      }
    } catch (error: any) {
      if (isServerRefusal(error)) {
        setHasFullSyncedReceipts(true);
        return;
      }
      console.warn("Full Receipt Sync Failed:", error);
      /*
       * No stamp and no settled flag here. The fetch failed, so the next
       * `checkFullSyncStatus` pass must retry, and the history page must keep
       * showing a pending state instead of an empty one.
       */
    } finally {
      setIsFullSyncingReceipts(false);
    }
  }, [businessId, firestore, isFullSyncingReceipts, toast, user, isRealOnline]);

  const triggerRefresh = useCallback(() => {
    refreshData();
    setRefreshKey(prev => prev + 1); // Keep for legacy triggers
  }, [refreshData]);

  const triggerConfetti = useCallback(() => setIsConfettiActive(true), []);

  const calculateLoyaltyPoints = useCallback(async (amount: number) => {
    if (!business?.settings?.loyaltyProgramEnabled) return 0;
    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
      try { const { invoke } = await import('@tauri-apps/api/core'); return await invoke<number>('calculate_secure_loyalty', { amount }); } catch { }
    }
    return Math.floor(amount * (business?.settings?.pointsPerUnit || 0));
  }, [business]);

  const processQueue = useCallback(async (options?: { manual?: boolean }) => {
    const effectiveProfile = currentUserProfile || offlineProfile;
    if (isProcessingQueueRef.current || !isRealOnline || !firestore || !businessId || !effectiveProfile) return;

    if (options?.manual) {
      queueBackoffAttemptRef.current = 0;
      if (queueRetryTimerRef.current) {
        clearTimeout(queueRetryTimerRef.current);
        queueRetryTimerRef.current = null;
      }
    }

    const currentQueue = queuedActionsRef.current;
    /*
     * Only replay this session's tenant. Queued work from another tenant stays
     * pending until its owner signs back in - see `queueActionBusinessId`.
     */
    const pending = currentQueue.filter(
      a => a.status === 'pending' && actionBelongsToBusiness(a, businessId)
    );
    if (pending.length === 0) {
      setQueueSyncProgress(prev =>
        prev.total === 0 && prev.synced === 0 && !prev.nextRetryAt
          ? prev
          : { total: 0, synced: 0, lastError: null, nextRetryAt: null }
      );
      return;
    }

    if (queueRetryTimerRef.current) {
      clearTimeout(queueRetryTimerRef.current);
      queueRetryTimerRef.current = null;
    }

    isProcessingQueueRef.current = true;
    setIsQueueProcessing(true);

    const runTotal = pending.length;
    let runSynced = 0;
    let haltedByTransientError = false;
    let lastErrorMessage: string | null = null;

    setQueueSyncProgress({ total: runTotal, synced: 0, lastError: null, nextRetryAt: null });

    // Synchronously mark pending actions as 'processing' in the ref so immediate re-triggers cannot re-process them
    const pendingIds = new Set(pending.map(a => a.id));
    queuedActionsRef.current = queuedActionsRef.current.map(a =>
      pendingIds.has(a.id) ? { ...a, status: 'processing' as const } : a
    );

    const runTimedTransaction = <T,>(
      updateFunction: (transaction: Transaction) => Promise<T>,
      label = 'Firestore transaction',
    ): Promise<T> =>
      withTimeout(runTransaction(firestore, updateFunction), QUEUE_REQUEST_TIMEOUT_MS, label);

    const commitChunkSuccess = async (committedIds: string[]) => {
      if (committedIds.length === 0) return;
      const idSet = new Set(committedIds);
      committedIds.forEach(id => queueActionFailuresRef.current.delete(id));
      queueBackoffAttemptRef.current = 0;
      queueStallPassesRef.current = 0;
      runSynced += committedIds.length;

      // Immediately update ref + React state + SQLite so the badge ticks down live
      // (e.g. 364 -> 361 -> 358 -> ... -> 0) and committed progress survives any crash/shutdown.
      queuedActionsRef.current = queuedActionsRef.current.filter(a => !idSet.has(a.id));
      setQueuedActions(prev => {
        const next = prev.filter(a => !idSet.has(a.id));
        return next.length === prev.length ? prev : next;
      });
      setQueueSyncProgress({
        total: runTotal,
        synced: runSynced,
        lastError: null,
        nextRetryAt: null,
      });

      if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
        await removeActionsFromOfflineQueue(committedIds);
      }

      if (user?.uid && !isImpersonating) {
        const nowTs = Date.now();
        if (nowTs - lastPresenceTouchRef.current > 60_000) {
          lastPresenceTouchRef.current = nowTs;
          updateDoc(doc(firestore, 'users', user.uid), {
            lastSeen: serverTimestamp(),
          }).catch(() => {});
        }
      }
    };

    const quarantineAction = async (
      action: QueuedAction,
      reason: string,
      errCode: string,
      shouldDiscardPermanent = false,
    ) => {
      queueActionFailuresRef.current.delete(action.id);
      if (shouldDiscardPermanent) {
        await commitChunkSuccess([action.id]);
        return;
      }
      queuedActionsRef.current = queuedActionsRef.current.map(a =>
        a.id === action.id ? { ...a, status: 'failed' as const, errorMessage: reason } : a
      );
      setQueuedActions(prev =>
        prev.map(a =>
          a.id === action.id ? { ...a, status: 'failed' as const, errorMessage: reason } : a
        )
      );
      if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
        await updateOfflineQueueActionStatus(action.id, 'failed');
      }
      reportAnomaly(
        `queued_write_quarantined_${action.type}`,
        `Queued ${action.type} (${action.id}) failed repeatedly and was quarantined so remaining items can sync: ${reason}`,
        {
          userId: effectiveProfile?.id || user?.uid,
          businessId,
          details: {
            actionType: action.type,
            actionId: action.id,
            errorCode: errCode || 'unknown',
            role: effectiveProfile?.role ?? null,
          },
        }
      );
    };

    try {
      const dispatchWebhooksForProducts = async (productIds: Set<string>) => {
        try {
          if (productIds.size === 0) return;
          const token = await getAuth().currentUser?.getIdToken();
          if (!token) return;
          const updatedProducts = syncedProductsRef.current.filter((p: Product) => productIds.has(p.id));
          if (updatedProducts.length > 0) {
            fetch('/api/webhooks/dispatch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
              body: JSON.stringify({ businessId, event: 'inventory.updated', payload: { products: updatedProducts } })
            }).catch(console.error);

            // Dispatch to custom external integration if configured
            const bSettings = ((initialBusiness || offlineBusiness)?.settings || {}) as any;
            if (bSettings.customPushUrl && bSettings.customApiKey) {
              const updates = updatedProducts.map(p => ({
                id: p.id,
                stock_quantity: p.stock || 0,
                stock_status: (p.stock || 0) > 0 ? 'instock' : 'outofstock'
              }));
              fetch(bSettings.customPushUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'x-api-key': bSettings.customApiKey },
                body: JSON.stringify({ updates })
              }).catch(console.error);
            }
          }
        } catch (err) { console.error('Webhook dispatch failed', err); }
      };

      // PERFORMANCE & RELIABILITY OPTIMIZATION:
      // 1. Group sequential 'complete-sale' into compact 3-sale transactions (avoids Firestore 60s
      //    transaction timeouts on 20-item wholesale pharmacy baskets while staying 3x faster than 1-by-1).
      // 2. Group sequential 'add-audit-log' into 25-item writeBatches so audit trails never stall sales.
      const operationalSequence: QueuedAction[][] = [];
      let activeSalesAccum: QueuedAction[] = [];
      let activeAuditsAccum: QueuedAction[] = [];

      const flushAccumulators = () => {
        if (activeSalesAccum.length > 0) {
          operationalSequence.push(activeSalesAccum);
          activeSalesAccum = [];
        }
        if (activeAuditsAccum.length > 0) {
          operationalSequence.push(activeAuditsAccum);
          activeAuditsAccum = [];
        }
      };

      for (const action of pending) {
        if (action.type === 'complete-sale') {
          if (activeAuditsAccum.length > 0) {
            operationalSequence.push(activeAuditsAccum);
            activeAuditsAccum = [];
          }
          activeSalesAccum.push(action);
          if (activeSalesAccum.length >= QUEUE_SALE_CHUNK_SIZE) {
            operationalSequence.push(activeSalesAccum);
            activeSalesAccum = [];
          }
        } else if (action.type === 'add-audit-log') {
          if (activeSalesAccum.length > 0) {
            operationalSequence.push(activeSalesAccum);
            activeSalesAccum = [];
          }
          activeAuditsAccum.push(action);
          if (activeAuditsAccum.length >= QUEUE_AUDIT_BATCH_SIZE) {
            operationalSequence.push(activeAuditsAccum);
            activeAuditsAccum = [];
          }
        } else {
          flushAccumulators();
          operationalSequence.push([action]);
        }
      }
      flushAccumulators();

      const executeSaleChunk = async (chunk: QueuedAction[]) => {
        let combinedSold = new Map<string, number>();
        let legacyAbsoluteStocks = new Map<string, number>();
        let batchSaleUpdates = new Map<string, { batches: ProductBatch[]; expiryDate: string | null }>();
        let consolidatedCust = new Map<string, { totalSpent: number, loyaltyPoints?: number, lastPurchaseAt?: Timestamp }>();
        let aggregateSales = 0;
        let aggregateRev = 0;
        let aggregateUnits = 0;
        let processedChunk: QueuedAction[] = [];

        const result = await withTimeout(
          runTransaction(firestore, async (transaction) => {
            // Inline parallel reader (20 concurrent gets per wave) so the extracted
            // saleTransaction callback stays self-contained inside VM test harnesses.
            const readInParallel = async <T, R>(items: T[], reader: (item: T) => Promise<R>): Promise<R[]> => {
              const out: R[] = [];
              for (let i = 0; i < items.length; i += 20) {
                out.push(...(await Promise.all(items.slice(i, i + 20).map(reader))));
              }
              return out;
            };

            // Read phase 1: Deduplicate & read all receipt docs in PARALLEL
            const dedupedChunk: QueuedAction[] = [];
            const seenReceipts = new Set<string>();
            for (const action of chunk) {
              const receiptId = action.payload?.receiptData?.id;
              if (!receiptId || seenReceipts.has(receiptId)) continue;
              seenReceipts.add(receiptId);
              dedupedChunk.push(action);
            }

            const receiptSnaps = await readInParallel(
              dedupedChunk,
              (action) => transaction.get(doc(firestore, 'receipts', action.payload.receiptData.id)),
            );

            const liveActions: QueuedAction[] = [];
            dedupedChunk.forEach((action, idx) => {
              if (!receiptSnaps[idx].exists()) liveActions.push(action);
            });

            const sold = new Map<string, number>();
            const legacy = new Map<string, number>();
            const cust = new Map<string, { totalSpent: number, loyaltyPoints?: number, lastPurchaseAt?: Timestamp }>();
            let sales = 0;
            let rev = 0;
            let units = 0;

            const resolveSaleDate = (action: any) => {
              const rawCreatedAt = action.payload.receiptData.createdAt;
              const clientDate = rawCreatedAt ? safeToDate(rawCreatedAt) : null;
              const hasClientDate = !!clientDate && clientDate.getTime() > 0;
              const isOlderThanSync = hasClientDate && (Date.now() - clientDate!.getTime()) > 120_000;
              return hasClientDate && (action.payload.receiptData.isBackdated || isOlderThanSync)
                ? Timestamp.fromDate(clientDate!)
                : serverTimestamp();
            };

            liveActions.forEach(action => {
              (action.payload.productUpdates || []).forEach((u: any) => {
                if (!u?.id || u.id === 'custom') return;
                const unitsSold = Number(u.quantitySold);
                if (Number.isFinite(unitsSold) && unitsSold > 0) {
                  sold.set(u.id, (sold.get(u.id) || 0) + unitsSold);
                } else if (u.newStock !== undefined && Number.isFinite(Number(u.newStock))) {
                  legacy.set(u.id, Number(u.newStock));
                }
              });

              if (!action.payload.receiptData?.isDebtAdjustment) {
                sales += 1;
                rev += (action.payload.receiptData.total || 0);
                units += (action.payload.receiptData.items?.reduce((a: number, item: any) => a + (item.quantity || 0), 0) || 0);
              }

              const cu = action.payload.customerUpdate;
              if (cu && cu.id && cu.id !== 'walk-in') {
                const existing = cust.get(cu.id) || { totalSpent: 0 };
                const dateVal = resolveSaleDate(action);
                const saleAt = dateVal instanceof Timestamp ? dateVal : undefined;
                cust.set(cu.id, {
                  totalSpent: existing.totalSpent + (cu.totalSpent || 0),
                  loyaltyPoints: cu.loyaltyPoints !== undefined ? cu.loyaltyPoints : existing.loyaltyPoints,
                  lastPurchaseAt:
                    saleAt && (!existing.lastPurchaseAt || saleAt.toMillis() > existing.lastPurchaseAt.toMillis())
                      ? saleAt
                      : existing.lastPurchaseAt,
                });
              }
            });

            // Read phase 2: Read every product & customer in PARALLEL so 15-item pharmacy baskets
            // resolve in 1 round-trip instead of 60+ sequential round-trips.
            const productIds = Array.from(new Set([...sold.keys(), ...legacy.keys()]));
            const customerIds = Array.from(cust.keys());

            const [productSnaps, customerSnaps] = await Promise.all([
              readInParallel(productIds, (pId) => transaction.get(doc(firestore, 'products', pId))),
              readInParallel(customerIds, (cId) => transaction.get(doc(firestore, 'customers', cId))),
            ]);

            const balance = new Map<string, number>();
            const liveProductData = new Map<string, Record<string, any>>();
            productIds.forEach((pId, idx) => {
              const productSnap = productSnaps[idx];
              if (productSnap.exists()) {
                const pData = productSnap.data();
                balance.set(pId, Number(pData.stock) || 0);
                liveProductData.set(pId, pData);
              }
            });

            const liveCustomerIds = new Set<string>();
            customerIds.forEach((cId, idx) => {
              if (customerSnaps[idx].exists()) liveCustomerIds.add(cId);
            });

            // Write phase
            liveActions.forEach(action => {
              const rRef = doc(firestore, 'receipts', action.payload.receiptData.id);
              const dateVal = resolveSaleDate(action);

              transaction.set(rRef, {
                ...action.payload.receiptData,
                businessId: businessId,
                createdAt: dateVal
              });

              if (action.payload.receiptData?.stockDeducted === false) return;
              const itemsByProduct = new Map<string, { name: string; quantity: number; movedUnits: number; priceOverridden: boolean; priceOverrideNote: string | null }>();
              action.payload.receiptData.items?.forEach((item: any) => {
                if (!item.productId || item.productId === 'custom') return;
                const multiplier = Number(item.multiplier) || 1;
                const entry = itemsByProduct.get(item.productId) || {
                  name: item.name || 'Unknown',
                  quantity: 0,
                  movedUnits: 0,
                  priceOverridden: false,
                  priceOverrideNote: null as string | null,
                };
                entry.name = item.name || entry.name;
                entry.quantity += Number(item.quantity) || 0;
                entry.movedUnits += (Number(item.quantity) || 0) * multiplier;
                entry.priceOverridden = entry.priceOverridden || !!item.priceOverridden;
                entry.priceOverrideNote = item.priceOverrideNote || entry.priceOverrideNote;
                itemsByProduct.set(item.productId, entry);
              });

              itemsByProduct.forEach((entry, productId) => {
                const txDocId = `sale_${action.payload.receiptData.id}_${productId}`;
                const txRef = doc(firestore, 'inventory_transactions', txDocId);
                const previous = balance.get(productId);
                const row: any = {
                  businessId,
                  productId,
                  productName: entry.name,
                  type: 'out',
                  quantity: entry.quantity,
                  date: dateVal,
                  recordedAt: serverTimestamp(),
                  notes: action.payload.receiptData.receiptNumber ? `Sale (Receipt #${action.payload.receiptData.receiptNumber})` : 'Sale',
                  referenceId: action.payload.receiptData.id,
                  createdBy: action.payload.receiptData.cashierName || action.payload.receiptData.createdBy || '',
                  createdById: action.payload.receiptData.createdBy || '',
                  cashierName: action.payload.receiptData.cashierName || '',
                  priceOverridden: entry.priceOverridden,
                  priceOverrideNote: entry.priceOverrideNote
                };
                if (previous !== undefined && entry.movedUnits > 0) {
                  row.previousStock = previous;
                  row.closingStock = previous - entry.movedUnits;
                  if (entry.movedUnits !== entry.quantity) row.unitsMoved = entry.movedUnits;
                  balance.set(productId, previous - entry.movedUnits);
                }
                transaction.set(txRef, row);
              });
            });

            const txBatchUpdates = new Map<string, { batches: ProductBatch[]; expiryDate: string | null }>();
            sold.forEach((unitsSold, pId) => {
              // Skip products that no longer exist on Firestore so a deleted product never
              // aborts and discards a real completed sale with NOT_FOUND.
              const liveProd = liveProductData.get(pId);
              if (!liveProd) return;
              if (hasActiveBatches(liveProd as any)) {
                const fefo = deductBatchesFEFO({
                  product: liveProd as any,
                  quantitySold: unitsSold,
                  liveStockOverride: Number(liveProd.stock) || 0,
                });
                txBatchUpdates.set(pId, { batches: fefo.nextBatches, expiryDate: fefo.nextExpiryDate });
                transaction.update(doc(firestore, 'products', pId), {
                  stock: increment(-unitsSold),
                  batches: fefo.nextBatches,
                  expiryDate: fefo.nextExpiryDate,
                  updatedAt: serverTimestamp(),
                });
              } else {
                transaction.update(doc(firestore, 'products', pId), { stock: increment(-unitsSold), updatedAt: serverTimestamp() });
              }
            });

            legacy.forEach((stockVal, pId) => {
              if (!liveProductData.has(pId)) return;
              transaction.update(doc(firestore, 'products', pId), { stock: stockVal, updatedAt: serverTimestamp() });
            });

            cust.forEach((data, cId) => {
              // Skip customers that were deleted/merged on another device so the sale still commits.
              if (!liveCustomerIds.has(cId)) return;
              const updatesObj: any = { updatedAt: serverTimestamp() };
              if (data.totalSpent > 0) updatesObj.totalSpent = increment(data.totalSpent);
              if (data.loyaltyPoints !== undefined) updatesObj.loyaltyPoints = data.loyaltyPoints;
              updatesObj.lastPurchaseDate = data.lastPurchaseAt ?? serverTimestamp();
              transaction.update(doc(firestore, 'customers', cId), updatesObj);
            });

            return { processed: liveActions, sold, legacy, txBatchUpdates, cust, sales, rev, units };
          }),
          QUEUE_REQUEST_TIMEOUT_MS,
          `complete-sale (${chunk.length})`,
        );

        processedChunk = result.processed;
        combinedSold = result.sold;
        legacyAbsoluteStocks = result.legacy;
        batchSaleUpdates = result.txBatchUpdates;
        consolidatedCust = result.cust;
        aggregateSales = result.sales;
        aggregateRev = result.rev;
        aggregateUnits = result.units;

        // Dispatch webhooks for updated products (non-blocking)
        const chunkProductIds = new Set<string>();
        processedChunk.forEach(a => a.payload.productUpdates?.forEach((u: any) => u?.id && chunkProductIds.add(u.id)));
        if (chunkProductIds.size > 0) dispatchWebhooksForProducts(chunkProductIds);

        // Secondary Non-Critical Operations (Stats & Auto Draft PO)
        try {
          const secondaryBatch = writeBatch(firestore);
          let hasSecondaryWrites = false;

          if (aggregateSales > 0 || aggregateRev > 0 || aggregateUnits > 0) {
            secondaryBatch.set(doc(firestore, 'businessInstances', businessId, 'stats', 'overall'), {
              totalSales: increment(aggregateSales),
              totalRevenue: increment(aggregateRev),
              totalUnitsSold: increment(aggregateUnits)
            }, { merge: true });
            hasSecondaryWrites = true;
          }

          const productsBelowThreshold = new Map<string, { product: Product, orderQty: number }>();
          processedChunk.forEach(action => {
            (action.payload.productUpdates || []).forEach((u: any) => {
               const units = Number(u.quantitySold);
               const pId = u.id;
               const product = syncedProductsRef.current.find((p: Product) => p.id === pId);
               if (product && typeof product.lowStockThreshold === 'number' && product.lowStockThreshold > 0 && typeof product.stock === 'number') {
                   const currentStock = product.stock;
                   const newStock = currentStock - units;
                   if (newStock <= product.lowStockThreshold && currentStock > product.lowStockThreshold) {
                       const suggestedQty = Math.max(1, (product.lowStockThreshold * 2) - newStock);
                       productsBelowThreshold.set(product.id, { product, orderQty: suggestedQty });
                   }
               }
            });
          });

          if (productsBelowThreshold.size > 0) {
             const reorderItems = Array.from(productsBelowThreshold.values()).map(({ product, orderQty }) => ({
                productId: product.id,
                name: product.name,
                sku: product.sku || 'N/A',
                currentStock: product.stock - (processedChunk.find(a => a.payload.productUpdates?.find((u: any) => u.id === product.id))?.payload.productUpdates?.find((u: any) => u.id === product.id)?.quantitySold || 0),
                reorderPoint: product.lowStockThreshold,
                costPrice: product.costPrice || product.price || 0,
                orderQty: orderQty
             }));
             const totalCost = reorderItems.reduce((sum, item) => sum + (item.costPrice * item.orderQty), 0);
             const poRef = doc(collection(firestore, 'businessInstances', businessId, 'purchaseOrders'));
             secondaryBatch.set(poRef, {
                supplierName: 'General Supplier',
                supplierPhone: '',
                supplierEmail: '',
                items: reorderItems,
                totalCost,
                status: 'draft',
                notes: 'Automatic draft PO for low stock items generated from POS sale.',
                createdBy: 'System (Auto)',
                createdAt: serverTimestamp()
             });
             hasSecondaryWrites = true;
          }

          if (hasSecondaryWrites) {
            await withTimeout(secondaryBatch.commit(), QUEUE_SECONDARY_TIMEOUT_MS, 'secondary stats batch');
          }
        } catch (secondaryError) {
          console.warn("POS Queue :: Non-critical stats/notification update skipped. Sale was safely recorded.", secondaryError);
        }

        // Apply local caches immediately for the committed sales
        const finalizedReceipts = processedChunk.map(c => {
          const rd = c.payload.receiptData;
          return {
             ...rd,
             createdAt: safeToDate(rd.createdAt) || new Date()
          };
        });

        if (finalizedReceipts.length > 0) {
          setSyncedReceipts(prev => {
            const deduped = [...prev];
            finalizedReceipts.forEach(r => {
              if (!deduped.some(d => d.id === r.id)) deduped.unshift(r);
            });
            return deduped;
          });
          if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
            syncReceiptsToOffline(businessId, finalizedReceipts).catch(() => {});
          }
        }

        if (combinedSold.size > 0 || legacyAbsoluteStocks.size > 0) {
          const changedProducts: Product[] = [];
          setSyncedProducts(prev => {
             const fresh = [...prev];
             combinedSold.forEach((units, productId) => {
               const idx = fresh.findIndex(p => p.id === productId);
               if (idx !== -1) {
                 const batchPatch = batchSaleUpdates.get(productId);
                 fresh[idx] = {
                   ...fresh[idx],
                   stock: (Number(fresh[idx].stock) || 0) - units,
                   ...(batchPatch ? { batches: batchPatch.batches, expiryDate: batchPatch.expiryDate } : {}),
                 };
                 changedProducts.push(fresh[idx]);
               }
             });
             legacyAbsoluteStocks.forEach((stockVal, productId) => {
               const idx = fresh.findIndex(p => p.id === productId);
               if (idx !== -1) {
                 fresh[idx] = { ...fresh[idx], stock: stockVal };
                 changedProducts.push(fresh[idx]);
               }
             });
             return fresh;
          });
          if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ && changedProducts.length > 0) {
            syncProductsToOffline(businessId, changedProducts).catch(() => {});
          }
        }

        if (consolidatedCust.size > 0) {
          setSyncedCustomers(prev => {
             const fresh = [...prev];
             consolidatedCust.forEach((cData, cId) => {
               const idx = fresh.findIndex(c => c.id === cId);
               if (idx !== -1) {
                 fresh[idx] = {
                   ...fresh[idx],
                   totalSpent: (Number(fresh[idx].totalSpent) || 0) + cData.totalSpent,
                   loyaltyPoints: cData.loyaltyPoints !== undefined ? cData.loyaltyPoints : fresh[idx].loyaltyPoints
                 };
               }
             });
             return fresh;
          });
        }

        // Flush progress live right now so the badge counts down immediately!
        await commitChunkSuccess(chunk.map(c => c.id));
      };

      // Execute each defined operation sequence loop
      for (const chunk of operationalSequence) {
        if (!isRealOnlineRef.current) {
          haltedByTransientError = true;
          lastErrorMessage = 'Connection dropped during sync.';
          break;
        }

        // ----------------------------------------------------------------
        // MODE A: The Sale Aggregation Pipeline (with automatic 1-by-1 fallback)
        // ----------------------------------------------------------------
        if (chunk[0].type === 'complete-sale') {
          try {
            await executeSaleChunk(chunk);
          } catch (chunkErr: any) {
            // If a multi-sale batch failed, fall back to executing each sale 1-by-1 so
            // one bad/conflicting sale never blocks or discards the other sales.
            if (chunk.length > 1) {
              console.warn(`⚠️ POS Queue :: ${chunk.length}-sale chunk failed (${chunkErr?.code || chunkErr?.message}). Falling back to 1-by-1 mode.`);
              let shouldAbortRun = false;
              for (const singleSale of chunk) {
                try {
                  await executeSaleChunk([singleSale]);
                } catch (singleErr: any) {
                  console.error(`❌ POS Queue Engine :: Single sale failed [${singleSale.id}]:`, singleErr);
                  const errCode = String(singleErr?.code || '');
                  const reason = describeQueueError(singleErr);
                  lastErrorMessage = reason;
                  const isPermanent = PERMANENT_FIRESTORE_CODES.has(errCode);
                  const isTransient = TRANSIENT_FIRESTORE_CODES.has(errCode) || /network|fetch|offline|timeout|timed out/i.test(reason);
                  const attempts = (queueActionFailuresRef.current.get(singleSale.id) || 0) + 1;
                  queueActionFailuresRef.current.set(singleSale.id, attempts);

                  if (isPermanent) {
                    await quarantineAction(singleSale, reason, errCode, false);
                    toast({
                      title: 'Sale Requires Attention',
                      description: `A queued sale was rejected by the server (${errCode}). Open the Sync Queue to inspect or retry it.`,
                      variant: 'destructive',
                    });
                    continue;
                  }
                  if (!isTransient && attempts >= 2) {
                    await quarantineAction(singleSale, reason, errCode, false);
                    continue;
                  }
                  if (attempts >= 4 && runSynced > 0) {
                    await quarantineAction(singleSale, reason, errCode, false);
                    continue;
                  }
                  haltedByTransientError = true;
                  shouldAbortRun = true;
                  break;
                }
                await yieldToMainThread(24);
              }
              if (shouldAbortRun) break;
            } else {
              const singleSale = chunk[0];
              console.error(`❌ POS Queue Engine :: Single sale failed [${singleSale.id}]:`, chunkErr);
              const errCode = String(chunkErr?.code || '');
              const reason = describeQueueError(chunkErr);
              lastErrorMessage = reason;
              const isPermanent = PERMANENT_FIRESTORE_CODES.has(errCode);
              const isTransient = TRANSIENT_FIRESTORE_CODES.has(errCode) || /network|fetch|offline|timeout|timed out/i.test(reason);
              const attempts = (queueActionFailuresRef.current.get(singleSale.id) || 0) + 1;
              queueActionFailuresRef.current.set(singleSale.id, attempts);

              if (isPermanent) {
                await quarantineAction(singleSale, reason, errCode, false);
                toast({
                  title: 'Sale Requires Attention',
                  description: `A queued sale was rejected by the server (${errCode}). Open the Sync Queue to inspect or retry it.`,
                  variant: 'destructive',
                });
                continue;
              }
              if (!isTransient && attempts >= 2) {
                await quarantineAction(singleSale, reason, errCode, false);
                continue;
              }
              if (attempts >= 4 && runSynced > 0) {
                await quarantineAction(singleSale, reason, errCode, false);
                continue;
              }
              haltedByTransientError = true;
              break;
            }
          }
          await yieldToMainThread(24);
          continue;
        }

        // ----------------------------------------------------------------
        // MODE A2: Batched Audit Logs (up to 25 per commit, duplicate-safe)
        // ----------------------------------------------------------------
        if (chunk[0].type === 'add-audit-log') {
          try {
            const auditBatch = writeBatch(firestore);
            for (const act of chunk) {
              const logDocId = act.id ? `audit_${act.id}` : undefined;
              const docRef = logDocId
                ? doc(firestore, 'businessInstances', businessId, 'auditLogs', logDocId)
                : doc(collection(firestore, 'businessInstances', businessId, 'auditLogs'));
              auditBatch.set(docRef, { ...act.payload, createdAt: serverTimestamp() });
            }
            await withTimeout(auditBatch.commit(), QUEUE_REQUEST_TIMEOUT_MS, `audit batch (${chunk.length})`);
            await commitChunkSuccess(chunk.map(a => a.id));
          } catch (auditBatchErr: any) {
            // Audit logs have `allow update: if false`, so retrying an already-written deterministic
            // `audit_${id}` throws `permission-denied`. Fall back 1-by-1 and discard benign duplicates.
            let shouldAbortRun = false;
            for (const act of chunk) {
              try {
                const logDocId = act.id ? `audit_${act.id}` : undefined;
                const docRef = logDocId
                  ? doc(firestore, 'businessInstances', businessId, 'auditLogs', logDocId)
                  : doc(collection(firestore, 'businessInstances', businessId, 'auditLogs'));
                await withTimeout(
                  setDoc(docRef, { ...act.payload, createdAt: serverTimestamp() }),
                  QUEUE_REQUEST_TIMEOUT_MS,
                  'add-audit-log',
                );
                await commitChunkSuccess([act.id]);
              } catch (singleAuditErr: any) {
                const errCode = String(singleAuditErr?.code || '');
                if (PERMANENT_FIRESTORE_CODES.has(errCode)) {
                  // Benign duplicate replay on immutable auditLogs collection — clear cleanly.
                  await commitChunkSuccess([act.id]);
                  continue;
                }
                lastErrorMessage = describeQueueError(singleAuditErr);
                haltedByTransientError = true;
                shouldAbortRun = true;
                break;
              }
            }
            if (shouldAbortRun) break;
          }
          await yieldToMainThread(24);
          continue;
        }
        
        // ----------------------------------------------------------------
        // MODE B: Single Secure Command (Inherits 100% of original logic)
        // ----------------------------------------------------------------
        const action = chunk[0];
        const rawBatch = writeBatch(firestore);
        let hasBatchWrites = false;
        const batch = {
          set: (...args: any[]) => {
            hasBatchWrites = true;
            return (rawBatch.set as any)(...args);
          },
          update: (...args: any[]) => {
            hasBatchWrites = true;
            return (rawBatch.update as any)(...args);
          },
          delete: (...args: any[]) => {
            hasBatchWrites = true;
            return (rawBatch.delete as any)(...args);
          },
          commit: () =>
            hasBatchWrites
              ? withTimeout(rawBatch.commit(), QUEUE_REQUEST_TIMEOUT_MS, `batch.commit (${action.type})`)
              : Promise.resolve(),
        };
        {
          try {
            /*
             * Nothing local happens until the server has agreed.
             *
             * Every case below used to mutate `syncedProducts` and the SQLite
             * mirror *inside* the switch, before `batch.commit()` had been
             * awaited — and the catch below treats a permanent rejection as a
             * success, discarding the action. So a delete the rules refused
             * still emptied both local stores, the product vanished from every
             * surface, and the only thing that ever contradicted that was the
             * 24-hour full sync putting it back. That is the "I delete it and it
             * comes back" report, and the ordering is the whole of it.
             *
             * It also fixes a quieter one: `add-product` appended
             * unconditionally, so a temporary failure (which leaves the action
             * pending and retried) appended the same row again on every attempt.
             * A post-commit effect runs exactly once.
             */
            let applyLocal: (() => void | Promise<void>) | null = null;

            switch (action.type) {
              case 'add-customer': {
                const cRef = doc(firestore, 'customers', action.payload.id);
                batch.set(cRef, { ...action.payload, lowercaseName: action.payload.name?.toLowerCase() || '', lowercaseEmail: action.payload.email?.toLowerCase() || '', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
                batch.set(doc(firestore, 'businessInstances', businessId, 'stats', 'overall'), { totalCustomers: increment(1) }, { merge: true });
                /*
                 * This was the only create case that seeded nothing locally.
                 * Once the action left the queue the customer was gone from the
                 * creating device until a delta pass fetched them back, and they
                 * reached the SQLite mirror only via the continuity effect after
                 * that — so a staff member who added someone at the till could
                 * not find them, and nor could anyone else until the next poll.
                 * `add-product` has always seeded; customers now match it.
                 */
                applyLocal = () => {
                  setSyncedCustomers(prev => (
                    prev.some(c => c.id === action.payload.id)
                      ? prev.map(c => (c.id === action.payload.id ? { ...c, ...action.payload } : c))
                      : [...prev, action.payload]
                  ));
                };
                break;
              }
              case 'update-customer': {
                const updateVals = { ...action.payload.values, updatedAt: serverTimestamp() };
                if (updateVals.name) updateVals.lowercaseName = updateVals.name.toLowerCase();
                if ('email' in updateVals) updateVals.lowercaseEmail = updateVals.email?.toLowerCase() || '';
                batch.update(doc(firestore, 'customers', action.payload.id), updateVals);
                applyLocal = () => {
                  setSyncedCustomers(prev => prev.map(c => c.id === action.payload.id ? { ...c, ...action.payload.values } : c));
                };
                break;
              }
              case 'delete-customer':
                batch.delete(doc(firestore, 'customers', action.payload.id));
                batch.set(doc(firestore, 'businessInstances', businessId, 'stats', 'overall'), { totalCustomers: increment(-1) }, { merge: true });
                applyLocal = () => {
                  setSyncedCustomers(prev => prev.filter(c => c.id !== action.payload.id));
                };
                break;
              case 'add-product':
                batch.set(doc(firestore, 'products', action.payload.id), { ...action.payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
                batch.set(doc(firestore, 'businessInstances', businessId, 'stats', 'overall'), { totalProducts: increment(1) }, { merge: true });
                applyLocal = () => {
                  setSyncedProducts(prev => (
                    prev.some(p => p.id === action.payload.id)
                      ? prev.map(p => (p.id === action.payload.id ? { ...p, ...action.payload } : p))
                      : [...prev, action.payload]
                  ));
                  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) syncProductToOffline(businessId, action.payload);
                };
                break;
              case 'bulk-add-products': {
                const items: any[] = Array.isArray(action.payload?.products) ? action.payload.products : [];
                items.forEach((prod: any) => {
                  if (!prod?.id) return;
                  batch.set(doc(firestore, 'products', prod.id), {
                    ...prod,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                });
                if (items.length > 0) {
                  batch.set(
                    doc(firestore, 'businessInstances', businessId, 'stats', 'overall'),
                    { totalProducts: increment(items.length) },
                    { merge: true },
                  );
                }
                applyLocal = () => {
                  if (items.length === 0) return;
                  setSyncedProducts(prev => {
                    const byId = new Map(prev.map(p => [p.id, p]));
                    items.forEach((prod: any) => {
                      if (prod?.id) byId.set(prod.id, { ...(byId.get(prod.id) || {}), ...prod });
                    });
                    return Array.from(byId.values());
                  });
                  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                    syncProductsToOffline(businessId, items);
                  }
                };
                break;
              }
              case 'delete-product':
                action.payload.productIds.forEach((id: string) => batch.delete(doc(firestore, 'products', id)));
                batch.set(doc(firestore, 'businessInstances', businessId, 'stats', 'overall'), { totalProducts: increment(-action.payload.productIds.length) }, { merge: true });
                applyLocal = async () => {
                  setSyncedProducts(prev => prev.filter(p => !action.payload.productIds.includes(p.id)));
                  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                    /*
                     * Awaited and checked. On desktop this mirror is the only
                     * durable product store, so a swallowed DELETE hydrates the
                     * product back onto the shelf at the next launch — the same
                     * resurrection, by a different route. The deletion
                     * reconciliation in `fetchFullProducts` repairs it on the next
                     * complete sync (the server set no longer holds the id), but
                     * the owner should hear that disk refused a write either way.
                     */
                    const purged = await deleteMultipleProductsFromOffline(action.payload.productIds);
                    if (!purged) {
                      reportAnomaly(
                        'product_cache_delete_failed',
                        `Deleted ${action.payload.productIds.length} product(s) from Firestore but the local SQLite mirror refused the DELETE. They will reappear on this device until the next full sync reconciles it.`,
                        { userId: user?.uid, businessId, details: { productIds: action.payload.productIds } }
                      );
                    }
                  }
                };
                break;
              case 'update-product': {
                const targetId = action.payload.productId;
                const values = action.payload.values || {};
                const hasStockField = values.stock !== undefined;

                if (hasStockField) {
                  /*
                   * Live-server transaction guard whenever `update-product` carries an
                   * absolute `stock` count (Stock Take, imports, or legacy queued writes):
                   * 1. Reads the LIVE Firestore product before writing so the ledger row
                   *    records the real `previousStock` and `diff` instead of comparing
                   *    against a stale device cache (which silently dropped ledger rows
                   *    when `cachedStock === values.stock` and created unlogged drift).
                   * 2. Guards against stale multi-field full-form replays (e.g. an older
                   *    offline Edit Product save flushing hours later after another device
                   *    already updated price/stock): drops untouched stale `stock` if the
                   *    server doc was modified after this action was queued.
                   */
                  const actionCreatedMs = Number((action as any).timestamp || 0);
                  const hasExplicitTx = queuedActionsRef.current.some(a => {
                    const aType = (a as any).action?.type || (a as any).type;
                    const aPayload = (a as any).action?.payload || (a as any).payload;
                    return aType === 'add-inventory-transaction' && aPayload?.productId === targetId;
                  });
                  let finalAppliedValues: Record<string, any> = { ...values };
                  let appliedStock: number | undefined = undefined;

                  await runTimedTransaction(async (transaction) => {
                    const productRef = doc(firestore, 'products', targetId);
                    const invTransRef = doc(firestore, 'inventory_transactions', `inv_auto_${action.id}`);

                    // Firestore requires ALL reads before ANY writes in a transaction.
                    const productSnap = await transaction.get(productRef);
                    if (!productSnap.exists()) return;
                    const invSnap = !action.payload.skipAutoStockLog && !hasExplicitTx
                      ? await transaction.get(invTransRef)
                      : null;

                    const serverData = productSnap.data();
                    const resolution = resolveQueuedProductUpdate({
                      actionValues: values,
                      actionTimestampMs: actionCreatedMs,
                      serverProduct: serverData,
                      forceAbsoluteStock: Boolean(action.payload.forceAbsoluteStock),
                    });

                    finalAppliedValues = resolution.fieldsToWrite;
                    appliedStock = resolution.appliedStock;

                    if (Object.keys(resolution.fieldsToWrite).length > 0) {
                      transaction.update(productRef, { ...resolution.fieldsToWrite, updatedAt: serverTimestamp() });
                    }

                    if (invSnap && !invSnap.exists() && resolution.ledgerDiff !== 0 && resolution.appliedStock !== undefined) {
                      const diff = resolution.ledgerDiff;
                      transaction.set(invTransRef, {
                        businessId,
                        productId: targetId,
                        productName: serverData.name || 'Product',
                        type: diff > 0 ? 'in' : 'out',
                        quantity: Math.abs(diff),
                        previousStock: resolution.liveStock,
                        closingStock: resolution.appliedStock,
                        date: serverTimestamp(),
                        recordedAt: serverTimestamp(),
                        notes: action.description || (diff > 0 ? `Stock restocked (+${diff})` : `Stock reduced (${diff})`),
                        referenceId: action.id || invTransRef.id,
                        createdBy: effectiveProfile?.name || currentUserProfile?.name || 'System'
                      });
                    }
                  });

                  applyLocal = () => {
                    const patch = { ...finalAppliedValues, ...(appliedStock !== undefined ? { stock: appliedStock } : {}) };
                    if (Object.keys(patch).length === 0) return;
                    setSyncedProducts(prev => prev.map(p => p.id === targetId ? { ...p, ...patch } : p));
                    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                      const current = syncedProductsRef.current.find(p => p.id === targetId);
                      if (current) syncProductToOffline(businessId, { ...current, ...patch });
                    }
                  };
                } else {
                  batch.update(doc(firestore, 'products', targetId), { ...values, updatedAt: serverTimestamp() });

                  applyLocal = () => {
                    setSyncedProducts(prev => prev.map(p => p.id === targetId ? { ...p, ...values } : p));
                    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                      // Through the ref, not the captured `syncedProducts`: the mirror
                      // write merges the queued values onto the row it finds, so a
                      // stale row would write stale sibling fields back to disk.
                      const current = syncedProductsRef.current.find(p => p.id === targetId);
                      if (current) syncProductToOffline(businessId, { ...current, ...values });
                    }
                  };
                }
                break;
              }
              case 'adjust-stock': {
                /*
                 * Relative stock adjustment ("add N units"), as opposed to
                 * `update-product`, which writes an absolute figure computed
                 * from whatever this device had cached. An absolute write from a
                 * stale cache silently erases sales that landed in between - the
                 * second Quick Restock on 6 October wrote back 22 while the true
                 * count was 19. `increment(delta)` composes with concurrent
                 * sales, and the journal read makes a replay a no-op instead of
                 * adding the delta twice.
                 */
                const delta = Number(action.payload.delta);
                if (!Number.isFinite(delta) || delta === 0) break;

                const productId = action.payload.productId;
                const currentProd = syncedProductsRef.current.find(p => p.id === productId);
                const productName = action.payload.productName || currentProd?.name || 'Product';

                const rawDate = action.payload.date;
                const parsedDate = rawDate ? new Date(rawDate) : null;
                const hasDate = !!parsedDate && !Number.isNaN(parsedDate.getTime());
                const dateVal = hasDate ? Timestamp.fromDate(parsedDate!) : serverTimestamp();
                const batchExpiryDate = action.payload.batchExpiryDate || undefined;
                const batchNumber = typeof action.payload.batchNumber === 'string' && action.payload.batchNumber.trim()
                  ? action.payload.batchNumber.trim()
                  : undefined;
                const batchCostPrice =
                  action.payload.batchCostPrice !== undefined && Number.isFinite(Number(action.payload.batchCostPrice))
                    ? Number(action.payload.batchCostPrice)
                    : undefined;
                const batchId = action.payload.batchId || `batch_${action.id}`;
                let appliedBatchPatch: { batches: ProductBatch[]; expiryDate: string | null } | null = null;

                await runTimedTransaction(async (transaction) => {
                  const journalRef = doc(firestore, 'inventory_transactions', `adjust_${action.id}`);
                  /*
                   * The journal row is written in this same transaction, so it
                   * existing means this adjustment already landed. Returning
                   * here is what stops a replay from adding the delta again.
                   */
                  const journalSnap = await transaction.get(journalRef);
                  if (journalSnap.exists()) return;

                  // Read the shelf count in the transaction, so the journal's
                  // closing balance is the count `increment(delta)` actually
                  // produced rather than whatever this device had cached.
                  const productRef = doc(firestore, 'products', productId);
                  const productSnap = await transaction.get(productRef);
                  const liveData = productSnap.exists() ? productSnap.data() : null;
                  const liveStock = liveData ? (Number(liveData.stock) || 0) : undefined;

                  const wantsBatch = Boolean(batchExpiryDate) || Boolean(batchNumber) || hasActiveBatches(liveData as any);
                  const productUpdate: Record<string, any> = {
                    stock: increment(delta),
                    updatedAt: dateVal,
                  };
                  if (liveData && wantsBatch) {
                    if (delta > 0) {
                      const batchRes = addBatchToProduct({
                        product: liveData as any,
                        quantity: delta,
                        expiryDate: batchExpiryDate,
                        batchNumber,
                        costPrice: batchCostPrice,
                        batchId,
                        now: hasDate ? parsedDate! : new Date(),
                        liveStockOverride: liveStock,
                      });
                      productUpdate.batches = batchRes.nextBatches;
                      productUpdate.expiryDate = batchRes.nextExpiryDate;
                      appliedBatchPatch = { batches: batchRes.nextBatches, expiryDate: batchRes.nextExpiryDate };
                    } else {
                      const batchRes = deductBatchesFEFO({
                        product: liveData as any,
                        quantitySold: Math.abs(delta),
                        liveStockOverride: liveStock,
                      });
                      productUpdate.batches = batchRes.nextBatches;
                      productUpdate.expiryDate = batchRes.nextExpiryDate;
                      appliedBatchPatch = { batches: batchRes.nextBatches, expiryDate: batchRes.nextExpiryDate };
                    }
                  }

                  transaction.update(productRef, productUpdate);

                  transaction.set(journalRef, {
                    businessId,
                    productId,
                    productName,
                    type: delta > 0 ? 'in' : 'out',
                    quantity: Math.abs(delta),
                    ...(liveStock !== undefined ? { previousStock: liveStock, closingStock: liveStock + delta } : {}),
                    ...(batchExpiryDate ? { batchExpiryDate } : {}),
                    ...(batchNumber ? { batchNumber } : {}),
                    date: dateVal,
                    // `date` can be backdated; this is when the row was written.
                    recordedAt: serverTimestamp(),
                    notes: action.description || `Stock adjustment (${delta > 0 ? '+' : ''}${delta})`,
                    referenceId: action.id,
                    createdBy: effectiveProfile?.name || currentUserProfile?.name || 'System'
                  });

                  const actorName = effectiveProfile?.name || currentUserProfile?.name || 'System';
                  const actorId = effectiveProfile?.id || user?.uid || '';
                  transaction.set(doc(firestore, 'businessInstances', businessId, 'auditLogs', `audit_${action.id}`), {
                    businessId,
                    userId: actorId,
                    userName: actorName,
                    actorId,
                    actorName,
                    userEmail: effectiveProfile?.email || currentUserProfile?.email || '',
                    userRole: effectiveProfile?.role || currentUserProfile?.role || '',
                    action: 'product.stock_adjustment',
                    entityType: 'Product',
                    entityId: productId,
                    entityName: productName,
                    details: {
                      entityName: productName,
                      ...(liveStock !== undefined ? { oldStock: liveStock, newStock: liveStock + delta } : {}),
                      ...(batchExpiryDate ? { batchExpiryDate } : {}),
                      ...(batchNumber ? { batchNumber } : {}),
                      adjustment: delta,
                      reason: action.description || `Stock adjustment (${delta > 0 ? '+' : ''}${delta})`
                    },
                    createdAt: dateVal
                  });
                });

                applyLocal = () => {
                  setSyncedProducts(prev => prev.map(p => p.id === productId ? {
                    ...p,
                    stock: (Number(p.stock) || 0) + delta,
                    ...(appliedBatchPatch ? { batches: appliedBatchPatch.batches, expiryDate: appliedBatchPatch.expiryDate } : {}),
                  } : p));
                  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                    const current = syncedProductsRef.current.find(p => p.id === productId);
                    if (current) {
                      syncProductToOffline(businessId, {
                        ...current,
                        stock: (Number(current.stock) || 0) + delta,
                        ...(appliedBatchPatch ? { batches: appliedBatchPatch.batches, expiryDate: appliedBatchPatch.expiryDate } : {}),
                      });
                    }
                  }
                };
                break;
              }
              case 'bulk-update-products': {
                action.payload.productIds.forEach((id: string) => {
                  batch.update(doc(firestore, 'products', id), { ...action.payload.values, updatedAt: serverTimestamp() });
                });

                // Automatic Stock Ledger Integrity for bulk updates
                if (action.payload.values?.stock !== undefined && !action.payload.skipAutoStockLog) {
                  const newStock = Number(action.payload.values.stock) || 0;
                  action.payload.productIds.forEach((id: string) => {
                    const currentProd = syncedProductsRef.current.find(p => p.id === id);
                    const oldStock = Number(currentProd?.stock) || 0;
                    const diff = newStock - oldStock;
                    if (diff !== 0) {
                      // One row per product, keyed by the action so a retry
                      // overwrites rather than duplicates.
                      const invTransRef = doc(firestore, 'inventory_transactions', `inv_auto_${action.id}_${id}`);
                      batch.set(invTransRef, {
                        businessId,
                        productId: id,
                        productName: currentProd?.name || 'Product',
                        type: diff > 0 ? 'in' : 'out',
                        quantity: Math.abs(diff),
                        previousStock: oldStock,
                        closingStock: newStock,
                        date: serverTimestamp(),
                        recordedAt: serverTimestamp(),
                        notes: action.description || `Bulk stock update (${diff > 0 ? '+' : ''}${diff})`,
                        referenceId: action.id || invTransRef.id,
                        createdBy: effectiveProfile?.name || currentUserProfile?.name || 'System'
                      });
                    }
                  });
                }

                applyLocal = () => {
                  setSyncedProducts(prev => prev.map(p => action.payload.productIds.includes(p.id) ? { ...p, ...action.payload.values } : p));
                  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                    action.payload.productIds.forEach((id: string) => {
                      // Through the ref, for the same reason as `update-product`.
                      const current = syncedProductsRef.current.find(p => p.id === id);
                      if (current) syncProductToOffline(businessId, { ...current, ...action.payload.values });
                    });
                  }
                };
                break;
              }
              case 'update-settings': {
                if (action.payload && Object.keys(action.payload).length > 0) {
                  batch.update(doc(firestore, 'businessInstances', businessId), action.payload);
                  applyLocal = async () => {
                    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ && business) {
                      const updatedBiz: any = { ...business };
                      Object.keys(action.payload).forEach((key) => {
                        if (key.includes('.')) {
                          const parts = key.split('.');
                          let curr: any = updatedBiz;
                          for (let i = 0; i < parts.length - 1; i++) {
                            curr[parts[i]] = { ...(curr[parts[i]] || {}) };
                            curr = curr[parts[i]];
                          }
                          curr[parts[parts.length - 1]] = action.payload[key];
                        } else {
                          updatedBiz[key] = action.payload[key];
                        }
                      });
                      await syncBusinessToOffline(updatedBiz);
                    }
                  };
                }
                break;
              }
              case 'add-audit-log': {
                const auditLogRef = collection(firestore, 'businessInstances', businessId, 'auditLogs');
                const logDocId = action.id ? `audit_${action.id}` : undefined;
                const docRef = logDocId ? doc(firestore, 'businessInstances', businessId, 'auditLogs', logDocId) : doc(auditLogRef);
                batch.set(docRef, { ...action.payload, createdAt: serverTimestamp() });
                break;
              }
              case 'add-inventory-transaction': {
                const invTransRef = collection(firestore, 'inventory_transactions');
                const txDocId = action.id ? `inv_${action.id}` : undefined;
                const docRef = txDocId ? doc(firestore, 'inventory_transactions', txDocId) : doc(invTransRef);
                /*
                 * `date` is the movement's business date and may be backdated by
                 * whoever queued it. Overwriting it with the write time here is
                 * what made a restock recorded for yesterday look newer than a
                 * sale that followed it. Keep the supplied date; `recordedAt`
                 * carries the write time that orders the ledger.
                 */
                const parsedDate = action.payload.date ? safeToDate(action.payload.date) : null;
                const dateVal = parsedDate && parsedDate.getTime() > 0
                  ? Timestamp.fromDate(parsedDate)
                  : serverTimestamp();
                batch.set(docRef, { ...action.payload, date: dateVal, recordedAt: serverTimestamp() });
                break;
              }
              case 'delete-receipt': {
                // Restock items and log inventory transactions
                if (action.payload.receipt) {
                  /*
                   * Aggregate per product before writing. A receipt can carry the
                   * same product on two lines; one journal row per product keeps
                   * the return costed as a single movement.
                   */
                  const restock = new Map<string, { name: string; quantity: number }>();
                  action.payload.receipt.items?.forEach((item: any) => {
                    if (!item.productId) return;
                    // A unit-conversion line moved `quantity × multiplier` off the
                    // shelf when it was sold, so a full void has to put that same
                    // number back - not the bare line quantity.
                    const quantity = (Number(item.quantity) || 0) * (Number(item.multiplier) || 1);
                    if (quantity <= 0) return;
                    const entry = restock.get(item.productId) || { name: item.name || 'Unknown', quantity: 0 };
                    entry.quantity += quantity;
                    restock.set(item.productId, entry);
                  });

                  await runTimedTransaction(async (transaction) => {
                    const receiptRef = doc(firestore, 'receipts', action.payload.receiptId);
                    /*
                     * The receipt's existence is the void's anchor. Reading it in
                     * the transaction means a replay - or a concurrent void from
                     * another device - sees it already gone and returns without
                     * restocking a second time.
                     */
                    const receiptSnap = await transaction.get(receiptRef);
                    if (!receiptSnap.exists()) return;

                    // All reads precede writes; the counts are needed for each
                    // return row's closing balance.
                    const balances = new Map<string, number>();
                    const liveProducts = new Map<string, Record<string, any>>();
                    for (const productId of restock.keys()) {
                      const productSnap = await transaction.get(doc(firestore, 'products', productId));
                      if (productSnap.exists()) {
                        const pData = productSnap.data();
                        balances.set(productId, Number(pData.stock) || 0);
                        liveProducts.set(productId, pData);
                      }
                    }

                    transaction.delete(receiptRef);

                    restock.forEach((entry, productId) => {
                      const previous = balances.get(productId);
                      const liveProd = liveProducts.get(productId);
                      if (liveProd && hasActiveBatches(liveProd as any)) {
                        const restored = restoreBatchesOnReturn({
                          product: liveProd as any,
                          quantityRestored: entry.quantity,
                          liveStockOverride: previous,
                        });
                        transaction.update(doc(firestore, 'products', productId), {
                          stock: increment(entry.quantity),
                          batches: restored.nextBatches,
                          expiryDate: restored.nextExpiryDate,
                          updatedAt: serverTimestamp(),
                        });
                      } else {
                        transaction.update(doc(firestore, 'products', productId), { 
                          stock: increment(entry.quantity), 
                          updatedAt: serverTimestamp() 
                        });
                      }

                      transaction.set(doc(firestore, 'inventory_transactions', `void_${action.payload.receiptId}_${productId}`), {
                        businessId,
                        productId,
                        productName: entry.name,
                        type: 'return',
                        quantity: entry.quantity,
                        ...(previous !== undefined ? { previousStock: previous, closingStock: previous + entry.quantity } : {}),
                        date: serverTimestamp(),
                        recordedAt: serverTimestamp(),
                        notes: action.payload.receipt.receiptNumber ? `Voided Sale (Receipt #${action.payload.receipt.receiptNumber})` : 'Voided Sale',
                        referenceId: action.payload.receiptId,
                        createdBy: currentUserProfile?.name || 'Unknown'
                      });
                    });
                  });
                }
                break;
              }
              case 'refund-receipt': {
                const {
                  receiptId,
                  refundRecord,
                  restockByProduct = [],
                  loyaltyPointsDelta = 0,
                } = action.payload || {};

                if (!receiptId || !refundRecord?.id) break;

                let syncedReceiptDoc: Receipt | null = null;
                let appliedRestocks: Array<{ productId: string; baseUnits: number; batches?: ProductBatch[]; expiryDate?: string | null }> = [];

                await runTimedTransaction(async (transaction) => {
                  const receiptRef = doc(firestore, 'receipts', receiptId);
                  const receiptSnap = await transaction.get(receiptRef);
                  if (!receiptSnap.exists()) return;

                  const liveReceipt = { id: receiptSnap.id, ...(receiptSnap.data() as any) } as Receipt;
                  const liveRefunds = Array.isArray(liveReceipt.refunds) ? liveReceipt.refunds : [];

                  // Idempotency guard: retries or multi-device replays never double-refund or double-restock.
                  if (liveRefunds.some((entry: any) => entry?.id === refundRecord.id)) {
                    syncedReceiptDoc = liveReceipt;
                    return;
                  }

                  const liveTotal = Math.max(0, Number(liveReceipt.total) || 0);
                  const liveRefunded = receiptRefundedAmount(liveReceipt);
                  const liveRemaining = Math.max(0, Math.round((liveTotal - liveRefunded) * 100) / 100);
                  if (liveRemaining <= 0) {
                    syncedReceiptDoc = liveReceipt;
                    return;
                  }

                  const appliedAmount = Math.round(Math.min(liveRemaining, Math.max(0, Number(refundRecord.amount) || 0)) * 100) / 100;
                  if (appliedAmount <= 0) return;

                  const liveBalanceBefore = receiptBalanceDue(liveReceipt);
                  const liveAmountPaid = receiptAmountPaid(liveReceipt);
                  const settlementMode: RefundSettlementMode =
                    refundRecord.settlementMode ??
                    (refundRecord.method === 'Debt Credit' ? 'deduct_debt' : 'cash_refund');
                  const debtReduced =
                    settlementMode === 'deduct_debt' && liveBalanceBefore > 0.009
                      ? Math.round(Math.min(liveBalanceBefore, appliedAmount) * 100) / 100
                      : 0;
                  const cashReturned = Math.round(Math.max(0, appliedAmount - debtReduced) * 100) / 100;

                  const cleanRecord: SaleRefundRecord = {
                    ...refundRecord,
                    amount: appliedAmount,
                    settlementMode,
                    debtReduced,
                    cashReturned,
                    method: debtReduced > 0 && cashReturned <= 0.009 ? 'Debt Credit' : refundRecord.method,
                  };
                  const nextRefundedAmount = Math.round(Math.min(liveTotal, liveRefunded + appliedAmount) * 100) / 100;
                  const updatedRefunds = [...liveRefunds, cleanRecord];
                  const candidateAfterRefund: Receipt = {
                    ...liveReceipt,
                    refundedAmount: nextRefundedAmount,
                    refunds: updatedRefunds,
                    amountPaid: liveAmountPaid,
                  };
                  const nextBalanceDue = receiptBalanceDue(candidateAfterRefund);
                  const nextStatus = receiptPaymentStatus({
                    ...candidateAfterRefund,
                    balanceDue: nextBalanceDue,
                  });

                  // All reads MUST precede writes inside a Firestore transaction.
                  const productBalances = new Map<string, number>();
                  const liveProducts = new Map<string, Record<string, any>>();
                  const validRestocks =
                    liveReceipt.stockDeducted !== false && Array.isArray(restockByProduct)
                      ? restockByProduct.filter((entry: any) => entry?.productId && Number(entry?.baseUnits) > 0)
                      : [];
                  for (const entry of validRestocks) {
                    const pSnap = await transaction.get(doc(firestore, 'products', entry.productId));
                    if (pSnap.exists()) {
                      const pData = pSnap.data();
                      productBalances.set(entry.productId, Number(pData.stock) || 0);
                      liveProducts.set(entry.productId, pData);
                    }
                  }

                  const linkedCustomerId =
                    liveReceipt.customer?.id && liveReceipt.customer.id !== 'walk-in'
                      ? liveReceipt.customer.id
                      : (liveReceipt.customerId && liveReceipt.customerId !== 'walk-in' ? liveReceipt.customerId : null);
                  let liveCustomerData: any = null;
                  if (linkedCustomerId) {
                    const cSnap = await transaction.get(doc(firestore, 'customers', linkedCustomerId));
                    if (cSnap.exists()) {
                      liveCustomerData = cSnap.data();
                    }
                  }

                  transaction.update(receiptRef, {
                    status: nextStatus,
                    refundedAmount: nextRefundedAmount,
                    refunds: updatedRefunds,
                    amountPaid: liveAmountPaid,
                    balanceDue: nextBalanceDue,
                    lastRefundedAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });

                  for (const entry of validRestocks) {
                    if (!productBalances.has(entry.productId)) continue;
                    const previous = productBalances.get(entry.productId)!;
                    const qty = Number(entry.baseUnits) || 0;
                    const liveProd = liveProducts.get(entry.productId);
                    let batchPatch: { batches: ProductBatch[]; expiryDate: string | null } | null = null;
                    if (liveProd && hasActiveBatches(liveProd as any)) {
                      const restored = restoreBatchesOnReturn({
                        product: liveProd as any,
                        quantityRestored: qty,
                        liveStockOverride: previous,
                      });
                      batchPatch = { batches: restored.nextBatches, expiryDate: restored.nextExpiryDate };
                      transaction.update(doc(firestore, 'products', entry.productId), {
                        stock: increment(qty),
                        batches: restored.nextBatches,
                        expiryDate: restored.nextExpiryDate,
                        updatedAt: serverTimestamp(),
                      });
                    } else {
                      transaction.update(doc(firestore, 'products', entry.productId), {
                        stock: increment(qty),
                        updatedAt: serverTimestamp(),
                      });
                    }
                    transaction.set(
                      doc(firestore, 'inventory_transactions', `refund_${cleanRecord.id}_${entry.productId}`),
                      {
                        businessId,
                        productId: entry.productId,
                        productName: entry.name || 'Unknown',
                        type: 'return',
                        quantity: qty,
                        previousStock: previous,
                        closingStock: previous + qty,
                        date: serverTimestamp(),
                        recordedAt: serverTimestamp(),
                        notes: liveReceipt.receiptNumber
                          ? `Sale Refund (Receipt #${liveReceipt.receiptNumber}) — ${cleanRecord.reason}`
                          : `Sale Refund — ${cleanRecord.reason}`,
                        referenceId: receiptId,
                        createdBy: cleanRecord.refundedByName || effectiveProfile?.name || currentUserProfile?.name || 'System',
                      },
                    );
                    appliedRestocks.push({
                      productId: entry.productId,
                      baseUnits: qty,
                      ...(batchPatch ? { batches: batchPatch.batches, expiryDate: batchPatch.expiryDate } : {}),
                    });
                  }

                  if (linkedCustomerId && liveCustomerData) {
                    const nextSpent = Math.max(0, Math.round(((Number(liveCustomerData.totalSpent) || 0) - appliedAmount) * 100) / 100);
                    const ptsToDeduct = Math.max(0, Math.floor(Number(loyaltyPointsDelta) || 0));
                    const nextPts = Math.max(0, (Number(liveCustomerData.loyaltyPoints) || 0) - ptsToDeduct);
                    transaction.update(doc(firestore, 'customers', linkedCustomerId), {
                      totalSpent: nextSpent,
                      loyaltyPoints: nextPts,
                      updatedAt: serverTimestamp(),
                    });
                  }

                  syncedReceiptDoc = {
                    ...liveReceipt,
                    status: nextStatus,
                    refundedAmount: nextRefundedAmount,
                    refunds: updatedRefunds,
                    amountPaid: liveAmountPaid,
                    balanceDue: nextBalanceDue,
                    lastRefundedAt: cleanRecord.createdAt,
                  };
                });

                // Record deterministic audit trail entry alongside the transaction
                batch.set(
                  doc(firestore, 'businessInstances', businessId, 'auditLogs', `audit_refund_${refundRecord.id}`),
                  {
                    businessId,
                    userId: effectiveProfile?.id || currentUserProfile?.id || user?.uid || 'system',
                    userName: refundRecord.refundedByName || effectiveProfile?.name || currentUserProfile?.name || 'Staff',
                    userEmail: effectiveProfile?.email || currentUserProfile?.email || user?.email || '',
                    userRole: effectiveProfile?.role || currentUserProfile?.role || 'staff',
                    action: 'sale.refund',
                    entityType: 'Receipt',
                    entityId: receiptId,
                    details: {
                      refundId: refundRecord.id,
                      receiptNumber: action.payload?.receiptNumber || receiptId,
                      amount: refundRecord.amount,
                      method: refundRecord.method,
                      reason: refundRecord.reason,
                      restock: Boolean(refundRecord.restock),
                      via: refundRecord.via || 'pos',
                      items: (refundRecord.items || []).map((i: any) => ({
                        name: i.name,
                        quantity: i.quantity,
                        unit: i.unit || null,
                        refundAmount: i.refundAmount,
                      })),
                    },
                    ...(activeBranchId && activeBranchId !== 'all' ? { branchId: activeBranchId } : {}),
                    createdAt: serverTimestamp(),
                  },
                );

                applyLocal = async () => {
                  if (syncedReceiptDoc) {
                    const updated = syncedReceiptDoc;
                    setSyncedReceipts(prev => {
                      const exists = prev.some(r => r.id === updated.id);
                      const next = exists ? prev.map(r => (r.id === updated.id ? updated : r)) : [updated, ...prev];
                      if (!isDesktopApp) {
                        try { secureStorage.setItem('pos_synced_receipts', next); } catch {}
                      }
                      return next;
                    });
                    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                      await syncReceiptsToOffline(businessId, [updated]);
                    }
                  }
                  if (appliedRestocks.length > 0) {
                    const restockMap = new Map(appliedRestocks.map(r => [r.productId, r]));
                    setSyncedProducts(prev =>
                      prev.map(p => {
                        const r = restockMap.get(p.id);
                        if (!r) return p;
                        return {
                          ...p,
                          stock: (Number(p.stock) || 0) + r.baseUnits,
                          ...(r.batches !== undefined ? { batches: r.batches, expiryDate: r.expiryDate ?? null } : {}),
                        };
                      })
                    );
                    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                      for (const r of appliedRestocks) {
                        const current = syncedProductsRef.current.find(p => p.id === r.productId);
                        if (current) {
                          await syncProductToOffline(businessId, {
                            ...current,
                            stock: (Number(current.stock) || 0) + r.baseUnits,
                            ...(r.batches !== undefined ? { batches: r.batches, expiryDate: r.expiryDate ?? null } : {}),
                          });
                        }
                      }
                    }
                  }
                };
                break;
              }
              case 'record-payment': {
                const { receiptId, receiptNumber, paymentRecord } = action.payload || {};
                if (!receiptId || !paymentRecord?.id) break;

                let syncedReceiptDoc: Receipt | null = null;

                await runTimedTransaction(async (transaction) => {
                  const receiptRef = doc(firestore, 'receipts', receiptId);
                  const receiptSnap = await transaction.get(receiptRef);
                  if (!receiptSnap.exists()) return;

                  const liveReceipt = { id: receiptSnap.id, ...(receiptSnap.data() as any) } as Receipt;
                  const livePayments = Array.isArray(liveReceipt.payments) ? liveReceipt.payments : [];

                  // Idempotency guard: retries or multi-device replays never double-credit a payment.
                  if (livePayments.some((entry: any) => entry?.id === paymentRecord.id)) {
                    syncedReceiptDoc = liveReceipt;
                    return;
                  }

                  const livePlan = buildPaymentPlan({
                    receipt: liveReceipt,
                    amount: Number(paymentRecord.amount) || 0,
                    method: paymentRecord.method || 'Cash',
                    note: paymentRecord.note,
                    paymentId: paymentRecord.id,
                    actor: {
                      id: paymentRecord.recordedBy || effectiveProfile?.id || currentUserProfile?.id || user?.uid || 'system',
                      name: paymentRecord.recordedByName || effectiveProfile?.name || currentUserProfile?.name || 'Staff',
                    },
                    via: paymentRecord.via || 'invoices',
                    now: safeToDate(paymentRecord.createdAt),
                  });

                  if (!livePlan.ok) {
                    syncedReceiptDoc = liveReceipt;
                    return;
                  }

                  const updatedPayments = [...livePayments, livePlan.paymentRecord];
                  transaction.update(receiptRef, {
                    status: livePlan.nextStatus,
                    amountPaid: livePlan.nextAmountPaid,
                    balanceDue: livePlan.nextBalanceDue,
                    payments: updatedPayments,
                    lastPaymentAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });

                  transaction.set(
                    doc(firestore, 'businessInstances', businessId, 'auditLogs', `audit_pay_${paymentRecord.id}`),
                    {
                      businessId,
                      userId: effectiveProfile?.id || currentUserProfile?.id || user?.uid || 'system',
                      userName: effectiveProfile?.name || currentUserProfile?.name || 'Staff',
                      userEmail: effectiveProfile?.email || currentUserProfile?.email || user?.email || '',
                      userRole: effectiveProfile?.role || currentUserProfile?.role || 'staff',
                      action: 'invoice.record_payment',
                      entityType: 'Receipt',
                      entityId: receiptId,
                      details: {
                        receiptNumber: receiptNumber || liveReceipt.receiptNumber || receiptId,
                        amount: livePlan.paymentRecord.amount,
                        method: livePlan.paymentRecord.method,
                        note: livePlan.paymentRecord.note || null,
                        previousPaid: receiptAmountPaid(liveReceipt),
                        nextAmountPaid: livePlan.nextAmountPaid,
                        nextBalanceDue: livePlan.nextBalanceDue,
                        nextStatus: livePlan.nextStatus,
                        via: livePlan.paymentRecord.via || 'invoices',
                      },
                      ...(activeBranchId && activeBranchId !== 'all' ? { branchId: activeBranchId } : {}),
                      createdAt: serverTimestamp(),
                    },
                  );

                  syncedReceiptDoc = {
                    ...liveReceipt,
                    status: livePlan.nextStatus,
                    amountPaid: livePlan.nextAmountPaid,
                    balanceDue: livePlan.nextBalanceDue,
                    payments: updatedPayments,
                    lastPaymentAt: livePlan.paymentRecord.createdAt,
                  };
                });

                applyLocal = async () => {
                  if (!syncedReceiptDoc) return;
                  const finalDoc = syncedReceiptDoc;
                  setSyncedReceipts(prev => {
                    const next = prev.map(r => (r.id === receiptId ? finalDoc : r));
                    if (!isDesktopApp) {
                      try { secureStorage.setItem('pos_synced_receipts', next); } catch {}
                    }
                    return next;
                  });
                  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                    await syncReceiptsToOffline(businessId, [finalDoc]);
                  }
                };
                break;
              }
              case 'mark-receipt-paid': {
                const { receiptId, receiptNumber } = action.payload || {};
                if (!receiptId) break;
                batch.update(doc(firestore, 'receipts', receiptId), {
                  status: 'paid',
                  balanceDue: 0,
                  updatedAt: serverTimestamp(),
                });
                batch.set(
                  doc(firestore, 'businessInstances', businessId, 'auditLogs', `audit_paid_${action.id}`),
                  {
                    businessId,
                    userId: effectiveProfile?.id || currentUserProfile?.id || user?.uid || 'system',
                    userName: effectiveProfile?.name || currentUserProfile?.name || 'Staff',
                    userEmail: effectiveProfile?.email || currentUserProfile?.email || user?.email || '',
                    userRole: effectiveProfile?.role || currentUserProfile?.role || 'staff',
                    action: 'invoice.mark_paid',
                    entityType: 'Receipt',
                    entityId: receiptId,
                    details: { receiptNumber: receiptNumber || receiptId },
                    ...(activeBranchId && activeBranchId !== 'all' ? { branchId: activeBranchId } : {}),
                    createdAt: serverTimestamp(),
                  },
                );
                applyLocal = async () => {
                  let updatedDoc: Receipt | null = null;
                  setSyncedReceipts(prev => {
                    const next = prev.map(r => {
                      if (r.id !== receiptId) return r;
                      updatedDoc = { ...r, status: 'paid' };
                      return updatedDoc;
                    });
                    if (!isDesktopApp) {
                      try { secureStorage.setItem('pos_synced_receipts', next); } catch {}
                    }
                    return next;
                  });
                  if (updatedDoc && typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
                    await syncReceiptsToOffline(businessId, [updatedDoc]);
                  }
                };
                break;
              }
              case 'add-expense': {
                const expId = action.payload?.id || `exp_${action.id}`;
                const { id: _ignoreId, ...expFields } = action.payload || {};
                const parsedDate = expFields.date ? safeToDate(expFields.date) : null;
                const dateVal = parsedDate && parsedDate.getTime() > 0 ? Timestamp.fromDate(parsedDate) : serverTimestamp();
                batch.set(doc(firestore, 'expenses', expId), {
                  ...expFields,
                  businessId,
                  date: dateVal,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                batch.set(
                  doc(firestore, 'businessInstances', businessId, 'auditLogs', `audit_exp_${action.id}`),
                  {
                    businessId,
                    userId: effectiveProfile?.id || currentUserProfile?.id || user?.uid || 'system',
                    userName: effectiveProfile?.name || currentUserProfile?.name || 'Staff',
                    userEmail: effectiveProfile?.email || currentUserProfile?.email || user?.email || '',
                    userRole: effectiveProfile?.role || currentUserProfile?.role || 'staff',
                    action: 'expense.create',
                    entityType: 'Expense',
                    entityId: expId,
                    details: {
                      amount: expFields.amount,
                      category: expFields.category,
                      description: expFields.description,
                      paymentMethod: expFields.paymentMethod,
                    },
                    ...(expFields.branchId ? { branchId: expFields.branchId } : {}),
                    createdAt: serverTimestamp(),
                  },
                );
                break;
              }
            }

            await batch.commit();
            await applyLocal?.();
            await commitChunkSuccess([action.id]);

            // Webhook dispatches
            if (action.type === 'update-product') dispatchWebhooksForProducts(new Set([action.payload.productId]));
            if (action.type === 'adjust-stock') dispatchWebhooksForProducts(new Set([action.payload.productId]));
            if (action.type === 'bulk-update-products') dispatchWebhooksForProducts(new Set(action.payload.productIds));
            if (action.type === 'delete-receipt' && action.payload.receipt?.items) {
               const rIds = new Set<string>();
               action.payload.receipt.items.forEach((i: any) => i.productId && rIds.add(i.productId));
               dispatchWebhooksForProducts(rIds);
            }
            if (action.type === 'refund-receipt' && Array.isArray(action.payload?.restockByProduct)) {
               const rIds = new Set<string>();
               action.payload.restockByProduct.forEach((i: any) => i?.productId && rIds.add(i.productId));
               if (rIds.size > 0) dispatchWebhooksForProducts(rIds);
            }

          } catch (singularErr: any) {
            console.error(`❌ Standalone sync step failed [${action.type}]:`, singularErr);

            const errCode = String(singularErr?.code || '');
            const reason = describeQueueError(singularErr);
            lastErrorMessage = reason;
            const isPermanentError = PERMANENT_FIRESTORE_CODES.has(errCode);
            const isTransientError = TRANSIENT_FIRESTORE_CODES.has(errCode) || /network|fetch|offline|timeout|timed out/i.test(reason);
            const attempts = (queueActionFailuresRef.current.get(action.id) || 0) + 1;
            queueActionFailuresRef.current.set(action.id, attempts);

            if (isPermanentError) {
              // Benign duplicate replay on immutable auditLogs collection
              if (action.type === 'add-audit-log') {
                await commitChunkSuccess([action.id]);
                continue;
              }
              console.warn(`⚠️ Permanent Firestore rejection for ${action.type} [ID: ${action.id}]. Discarding to unblock queue.`);
              await commitChunkSuccess([action.id]);

              reportAnomaly(
                `queued_write_rejected_${action.type}`,
                `Firestore refused a queued ${action.type} with code "${errCode || 'unknown'}": ${singularErr?.message || 'no message'}. The action was discarded, so this write is lost.`,
                {
                  userId: effectiveProfile?.id || user?.uid,
                  businessId,
                  details: {
                    actionType: action.type,
                    errorCode: errCode || 'unknown',
                    role: effectiveProfile?.role ?? null,
                    manageInventory: effectiveProfile?.permissions?.manage_inventory ?? null,
                    entityIds: action.payload?.productIds ?? action.payload?.productId ?? action.payload?.receiptId ?? action.payload?.id ?? null,
                  },
                }
              );

              toast({
                title: rejectionTitle(action.type),
                description: `${rejectionBody(action.type)} (${errCode || 'rejected by server'})`,
                variant: "destructive"
              });
              continue;
            }

            // Head-of-line poison guard: non-network/payload crashes (2 attempts) or single-item
            // deadlocks when other items already succeeded (4 attempts) get quarantined so the rest
            // of the queue keeps flowing instead of stalling forever.
            if ((!isTransientError && attempts >= 2) || (attempts >= 4 && runSynced > 0)) {
              await quarantineAction(action, reason, errCode, false);
              continue;
            }

            haltedByTransientError = true;
            break;
          }
          await yieldToMainThread(24);
        }
      }

      // Reset any remaining in-flight markers in the ref back to 'pending' (without
      // touching React state when nothing committed — avoids pointless re-renders & AES writes!)
      queuedActionsRef.current = queuedActionsRef.current.map(a =>
        a.status === 'processing' ? { ...a, status: 'pending' as const } : a
      );

      if (haltedByTransientError) {
        if (runSynced === 0) {
          queueStallPassesRef.current += 1;
          if (queueStallPassesRef.current === 3) {
            reportAnomaly(
              'queue_sync_stalled',
              `Sync queue stalled for 3 consecutive passes (${pending.length} pending, 0 uploaded). Last error: ${lastErrorMessage || 'unknown'}`,
              {
                userId: effectiveProfile?.id || user?.uid,
                businessId,
                details: {
                  pendingCount: pending.length,
                  headActionType: pending[0]?.type ?? null,
                  lastError: lastErrorMessage,
                  platform: isNativeApp() ? 'native' : 'web',
                },
              }
            );
          }
        }
        const backoffIdx = Math.min(queueBackoffAttemptRef.current, QUEUE_BACKOFF_SCHEDULE_MS.length - 1);
        const delayMs = QUEUE_BACKOFF_SCHEDULE_MS[backoffIdx];
        queueBackoffAttemptRef.current = Math.min(queueBackoffAttemptRef.current + 1, QUEUE_BACKOFF_SCHEDULE_MS.length - 1);
        const nextRetryAt = Date.now() + delayMs;
        setQueueSyncProgress({
          total: runTotal,
          synced: runSynced,
          lastError: lastErrorMessage || 'Waiting for a stable connection…',
          nextRetryAt,
        });
        queueRetryTimerRef.current = setTimeout(() => {
          queueRetryTimerRef.current = null;
          processQueueRef.current?.();
        }, delayMs);
      } else {
        setQueueSyncProgress({ total: 0, synced: 0, lastError: null, nextRetryAt: null });
      }

    } finally {
      isProcessingQueueRef.current = false;
      setIsQueueProcessing(false);
    }
  }, [firestore, businessId, currentUserProfile, offlineProfile, initialBusiness, offlineBusiness, toast, isRealOnline, user, isImpersonating]);

  useEffect(() => {
    processQueueRef.current = processQueue;
  }, [processQueue]);

  const removeFromQueue = useCallback((id: string) => {
    queueActionFailuresRef.current.delete(id);
    queuedActionsRef.current = queuedActionsRef.current.filter(a => a.id !== id);
    setQueuedActions(prev => prev.filter(a => a.id !== id));
    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
      removeActionFromOfflineQueue(id).catch(() => {});
    }
  }, []);

  const clearFailedActions = useCallback(() => {
    const failedIds = queuedActionsRef.current
      .filter(a => a.status === 'failed' && actionBelongsToBusiness(a, businessId))
      .map(a => a.id);
    if (failedIds.length === 0) return;
    const failedSet = new Set(failedIds);
    failedIds.forEach(id => queueActionFailuresRef.current.delete(id));
    queuedActionsRef.current = queuedActionsRef.current.filter(a => !failedSet.has(a.id));
    setQueuedActions(prev => prev.filter(a => !failedSet.has(a.id)));
    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
      removeActionsFromOfflineQueue(failedIds).catch(() => {});
    }
  }, [businessId]);

  const retryFailedActions = useCallback(() => {
    const failedIds = queuedActionsRef.current
      .filter(a => a.status === 'failed' && actionBelongsToBusiness(a, businessId))
      .map(a => a.id);
    if (failedIds.length === 0) {
      processQueue({ manual: true });
      return;
    }
    const failedSet = new Set(failedIds);
    failedIds.forEach(id => queueActionFailuresRef.current.delete(id));
    queuedActionsRef.current = queuedActionsRef.current.map(a =>
      failedSet.has(a.id) ? { ...a, status: 'pending' as const, errorMessage: undefined } : a
    );
    setQueuedActions(prev =>
      prev.map(a =>
        failedSet.has(a.id) ? { ...a, status: 'pending' as const, errorMessage: undefined } : a
      )
    );
    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
      failedIds.forEach(id => updateOfflineQueueActionStatus(id, 'pending').catch(() => {}));
    }
    setTimeout(() => processQueueRef.current?.({ manual: true }), 50);
  }, [businessId, processQueue]);

  const updateQueuedAction = useCallback((id: string, updates: Partial<QueuedAction>) => {
    queuedActionsRef.current = queuedActionsRef.current.map(a => (a.id === id ? { ...a, ...updates } : a));
    setQueuedActions(prev => prev.map(a => (a.id === id ? { ...a, ...updates } : a)));
  }, []);


  const addToQueue = useCallback((action: any, description: string) => {
    if (!resolveSubscriptionActive(business)) {
      toast({ variant: 'destructive', title: 'Action Blocked', description: 'This business is no longer active.' });
      return null;
    }

    if (isCoreFeatureBlocked(business)) {
      toast({
        variant: 'destructive',
        title: 'Trial Expired (Read-Only Mode)',
        description: 'Your free Pro trial or plan has expired. Please upgrade to a paid plan to record sales and make changes.',
      });
      return null;
    }
    
    // --- RBAC Permission Check ---
    const effectiveProfile = currentUserProfile || offlineProfile;
    const permissions = effectiveProfile?.permissions || {};
    const userRole = effectiveProfile?.role;
    const isSuperAdmin = effectiveProfile?.email === 'belloimam431@gmail.com';
    
    // Debug Log to catch the culprit
    if (action.type === 'complete-sale' || action.type === 'add-product' || action.type === 'update-product' || action.type === 'adjust-stock' || action.type === 'delete-product') {
      console.log(`[POS RBAC] Checking action: ${action.type}`, {
        userRole,
        permissions,
        isSuperAdmin,
        isProfileReady
      });
    }

    if (!isSuperAdmin && isProfileReady) {
      const permOpts = { businessOwnerId: business?.ownerId };
      // 1. Record Sales / Invoice Settlement & Partial-Payment Collection check
      if ((action.type === 'complete-sale' || action.type === 'mark-receipt-paid' || action.type === 'record-payment') && !hasUserPermission(effectiveProfile, 'record_sales', permOpts)) {
        console.warn(`[POS RBAC] Blocked ${action.type} due to missing record_sales permission`);
        toast({ variant: 'destructive', title: 'Permission Denied', description: 'You do not have permission to record sales or settle invoices.' });
        return null;
      }
      
      // 2. Manage Inventory check (respects both explicit grants/revokes AND role defaults)
      const inventoryActions = ['add-product', 'bulk-add-products', 'update-product', 'adjust-stock', 'delete-product', 'bulk-update-products'];
      if (inventoryActions.includes(action.type) && !hasUserPermission(effectiveProfile, 'manage_inventory', permOpts)) {
        console.warn(`[POS RBAC] Blocked ${action.type} due to missing manage_inventory permission`);
        toast({ variant: 'destructive', title: 'Permission Denied', description: 'You do not have permission to manage inventory.' });
        return null;
      }

      // 3. Customer Management check
      const customerActions = ['add-customer', 'update-customer', 'delete-customer'];
      if (customerActions.includes(action.type) && !hasUserPermission(effectiveProfile, 'view_customers', permOpts)) {
        console.warn(`[POS RBAC] Blocked ${action.type} due to missing view_customers permission`);
        toast({ variant: 'destructive', title: 'Permission Denied', description: 'You do not have permission to manage customers.' });
        return null;
      }

      // 4. Void / Delete / Refund Receipt check
      if ((action.type === 'delete-receipt' || action.type === 'refund-receipt') && !hasUserPermission(effectiveProfile, 'void_sales', permOpts)) {
        console.warn(`[POS RBAC] Blocked ${action.type} due to missing void_sales permission`);
        toast({ variant: 'destructive', title: 'Permission Denied', description: 'You do not have permission to void or refund sales.' });
        return null;
      }
    }
    // --- End RBAC Check ---

    // Automatically inject activeBranchId if a specific branch is selected
    const updatedPayload = { ...action.payload };
    if (activeBranchId && activeBranchId !== 'all') {
      if (action.type === 'complete-sale') {
        if (updatedPayload.receiptData && !updatedPayload.receiptData.branchId) {
          updatedPayload.receiptData = {
            ...updatedPayload.receiptData,
            branchId: activeBranchId
          };
        }
      } else if (action.type === 'add-product') {
        if (!updatedPayload.branchId) {
          updatedPayload.branchId = activeBranchId;
        }
      } else if (action.type === 'bulk-add-products') {
        if (Array.isArray(updatedPayload.products)) {
          updatedPayload.products = updatedPayload.products.map((p: any) =>
            p && !p.branchId ? { ...p, branchId: activeBranchId } : p,
          );
        }
      } else if (action.type === 'add-customer' || action.type === 'add-expense') {
        if (!updatedPayload.branchId) {
          updatedPayload.branchId = activeBranchId;
        }
      }
    }
    const actionWithBranch = { ...action, payload: updatedPayload };

    // Deduplication Shield: Never allow duplicate complete-sale actions with the same receipt ID
    if (action.type === 'complete-sale' && updatedPayload?.receiptData?.id) {
      const receiptId = updatedPayload.receiptData.id;
      const alreadyQueued = queuedActionsRef.current.some(
        a => a.type === 'complete-sale' && (a.payload?.receiptData?.id === receiptId || a.payload?.id === receiptId)
      );
      if (alreadyQueued) {
        console.warn(`[POS Queue] Prevented duplicate complete-sale queueing for receipt ${receiptId}`);
        return null;
      }
    }

    const id = uuidv4();
    const newAction: QueuedAction = { ...actionWithBranch, description, id, timestamp: Date.now(), status: 'pending' };
    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ && businessId) saveActionToOfflineQueue(newAction, businessId).catch(console.error);
    
    setQueuedActions(prev => [...prev, newAction]);
    queuedActionsRef.current = [...queuedActionsRef.current, newAction];

    // Advance referral qualification phase to 'products_added' for referred businesses
    if (action.type === 'add-product' && business?.referredBy && !business.referredBy.rewardClaimed && user) {
      user.getIdToken().then(token => {
        advanceReferralPhase({ idToken: token, phase: 'products_added' }).catch(() => {});
      }).catch(() => {});
    }
    
    // Proactive Sync: If online and not currently waiting on backoff, trigger processQueue in the next tick
    if (isRealOnline && !queueRetryTimerRef.current) {
        setTimeout(() => processQueueRef.current?.(), 100);
    }
    
    return id;
  }, [businessId, business, toast, processQueue, currentUserProfile, isRealOnline, activeBranchId, user]);

  const addProductWithImage = useCallback(async (productData: any, imageFile: File | null) => {
    const limit = productLimit(business);
    if (limit !== Infinity && (products?.length ?? 0) >= limit) {
      toast({
        variant: 'destructive',
        title: 'Product Limit Reached',
        description: `Your current plan allows up to ${limit.toLocaleString()} products. Please upgrade to add more.`,
      });
      return;
    }

    let imageUrl = productData.imageUrl || '';
    
    if (imageFile && typeof navigator !== 'undefined' && navigator.onLine) {
      const formData = new FormData();
      formData.append('file', imageFile);
      try {
        const response = await fetch(`${apiBase()}/api/upload`, { method: 'POST', body: formData });
        const result = await response.json();
        if (response.ok && result.url) {
          imageUrl = result.url;
        } else {
          console.error("ImageKit upload failed:", result.error);
        }
      } catch (error) {
        console.error("Failed to upload image to ImageKit:", error);
      }
    }
    
    const description = `Added product: ${productData.name}`;
    
    addToQueue({
      type: 'add-product',
      payload: { 
        ...productData,
        imageUrl,
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
    }, description);

    toast({
      title: "Product Saved",
      description: `${productData.name} has been added and will sync when online.`,
    });
  }, [addToQueue, business, products?.length, toast]);

  const resetPOS = useCallback(async () => {
    setCart([]); setSelectedCustomer(null); setDiscount(0); setTaxRate(0); setPaymentMethod('Cash'); setSplitPayments([]);
    setAmountReceived(0); setIsPartialPayment(false); setPartialPaymentAmount(0);
    setIncludePreviousBalance(true);
    setPricingTierState('retail');
    secureStorage.removeItem(POS_CART_KEY); 
    secureStorage.removeItem(POS_CUSTOMER_KEY);
    secureStorage.removeItem(POS_PRICING_TIER_KEY);
  }, []);

  const nuclearReset = useCallback(async (clearBusinessId?: string) => {
    /*
     * Stays set until the SQLite wipe has actually finished. `clearAllTables` is
     * awaited now; it used to be fire-and-forget and not transactional, which is
     * how rows from a finished impersonation survived on disk.
     */
    isResettingRef.current = true;
    try {
      await resetPOS();
      setQueuedActions([]);
      // The IndexedDB queue fallback goes with `idb.clear()` below; clear the latch
      // too, or the next successful localStorage write would try to remove a key
      // that is already gone.
      queueFallbackActiveRef.current = false;
      setSyncedProducts([]); 
      setSyncedCustomers([]); 
      setSyncedReceipts([]);
      setSyncedUsers([]);
      setSyncedAuditLogs([]);
      setOfflineProfile(null);
      setOfflineBusiness(null);
      setOfflineStats(null);
      idb.clear();
      
      // Clear all secure storage keys to avoid bleeding data between logins
      secureStorage.removeItem('pos_synced_products');
      secureStorage.removeItem('pos_synced_customers');
      secureStorage.removeItem('pos_synced_receipts');
      secureStorage.removeItem('pos_synced_users');
      secureStorage.removeItem('pos_synced_audit_logs');
      secureStorage.removeItem(USER_PROFILE_KEY);
      secureStorage.removeItem(BUSINESS_INSTANCE_KEY);
      secureStorage.removeItem('pos_offline_stats');
      secureStorage.removeItem('pos_last_synced_timestamp');
      // The owner marker is deliberately *left standing*.
      //
      // `idb.clear()` above is async and is not awaited, so the hydration effect
      // can read IndexedDB before the clear lands. Keeping the outgoing business
      // stamped means the next hydration sees a marker that disagrees with the
      // new business and refuses the cache outright, instead of racing an
      // unfinished wipe. A stale marker over an emptied cache is harmless: empty
      // is exactly what makes the backfills run.
      
      // Clear all sync metadata from localStorage to trigger a fresh full sync on next login
      if (typeof window !== 'undefined') {
        try {
          Object.keys(localStorage).forEach(key => {
            if (key.startsWith('zeneva_sync_metadata_')) {
              localStorage.removeItem(key);
            }
          });
        } catch (e) {
          console.error("Failed to clear sync metadata from localStorage:", e);
        }
      }
      
      if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
        await clearAllTables(clearBusinessId);
      }
    } finally {
      isResettingRef.current = false;
    }
  }, [resetPOS]);

  const searchCustomers = useCallback(async (term: string) => {
    if (!term.trim()) return [];
    const lower = term.toLowerCase().trim();
    const isOnline = isRealOnline;
    
    let local: Customer[] = [];
    if (customers && customers.length > 0) {
      local = customers.filter(c => c.name?.toLowerCase().includes(lower) || c.email?.toLowerCase().includes(lower) || c.phone?.includes(term) || c.code?.toLowerCase().includes(lower));
    }
    
    if (!user || !businessId || !firestore || !isOnline) return local.slice(0, 20);
    try {
      const q = (field: string) => query(collection(firestore, 'customers'), where('businessId', '==', businessId), where(field, '>=', lower), where(field, '<=', lower + '\uf8ff'), limit(20));
      const [nameSnap, emailSnap] = await Promise.all([getDocs(q('lowercaseName')), getDocs(q('lowercaseEmail'))]);
      const combined = [...local, ...nameSnap.docs.map(d => ({ ...d.data() as any, id: d.id } as Customer)), ...emailSnap.docs.map(d => ({ ...d.data() as any, id: d.id } as Customer))];
      return Array.from(new Map(combined.map(item => [item.id, item])).values()).slice(0, 20);
    } catch { return local.slice(0, 20); }
  }, [businessId, firestore, customers, isFullSyncingCustomers, user, isRealOnline]);

  const searchCustomersByField = useCallback(async (field: string, value: string) => {
    if (!value) return [];
    const isOnline = isRealOnline;
    
    if (customers && customers.length > 0) {
      const local = customers.filter(c => (c as any)[field] === value);
      if (local.length > 0 || !isOnline) return local;
    }
    
    if (!user || !businessId || !firestore || !isOnline) return [];
    try {
      const q = query(collection(firestore, 'customers'), where('businessId', '==', businessId), where(field, '==', value), limit(50));
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as Customer));
    } catch { return []; }
  }, [businessId, firestore, customers, isRealOnline]);

  /**
   * Is this person already on file? Asked of the server, before a create.
   *
   * This is the direct fix for the duplicate-customer reports. Staff at a second
   * till could not find a customer a colleague had just added — there is no
   * realtime listener on `customers`, and until the foreground poll existed the
   * delta sync ran once per session — so they typed the person in again. The
   * `add-customer` path now asks Firestore first and shows what it finds.
   *
   * Three equality queries, run in parallel: code, phone, then name. Equality
   * filters on separate fields are served by merging single-field indexes, so
   * **none of these needs a composite index** — the same reason
   * `searchCustomersByField` above works. Cost is a floor of three reads per
   * customer creation, which is the cheapest thing in this file and buys the one
   * check that actually prevents the duplicate.
   *
   * Ordered by how much the match proves, because the caller shows the strongest
   * first and the wording has to match the evidence:
   *
   *  - `code`  — the shop's own identifier. A collision is a certainty, never a
   *              question, in the same way a barcode match is in the importer.
   *  - `phone` — near-certain in practice. Normalised through the health module
   *              so `08031234567` and `+2348031234567` are one number; the
   *              *query* has to use the raw string, so both forms are tried.
   *  - `email` — certain when it is a real address. Placeholder
   *              `@zeneva-import.local` addresses are skipped: they identify
   *              nobody, and matching on one would offer to merge two unrelated
   *              people who both came in through the old CSV importer.
   *  - `name`  — a question, not an answer. Two people really are called Musa
   *              Ibrahim, so this is surfaced as "is this the same person?" and
   *              never blocks the create.
   *
   * Failure is silent and returns `[]` on purpose. This runs in front of a create
   * the user has already asked for; if the lookup cannot run — offline, refused,
   * timed out — the right outcome is to let them save, not to hold their customer
   * hostage to a duplicate check. A visible duplicate can be merged later; a
   * cashier who cannot record a customer is stuck at the till.
   */
  const findExistingCustomer = useCallback(async (candidate: {
    name?: string;
    phone?: string;
    email?: string;
    code?: string;
  }): Promise<CustomerDuplicateMatch[]> => {
    if (!user || !businessId || !firestore || !isRealOnline) return [];

    const code = normalizeCode(candidate.code);
    const phoneKey = normalizePhone(candidate.phone);
    const nameKey = normalizeName(candidate.name);
    const email = realEmail({ email: candidate.email || '' })?.toLowerCase() || '';

    if (!code && !phoneKey && !nameKey && !email) return [];

    const byId = new Map<string, CustomerDuplicateMatch>();
    /*
     * Strongest evidence wins when the same document matches twice. Recording a
     * phone hit as a name hit because the name query happened to run last would
     * downgrade a near-certain duplicate into a question.
     */
    const rank: Record<CustomerDuplicateMatch['on'], number> = { code: 4, phone: 3, email: 2, name: 1 };
    const record = (docs: Customer[], on: CustomerDuplicateMatch['on']) => {
      for (const c of docs) {
        const existing = byId.get(c.id);
        if (!existing || rank[on] > rank[existing.on]) byId.set(c.id, { customer: c, on });
      }
    };

    const runEquality = async (field: string, value: string): Promise<Customer[]> => {
      try {
        const snap = await getDocs(query(
          collection(firestore, 'customers'),
          where('businessId', '==', businessId),
          where(field, '==', value),
          limit(10),
        ));
        return snap.docs.map(d => ({ ...d.data(), id: d.id } as Customer));
      } catch {
        return [];
      }
    };

    try {
      /*
       * The raw phone as typed *and* the normalised key, because `phone` is stored
       * exactly as somebody typed it — there is no `normalizedPhone` field to
       * query. Two shapes catch the overwhelming majority: what this user typed,
       * and the bare national number another user probably typed.
       */
      const phoneValues = Array.from(new Set([
        candidate.phone?.trim(),
        phoneKey,
        phoneKey ? `0${phoneKey}` : '',
        phoneKey ? `+234${phoneKey}` : '',
      ].filter((v): v is string => !!v)));

      const [codeHits, emailHits, nameHits, ...phoneHitSets] = await Promise.all([
        code ? runEquality('code', candidate.code!.trim()) : Promise.resolve([]),
        email ? runEquality('lowercaseEmail', email) : Promise.resolve([]),
        nameKey ? runEquality('lowercaseName', (candidate.name || '').toLowerCase().trim()) : Promise.resolve([]),
        ...phoneValues.map(v => runEquality('phone', v)),
      ]);

      record(nameHits, 'name');
      record(emailHits, 'email');
      phoneHitSets.forEach(hits => record(hits, 'phone'));
      record(codeHits, 'code');

      /*
       * The name query is an exact match on `lowercaseName`, which misses the
       * reordered and punctuated variants the health module normalises away
       * ("Imam Bello" against "Bello Imam"). Re-check every hit through
       * `normalizeName` so a name reported as a match really is one under the
       * same rule the Health tab uses — one definition of "same name", not two.
       */
      const matches = Array.from(byId.values()).filter(m => {
        if (m.on !== 'name') return true;
        return normalizeName(m.customer.name) === nameKey;
      });

      return matches.sort((a, b) => rank[b.on] - rank[a.on]);
    } catch {
      return [];
    }
  }, [businessId, firestore, user, isRealOnline]);

  const searchProducts = useCallback(async (term: string) => {
    if (!term.trim()) return [];
    const lower = term.toLowerCase().trim();
    const isOnline = isRealOnline;

    if (products && products.length > 0) {
      const local = products.filter(p =>
        smartSearchMatch(p.name, term) ||
        smartSearchMatch(p.sku, term) ||
        smartSearchMatch(p.barcode, term) ||
        smartSearchMatch(p.category, term)
      );
      if (local.length >= 10 || !isOnline) return local.slice(0, 30);
    }
    
    if (!user || !businessId || !firestore || !isOnline) return [];
    try {
      const q = query(collection(firestore, 'products'), where('businessId', '==', businessId), where('lowercaseName', '>=', lower), where('lowercaseName', '<=', lower + '\uf8ff'), limit(60));
      const snap = await getDocs(q);
      const docs = snap.docs.map(doc => ({ ...doc.data(), id: doc.id } as Product));
      const scoped = branchScopesBusiness
        ? docs.filter(p => recordBelongsToBranch(p.branchId, activeBranchId, activeBranchId === businessId))
        : docs;
      return scoped.slice(0, 30);
    } catch { return []; }
  }, [businessId, firestore, products, isSyncing, isRealOnline, branchScopesBusiness, activeBranchId]);

  const searchProductsByField = useCallback(async (field: string, value: string) => {
    if (!value) return [];
    const isOnline = isRealOnline;
    
    if (products && products.length > 0) {
      const local = products.filter(p => (p as any)[field] === value);
      if (local.length > 0 || !isOnline) return local;
    }
    
    if (!user || !businessId || !firestore || !isOnline) return [];
    try {
      const q = query(collection(firestore, 'products'), where('businessId', '==', businessId), where(field, '==', value), limit(100));
      const snap = await getDocs(q);
      const docs = snap.docs.map(d => ({ ...d.data(), id: d.id } as Product));
      return branchScopesBusiness
        ? docs.filter(p => recordBelongsToBranch(p.branchId, activeBranchId, activeBranchId === businessId))
        : docs;
    } catch { return []; }
  }, [businessId, firestore, products, isRealOnline, branchScopesBusiness, activeBranchId]);

  const findProductBySku = useCallback(async (sku: string) => {
    if (!sku) return null;
    const isOnline = isRealOnline;
    
    if (products && products.length > 0) {
      const local = products.find(p => p.sku === sku);
      if (local) return local;
    }
    
    if (!user || !businessId || !firestore || !isOnline) return null;
    try {
      // Fetch up to 20 so cloned catalogs sharing an SKU across branches still
      // resolve cleanly to the active branch's own product document.
      const q = query(collection(firestore, 'products'), where('businessId', '==', businessId), where('sku', '==', sku), limit(20));
      const snap = await getDocs(q);
      if (snap.empty) return null;
      const docs = snap.docs.map(d => ({ ...d.data(), id: d.id } as Product));
      const scoped = branchScopesBusiness
        ? docs.filter(p => recordBelongsToBranch(p.branchId, activeBranchId, activeBranchId === businessId))
        : docs;
      return scoped[0] || null;
    } catch { return null; }
  }, [businessId, firestore, products, isRealOnline, branchScopesBusiness, activeBranchId]);

  const fetchDetailedAnalytics = useCallback(async (from: Date, to: Date) => {
    if (!getAuth().currentUser || !businessId || !firestore) return { revenue: 0, count: 0, customers: 0 };
    
    let result = { revenue: 0, count: 0, customers: 0 };
    let uniqueCustomerIds = new Set<string>();

    // For a specific sub-branch, compute from already branch-filtered receipts state
    const isSubBranch = activeBranchId && activeBranchId !== 'all' && activeBranchId !== businessId;
    if (isSubBranch) {
      const fromTime = from.getTime();
      const toTime = to.getTime();
      const targetReceipts = (receipts || []).filter(r => {
        const rt = safeToDate(r.createdAt).getTime();
        return rt >= fromTime && rt <= toTime;
      });
      result.revenue = targetReceipts.reduce((acc, r) => acc + r.total, 0);
      result.count = targetReceipts.length;
      targetReceipts.forEach(r => { if (r.customer?.id) uniqueCustomerIds.add(r.customer.id); });
      result.customers = uniqueCustomerIds.size;
      return result;
    }

    let onlineSucceeded = false;
    const isOnline = isRealOnline;
    if (isOnline) {
      try {
        const q = query(
          collection(firestore, "receipts"),
          where("businessId", "==", businessId),
          where("createdAt", ">=", safeToDate(from)),
          where("createdAt", "<=", safeToDate(to))
        );
        
        // 100% Accurate Aggregation for Big Numbers
        const aggregateSnap = await getAggregateFromServer(q, {
          totalRevenue: sum('total'),
          totalOrders: count()
        });
        
        result.revenue = aggregateSnap.data().totalRevenue || 0;
        result.count = aggregateSnap.data().totalOrders || 0;
        
        // Compute exact unique buyers without a 5,000-doc cliff:
        // Reuse local syncedReceipts when it already covers all orders in range (0 extra reads);
        // otherwise walk Firestore in 2,500-doc pages via `startAfter`.
        const fromMs = from.getTime();
        const toMs = to.getTime();
        const localInRange = syncedReceipts.filter(r => {
          const rt = safeToDate(r.createdAt).getTime();
          return rt >= fromMs && rt <= toMs;
        });
        if (result.count > 0 && localInRange.length >= result.count) {
          localInRange.forEach(r => {
            if (r.customer?.id) uniqueCustomerIds.add(r.customer.id);
          });
        } else if (result.count > 0) {
          const PAGE_SIZE = 2500;
          let cursor: any = null;
          while (true) {
            const pagedQ = cursor
              ? query(q, orderBy("createdAt", "desc"), startAfter(cursor), limit(PAGE_SIZE))
              : query(q, orderBy("createdAt", "desc"), limit(PAGE_SIZE));
            const docSnap = await getDocs(pagedQ);
            if (docSnap.empty) break;
            docSnap.docs.forEach(d => {
              const cId = d.data().customer?.id;
              if (cId) uniqueCustomerIds.add(cId);
            });
            if (docSnap.docs.length < PAGE_SIZE) break;
            cursor = docSnap.docs[docSnap.docs.length - 1];
          }
        }
        result.customers = uniqueCustomerIds.size;
        onlineSucceeded = true;
      } catch (err) {
        console.error("fetchDetailedAnalytics online failed:", err);
      }
    }

    // Fallback 1: SQLite (Tauri) — uncapped indexed range scan (only when online fetch failed/offline)
    if (!onlineSucceeded && result.count === 0) {
      const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
      if (isTauri) {
        try {
          const filtered = await getCachedReceiptsInRange(
            businessId,
            Math.floor(from.getTime() / 1000),
            Math.ceil(to.getTime() / 1000),
            0,
          );
          if (filtered && filtered.length > 0) {
            result.revenue = filtered.reduce((acc, r) => acc + (Number(r.total) || 0), 0);
            result.count = filtered.length;
            uniqueCustomerIds.clear();
            filtered.forEach(r => { if (r.customer?.id) uniqueCustomerIds.add(r.customer.id); });
            result.customers = uniqueCustomerIds.size;
          }
        } catch (err) {
          console.error("fetchDetailedAnalytics SQLite fallback failed:", err);
        }
      }
    }

    // Fallback 2: State / SecureStorage receipts (Web/PWA)
    if (!onlineSucceeded && result.count === 0) {
      const targetReceipts = syncedReceipts.length > 0 ? syncedReceipts : (receipts || []);
      if (targetReceipts && targetReceipts.length > 0) {
        const fromTime = from.getTime();
        const toTime = to.getTime();
        const filtered = targetReceipts.filter(r => {
          const rt = safeToDate(r.createdAt).getTime();
          return rt >= fromTime && rt <= toTime;
        });
        result.revenue = filtered.reduce((acc, r) => acc + r.total, 0);
        result.count = filtered.length;
        uniqueCustomerIds.clear();
        filtered.forEach(r => { if (r.customer?.id) uniqueCustomerIds.add(r.customer.id); });
        result.customers = uniqueCustomerIds.size;
      }
    }

    // 🚨 Inject ALL Pending Offline Sales into metrics to guarantee immediate 100% consistent accuracy!
    const fromTime = from.getTime();
    const toTime = to.getTime();
    
    queuedActions.filter(a => a.type === 'complete-sale' && a.status === 'pending').forEach(action => {
      const receipt = action.payload.receiptData;
      if (receipt) {
        const rDate = safeToDate(receipt.createdAt || new Date(action.timestamp));
        const rTime = rDate.getTime();
        if (rTime >= fromTime && rTime <= toTime) {
          result.revenue += (receipt.total || 0);
          result.count += 1;
          if (receipt.customer?.id) {
            uniqueCustomerIds.add(receipt.customer.id);
          }
        }
      }
    });
    
    result.customers = uniqueCustomerIds.size;

    return result;
  }, [businessId, firestore, syncedReceipts, receipts, user, queuedActions, isRealOnline, activeBranchId]);

  const isWholesaleEnabled = business?.settings?.wholesaleEnabled === true;
  const isPartialPaymentsEnabled = business?.settings?.allowPartialPayments === true;

  // If Partial Payments is turned off in Settings while a cashier had toggled it mid-checkout, reset cleanly.
  useEffect(() => {
    if (!business) return;
    if (!isPartialPaymentsEnabled && isPartialPayment) {
      setIsPartialPayment(false);
      setPartialPaymentAmount(0);
    }
  }, [business, isPartialPaymentsEnabled, isPartialPayment]);

  const canUseWholesalePricing = useMemo(() => {
    if (!isWholesaleEnabled) return false;
    const activeProfile = currentUserProfile || profile || offlineProfile;
    if (!activeProfile) return true;
    const isAdminOrOwner = activeProfile.role === 'admin' || business?.ownerId === activeProfile.id;
    if (isAdminOrOwner) return true;
    return activeProfile.permissions?.allow_wholesale_pricing !== false;
  }, [isWholesaleEnabled, currentUserProfile, profile, offlineProfile, business?.ownerId]);

  // If Wholesale Mode is turned off in Settings while a session still had
  // 'wholesale' cached in storage, force back to Retail cleanly.
  useEffect(() => {
    if (!business) return;
    if (!isWholesaleEnabled && pricingTier === 'wholesale') {
      setPricingTierState('retail');
      secureStorage.setItem(POS_PRICING_TIER_KEY, 'retail');
      setCart(prev => (prev.length === 0 ? prev : repriceCartForTier(prev, products, 'retail')));
    }
  }, [business, isWholesaleEnabled, pricingTier, products]);

  const setPricingTier = useCallback((nextTier: PricingTier) => {
    if (nextTier === 'wholesale' && !canUseWholesalePricing) {
      toast({
        variant: 'destructive',
        title: 'Wholesale Pricing Restricted',
        description: 'Ask a manager or admin to enable wholesale pricing for your account.',
      });
      return;
    }
    setPricingTierState(nextTier);
    secureStorage.setItem(POS_PRICING_TIER_KEY, nextTier);
    setCart(prev => {
      if (prev.length === 0) return prev;
      return repriceCartForTier(prev, products, nextTier);
    });
  }, [canUseWholesalePricing, products, toast]);

  const selectCustomer = useCallback((customer: Customer | null) => {
    setSelectedCustomer(customer);
    setIncludePreviousBalance(true);
    if (customer && isWholesaleCustomer(customer) && canUseWholesalePricing && pricingTier !== 'wholesale') {
      setPricingTierState('wholesale');
      secureStorage.setItem(POS_PRICING_TIER_KEY, 'wholesale');
      setCart(prev => (prev.length === 0 ? prev : repriceCartForTier(prev, products, 'wholesale')));
      toast({
        title: 'Wholesale Pricing Active',
        description: `Switched to wholesale rates for ${customer.name}.`,
      });
    }
  }, [canUseWholesalePricing, pricingTier, products, toast]);

  const addToCart = useCallback((product: Product, unitName?: string, multiplier?: number, priceOverride?: number, selectedSerialNumber?: string) => {
    const safeMultiplier = normalizeMultiplier(multiplier);
    const cartItemId = getCartItemId({ product, unit: unitName, selectedSerialNumber });
    const isService = product.categoryType === 'service';
    const existingItem = cart.find(item => getCartItemId(item) === cartItemId);
    const newQuantity = (existingItem?.quantity || 0) + 1;
    const otherBaseUnitsInCart = getProductCartBaseUnits(cart, product.id, cartItemId);
    const totalQuantityInBaseUnit = otherBaseUnitsInCart + (newQuantity * safeMultiplier);

    if (!isService && totalQuantityInBaseUnit > (product.stock || 0)) {
        if (business?.settings?.allowBackorders ?? true) {
            toast({ title: existingItem ? 'Backorder recorded' : 'Backorder started', description: `${product.name} is out of stock. Recording as debt.`, variant: 'backorder' as any });
        } else {
            toast({ title: 'Out of stock', description: `Cannot add ${product.name}. Backorders are disabled.`, variant: 'destructive' });
            return;
        }
    }

    // Resolve the official catalog price for this unit & active pricing tier (Retail or Wholesale).
    // Passing a configured UoM/wholesale price is NOT a manual cashier price override —
    // only a price that differs from the active tier's catalog price flags `isPriceOverride`.
    const catalogUnitPrice = resolveCatalogUnitPrice(product, unitName, safeMultiplier, pricingTier);
    const explicitPrice = unitName
      ? sanitizeOptionalUomPrice(priceOverride)
      : (priceOverride !== undefined && Number.isFinite(priceOverride) && priceOverride >= 0 ? priceOverride : undefined);
    const effectiveUnitPrice = explicitPrice !== undefined ? explicitPrice : catalogUnitPrice;
    const isManualPriceOverride = explicitPrice !== undefined && Math.abs(explicitPrice - catalogUnitPrice) > 0.001;

    setCart(prev => {
      const exists = prev.find(item => getCartItemId(item) === cartItemId);
      if (exists) return prev.map(item => getCartItemId(item) === cartItemId ? { ...item, quantity: item.quantity + 1 } : item);
      const finalProduct = effectiveUnitPrice !== product.price ? { ...product, price: effectiveUnitPrice } : product;
      return [...prev, { 
        product: finalProduct, 
        quantity: 1, 
        unit: unitName, 
        multiplier: safeMultiplier,
        priceTier: pricingTier,
        isPriceOverride: isManualPriceOverride,
        originalPrice: catalogUnitPrice,
        selectedSerialNumber
      }];
    });
  }, [toast, cart, business?.settings?.allowBackorders, pricingTier]);

  const removeFromCart = useCallback((cartItemId: string) => setCart(prev => prev.filter(item => getCartItemId(item) !== cartItemId)), []);

  const updateQuantity = useCallback((cartItemId: string, quantity: number) => {
    // Reject non-finite values before the `<= 0` check: `NaN <= 0` is `false`
    // in JS, which would otherwise store `quantity: NaN`, poison `total` to
    // `NaN`, and serialize as `"total": null` when parked.
    if (!Number.isFinite(quantity)) return;
    if (quantity <= 0) { removeFromCart(cartItemId); return; }
    
    // Stock Check for Backorder Notification (including other units of the same product in cart)
    const item = cart.find(i => getCartItemId(i) === cartItemId);
    if (item && item.product.categoryType !== 'service') {
        const multiplier = normalizeMultiplier(item.multiplier);
        const otherBaseUnits = getProductCartBaseUnits(cart, item.product.id, cartItemId);
        if (otherBaseUnits + (quantity * multiplier) > (item.product.stock || 0)) {
            if (business?.settings?.allowBackorders ?? true) {
                toast({
                    title: 'Entering Backorder',
                    description: `You are requesting more than the ${item.product.stock || 0} units available. This will be recorded as debt.`,
                    variant: 'backorder' as any
                });
            } else {
                toast({
                    title: 'Out of stock',
                    description: `Cannot update quantity for ${item.product.name}. Backorders are disabled.`,
                    variant: 'destructive'
                });
                return;
            }
        }
    }

    setCart(prev => prev.map(item => getCartItemId(item) === cartItemId ? { ...item, quantity } : item));
  }, [removeFromCart, cart, toast, business?.settings?.allowBackorders]);

  const updateCartItemPrice = useCallback((cartItemId: string, newPrice?: number, newCostPrice?: number, overrideNote?: string) => {
    const validPrice = newPrice !== undefined && Number.isFinite(newPrice) && newPrice >= 0 ? newPrice : undefined;
    const validCost = newCostPrice !== undefined && Number.isFinite(newCostPrice) && newCostPrice >= 0 ? newCostPrice : undefined;
    setCart(prev => prev.map(item => {
      if (getCartItemId(item) === cartItemId) {
        const refOriginalPrice = item.originalPrice ?? item.product.price;
        const priceChanged = validPrice !== undefined && Math.abs(validPrice - refOriginalPrice) > 0.001;
        return {
          ...item,
          isPriceOverride: validPrice !== undefined ? priceChanged : item.isPriceOverride,
          product: validPrice !== undefined ? { ...item.product, price: validPrice } : item.product,
          costPriceOverride: validCost,
          priceOverrideNote: overrideNote,
        };
      }
      return item;
    }));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  // --- Effects ---
  useEffect(() => { setIsMounted(true); }, []);
  useEffect(() => { secureStorage.setItem(POS_CART_KEY, cart); }, [cart]);
  useEffect(() => { secureStorage.setItem(POS_CUSTOMER_KEY, selectedCustomer); }, [selectedCustomer]);
  useEffect(() => { secureStorage.setItem(POS_TAX_RATE_KEY, taxRate); }, [taxRate]);
  useEffect(() => { secureStorage.setItem(POS_DISCOUNT_KEY, discount); }, [discount]);
  useEffect(() => { secureStorage.setItem(POS_PAYMENT_METHOD_KEY, paymentMethod); }, [paymentMethod]);
  useEffect(() => { secureStorage.setItem(POS_AUTO_PRINT_KEY, autoPrint); }, [autoPrint]);
  // The five bulk collections used to be written here as well as in the guarded
  // effects near the top of the provider. This copy was unguarded, so on desktop
  // it put the multi-megabyte blobs straight back into localStorage and undid
  // both the quota fix and the reclaim below. SQLite is the durable store there.
  useEffect(() => { secureStorage.setItem(POS_HELD_SALES_KEY, heldSales); }, [heldSales]);
  // `pos_queued_actions` used to be written here a second time as well. It is
  // persisted by the guarded effect near the top of the provider, which also
  // mirrors it to IndexedDB; a bare duplicate here only re-ran the localStorage
  // write without the mirror.

  // Background online-to-offline syncing effects for instant offline availability on all pages
  useEffect(() => {
    if (initialProducts && initialProducts.length > 0) {
      setSyncedProducts(prev => {
        const merged = [...prev];
        const existingIds = new Set(merged.map(p => p.id));
        initialProducts.forEach(p => {
          const idx = merged.findIndex(m => m.id === p.id);
          if (idx !== -1) merged[idx] = p;
          else merged.push(p);
        });
        return merged;
      });
    }
  }, [initialProducts]);

  useEffect(() => {
    if (initialCustomers && initialCustomers.length > 0) {
      setSyncedCustomers(prev => {
        const merged = [...prev];
        const existingIds = new Set(merged.map(c => c.id));
        initialCustomers.forEach(c => {
          const idx = merged.findIndex(m => m.id === c.id);
          if (idx !== -1) merged[idx] = c;
          else merged.push(c);
        });
        return merged;
      });
    }
  }, [initialCustomers]);

  useEffect(() => {
    if (initialReceipts && initialReceipts.length > 0) {
      setSyncedReceipts(prev => {
        const merged = [...prev];
        const existingIds = new Set(merged.map(r => r.id));
        initialReceipts.forEach(r => {
          const idx = merged.findIndex(m => m.id === r.id);
          if (idx !== -1) merged[idx] = r;
          else merged.push(r);
        });
        return merged;
      });
    }
  }, [initialReceipts]);

  useEffect(() => {
    if (initialStats) {
      setOfflineStats(initialStats);
      secureStorage.setItem('pos_offline_stats', initialStats);
    }
  }, [initialStats]);
  
  useEffect(() => {
    if (!isMounted || !businessId || hydratedBusinessIdRef.current === businessId) return;
    const targetBusinessId = businessId;
    if (hydratedBusinessIdRef.current && hydratedBusinessIdRef.current !== targetBusinessId) {
      setIsCacheHydrated(false);
    }
    hydratedBusinessIdRef.current = targetBusinessId;

    /*
     * Before reading a single row: does the global-key cache belong to *this*
     * business?
     *
     * This is the first point in the lifecycle where the question can be asked —
     * `businessId` is derived from the (possibly impersonated) profile, which is
     * not available to the state initialisers above. A blob left behind by
     * another business must be dropped rather than trusted, because the backfills
     * below skip whenever the cache looks populated.
     *
     * If the marker is missing entirely, we must also purge to prevent
     * leaking cross-tenant data. 
     */
    const cacheOwner = secureStorage.getItem<string>(CACHE_OWNER_KEY);
    const cacheWasForeign = !cacheOwner || cacheOwner !== targetBusinessId;
    if (cacheWasForeign) {
      purgeOwnedCaches();
      // The initialisers may already have seeded another business's rows into
      // memory. Clearing storage alone would leave them on screen.
      setSyncedProducts([]);
      setSyncedCustomers([]);
      setSyncedReceipts([]);
      setSyncedUsers([]);
      setSyncedAuditLogs([]);
      setOfflineBusiness(null);
      setOfflineStats(null);
    }
    secureStorage.setItem(CACHE_OWNER_KEY, targetBusinessId);

    const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
    if (isTauri) {
      const isStillCurrent = () => hydratedBusinessIdRef.current === targetBusinessId;

      // 1. Load Queue
      getOfflineQueue(targetBusinessId).then(queue => {
        if (!isStillCurrent()) return;
        if (queue.length > 0) {
          const existingIds = new Set(queuedActionsRef.current.map(p => p.id));
          const additions = queue.filter(a => !existingIds.has(a.id));
          if (additions.length > 0) {
            queuedActionsRef.current = [...queuedActionsRef.current, ...additions];
            setQueuedActions(prev => {
              const seen = new Set(prev.map(p => p.id));
              return [...prev, ...queue.filter(a => !seen.has(a.id))];
            });
          }
          if (isRealOnlineRef.current) processQueueRef.current?.();
        }
      });

      // 2. Hydrate POS from SQLite IMMEDIATELY — every reader filters foreign
      //    payloads in memory (`belongsToTenant`), so we never block cold-start
      //    POS rendering behind `purgeForeignRows`'s 10 full-table write scans.
      //
      // Each read also reclaims the localStorage blob it supersedes, but only
      // once SQLite has actually returned rows for this business - so there is
      // never a moment where the data lives in neither store. This frees the
      // quota on installs upgrading from the build that wrote both.
      const reclaim = (key: string, hasRows: boolean) => {
        if (isDesktopApp && hasRows) secureStorage.removeItem(key);
      };

      const readProductsWithRetry = async () => {
        const first = await getCachedProductsResult(targetBusinessId);
        if (first.ok) return first;
        // One short retry absorbs transient startup locks (antivirus / previous window closing).
        await new Promise((resolve) => setTimeout(resolve, 300));
        return getCachedProductsResult(targetBusinessId);
      };

      // Phase 1 (POS-critical): Hydrate products, business, and staff first so POS
      // paints immediately without competing with thousands of historical receipts/audit logs.
      Promise.all([
        readProductsWithRetry().then(({ ok, rows }) => {
          if (!isStillCurrent()) return;
          if (rows.length > 0) {
            setSyncedProducts(rows);
            setProductSyncError(null);
          }
          if (!ok) {
            setProductSyncError('cache');
            reportAnomaly(
              'product_cache_unreadable',
              'The local SQLite product mirror could not be read. On desktop it is the only product store, so the POS starts with an empty catalogue until a re-sync lands.',
              { userId: user?.uid, businessId: targetBusinessId }
            );
          }
          reclaim('pos_synced_products', rows.length > 0);
        }),
        getCachedBusiness(targetBusinessId).then(async (b) => {
          if (!isStillCurrent()) return;
          let resolvedBusiness = b;
          if (!resolvedBusiness && !cacheWasForeign) {
            const fromIdb = await idb.get<BusinessInstance>(BUSINESS_INSTANCE_KEY).catch(() => null);
            if (fromIdb && fromIdb.id === targetBusinessId) {
              resolvedBusiness = fromIdb;
            }
          }
          if (resolvedBusiness && isStillCurrent()) {
            setOfflineBusiness(resolvedBusiness);
            if (!isImpersonationBoot()) {
              secureStorage.setItem(BUSINESS_INSTANCE_KEY, resolvedBusiness);
            }
          }
        }),
        getCachedUsers(targetBusinessId).then(u => {
          if (!isStillCurrent()) return;
          if (u.length > 0) setSyncedUsers(u);
          reclaim('pos_synced_users', u.length > 0);
        }),
      ])
        // Phase 2 (Ledgers & history): Hydrate customers, receipts, audit logs, and stats right after.
        .then(() => {
          if (!isStillCurrent()) return;
          return Promise.all([
            getCachedCustomersResult(targetBusinessId).then(({ ok, rows }) => {
              if (!isStillCurrent()) return;
              if (rows.length > 0) setSyncedCustomers(rows);
              /*
               * Same reasoning as products just above: on desktop this table is the
               * only place the customer book lives once `reclaim` has dropped the
               * localStorage blob, so an unreadable store has to be distinguishable
               * from an empty one. `reclaim` is deliberately skipped on failure —
               * throwing away the blob because SQLite happened to be locked is how a
               * shop loses its customers outright rather than for one session.
               */
              if (!ok) {
                customerCacheUnreadableRef.current = true;
                reportAnomaly(
                  'customer_cache_unreadable',
                  'The local SQLite customer mirror could not be read. Staff will not find existing customers at the till and may create duplicates until a re-sync lands.',
                  { userId: user?.uid, businessId: targetBusinessId }
                );
              } else {
                reclaim('pos_synced_customers', rows.length > 0);
              }
            }),
            getCachedReceipts(targetBusinessId, 0).then(r => {
              if (!isStillCurrent()) return;
              if (r.length > 0) setSyncedReceipts(r);
              reclaim('pos_synced_receipts', r.length > 0);
            }),
            getCachedAuditLogs(targetBusinessId).then(l => {
              if (!isStillCurrent()) return;
              if (l.length > 0) {
                setSyncedAuditLogs(
                  l.sort((a: AuditLog, b: AuditLog) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime())
                );
              }
              reclaim('pos_synced_audit_logs', l.length > 0);
            }),
            getCachedStats(targetBusinessId).then(s => { if (s && isStillCurrent()) setOfflineStats(s); }),
          ]);
        })
        .then(async () => {
          if (!isStillCurrent()) return;
          /*
           * SQLite could not be opened at all, so none of the reads above
           * hydrated anything — fall back to the IndexedDB mirror.
           *
           * This is the branch that was missing, and its absence is why a desktop
           * till came up with an empty catalogue: the shell had no working store
           * of any kind (SQLite built with no driver, localStorage gated on
           * `!isDesktopApp`, IndexedDB gated on `!isNativeApp()`), so relaunching
           * offline showed "couldn't load your products" with no way back short of
           * a reconnect. IndexedDB is the right fallback rather than localStorage:
           * it has no 5MB cliff to fall off with a 12,000-product catalogue.
           *
           * `cacheWasForeign` gates it for the same reason it gates the web branch
           * — these keys carry no businessId, and `purgeOwnedCaches` is async for
           * IndexedDB so a foreign blob may still be sitting there.
           *
           * Each setter keeps whatever is already in state: a partially readable
           * SQLite store is still better evidence than a mirror of unknown age.
           */
          if (offlineDbUsable() === false && !cacheWasForeign) {
            const [p, c, r, b] = await Promise.all([
              idb.get<Product[]>('pos_synced_products').catch(() => null),
              idb.get<Customer[]>('pos_synced_customers').catch(() => null),
              idb.get<Receipt[]>('pos_synced_receipts').catch(() => null),
              idb.get<BusinessInstance>(BUSINESS_INSTANCE_KEY).catch(() => null),
            ]);
            if (!isStillCurrent()) return;
            if (p && p.length > 0) setSyncedProducts(prev => (prev.length > 0 ? prev : p));
            if (c && c.length > 0) setSyncedCustomers(prev => (prev.length > 0 ? prev : c));
            if (r && r.length > 0) setSyncedReceipts(prev => (prev.length > 0 ? prev : r));
            if (b && b.id === targetBusinessId) setOfflineBusiness(prev => prev || b);
          }
        })
        .finally(() => {
          if (!isStillCurrent()) return;
          // Now that the store has actually been tried, the write effects can
          // stop mirroring to IndexedDB — or keep doing so, permanently, if
          // SQLite turned out to be unavailable on this install.
          setSqliteOk(offlineDbUsable());
          setIsCacheHydrated(true);

          /*
           * Background tenancy repair: runs AFTER hydration paints so 10 full-table
           * JSON-scan UPDATEs never stall offline startup. Foreign rows are already
           * blocked at read time by `belongsToTenant`; if this pass adopts any rows
           * that were previously misfiled under another column, refresh state cleanly.
           */
          purgeForeignRows(targetBusinessId)
            .then((affected) => {
              if (!affected || !isStillCurrent()) return;
              getCachedProductsResult(targetBusinessId).then(({ rows }) => {
                if (rows.length > 0 && isStillCurrent()) setSyncedProducts(rows);
              });
              getCachedCustomersResult(targetBusinessId).then(({ rows }) => {
                if (rows.length > 0 && isStillCurrent()) setSyncedCustomers(rows);
              });
              getCachedReceipts(targetBusinessId, 0).then((r) => {
                if (r.length > 0 && isStillCurrent()) setSyncedReceipts(r);
              });
              getCachedUsers(targetBusinessId).then((u) => {
                if (u.length > 0 && isStillCurrent()) setSyncedUsers(u);
              });
              getCachedAuditLogs(targetBusinessId).then((l) => {
                if (l.length > 0 && isStillCurrent()) {
                  setSyncedAuditLogs(
                    l.sort((a: AuditLog, b: AuditLog) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime())
                  );
                }
              });
            })
            .catch(() => 0);
        });
    } else {
      // 2. Hydrate POS from IndexedDB for instant startup on Web/PWA (Evades 5MB LocalStorage Cap)
      //
      // These keys carry no businessId, so a foreign cache must not be read at
      // all — `purgeOwnedCaches` above is async for IndexedDB and would still be
      // in flight here. Skipping leaves the state empty, which is what makes the
      // backfills below run for the business actually in scope.
      if (cacheWasForeign) {
        setIsCacheHydrated(true);
      } else {
        Promise.all([
          idb.get<Product[]>('pos_synced_products').then(p => { if (p && p.length > 0) setSyncedProducts(p); }),
          idb.get<Customer[]>('pos_synced_customers').then(c => { if (c && c.length > 0) setSyncedCustomers(c); }),
          idb.get<Receipt[]>('pos_synced_receipts').then(r => { if (r && r.length > 0) setSyncedReceipts(r); }),
          idb.get<BusinessInstance>(BUSINESS_INSTANCE_KEY).then(b => {
            if (b && b.id === targetBusinessId) setOfflineBusiness(prev => prev || b);
          }),
        ]).finally(() => setIsCacheHydrated(true));
      }
    }
  }, [isMounted, businessId, processQueue, isRealOnline, isDesktopApp]);


  useEffect(() => {
    if (isUserLoading) return;
    if (!user) { 
      if (lastUserId) nuclearReset(); 
      setLastUserId(null); 
      setImpersonatedUserId(null);
      if (typeof window !== 'undefined') sessionStorage.removeItem('zeneva_impersonated_user_id');
      return; 
    }
    if (effectiveUserId !== lastUserId) { 
      if (lastUserId) {
        // A different user has logged in — wipe ALL cached data from the previous business
        // to prevent data bleeding between accounts
        nuclearReset();
        hydratedBusinessIdRef.current = null; // Allow the new user's data to be hydrated
        setIsCacheHydrated(false);
        lastReceiptBackfillKeyRef.current = -1;
      }
      setLastUserId(effectiveUserId || null); 
    }
    
    // Safety check: only allow impersonation if current user is super admin
    const isSuperAdmin = user?.email === 'belloimam431@gmail.com';
    if (impersonatedUserId && !isSuperAdmin) {
      setImpersonatedUserId(null);
      if (typeof window !== 'undefined') sessionStorage.removeItem('zeneva_impersonated_user_id');
    }
  }, [user, isUserLoading, effectiveUserId, lastUserId, resetPOS, nuclearReset]);

  useEffect(() => {
    const handleOnline = () => processQueueRef.current?.({ manual: true });
    window.addEventListener('online', handleOnline);

    // Auto-trigger processQueue when online & pending items exist, RESPECTING any active
    // exponential backoff timer so transient failures never enter a 0ms CPU spin-loop!
    const hasPendingForTenant = queuedActions.some(
      a => a.status === 'pending' && actionBelongsToBusiness(a, businessId)
    );
    if (isRealOnline && hasPendingForTenant && !isProcessingQueueRef.current && !queueRetryTimerRef.current) {
      processQueue();
    }

    return () => window.removeEventListener('online', handleOnline);
  }, [processQueue, queuedActions, isRealOnline, businessId]);

  // Clean up any scheduled queue retry timer on unmount or business switch
  useEffect(() => {
    return () => {
      if (queueRetryTimerRef.current) {
        clearTimeout(queueRetryTimerRef.current);
        queueRetryTimerRef.current = null;
      }
    };
  }, [businessId]);

  // SQLite Continuity Sync — split per collection and debounced so a single queue tick
  // or sale NEVER triggers a synchronous 5-table full-database rewrite across Tauri IPC.
  // Pending offline mutations are already durably persisted in `sync_queue` on `addToQueue`,
  // so these mirror the base synced collections cleanly without thrashing SQLite.
  useEffect(() => {
    if (!isNativeApp() || !businessId || !isCacheHydrated || isResettingRef.current) return;
    const rows = syncedProducts.filter((row: any) => row?.businessId === businessId);
    if (rows.length === 0) return;
    const timer = setTimeout(() => {
      if (!isResettingRef.current) syncProductsToOffline(businessId, rows);
    }, 1500);
    return () => clearTimeout(timer);
  }, [businessId, isCacheHydrated, syncedProducts]);

  useEffect(() => {
    if (!isNativeApp() || !businessId || !isCacheHydrated || isResettingRef.current) return;
    const rows = syncedCustomers.filter((row: any) => row?.businessId === businessId);
    if (rows.length === 0) return;
    const timer = setTimeout(() => {
      if (!isResettingRef.current) syncCustomersToOffline(businessId, rows);
    }, 1500);
    return () => clearTimeout(timer);
  }, [businessId, isCacheHydrated, syncedCustomers]);

  useEffect(() => {
    if (!isNativeApp() || !businessId || !isCacheHydrated || isResettingRef.current) return;
    const rows = syncedReceipts.filter((row: any) => row?.businessId === businessId);
    if (rows.length === 0) return;
    const timer = setTimeout(() => {
      if (!isResettingRef.current) syncReceiptsToOffline(businessId, rows);
    }, 1500);
    return () => clearTimeout(timer);
  }, [businessId, isCacheHydrated, syncedReceipts]);

  useEffect(() => {
    if (!isNativeApp() || !businessId || !isCacheHydrated || isResettingRef.current) return;
    const rows = users.filter((row: any) => row?.businessId === businessId);
    if (rows.length === 0) return;
    const timer = setTimeout(() => {
      if (!isResettingRef.current) syncUsersToOffline(businessId, rows);
    }, 1500);
    return () => clearTimeout(timer);
  }, [businessId, isCacheHydrated, users]);

  useEffect(() => {
    if (!isNativeApp() || !businessId || !isCacheHydrated || isResettingRef.current) return;
    const rows = auditLogs.filter((row: any) => row?.businessId === businessId);
    if (rows.length === 0) return;
    const timer = setTimeout(() => {
      if (!isResettingRef.current) syncAuditLogsToOffline(businessId, rows);
    }, 1500);
    return () => clearTimeout(timer);
  }, [businessId, isCacheHydrated, auditLogs]);

  useEffect(() => {
    if (!isNativeApp() || !businessId || isResettingRef.current) return;
    if (business && (business as any).id === businessId) {
      syncBusinessToOffline(business);
    }
    const baseStats = initialStats || offlineStats;
    if (baseStats && (baseStats as any).id === businessId) {
      syncStatsToOffline(businessId, baseStats);
    }
  }, [businessId, business, initialStats, offlineStats]);

  /*
   * The sync-status check below must know how many products are actually in hand
   * without re-arming on every product mutation — it also kicks off the customer
   * and receipt syncs, so putting `syncedProducts` in its dependency list would
   * re-run all three whenever a sale decremented one stock figure.
   */
  const syncedProductCountRef = useRef(0);
  const expectedProductCountRef = useRef(0);
  /**
   * Mirrors the aggregate into a dependency the sync-status check can watch.
   *
   * The stats document arrives from Firestore a network round trip after
   * hydration finishes, so the first status check usually runs while this is
   * still 0. With a plain ref, a cache that is short but non-empty was judged
   * against nothing and stayed short until the 24-hour branch next fired.
   * React bails out on an unchanged value, so this re-renders only when the
   * catalogue actually grows or shrinks.
   */
  const [expectedProductCount, setExpectedProductCount] = useState(0);
  useEffect(() => {
    syncedProductCountRef.current = syncedProducts.length;
    syncedProductsRef.current = syncedProducts;
    // `stats.totalProducts` is maintained by the reconciliation effect above and
    // is the only independent evidence of what the catalogue *should* hold.
    const known = Number((stats as any)?.totalProducts);
    if (Number.isFinite(known) && known >= 0) {
      expectedProductCountRef.current = known;
      setExpectedProductCount(known);
    }
  }, [syncedProducts, stats]);

  /*
   * The same three facts for customers, and for the same reason: the sync-status
   * check needs the current count without re-arming every time a sale bumps one
   * customer's `totalSpent`.
   *
   * `expectedCustomerCountRef` comes from the `getAggregateFromServer` count that
   * maintains `stats.totalCustomers` — a server-side `count()` over the whole
   * collection, so it is independent evidence of how big the book really is and
   * the only way to notice that a *partial* sync is standing behind a full-sync
   * stamp. A shop with 4,000 customers on file and 1,000 in hand looks perfectly
   * healthy to a check that only asks "is the cache empty".
   */
  const syncedCustomerCountRef = useRef(0);
  const expectedCustomerCountRef = useRef(0);
  const customerCacheUnreadableRef = useRef(false);
  const forcedCustomerResyncRef = useRef(false);
  useEffect(() => {
    syncedCustomerCountRef.current = syncedCustomers.length;
    const known = Number((stats as any)?.totalCustomers ?? 0);
    if (Number.isFinite(known) && known > 0) {
      expectedCustomerCountRef.current = known;
      // If cache is hydrated and we have a severe shortfall compared to server stats, trigger a re-sync
      const inHand = syncedCustomers.length;
      if (
        isCacheHydrated &&
        !isFullSyncingCustomers &&
        !forcedCustomerResyncRef.current &&
        isRealOnline &&
        inHand < Math.floor(known * 0.9)
      ) {
        forcedCustomerResyncRef.current = true;
        fetchFullCustomers();
      }
    }
  }, [syncedCustomers.length, stats, isCacheHydrated, isFullSyncingCustomers, isRealOnline, fetchFullCustomers]);

  useEffect(() => {
    /*
     * `isFullSyncingCustomers` deliberately does not gate this whole pass.
     *
     * It used to, and it is not in the dependency list below — so whenever a
     * customer sync was already in flight when the last dependency settled
     * (which is the normal order entering an impersonated account: the cache is
     * empty, so the stats-driven shortfall check starts one first), the product
     * and receipt checks were skipped and never re-armed for the session. Every
     * customer branch below tests the flag itself, so dropping it here only
     * stops it from taking the other two collections down with it.
     */
    if (!isMounted || !businessId || !firestore || !isRealOnline || !user || !canFetchSubData) return;

    const checkFullSyncStatus = async () => {
      const [lastCustSync, lastProdSync, lastReceiptSync, lastProdPeek, lastCustPeek] = await Promise.all([
        getLastSyncMetadata(businessId, 'full_customers_sync'),
        getLastSyncMetadata(businessId, 'full_products_sync'),
        getLastSyncMetadata(businessId, 'full_receipts_sync'),
        getLastSyncMetadata(businessId, 'impersonation_products_peek'),
        getLastSyncMetadata(businessId, 'impersonation_customers_peek'),
      ]);

      if (lastProdSync > 0) setHasFullSyncedProducts(true);
      if (lastReceiptSync > 0) setHasFullSyncedReceipts(true);
      if (!isImpersonating && lastCustSync > 0) setHasFullSyncedCustomers(true);

      const now = Date.now();
      const dayInterval = 24 * 60 * 60 * 1000; // Changed from 1 hour to 24 hours to save reads

      const expected = expectedCustomerCountRef.current;
      const inHand = syncedCustomerCountRef.current;
      const SHORTFALL_TOLERANCE = 0.9;

      const unreadable = customerCacheUnreadableRef.current;
      const emptyContradictsStamp = lastCustSync > 0 && inHand === 0;
      const short = expected > 0 && inHand < Math.floor(expected * SHORTFALL_TOLERANCE);

      if (isImpersonating) {
        // While impersonating, local storage belongs to the admin machine, not the tenant.
        // If in-memory customers are empty or short, or the peek stamp is stale, fetch full customers.
        // Customers sync in full (no cap), so a partial mirror is the same lie
        // the product peek told: non-empty, stamped, and never re-fetched.
        if (
          (inHand === 0 || short || now - lastCustPeek > dayInterval) &&
          !isFullSyncingCustomers &&
          !forcedCustomerResyncRef.current
        ) {
          forcedCustomerResyncRef.current = true;
          if (expected > 0 && inHand > 0) {
            reportAnomaly(
              'customer_cache_short',
              `Impersonating a business with ${expected} customers, but only ${inHand} are readable locally. Forcing a customer re-sync.`,
              { userId: user?.uid, businessId, details: { inHand, expected, impersonating: true } },
            );
          }
          fetchFullCustomers();
        }
      } else if (!isFullSyncingCustomers && (unreadable || emptyContradictsStamp || short) && !forcedCustomerResyncRef.current && isCacheHydrated) {
        forcedCustomerResyncRef.current = true;
        if (expected > 0 && (short || emptyContradictsStamp)) {
          reportAnomaly(
            unreadable ? 'customer_cache_lost' : 'customer_cache_short',
            unreadable
              ? 'A full-customer-sync stamp is standing over a customer store that could not be read; forcing one re-sync this session.'
              : `A full-customer-sync stamp is standing over ${inHand} customers where the server count says ${expected}; forcing one re-sync this session.`,
            { userId: user?.uid, businessId, details: { inHand, expected } },
          );
        }
        fetchFullCustomers();
      } else if (now - lastCustSync > dayInterval && !isFullSyncingCustomers) {
        fetchFullCustomers();
      } else if (lastCustSync <= 0 && !isFullSyncingCustomers) {
        fetchFullCustomers();
      }

      /*
       * A stamp that describes rows the store no longer has.
       *
       * `setLastSyncMetadata` writes both localStorage and SQLite and
       * `getLastSyncMetadata` falls back to localStorage, but the products
       * themselves live in SQLite alone on desktop — the localStorage blob is
       * reclaimed after the first successful hydration and `syncedProducts` is
       * never written back to it. So a locked, deleted or recreated database
       * leaves a fresh timestamp standing over an empty table, and every branch
       * below reads that timestamp as proof the catalogue is present: the flag
       * above stops the skeleton, and the 24-hour test skips the re-fetch. The
       * shop then shows "No products found" for a day, across relaunches, with
       * nothing logged and nothing retried.
       *
       * The stamp is a claim about the store, so verify it against the store.
       * Re-fetching an empty catalogue costs a single read, which is the right
       * price for making this self-heal.
       *
       * `productCacheShort` is the same test for a *partial* store. Hydration
       * skips rows whose JSON no longer parses, and a page write can land while
       * an older, half-written row survives, so "some products are here" is not
       * the same as "the catalogue is here". One shop reported 24 of 221 after
       * a Windows install switch: non-zero, so the empty-store check stayed
       * silent, and the stamp suppressed the re-fetch for a day. `stats` is the
       * only independent witness of what the server holds, exactly as it is for
       * customers above.
       */
      const expectedProducts = expectedProductCountRef.current;
      const inHandProducts = syncedProductCountRef.current;
      const productCacheShort =
        lastProdSync > 0 &&
        isCacheHydrated &&
        expectedProducts > 0 &&
        inHandProducts < Math.floor(expectedProducts * SHORTFALL_TOLERANCE) &&
        !isImpersonating &&
        !forcedProductResyncRef.current;

      const cacheContradictsStamp =
        lastProdSync > 0 &&
        isCacheHydrated &&
        inHandProducts === 0 &&
        !isImpersonating &&
        !forcedProductResyncRef.current;

      /*
       * An impersonated catalogue has the same rule, and it kept being missed.
       *
       * Entering another tenant resets `businessId`, which purges the
       * global-key caches and leaves this store empty. The stamp, however, is
       * per business and stays: an older build wrote `full_products_sync` after
       * a capped peek, so a stamp younger than a day silences the 24-hour
       * branch, `cacheContradictsStamp` excludes impersonation, and the peek
       * throttle only lived in the `lastProdSync <= 0` branch. The admin then
       * saw an empty tenant catalogue that no branch would refill. A stamp
       * cannot speak for rows that are not on this machine.
       *
       * The empty test alone was not enough either. A mirror holding one
       * readable row is still "the peek ran, keep it for a day" as far as the
       * throttle is concerned, so an admin opening a 221-product shop saw one
       * tile and nothing fetched. The peek is capped, so the honest target is
       * `min(expected, cap)`: falling below it means the slice on disk is not
       * the slice the server has.
       */
      const impersonationTarget = Math.min(expectedProducts, IMPERSONATION_PRODUCT_CAP);
      const impersonatedCatalogShort =
        isImpersonating &&
        isCacheHydrated &&
        !forcedProductResyncRef.current &&
        (inHandProducts === 0 ||
          (impersonationTarget > 0 &&
            inHandProducts < Math.floor(impersonationTarget * SHORTFALL_TOLERANCE)));

      if (impersonatedCatalogShort) {
        forcedProductResyncRef.current = true;

        if (expectedProducts > 0) {
          reportAnomaly(
            'product_cache_short',
            `Impersonating a business that holds ${expectedProducts} products, but only ${inHandProducts} are readable locally (peek target ${impersonationTarget}). Forcing a re-fetch of the slice.`,
            {
              userId: user.uid,
              businessId,
              details: {
                expected: expectedProducts,
                inHand: inHandProducts,
                target: impersonationTarget,
                impersonating: true,
              },
            }
          );
        }

        if (!isFullSyncingProducts) fetchFullProducts();
      } else if (cacheContradictsStamp || productCacheShort) {
        forcedProductResyncRef.current = true;

        // Only tell the admin when something independently says there *are*
        // products; a brand-new shop with an empty catalogue is not an anomaly.
        if (expectedProducts > 0) {
          reportAnomaly(
            productCacheShort ? 'product_cache_short' : 'product_cache_lost',
            productCacheShort
              ? `full_products_sync is stamped ${Math.round((now - lastProdSync) / 60000)} minutes old but only ${inHandProducts} of an expected ${expectedProducts} products are readable locally. Forcing a re-sync.`
              : `full_products_sync is stamped ${Math.round((now - lastProdSync) / 60000)} minutes old but the local product store is empty while the business is expected to hold ${expectedProducts} products. Forcing a re-sync.`,
            {
              userId: user.uid,
              businessId,
              details: {
                stampAgeMs: now - lastProdSync,
                expected: expectedProducts,
                inHand: inHandProducts,
                platform: (window as any).__TAURI_INTERNALS__ ? 'native' : 'web',
              },
            }
          );
        }

        if (!isFullSyncingProducts) fetchFullProducts();
      } else if (now - lastProdSync > dayInterval && !isFullSyncingProducts) {
        fetchFullProducts();
      } else if (lastProdSync <= 0) {
        /*
         * While impersonating, a capped run deliberately never writes
         * `full_products_sync` (see fetchFullProducts), so `lastProdSync` stays 0
         * and this branch would re-fetch the 500-product slice on every reload.
         * The peek stamp is the throttle: it is a different key, so it satisfies
         * nothing for the real owner and cannot make them skip their own sync.
         *
         * The stamp only speaks for rows that are actually here. Hydration
         * purges the global-key caches on every identity switch, and the peek
         * write can fail, so "peeked today" and "the cache still has it" are not
         * the same fact — treating them as one left the admin looking at an
         * empty catalogue for the rest of the day, with nothing logged.
         */
        const catalogueInHand = syncedProductCountRef.current > 0;
        if (isImpersonating && catalogueInHand && now - lastProdPeek < dayInterval) {
          // Peeked at this catalogue today, and the rows are still in hand.
        } else {
          fetchFullProducts();
        }
      }

      const expectedSales = Number((initialStats || offlineStats)?.totalSales || 0);
      const receiptsShort = expectedSales > 0 && syncedReceipts.length < Math.floor(expectedSales * SHORTFALL_TOLERANCE);
      if ((now - lastReceiptSync > dayInterval || lastReceiptSync <= 0 || (isCacheHydrated && receiptsShort)) && !isFullSyncingReceipts) {
        fetchFullReceipts();
      }
    };

    checkFullSyncStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMounted, businessId, firestore, isRealOnline, user, isCacheHydrated, canFetchSubData, isImpersonating, expectedProductCount]);
  
  // Initial Delta Sync (Silent Catch-up on mount)
  // Runs once on becoming online. The "no-op → reconnect → effect re-fires"
  // dance is all this needs: a per-mount latch would break the legitimate
  // retry after a lost connection, while keeping `refreshData` out of the deps
  // stops the setLastSyncedTimestamp → new identity → re-arm cycle that used to
  // re-query every ~2.5s for the lifetime of the session.
  //
  // This used to be the *only* thing that ever ran a delta sync. The foreground
  // poll below is what keeps a long-open till current; see `DELTA_POLL_MS`.
  useEffect(() => {
    if (!businessId || !isRealOnline || !firestore || !canFetchSubData) return;

    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!cancelled) refreshData(true); // Run silently to avoid flickering or showing messages
    }, 2000);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, isRealOnline, firestore]);

  /*
   * Keep the two refs the foreground poll reads current.
   *
   * The poll cannot list `refreshData` or `isRealOnline` in its own dependencies
   * without tearing down and re-arming its interval on every sync — which is the
   * shape of the bug the `lastSyncedTimestampRef` comment describes, and it
   * billed reads all day. So it reads both through refs, and this effect is what
   * keeps them pointing at the latest values.
   */
  useEffect(() => {
    refreshDataRef.current = refreshData;
  }, [refreshData]);

  useEffect(() => {
    isRealOnlineRef.current = isRealOnline;
  }, [isRealOnline]);

  /**
   * Foreground delta poll — what makes one till see what another till just did.
   *
   * Four triggers, all funnelled through one throttled entry point:
   *
   *  - `visibilitychange` to visible — the shop switched back to Zeneva, which is
   *    the moment they are about to look something up. The single most valuable
   *    trigger of the four and the cheapest, because it costs nothing while the
   *    app is not being used.
   *  - `focus` — the window regained focus without the document ever having been
   *    hidden (a second window, an OS-level app switch on the desktop shell).
   *  - `online` — the browser thinks connectivity is back. `verifyConnectivity`
   *    may still disagree, and `refreshData` re-checks, so this is a prompt, not
   *    an assertion.
   *  - the interval — for the case the reports were actually about: a till that
   *    is open, visible and in use all day, never backgrounded, never refocused.
   *    Nothing else here would ever fire on that device.
   *
   * Hidden documents are skipped rather than throttled, so a backgrounded tab or
   * a pocketed phone costs zero reads no matter how long it sits there. See
   * `DELTA_POLL_MS` for the read arithmetic and why it is worth paying.
   */
  useEffect(() => {
    if (!businessId || !firestore || !user) return;
    if (typeof window === 'undefined') return;

    const maybeSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!isRealOnlineRef.current) return;
      if (Date.now() - lastDeltaAttemptRef.current < DELTA_MIN_GAP_MS) return;
      // `refreshData` stamps `lastDeltaAttemptRef` itself, and also refuses to
      // overlap via `syncInFlightRef` — this is the throttle, not the guard.
      refreshDataRef.current?.(true);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') maybeSync();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', maybeSync);
    window.addEventListener('online', maybeSync);
    const interval = setInterval(maybeSync, DELTA_POLL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', maybeSync);
      window.removeEventListener('online', maybeSync);
      clearInterval(interval);
    };
  }, [businessId, firestore, user]);


  const subtotal = useMemo(() => computeCartSubtotal(cart), [cart]);
  const tax = useMemo(() => {
    const rate = safeNonNegativeNumber(taxRate, 0);
    const computed = subtotal * (rate / 100);
    return Number.isFinite(computed) ? computed : 0;
  }, [subtotal, taxRate]);
  const total = useMemo(() => {
    const disc = safeNonNegativeNumber(discount, 0);
    const computed = subtotal + tax - disc;
    return Number.isFinite(computed) ? computed : 0;
  }, [subtotal, tax, discount]);

  // branch-context listens for this and otherwise only catches up via a 1.5s poll,
  // which shows stale branch data for a beat after entering or leaving impersonation.
  const notifyImpersonationChange = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new Event('zeneva_impersonation_change'));
  }, []);

  const impersonateUser = useCallback((userId: string) => {
    setImpersonatedUserId(userId);
    sessionStorage.setItem('zeneva_impersonated_user_id', userId);
    notifyImpersonationChange();
    toast({ title: 'Impersonating User', description: 'Redirecting to their view...' });
    triggerRefresh();
  }, [toast, triggerRefresh, notifyImpersonationChange]);

  const stopImpersonation = useCallback(() => {
    /*
     * Clear only the impersonated tenant's cached rows. `businessId` still names
     * that tenant at this point (the state update below has not been applied yet),
     * and a full wipe would also throw away the admin's own offline catalogue.
     */
    const tenantToClear = businessId || undefined;
    setImpersonatedUserId(null);
    sessionStorage.removeItem('zeneva_impersonated_user_id');
    notifyImpersonationChange();
    toast({ title: 'Impersonation Ended', description: 'Returning to your administrator view.' });
    nuclearReset(tenantToClear);
    triggerRefresh();
  }, [toast, nuclearReset, triggerRefresh, notifyImpersonationChange, businessId]);

  const holdCurrentSale = useCallback((notes?: string) => {
    if (cart.length === 0) return;

    // Tracked in the context rather than at the two call sites, so a third button
    // added later is counted without anyone remembering to instrument it.
    trackFeature('pos_hold_sale');

    const safeItems = sanitizeCartItems(cart);
    const safeTotal = Number.isFinite(total) ? total : computeCartSubtotal(safeItems);

    const newHeldSale: HeldSale = {
      id: uuidv4(),
      items: safeItems,
      customer: selectedCustomer,
      timestamp: Date.now(),
      total: safeTotal,
      notes,
      pricingTier,
    };
    
    setHeldSales(prev => {
      const updated = [newHeldSale, ...prev];
      secureStorage.setItem(POS_HELD_SALES_KEY, updated);
      return updated;
    });
    
    resetPOS();
    toast({
      title: "Sale Parked",
      description: "You can resume this sale later from the 'Parked Sales' list.",
    });
  }, [cart, selectedCustomer, total, pricingTier, resetPOS, toast]);

  const resumeHeldSale = useCallback((heldSaleId: string) => {
    const saleToResume = heldSales.find(s => s.id === heldSaleId);
    if (!saleToResume) return;
    
    // Clear current POS state then set to resumed sale
    const resumedTier: PricingTier = saleToResume.pricingTier === 'wholesale' && canUseWholesalePricing ? 'wholesale' : 'retail';
    setPricingTierState(resumedTier);
    secureStorage.setItem(POS_PRICING_TIER_KEY, resumedTier);
    setCart(sanitizeCartItems(saleToResume.items));
    setSelectedCustomer(saleToResume.customer || null);
    
    // Remove from held sales
    const updatedHeldSales = heldSales.filter(s => s.id !== heldSaleId);
    setHeldSales(updatedHeldSales);
    secureStorage.setItem(POS_HELD_SALES_KEY, updatedHeldSales);
  }, [heldSales, canUseWholesalePricing]);

  const deleteHeldSale = useCallback((heldSaleId: string) => {
    const updated = heldSales.filter(s => s.id !== heldSaleId);
    setHeldSales(updated);
    secureStorage.setItem(POS_HELD_SALES_KEY, updated);
  }, [heldSales]);

  const voidReceipt = useCallback(async (receiptId: string) => {
    const receiptToVoid = receipts?.find(r => r.id === receiptId);
    
    // 1. Optimistic local state updates
    setSyncedReceipts(prev => prev.filter(r => r.id !== receiptId));
    // Desktop has no receipts blob in localStorage - step 2 below is its removal
    // path - so skip it rather than recreating the key we just reclaimed.
    if (!isDesktopApp) {
      try {
        const currentSynced = secureStorage.getItem<any[]>('pos_synced_receipts') || [];
        const updatedSynced = currentSynced.filter(r => r.id !== receiptId);
        secureStorage.setItem('pos_synced_receipts', updatedSynced);
      } catch (err) {
        console.error("Failed to update secureStorage for voided receipt:", err);
      }
    }

    // 2. Local SQLite removal
    try {
      await deleteReceiptFromOffline(receiptId);
    } catch (err) {
      console.error("Failed to delete receipt from SQLite:", err);
    }

    // 3. Dispatch global delete command to Firestore sync engine
    addToQueue({
      type: 'delete-receipt',
      payload: { receiptId, receipt: receiptToVoid }
    }, `Voided receipt ${receiptId}`);

    toast({
      title: "Receipt Voided",
      description: "The sale has been voided and will be removed globally.",
    });
  }, [addToQueue, toast, isDesktopApp]);

  const refundReceipt = useCallback(async (params: {
    receipt: Receipt;
    items?: RefundLineRequest[] | 'full';
    method: RefundMethod;
    settlementMode?: RefundSettlementMode;
    reason: string;
    restock?: boolean;
    via?: 'pos' | 'zen-ai';
  }) => {
    const actor = {
      id: profile?.id || user?.uid || 'staff',
      name: profile?.name || user?.displayName || user?.email || 'Staff',
    };
    const refundId = `ref_${uuidv4().slice(0, 12)}`;
    const plan = buildRefundPlan({
      receipt: params.receipt,
      items: params.items,
      method: params.method,
      settlementMode: params.settlementMode,
      reason: params.reason,
      restock: params.restock,
      refundId,
      actor,
      business,
      products: allProducts,
      via: params.via ?? 'pos',
    });

    if (!plan.ok) {
      toast({ variant: 'destructive', title: 'Refund Not Processed', description: plan.reason });
      return { ok: false, reason: plan.reason };
    }

    const sym = CURRENCY_SYMBOLS[business?.settings?.currency || 'NGN'] || '₦';
    const rNum = params.receipt.receiptNumber || params.receipt.id.slice(0, 8);
    const queuedId = addToQueue(
      {
        type: 'refund-receipt',
        payload: {
          businessId: businessId || params.receipt.businessId,
          receiptId: params.receipt.id,
          receiptNumber: rNum,
          refundRecord: plan.refundRecord,
          restockByProduct: plan.restockByProduct,
          loyaltyPointsDelta: plan.loyaltyPointsDelta,
        },
      },
      `${plan.isFullRefund ? 'Full' : 'Partial'} return on #${rNum} (${sym}${plan.refundRecord.amount.toLocaleString()})`,
    );

    if (!queuedId) {
      return { ok: false, reason: 'You do not have permission to process refunds.' };
    }

    trackFeature('sale_refund_processed');
    const summaryParts: string[] = [];
    if (plan.debtReduced > 0) {
      summaryParts.push(`${sym}${plan.debtReduced.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} deducted from debt`);
    }
    if (plan.cashReturned > 0) {
      summaryParts.push(`${sym}${plan.cashReturned.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} returned via ${plan.refundRecord.method}`);
    }
    if (plan.restockByProduct.length > 0) {
      summaryParts.push('stock restored');
    }
    toast({
      variant: 'success',
      title: plan.isFullRefund ? 'Full Return / Refund Processed' : 'Return / Refund Processed',
      description: summaryParts.join(' · ') || `${sym}${plan.refundRecord.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} refunded.`,
    });

    return {
      ok: true,
      refundRecord: plan.refundRecord,
      updatedReceipt: plan.updatedReceipt,
    };
  }, [addToQueue, allProducts, business, businessId, profile, toast, user]);

  const recordReceiptPayment = useCallback(async (params: {
    receipt: Receipt;
    amount: number;
    method: PaymentRecordMethod;
    note?: string;
    via?: 'pos' | 'invoices' | 'receipts' | 'customers' | 'zen-ai';
  }) => {
    const actor = {
      id: profile?.id || user?.uid || 'staff',
      name: profile?.name || user?.displayName || user?.email || 'Staff',
    };
    const paymentId = `pay_${uuidv4().slice(0, 12)}`;
    const plan = buildPaymentPlan({
      receipt: params.receipt,
      amount: params.amount,
      method: params.method,
      note: params.note,
      paymentId,
      actor,
      via: params.via ?? 'invoices',
    });

    if (!plan.ok) {
      toast({ variant: 'destructive', title: 'Payment Not Recorded', description: plan.reason });
      return { ok: false, reason: plan.reason };
    }

    const sym = CURRENCY_SYMBOLS[business?.settings?.currency || 'NGN'] || '₦';
    const rNum = params.receipt.receiptNumber || params.receipt.id.slice(0, 8);
    const queuedId = addToQueue(
      {
        type: 'record-payment',
        payload: {
          businessId: businessId || params.receipt.businessId,
          receiptId: params.receipt.id,
          receiptNumber: rNum,
          paymentRecord: plan.paymentRecord,
        },
      },
      `${plan.isFullSettlement ? 'Settled balance' : 'Recorded partial payment'} on #${rNum} (${sym}${plan.paymentRecord.amount.toLocaleString()})`,
    );

    if (!queuedId) {
      return { ok: false, reason: 'You do not have permission to record payments.' };
    }

    toast({
      variant: 'success',
      title: plan.isFullSettlement ? 'Balance Fully Paid' : 'Payment Recorded',
      description: plan.isFullSettlement
        ? `${sym}${plan.paymentRecord.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} received via ${plan.paymentRecord.method}. Balance cleared.`
        : `${sym}${plan.paymentRecord.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} received via ${plan.paymentRecord.method} · Remaining balance: ${sym}${plan.nextBalanceDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
    });

    return {
      ok: true,
      paymentRecord: plan.paymentRecord,
      updatedReceipt: plan.updatedReceipt,
    };
  }, [addToQueue, business, businessId, profile, toast, user]);



  const fetchReceiptsInRange = useCallback(async (from: Date, to: Date, limitCount?: number) => {
    if (!getAuth().currentUser || !businessId || !firestore) return [];
    
    const hasExplicitLimit = typeof limitCount === 'number' && limitCount > 0;
    const fromTime = from.getTime();
    const toTime = to.getTime();
    let results: Receipt[] = [];
    const seenIds = new Set<string>();

    // Fast local-first shortcut: ONLY skip Firestore when we have independent server proof
    // (`knownTotalSales > 0`) that our local mirror already holds every receipt for this business.
    const knownTotalSales = Number((initialStats || offlineStats)?.totalSales || 0);
    const localMirrorComplete =
      hasFullSyncedReceipts &&
      knownTotalSales > 0 &&
      syncedReceipts.length >= knownTotalSales;
    let resolvedFromCompleteMirror = false;

    if (localMirrorComplete) {
      resolvedFromCompleteMirror = true;
      const localMatches = syncedReceipts.filter(r => {
        const rt = safeToDate(r.createdAt).getTime();
        return rt >= fromTime && rt <= toTime;
      });
      const sliced = hasExplicitLimit ? localMatches.slice(0, limitCount) : localMatches;
      sliced.forEach(r => {
        if (!seenIds.has(r.id)) {
          seenIds.add(r.id);
          results.push(r);
        }
      });
    }

    let onlineSucceeded = false;
    const isOnline = isRealOnline;
    if (!resolvedFromCompleteMirror && isOnline) {
      try {
        const PAGE_SIZE = 2500;
        let cursor: any = null;
        const baseQ = query(
          collection(firestore, 'receipts'),
          where('businessId', '==', businessId),
          where('createdAt', '>=', safeToDate(from)),
          where('createdAt', '<=', safeToDate(to)),
          orderBy('createdAt', 'desc'),
        );

        // Paginate with `startAfter` until every receipt in the requested date range is loaded
        // (or an explicit positive `limitCount` is satisfied). Never silently cap at 5,000.
        while (true) {
          const remaining = hasExplicitLimit ? Math.max(0, limitCount! - results.length) : PAGE_SIZE;
          if (hasExplicitLimit && remaining <= 0) break;
          const batchLimit = Math.min(PAGE_SIZE, remaining);
          const pagedQ = cursor
            ? query(baseQ, startAfter(cursor), limit(batchLimit))
            : query(baseQ, limit(batchLimit));

          const snap = await getDocs(pagedQ);
          if (snap.empty) break;

          const pageDocs = snap.docs.map(d => ({ ...d.data(), id: d.id } as Receipt));
          pageDocs.forEach(r => {
            if (!seenIds.has(r.id)) {
              seenIds.add(r.id);
              results.push(r);
            }
          });

          // Sync each page into offline SQLite in background for instant future reads
          if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
            syncReceiptsToOffline(businessId, pageDocs);
          }

          if (snap.docs.length < batchLimit) break;
          cursor = snap.docs[snap.docs.length - 1];
        }
        onlineSucceeded = true;
      } catch (err) {
        console.error("Fetch Receipts In Range online failed:", err);
      }
    }

    // Fallback 1: SQLite (Tauri) — uncapped indexed range scan unless explicit limitCount
    if (!resolvedFromCompleteMirror && !onlineSucceeded && results.length === 0) {
      const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
      if (isTauri) {
        try {
          const cached = await getCachedReceiptsInRange(
            businessId,
            Math.floor(fromTime / 1000),
            Math.ceil(toTime / 1000),
            hasExplicitLimit ? limitCount! : 0,
          );
          if (cached && cached.length > 0) {
            cached.forEach(r => {
              if (!seenIds.has(r.id)) {
                seenIds.add(r.id);
                results.push(r);
              }
            });
          }
        } catch (err) {
          console.error("Fetch Receipts In Range SQLite fallback failed:", err);
        }
      }
    }

    // Fallback 2: State / IndexedDB receipts (Web/PWA)
    if (!resolvedFromCompleteMirror && !onlineSucceeded && results.length === 0) {
      const targetReceipts = syncedReceipts.length > 0 ? syncedReceipts : (receipts || []);
      if (targetReceipts && targetReceipts.length > 0) {
        const matched = targetReceipts.filter(r => {
          const rt = safeToDate(r.createdAt).getTime();
          return rt >= fromTime && rt <= toTime;
        });
        const sliced = hasExplicitLimit ? matched.slice(0, limitCount) : matched;
        sliced.forEach(r => {
          if (!seenIds.has(r.id)) {
            seenIds.add(r.id);
            results.push(r);
          }
        });
      }
    }

    // Exclude receipts currently queued for void/deletion
    const voidedIds = new Set(
      queuedActions
        .filter(a => a.type === 'delete-receipt' && actionBelongsToBusiness(a, businessId))
        .map(a => a.payload.receiptId)
    );
    if (voidedIds.size > 0) {
      results = results.filter(r => !voidedIds.has(r.id));
    }

    // Overlay queued refunds, partial payments & paid transitions on range-fetched receipts too
    const pendingReceiptEdits = queuedActions.filter(
      a => (a.type === 'refund-receipt' || a.type === 'record-payment' || a.type === 'mark-receipt-paid') && actionBelongsToBusiness(a, businessId)
    );
    if (pendingReceiptEdits.length > 0) {
      results = results.map(r => {
        let next = r;
        for (const act of pendingReceiptEdits) {
          if (act.payload?.receiptId !== next.id) continue;
          if (act.type === 'mark-receipt-paid') {
            next = { ...next, status: 'paid', amountPaid: Number(next.total) || 0, balanceDue: 0 };
          } else if (act.type === 'record-payment' && act.payload?.paymentRecord) {
            const existing = Array.isArray(next.payments) ? next.payments : [];
            if (!existing.some((entry: any) => entry?.id === act.payload.paymentRecord.id)) {
              const plan = buildPaymentPlan({
                receipt: next,
                amount: Number(act.payload.paymentRecord.amount) || 0,
                method: act.payload.paymentRecord.method || 'Cash',
                note: act.payload.paymentRecord.note,
                paymentId: act.payload.paymentRecord.id,
                actor: {
                  id: act.payload.paymentRecord.recordedBy,
                  name: act.payload.paymentRecord.recordedByName,
                },
                via: act.payload.paymentRecord.via,
                now: safeToDate(act.payload.paymentRecord.createdAt),
              });
              if (plan.ok) {
                next = plan.updatedReceipt;
              }
            }
          } else if (act.type === 'refund-receipt' && act.payload?.refundRecord) {
            const existing = Array.isArray(next.refunds) ? next.refunds : [];
            if (!existing.some((entry: any) => entry?.id === act.payload.refundRecord.id)) {
              const updatedRefunds = [...existing, act.payload.refundRecord];
              const nextRefunded = Math.min(
                Number(next.total) || 0,
                Math.round((receiptRefundedAmount(next) + (Number(act.payload.refundRecord.amount) || 0)) * 100) / 100,
              );
              const candidate: Receipt = {
                ...next,
                refundedAmount: nextRefunded,
                refunds: updatedRefunds,
                lastRefundedAt: act.payload.refundRecord.createdAt,
              };
              const nextBalanceDue = receiptBalanceDue(candidate);
              const nextAmountPaid = receiptAmountPaid(candidate);
              next = {
                ...candidate,
                status: receiptPaymentStatus({ ...candidate, balanceDue: nextBalanceDue, amountPaid: nextAmountPaid }),
                amountPaid: nextAmountPaid,
                balanceDue: nextBalanceDue,
              };
            }
          }
        }
        return next;
      });
    }

    // 🚨 Inject ALL Pending Offline Receipts into the results for realtime calculations!
    const existingIds = new Set(results.map(r => r.id));

    queuedActions
      .filter(a => a.type === 'complete-sale' && a.status === 'pending' && actionBelongsToBusiness(a, businessId))
      .forEach(action => {
        const receipt = action.payload.receiptData;
        if (receipt && !existingIds.has(receipt.id)) {
          const rDate = safeToDate(receipt.createdAt || new Date(action.timestamp));
          const rTime = rDate.getTime();
          if (rTime >= fromTime && rTime <= toTime) {
            results.push({ ...receipt, isOptimistic: true, createdAt: rDate });
            existingIds.add(receipt.id);
          }
        }
      });

    // Sort final outputs descendingly by Date
    results = results.sort((a, b) => safeToDate(b.createdAt).getTime() - safeToDate(a.createdAt).getTime());

    // Branch-filter using the exact shared tenant-verified branch matcher
    if (branchScopesBusiness) {
      results = results.filter(r =>
        recordBelongsToBranch(r.branchId, activeBranchId, activeBranchId === businessId),
      );
    }

    return hasExplicitLimit ? results.slice(0, limitCount) : results;
  }, [businessId, firestore, syncedReceipts, receipts, queuedActions, isRealOnline, activeBranchId, branchScopesBusiness, hasFullSyncedReceipts, initialStats, offlineStats]);

  const currencyCode = business?.settings?.currency || 'NGN';

  const currencySymbol = CURRENCY_SYMBOLS[currencyCode] || '₦';

  const fetchMonthlyAnalytics = useCallback(async (monthCount: number = 12) => {
    if (!getAuth().currentUser || !businessId || !firestore) return [];
    
    const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
    const isOnline = isRealOnline;
    let results: { month: string, revenue: number, count: number }[] = [];

    // For a specific sub-branch, skip Firestore aggregates (they can't filter by branchId)
    // and compute directly from the already branch-filtered receipts state.
    const isSubBranch = activeBranchId && activeBranchId !== 'all' && activeBranchId !== businessId;
    if (isSubBranch) {
      const targetReceipts = receipts || [];
      if (targetReceipts.length > 0) {
        const monthly: Record<string, { revenue: number, count: number }> = {};
        targetReceipts.forEach(r => {
          const date = safeToDate(r.createdAt);
          const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
          if (!monthly[key]) monthly[key] = { revenue: 0, count: 0 };
          monthly[key].revenue += (r.total || 0);
          monthly[key].count += 1;
        });
        results = Object.entries(monthly).map(([month, data]) => ({ month, revenue: data.revenue, count: data.count }));
      }
      return results.sort((a,b) => b.month.localeCompare(a.month)).slice(0, monthCount);
    }

    // 1. If Online, fetch precise aggregates from Firestore (primary branch / all)
    if (isOnline) {
      try {
        const now = new Date();
        const currentYear = now.getFullYear();

        const monthPromises = [];
        for (let i = 0; i <= now.getMonth(); i++) {
          const startDate = new Date(currentYear, i, 1);
          const endDate = new Date(currentYear, i + 1, 0, 23, 59, 59, 999);
          
          const q = query(
            collection(firestore, "receipts"),
            where("businessId", "==", businessId),
            where("createdAt", ">=", startDate),
            where("createdAt", "<=", endDate)
          );
          
          monthPromises.push(getAggregateFromServer(q, {
            revenue: sum('total'),
            count: count()
          }).then(snap => ({
            month: `${currentYear}-${String(i + 1).padStart(2, '0')}`,
            revenue: snap.data().revenue || 0,
            count: snap.data().count || 0
          })));
        }

        results = await Promise.all(monthPromises);
      } catch (err) {
        console.error("Firestore Aggregate Fetch Failed:", err);
      }
    }

    // 2. Fallback to SQLite (Last 12 months among synced receipts)
    if (results.length === 0 && isTauri) {
      try {
        const res = await getMonthlyRevenue(businessId, monthCount);
        if (res && res.length > 0) {
          results = res.map(m => ({ ...m, count: 0 }));
        }
      } catch (err) {
        console.error("SQLite Monthly Fetch Failed:", err);
      }
    }

    // 3. Fallback to synced receipts (volatile or cached)
    if (results.length === 0) {
      const targetReceipts = syncedReceipts.length > 0 ? syncedReceipts : (receipts || []);
      if (targetReceipts && targetReceipts.length > 0) {
        const monthly: Record<string, { revenue: number, count: number }> = {};
        targetReceipts.forEach(r => {
          const date = safeToDate(r.createdAt);
          const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
          if (!monthly[key]) monthly[key] = { revenue: 0, count: 0 };
          monthly[key].revenue += (r.total || 0);
          monthly[key].count += 1;
        });
        results = Object.entries(monthly).map(([month, data]) => ({ month, revenue: data.revenue, count: data.count }));
      }
    }

    // 🚨 Inject ALL Pending Offline Revenue into corresponding month aggregates!
    queuedActions.filter(a => a.type === 'complete-sale' && a.status === 'pending').forEach(action => {
      const receipt = action.payload.receiptData;
      if (receipt) {
        const rDate = safeToDate(receipt.createdAt || new Date(action.timestamp));
        const key = `${rDate.getFullYear()}-${String(rDate.getMonth() + 1).padStart(2, '0')}`;
        
        const existing = results.find(m => m.month === key);
        if (existing) {
          existing.revenue += (receipt.total || 0);
          existing.count += 1;
        } else {
          results.push({ month: key, revenue: receipt.total || 0, count: 1 });
        }
      }
    });

    return results.sort((a,b) => b.month.localeCompare(a.month)).slice(0, monthCount);
  }, [businessId, firestore, syncedReceipts, receipts, queuedActions, isRealOnline, activeBranchId]);


  // Slow-changing catalog, tenant, auth, and queue state — isolated from fast-changing
  // POS cart updates so AppLayout, sidebar, header, and useBusiness() never re-render
  // when a cashier taps '+' or edits cart quantities at the till.
  const catalogValue: POSCatalogContextType = useMemo(() => ({
    // Gate localStorage-bootstrapped snapshots on `isMounted` so the client's first
    // hydration pass matches SSR HTML identically (prevents React error #418 on hard reload).
    business: isMounted ? business : null,
    products: isMounted ? products : null,
    receipts: isMounted ? receipts : null,
    customers: isMounted ? customers : null,
    onlineOrders: isMounted ? onlineOrders : null,
    currentUserProfile: isMounted ? profile : null,
    isLoading: (isUserLoading && !offlineProfile) ||
               (!!user && !businessId && (isRealOnline || !offlineProfileSettled)) ||
               (isLoadingBusiness && !business && (isRealOnline || !isCacheHydrated)) || 
               ((() => {
                 const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__;
                 /*
                  * The product terms all route through `isProductCatalogPending`
                  * now. They used to test `!hasFullSyncedProducts` directly, which
                  * was only safe because `fetchFullProducts` set that flag in a
                  * `finally` — including after a throw. With the flag set on
                  * success alone, a failed sync would leave this stuck true and
                  * hang the whole shell, so the terminal cases live in one place
                  * that is guaranteed to resolve.
                  */
                 if (isTauri) {
                   return isProductCatalogPending;
                 }
                 return isProductCatalogPending ||
                        ((!customers || customers.length === 0) && !hasFullSyncedCustomers && isRealOnline) ||
                        ((!receipts || receipts.length === 0) && !hasFullSyncedReceipts && isRealOnline) ||
                        (isFullSyncingCustomers && (!customers || customers.length === 0) && isRealOnline && !hasFullSyncedCustomers);
               })()) ||
               !isMounted, 
    isUserLoading: isUserLoading || (!!user && !profile) || !isMounted, 
    user, firestore,
    isProfileReady: isMounted ? isProfileReady : false,
    isWholesaleEnabled, canUseWholesalePricing, isPartialPaymentsEnabled,
    currencySymbol, currencyCode, triggerRefresh,
    isConfettiActive, triggerConfetti, setIsConfettiActive,
    queuedActions: isMounted ? queuedActions : [], isQueueProcessing, addToQueue, processQueue, clearFailedActions, retryFailedActions, queueSyncProgress, updateQueuedAction, addProductWithImage, removeFromQueue,
    mutateBusiness, isSyncing, isFullSyncingCustomers, isFullSyncingProducts, isFullSyncingReceipts, optimisticProducts: [],
    isProductCatalogPending, productSyncError, isCatalogUnverified, retryProductSync,

    impersonatedUserId: isMounted ? impersonatedUserId : null, impersonateUser, stopImpersonation, isImpersonating: isMounted ? isImpersonating : false,
    searchCustomers, searchCustomersByField, findExistingCustomer,
    allCustomersUnfiltered: isMounted ? allCustomers : null,
    allProductsUnfiltered: isMounted ? allProducts : null,
    allReceiptsUnfiltered: isMounted ? allReceipts : null,
    refreshCustomers: fetchFullCustomers, searchReceipts: async () => [],
    fetchReceiptsInRange, searchProducts, searchProductsByField, findProductBySku,
    fetchDetailedAnalytics, 
    fetchMonthlyAnalytics,
    fetchMoreReceipts: async () => 0, fetchMoreCustomers: async () => 0, fetchMoreProducts: async () => 0,

    voidReceipt, refundReceipt, recordReceiptPayment,
    users: isMounted ? users : [], auditLogs: isMounted ? auditLogs : [],
    isOnline: isRealOnline,
    isDesktopApp,

    stats: isMounted ? stats : null, 
    isSubscriptionActive: isMounted ? resolveSubscriptionActive(business) : true,
    isReadOnly: isMounted ? isCoreFeatureBlocked(business) : false
  }), [business, products, receipts, customers, onlineOrders, allProducts, allReceipts, allCustomers, currentUserProfile, profile, offlineProfile, offlineProfileSettled, isCacheHydrated, isUserLoading, user, firestore, isWholesaleEnabled, canUseWholesalePricing, isPartialPaymentsEnabled, isConfettiActive, triggerRefresh, triggerConfetti, queuedActions, isQueueProcessing, addToQueue, processQueue, clearFailedActions, retryFailedActions, queueSyncProgress, updateQueuedAction, removeFromQueue, mutateBusiness, isSyncing, isFullSyncingCustomers, isFullSyncingProducts, isFullSyncingReceipts, isProductCatalogPending, productSyncError, isCatalogUnverified, retryProductSync, impersonatedUserId, isImpersonating, stats, currencySymbol, currencyCode, impersonateUser, stopImpersonation, searchCustomers, searchProducts, fetchReceiptsInRange, fetchDetailedAnalytics, fetchMonthlyAnalytics, isProfileReady, isLoadingBusiness, isLoadingProducts, isLoadingCustomers, isMounted, voidReceipt, refundReceipt, recordReceiptPayment, users, auditLogs, isRealOnline, isDesktopApp, fetchFullCustomers]);

  const value: POSContextType = useMemo(() => ({
    ...catalogValue,
    cart: isMounted ? cart : [],
    pricingTier, setPricingTier,
    isPartialPayment, setIsPartialPayment,
    partialPaymentAmount, setPartialPaymentAmount,
    includePreviousBalance, setIncludePreviousBalance,
    addToCart, removeFromCart, updateQuantity, updateCartItemPrice, clearCart,
    selectedCustomer: isMounted ? selectedCustomer : null, selectCustomer,
    subtotal: isMounted ? subtotal : 0,
    tax: isMounted ? tax : 0,
    taxRate, discount,
    total: isMounted ? total : 0,
    setTax: setTaxRate, setDiscount,
    paymentMethod, setPaymentMethod,
    splitPayments, setSplitPayments,
    amountReceived, setAmountReceived,
    autoPrint, setAutoPrint,
    resetPOS,
    heldSales: isMounted ? heldSales : [],
    holdCurrentSale, resumeHeldSale, deleteHeldSale,
  }), [catalogValue, isMounted, cart, pricingTier, setPricingTier, isPartialPayment, partialPaymentAmount, includePreviousBalance, addToCart, removeFromCart, updateQuantity, updateCartItemPrice, clearCart, selectedCustomer, selectCustomer, subtotal, tax, taxRate, discount, total, paymentMethod, splitPayments, amountReceived, autoPrint, resetPOS, heldSales, holdCurrentSale, resumeHeldSale, deleteHeldSale]);

  return (
    <POSCatalogContext.Provider value={catalogValue}>
      <POSContext.Provider value={value}>{children}</POSContext.Provider>
    </POSCatalogContext.Provider>
  );
}

export const usePOSCatalog = () => {
  const context = useContext(POSCatalogContext);
  if (context === undefined) throw new Error('usePOSCatalog must be used within a POSProvider');
  return context;
};

export const usePOS = () => {
  const context = useContext(POSContext);
  if (context === undefined) throw new Error('usePOS must be used within a POSProvider');
  return context;
};

export const useBusiness = () => {
  const context = useContext(POSCatalogContext);
  if (context === undefined) throw new Error('useBusiness must be used within a POSProvider');
  return context.business;
};
