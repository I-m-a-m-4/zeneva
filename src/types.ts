

export type PricingTier = 'retail' | 'wholesale';

/**
 * A discrete inventory lot/batch with its own quantity and expiry date.
 * Enables true FEFO (First Expired, First Out) deduction at POS and accurate
 * per-batch expiry alerting when new stock arrives with a later expiry date.
 */
export interface ProductBatch {
    id: string;
    quantity: number;
    /** ISO date string (`YYYY-MM-DD`) for the batch expiry date, or empty/undefined for undated lots. */
    expiryDate?: string;
    /** Optional manufacturer lot/batch code (e.g. "LOT-2026-A"). */
    batchNumber?: string;
    /** Optional unit cost paid for this specific batch. */
    costPrice?: number;
    /** ISO timestamp when this batch was received/added. */
    receivedAt?: string;
}

export interface Product {
    id: string;
    businessId: string;
    name: string;
    sku: string;
    barcode?: string;
    category: string;
    price: number;
    /** Optional per-base-unit wholesale selling price. Falls back to retail `price` when unset. */
    wholesalePrice?: number;
    /** Optional minimum base-unit quantity threshold for wholesale pricing. */
    wholesaleMinQty?: number;
    costPrice?: number;
    /**
     * True when `costPrice` was derived rather than known.
     *
     * A cost filled from a stated margin ("I sell drinks at 25%") is a guess, and
     * without this flag it is indistinguishable from one read off a supplier's invoice
     * — so every margin report would present arithmetic on an assumption as fact, and
     * the shop would price against it. Absent or `false` means the figure came from a
     * human or a waybill.
     *
     * A real cost may overwrite an estimate freely; an estimate must never overwrite a
     * real cost. See `src/lib/import/cost-prices.ts`.
     */
    costPriceEstimated?: boolean;
    stock: number;
    imageUrl?: string;
    imageHint?: string;
    description?: string;
    lowStockThreshold?: number;
    createdAt?: any;
    updatedAt?: any;
    expiryDate?: any;
    /** Optional per-lot expiry batches for FEFO sales deduction and accurate per-batch expiry alerts. */
    batches?: ProductBatch[];
    categoryType?: 'product' | 'service';
    lowercaseName?: string;
    branchId?: string;

    // --- Premium Inventory Features ---
    type?: 'single' | 'variant' | 'composite';
    parentId?: string; // For variants, references the main template product
    variantName?: string; // e.g., 'Size'
    variantValue?: string; // e.g., 'Large'
    components?: { productId: string; quantity: number }[]; // For composite items
    baseUnit?: string; // e.g., 'Piece'
    uomConversions?: {
        unitName: string; // e.g., 'Carton', 'Pack'
        multiplier: number; // e.g., 24, 10
        price?: number; // Optional retail override price for this UoM
        wholesalePrice?: number; // Optional wholesale price for this UoM
        barcode?: string; // Optional barcode printed on this larger unit (e.g., Pack/Box)
    }[];

    // --- Industry & Electronics Tracking ---
    isSerializable?: boolean;
    serialNumbers?: string[]; // Array of active serial numbers / IMEIs
    supplierId?: string;
    supplierName?: string;

    // --- Archival / Discontinued Status ---
    isArchived?: boolean;
    archivedAt?: any;
    archivedReason?: string;
}
export type InventoryItem = Product;
export interface CartItem {
    product: Product;
    quantity: number;
    unit?: string;
    multiplier?: number;
    priceTier?: PricingTier;
    isPriceOverride?: boolean;
    originalPrice?: number;
    priceOverrideNote?: string;
    costPriceOverride?: number;
    originalCostPrice?: number;
    addedViaBarcode?: boolean;
    selectedSerialNumber?: string;
}

export interface HeldSale {
    id: string;
    items: CartItem[];
    customer?: Customer | null;
    timestamp: number;
    total: number;
    notes?: string;
    branchId?: string;
    pricingTier?: PricingTier;
}

export type TopSellingItem = Product & {
    quantitySold: number;
};

export type UserRole = 'admin' | 'manager' | 'vendor_operator';

export interface UserProfile {
    onboardingStep?: number;
    id: string;
    businessId: string;
    branchId?: string;
    name: string;
    businessName?: string;
    email: string;
    phone?: string;
    role: UserRole;
    createdAt?: any;
    surveyCompleted?: boolean;
    /**
     * 'suspended' is written by the Cyber Shield hard-kill
     * (src/components/admin/cyber-shield.tsx) and is filtered on there, so it
     * belongs in the union even though nothing else sets it — it was missing,
     * which made every status filter silently miss suspended accounts.
     */
    status?: 'active' | 'inactive' | 'suspended' | 'deleted';
    /** Set alongside status:'suspended' by the hard-kill, for provenance. */
    suspendedAt?: any;
    suspendedBy?: string;
    lastSeen?: any;
    permissions?: Record<string, boolean>;
    platformsUsed?: string[];
    totalUsageSeconds?: number; // cumulative app usage in seconds (tracked by useSessionTracker)
    pagesVisited?: number; // cumulative page views (tracked by UserActivityTracker)
    pageViews?: Record<string, number>; // per-route view counts; keys normalised by routeKey()
    /**
     * Product-intelligence counters, all written by `UserActivityTracker` on its
     * existing heartbeat so they cost no extra Firestore writes.
     * See src/lib/product-telemetry.ts for the collector and the event registry.
     *
     * `featureUsage` is keyed by a declared event in `FEATURE_EVENTS` — a key that
     * is not in that registry is dropped rather than stored, because the registry
     * is what lets the admin board show a feature nobody uses as the zero it is.
     * `pageDwell` is on-screen time only (the clock stops on tab-hide), and
     * `pagePerf` times client-side route transitions, never the initial hard load.
     */
    featureUsage?: Record<string, number>;
    pageDwell?: Record<string, { ms: number; n: number }>;
    pagePerf?: Record<string, { ms: number; n: number }>;
    lastPage?: string; // most recent route this user opened
    appVersion?: string; // Latest app version used by the user
    deviceType?: string; // 'Desktop App' | 'Mobile App' | 'Mobile' | 'Web' - written by UserActivityTracker
    country?: string; // Resolved at sign-in by UserActivityTracker; absent when lookup failed
    ip?: string; // Last known public IP, for the admin login-location column
    /**
     * The app language this user actually reads Zeneva in — a LocaleCode ('en',
     * 'fr', ...), written by UserActivityTracker on the existing heartbeat.
     * Distinct from the browser language on the session doc: that one is what
     * the device is set to, this one is what the user chose.
     */
    language?: string;
    /**
     * The invitation code this account was created from, written once at signup
     * for invited members only (absent for self-registered owners).
     *
     * This is not decorative: firestore.rules needs it. `create` on a user
     * document has to prove the caller is entitled to the `businessId` they are
     * claiming, and for an invited member that proof is the invitation itself.
     * Rules cannot query a collection, so the document id has to be recorded
     * here for the rule to `get()` it and match email, businessId and role.
     */
    invitationCode?: string;
    /**
     * How this account was initially authenticated — 'google' for Continue with
     * Google, 'email' for email/password. Written once at signup; absent on
     * accounts created before this field was introduced.
     */
    authProvider?: 'google' | 'email';
    /**
     * True once this address has opted out of marketing email, written by
     * `src/app/api/unsubscribe/route.ts` when the recipient confirms the
     * unsubscribe link in a campaign footer.
     *
     * Set on *every* account sharing the address, because someone unsubscribes an
     * inbox rather than a row. Only gates marketing: essential account mail
     * (receipts, resets, security) is not a subscription and ignores this flag.
     * `sendEmail` re-checks it server-side, since a campaign's recipient list is
     * built once and goes stale the moment somebody unsubscribes mid-run.
     */
    marketingOptOut?: boolean;
    marketingOptOutAt?: any;
    /**
     * Which lifecycle ("drip") notifications this account has already been
     * sent, as `{ [stageId]: Timestamp }` — see
     * src/lib/lifecycle-notifications.ts.
     *
     * This lives on the user document rather than in localStorage on purpose.
     * The flag that says "already sent" has to be as durable as the thing it
     * guards: kept per-browser, a second device, a cleared cache or a
     * reinstalled desktop app all read it as empty and resent every message,
     * which is what produced the duplicate storm in the notification centre.
     *
     * The timestamps are also what enforces spacing — the scheduler holds back
     * anything due within LIFECYCLE_MIN_GAP_DAYS of the most recent entry, so a
     * schedule that has gone stale drips instead of emptying at once.
     */
    lifecycleNotifications?: Record<string, any>;
}


export interface CustomerInsightsOutput {
    summary: string;
    productSuggestions: string[];
    engagementTactics: string[];
    createdAt?: any;
}

export interface Customer {
    id: string;
    businessId: string;
    name: string;
    email: string;
    phone?: string;
    code?: string;
    loyaltyPoints?: number;
    totalSpent?: number;
    lastPurchaseDate?: any;
    createdAt?: any;
    updatedAt?: any;
    lowercaseName?: string;
    lowercaseEmail?: string;
    aiInsights?: CustomerInsightsOutput;
    branchId?: string;
    /**
     * Free-form labels the shop applies itself — "wholesale", "pays late",
     * "Ikeja branch". Deliberately uncontrolled: a fixed taxonomy cannot cover
     * what a corner shop and a salon both need.
     *
     * Stored on the customer document rather than in a subcollection. A tag is
     * read on every list render, and Firestore cost is a standing constraint
     * here — a subcollection would mean one query per customer.
     */
    tags?: string[];
    /**
     * The shop's own note about this person. One field, overwritten in place.
     *
     * Not an append-only activity log, on purpose: a log needs a subcollection,
     * which costs a read per customer on every open and a write per entry. If a
     * timeline is ever wanted, it needs its own design and its own budget.
     */
    notes?: string;
}

export interface Receipt {
    id: string;
    businessId: string;
    receiptNumber?: string;
    items: {
        productId: string;
        name: string;
        quantity: number;
        unit?: string | null;
        multiplier?: number;
        priceTier?: PricingTier;
        price: number;
        costPrice?: number;
        /**
         * True when `costPrice` on this receipt line is already scaled to the sold unit
         * (`baseCostPrice × multiplier`). Absent on older receipts written before the UoM
         * cost fix so analytics can safely repair legacy multi-unit lines.
         */
        unitCostIncludesMultiplier?: boolean;
        /**
         * True when the cashier typed this price over the shelf price, with
         * `listPrice` recording what the shelf said at the time.
         *
         * Both are captured at the moment of sale because they cannot be
         * recovered later: comparing a historic sale against the product's
         * *current* price makes every honest price rise look like an override.
         * Read by the loss-prevention scan (src/lib/forensics.ts, check D4).
         * Absent on sales recorded before this was added.
         */
        priceOverridden?: boolean;
        listPrice?: number;
        priceOverrideNote?: string;
    }[];
    customer?: { id: string, name: string, email: string } | null;
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    timestamp?: any;
    subtotal: number;
    tax: number;
    discount: number;
    total: number;
    totalCost?: number;
    profit?: number;
    paymentMethod: 'Cash' | 'Card' | 'Bank Transfer' | 'Invoice' | 'Split';
    priceTier?: PricingTier;
    splitPayments?: { method: string; amount: number }[];
    status?: 'paid' | 'partially_paid' | 'unpaid' | 'pending' | 'partially_refunded' | 'refunded';
    /** Cumulative amount actually paid by the customer (initial deposit + follow-up installments). */
    amountPaid?: number;
    /** Remaining unpaid balance owed by the customer (`Math.max(0, netTotal - amountPaid)`). */
    balanceDue?: number;
    /** Snapshot of the customer's unpaid balance on older bills when this sale/invoice was created (B/F). */
    previousCustomerBalance?: number;
    /** Whether old unpaid balance (`previousCustomerBalance`) should be reflected on this sale/invoice. Defaults to true when omitted. */
    includePreviousBalance?: boolean;
    /** Append-only audit trail of deposits and follow-up installment payments on this sale/invoice. */
    payments?: SalePaymentRecord[];
    lastPaymentAt?: any;
    /** Cumulative cash/credit refunded back to the customer across all `refunds` entries. */
    refundedAmount?: number;
    /** Append-only audit trail of full or partial refunds issued against this receipt. */
    refunds?: SaleRefundRecord[];
    lastRefundedAt?: any;
    createdAt: any; // Can be a Date or a Firestore Timestamp
    /** True when an admin chose the sale date instead of using the sync clock. */
    isBackdated?: boolean;
    /** True when created via the Invoice/Sales Smart Importer (migration or document scan). */
    /** True when this ledger entry records an opening/old debt or manual cash credit advance without selling inventory. */
    isDebtAdjustment?: boolean;
    debtAdjustmentType?: 'opening_balance' | 'cash_advance' | 'manual_credit';
    debtAdjustmentNote?: string;
    isImported?: boolean;
    /**
     * Whether this sale/invoice deducted product stock when recorded.
     * Absent or `true` means stock was deducted (all normal POS sales); `false` means
     * a migrated historical record that must NOT deduct stock or restore phantom stock on void.
     */
    stockDeducted?: boolean;
    notes?: string;
    createdBy?: string;
    cashierName?: string;
    flagged?: {
        reason: string;
        openTime?: string;
        closeTime?: string;
    } | null;
    branchId?: string;
    isOffline?: boolean;
    syncedAt?: any;
    wasScanned?: boolean;
    receiptMethod?: 'printed' | 'digital' | 'none';
}

export interface OnlineOrder {
    id: string;
    businessId: string;
    customerId?: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    customerAddress: string;
    items: {
        productId: string;
        name: string;
        quantity: number;
        price: number;
    }[];
    total: number;
    shippingDetails?: {
        name: string;
        price: number;
        type: 'delivery' | 'pickup';
        location?: string;
    };
    status: 'pending' | 'paid' | 'shipped' | 'cancelled';
    paymentMethod?: 'Paystack' | 'Bank Transfer' | 'WhatsApp';
    paymentReference?: string;
    createdAt: any;
    branchId?: string;
}

export type PaymentRecordMethod = 'Cash' | 'Card' | 'Bank Transfer';

export interface SalePaymentRecord {
    id: string;
    amount: number;
    method: PaymentRecordMethod;
    createdAt: any;
    recordedBy?: string;
    recordedByName?: string;
    note?: string;
    via?: 'pos' | 'invoices' | 'receipts' | 'customers' | 'zen-ai';
}

export type RefundMethod = 'Cash' | 'Card' | 'Bank Transfer' | 'Store Credit' | 'Debt Credit';

export type RefundSettlementMode = 'deduct_debt' | 'cash_refund';

export interface SaleRefundItem {
    lineIndex: number;
    productId: string;
    name: string;
    quantity: number;
    unit?: string | null;
    multiplier?: number;
    unitPrice: number;
    refundAmount: number;
    restocked: boolean;
}

export interface SaleRefundRecord {
    id: string;
    createdAt: any;
    refundedBy?: string;
    refundedByName?: string;
    method: RefundMethod;
    reason: string;
    amount: number;
    /** How this return was settled when the invoice had an unpaid balance ('deduct_debt' vs 'cash_refund'). */
    settlementMode?: RefundSettlementMode;
    /** Portion of `amount` applied directly to reduce the customer's unpaid balance on this invoice. */
    debtReduced?: number;
    /** Portion of `amount` physically refunded to the customer via Cash / Bank Transfer / Card / Store Credit. */
    cashReturned?: number;
    items: SaleRefundItem[];
    restock: boolean;
    via?: 'pos' | 'zen-ai';
}

export interface QueuedAction {
    id: string;
    type:
        | 'complete-sale'
        | 'update-product'
        | 'adjust-stock'
        | 'add-customer'
        | 'update-customer'
        | 'delete-customer'
        | 'bulk-update-products'
        | 'bulk-add-products'
        | 'add-product'
        | 'delete-product'
        | 'update-settings'
        | 'add-audit-log'
        | 'delete-receipt'
        | 'refund-receipt'
        | 'record-payment'
        | 'mark-receipt-paid'
        | 'add-expense'
        | 'add-inventory-transaction';
    description: string;
    payload: any;
    timestamp: number;
    status: 'pending' | 'processing' | 'completed' | 'failed';
    errorMessage?: string;
}

export interface AISuggestion {
    title: string;
    description: string;
    severity: 'High' | 'Medium' | 'Low';
}

export interface AISuggestions {
    suggestions: AISuggestion[];
    createdAt: any; // Firestore Timestamp
}

// --- New AI Analysis Types ---

export interface SmartStockRecommendation {
    productId: string;
    name: string;
    recommendedStock: number;
    confidence: number;
    reason: string;
}

export interface DemandHeatmap {
    title: string;
    insight: string;
}

export interface RevenueOpportunity {
    productId: string;
    name: string;
    lostRevenue: number;
    reason: string;
    suggestion: string;
}

export interface SmartMerchandising {
    primaryProductName: string;
    pairedProductName: string;
    insight: string;
    recommendation: string;
}

export interface SlowMovingInventory {
    productId: string;
    name: string;
    daysUnsold: number;
    capitalLocked: number;
    suggestion: string;
}

export interface PricingRecommendation {
    productId: string;
    name: string;
    currentPrice: number;
    suggestedPrice: number;
    strategy: 'Psychological' | 'Penetration' | 'Bundle';
    reasoning: string;
}

export interface IrresistibleOffer {
    offerName: string;
    productIds: string[];
    productNames: string[];
    originalTotalPrice: number;
    suggestedBundlePrice: number;
    savings: number;
    marketingPitch: string;
}

export interface BusinessHealth {
    score: number; // 0-100
    status: 'Healthy' | 'Needs Attention' | 'At Risk';
    summary: string; // A brief sentence about the score.
}

export interface CustomerSegment {
    segmentName: string;
    description: string;
    customers: {
        name: string;
        email?: string;
    }[];
    suggestedCampaign: {
        title: string;
        body: string;
        ctaText: string;
    };
}


export interface BlogHeadline {
    headline: string;
    difficulty: 'low' | 'med' | 'high';
    searchVolume: string;
}

export interface ContentPlanner {
    blogFocus: string;
    headlines: BlogHeadline[];
}

/**
 * Content Strategy AI flow contract.
 *
 * These live here rather than in `src/ai/flows/content-strategy-flow.ts` because
 * `scripts/prepare-tauri.mjs` clears `src/ai` for the static-export build and
 * replaces that module with a client-safe stub. The admin component still needs
 * the types to compile, so they cannot live in the file that gets stubbed.
 * The flow re-exports them, so existing `@/ai/flows/...` type imports keep working.
 */
export interface ContentStrategyPlatformStats {
    totalUsers?: number;
    totalBusinesses?: number;
    totalProducts?: number;
    totalReceipts?: number;
    platformGmv?: number;
    averageSalesPerDay?: number;
    platformAOV?: number;
    topLocation?: string;
    topIndustries?: string[];
}

export interface ContentStrategyInput {
    theme: string;
    platform: string;
    persona: string;
    seedKnowledge?: string;
    platformStats?: ContentStrategyPlatformStats;
}

export interface ContentSectionOutline {
    heading: string;
    talkingPoints: string[];
}

export interface ContentStrategyOutput {
    title: string;
    seoKeywords: string[];
    introduction: string;
    outline: ContentSectionOutline[];
    ctaText: string;
    backlinkOpportunities: string[];
    marketingPitch: string;
}

export interface BusinessAnalysisOutput {
    smartStockRecommendations?: SmartStockRecommendation[];
    demandHeatmap?: DemandHeatmap;
    revenueOpportunities?: RevenueOpportunity[];
    smartMerchandising?: SmartMerchandising[];
    irresistibleOffers?: IrresistibleOffer[];
    slowMovingInventory?: SlowMovingInventory[];
    businessHealth?: BusinessHealth;
    customerSegments?: CustomerSegment[];
    pricingRecommendations?: PricingRecommendation[];
    contentPlanner?: ContentPlanner;
    createdAt?: any;
}


export interface Branch {
    id: string;
    businessId: string;
    name: string;
    address?: string;
    isPrimary: boolean;
    isActive: boolean;
    createdAt: any;
}

export interface BusinessInstance {
    id: string;
    name: string;
    address?: string;
    ownerId: string;
    createdAt: any; // Firestore Timestamp
    trialExpiresAt?: any; // Firestore Timestamp
    plan?: 'starter' | 'pro' | 'growth' | 'business';
    accessLevel?: 'lifetime';
    status?: 'active' | 'deleted';
    deletedAt?: any;

    /**
     * ── AI metering. Document root, not `settings` ──────────────────────────
     *
     * These lived under `settings` in this interface for a long time while every
     * reader and writer in the codebase used them at the root — `src/app/api/chat/route.ts`
     * reads `businessData.aiUsageCount` and writes `aiBonusCredits` at the top level, and
     * `entitlementFieldsLocked()` in `firestore.rules` locks them there by name. The type
     * was simply wrong, and the cost of that is silent: a field declared at the wrong
     * depth reads `undefined` for ever, so a quota check passes and a credit grant
     * evaporates without an error anywhere.
     *
     * All of these are **owner-locked in the rules** — a tenant cannot write them, only
     * the Admin SDK can. That is what makes them safe to bill against.
     */

    /** Month the counter belongs to, as `YYYY-MM`. Not a day — the cap is monthly. */
    aiUsageCurrentDate?: string;
    /** Turns used inside `aiUsageCurrentDate`. Reset by comparing the month, never cleared. */
    aiUsageCount?: number;
    /** Day the vision image counter belongs to, as `YYYY-MM-DD`. Daily image upload cap. */
    aiImageUsageDate?: string;
    /** Image scans used inside `aiImageUsageDate`. */
    aiImageUsageCount?: number;
    /**
     * Purchased and granted credit balance, spent once the monthly allowance runs out.
     * Non-expiring and never reset. The name is historic — it predates credits being
     * something you can buy, and renaming it would mean migrating every live balance,
     * the rules entry and the admin board for no user-visible gain.
     */
    aiBonusCredits?: number;
    /** Lifetime per-tool call counts, keyed by tool name. Predates the daily rollups. */
    aiToolUsageCounts?: Record<string, number>;

    /** Set by the subscription grant. Locked in the rules alongside `plan`. */
    subscriptionReference?: string;
    isVerified?: boolean;
    featureOverrides?: Record<string, boolean>;

    /** Referral program properties */
    referralCode?: string;
    referredBy?: {
        code: string;
        referrerBusinessId: string;
        referrerBusinessName?: string;
        appliedAt: any;
        rewardClaimed: boolean;
    };
    referralStats?: {
        totalReferred: number;
        completedReferrals: number;
        rewardDaysEarned: number;
    };

    settings?: {
        phone?: string;
        email?: string;
        currency?: string;
        timezone?: string;
        defaultTaxRate?: number;
        primaryColor?: string;
        logoUrl?: string;
        paymentBankAccountId?: string;
        paymentBankName?: string;
        paymentAccountName?: string;
        paymentBankCode?: string;
        paymentInstructions?: string;
        paystackSubaccount?: string;
        paystackSubaccountCode?: string;
        usdToNgnRate?: number;
        vendorPolicyEnabled?: boolean;
        vendorPolicyText?: string;
        loyaltyProgramEnabled?: boolean;
        pointsPerUnit?: number;
        loyaltyPointsForReward?: number;
        loyaltyRewardDiscountPercentage?: number;
        productCategories?: string[];
        multiBranchEnabled?: boolean;

        /**
         * Whether the owner has opted in to the business rating.
         *
         * **Three states, and the difference matters.** `undefined` means they have never
         * been asked, and only that state shows the invitation card in Reports. `false`
         * means they were asked and said no, so nothing about the rating may appear
         * anywhere again — re-offering it is the exact thing the opt-in exists to prevent.
         * `true` means every surface behaves as it always did.
         *
         * Distinct from `score === null`, which means "not enough data to score yet".
         * Collapsing the two makes "why is my score blank" unanswerable.
         */
        ratingEnabled?: boolean;
        /**
         * Opt-in toggle for Wholesale pricing mode (Settings -> Appearance / Personalization).
         * Off by default so retail-only shops stay uncluttered. Units of Measure (Pack/Carton)
         * always remain available regardless of this flag, and existing `wholesalePrice` data
         * on products is preserved untouched if toggled off.
         */
        wholesaleEnabled?: boolean;
        aiTroubleshootSuggestions?: AISuggestions;
        businessAnalysis?: BusinessAnalysisOutput;
        publicStore?: {
            enabled?: boolean;
            headline?: string;
            slug?: string;
            bannerImageUrl?: string;
            desktopColumns?: 3 | 4 | 5;
            footerText?: string;
            description?: string;
            socialTwitter?: string;
            socialInstagram?: string;
            socialFacebook?: string;
            socialWhatsapp?: string;
            hideOutOfStock?: boolean;
            officeLocations?: string;
            contactPhone?: string;
            contactEmail?: string;
            businessHours?: string;
            googleMapsLink?: string;
            shippingOptions?: { name: string; price: number; type: 'delivery' | 'pickup'; location?: string; }[];
        },
        industry?: string;
        language?: string;
        inventoryStartDate?: any;
        fiscalYearStart?: string;
        state?: string;
        country?: string;
        operatingHours?: {
            enabled: boolean;
            openTime: string; // HH:mm
            closeTime: string; // HH:mm
            preventSalesOutsideHours: boolean;
        };
        allowPosPriceOverride?: boolean;
        /**
         * Opt-in toggle for Partial Payments / Part-Payment & Credit Balance tracking
         * (Settings -> Personalization). Off by default so fast-checkout stores stay uncluttered.
         * Existing partially-paid receipts remain collectable even if turned off later.
         */
        allowPartialPayments?: boolean;
        allowCashierExpenseLogging?: boolean;
        allowManagerCostPriceView?: boolean;
        requireAdminApprovalForVoids?: boolean;
        allowBackorders?: boolean;
        /**
         * Dual-Screen Customer-Facing Display (CFD) configuration
         * (Settings -> Personalization). Powers rear/secondary displays on
         * dual-screen POS terminals (Windows Tauri desktop & web browsers).
         */
        customerDisplay?: CustomerDisplaySettings;
        /**
         * Selected invoice visual layout configured in Settings -> Financials & Billing.
         * Unset / `'classic'` preserves the original default Zeneva invoice design.
         */
        invoiceTemplate?: InvoiceTemplateId;
        /**
         * When enabled, debtor/credit invoices render & print in compact 80mm thermal
         * receipt size (matching cash receipts) instead of wide A4 sheets.
         */
        compactThermalInvoices?: boolean;
        /**
         * Opt-in toggle for Restaurant & Kitchen Mode (Settings -> Personalization).
         * Off by default so retail/pharmacy stores stay uncluttered. Unlocks the
         * Kitchen Display System (KDS), Dining Orders, Tables, and Modifiers.
         */
        restaurantModeEnabled?: boolean;
        restaurantConfig?: RestaurantConfig;
    };
}

export type RestaurantOrderType = 'dine_in' | 'takeaway' | 'delivery';
export type RestaurantTableStatus = 'available' | 'occupied' | 'reserved';
export type KitchenOrderStatus = 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled';

export interface RestaurantTable {
    id: string;
    name: string;
    section?: string;
    capacity: number;
    status?: RestaurantTableStatus;
}

export interface RestaurantModifierOption {
    id: string;
    name: string;
    priceDelta: number;
}

export interface RestaurantModifierGroup {
    id: string;
    name: string;
    required?: boolean;
    multiSelect?: boolean;
    applicableCategories?: string[];
    options: RestaurantModifierOption[];
}

export interface RestaurantConfig {
    tables?: RestaurantTable[];
    modifierGroups?: RestaurantModifierGroup[];
    autoSendOnCheckout?: boolean;
    kdsSoundEnabled?: boolean;
}

export interface KitchenOrderItem {
    productId: string;
    name: string;
    quantity: number;
    unit?: string | null;
    unitPrice: number;
    modifiers?: { groupName: string; optionName: string; priceDelta: number }[];
    note?: string;
    done?: boolean;
}

export interface KitchenOrder {
    id: string;
    businessId: string;
    branchId?: string;
    ticketNumber: string;
    orderType: RestaurantOrderType;
    tableId?: string | null;
    tableName?: string | null;
    serverId?: string | null;
    serverName?: string | null;
    customerName?: string | null;
    notes?: string;
    items: KitchenOrderItem[];
    total: number;
    status: KitchenOrderStatus;
    paymentStatus: 'unpaid' | 'paid';
    receiptId?: string | null;
    createdAt: any;
    startedAt?: any;
    readyAt?: any;
    servedAt?: any;
    updatedAt?: any;
}

export type InvoiceTemplateId = 'classic' | 'modern' | 'minimal' | 'executive' | 'bold';

export type CustomerDisplayTheme = 'auto' | 'light' | 'brand' | 'dark';
export type CustomerDisplayLayout = 'split' | 'classic' | 'compact';

export interface CustomerDisplaySettings {
    enabled: boolean;
    theme: CustomerDisplayTheme;
    layout: CustomerDisplayLayout;
    welcomeHeadline: string;
    welcomeSubtext: string;
    thankYouHeadline: string;
    thankYouSubtext: string;
    thankYouDurationSec: number;
    promoMessages: string[];
    promoIntervalSec: number;
    promoImageUrls?: string[];
    showItemImages: boolean;
    showFeaturedProducts: boolean;
    /**
     * When true (default), shoppers on a touch-capable customer screen can tap products
     * and adjust line quantities — syncing automatically into the cashier's live POS cart.
     * Switch off for non-touch / view-only rear monitors.
     */
    allowCustomerTouch: boolean;
    showUnitPrice: boolean;
    showSavingsBadge: boolean;
    showCustomerName: boolean;
    showCashChange: boolean;
    showBankTransferDetails: boolean;
    showStorefrontQr: boolean;
    showDigitalReceiptQr: boolean;
    showClock: boolean;
    soundChime: boolean;
    autoOpenOnPos: boolean;
    /** -1 means Auto (pick secondary monitor when connected, else windowed preview). */
    targetMonitorIndex: number;
    fullscreen: boolean;
    footerNote?: string;
}

export interface Invitation {
    id: string;
    businessId: string;
    email: string;
    name: string;
    role: 'manager' | 'vendor_operator';
    createdAt: any; // Firestore timestamp
    branchId?: string;
}

/**
 * A payment made *to* Zeneva. Two kinds live in this one collection.
 *
 * The declared types used to be narrower than what the writers actually write:
 * `plan` was `'Pro' | 'Business'` while `activateSubscription` writes a lowercase
 * `PlanId`, and `currency` was `'NGN'` only while the Dodo rail writes `'USD'` —
 * so a reader that narrowed on either was reasoning about a shape that does not
 * exist in the collection.
 *
 * `kind` is the discriminator, and anything computing a *rate* must respect it: a
 * credit pack is bought once. `src/lib/platform-revenue.ts` holds the helpers, and
 * a missing `kind` means `'subscription'` — every row written before packs existed.
 */
export interface Purchase {
    id: string;
    /** Absent on Dodo rows: a webhook is authenticated by signature, not by a user. */
    userId?: string;
    businessId: string;
    /**
     * Free text, not a `PlanId`. Subscriptions write the plan id; credit packs
     * write something readable like `"1000 AI credits"` so a table cell is not
     * blank. Match it the way `purchasePlanMonthlyNgn` does, and only for
     * subscription rows.
     */
    plan: string;
    /**
     * Missing on every row written before AI credit packs shipped, and on every row
     * written since they were scrapped — nothing writes `'credits'` any more.
     * `purchaseKind` reads a missing value as `'subscription'`, which is what those
     * rows are.
     */
    kind?: 'subscription' | 'credits';
    /** Historical credit rows only — the pack that was bought. Never written now. */
    packId?: string;
    /** Historical credit rows only — credits granted by that purchase. */
    credits?: number;
    amount: number;
    currency: 'NGN' | 'USD';
    timestamp: any; // Firestore Timestamp
    reference?: string;
    gateway?: 'paystack' | 'dodopayments';
    /** True when a server action verified the charge with the gateway itself. */
    verifiedServerSide?: boolean;
    userProfile?: UserProfile; // For admin dashboard display
}

export interface SubscriptionHistory {
    id: string;
    action: string;
    amount: number;
    /**
     * Was declared `'NGN'` only, which was wrong: the Dodo webhook writes
     * `pData.currency || 'USD'` into this collection for both a subscription and a
     * credit pack. A reader that narrowed on the old type printed ₦ against a dollar
     * amount — an $8 pack shown as "₦8".
     */
    currency: 'NGN' | 'USD';
    timestamp: any; // Firestore Timestamp
}

export interface BlogPost {
    id: string;
    title: string;
    slug: string;
    content: string;
    excerpt?: string;
    imageUrl?: string;
    authorId: string;
    authorName: string;
    published: boolean;
    // Optional so a Firestore-authored post can carry the same category the
    // static posts in blog-data.ts use. blog-post-client renders it and the
    // listing page groups on it, so omitting it from the type was a lie.
    category?: string;
    createdAt: any;
    updatedAt: any;
}

// Platform-wide notifications sent by admin
export interface AdminNotification {
    id: string;
    title: string;
    body: string;
    sentBy: string;
    createdAt: any;
    /** Where a tap sends the recipient. Absent means `/support`. */
    link?: string | null;
    /** Set when the alert was aimed at one user; absent or null means everyone. */
    targetEmail?: string | null;
    /** Soft delete: the row stays visible to admins, struck through. */
    deleted?: boolean;
    deletedAt?: any;
}

export interface UserNotification {
    id: string;
    title: string;
    body: string;
    read: boolean;
    createdAt: any;
    isGlobal?: boolean;
    queuedActionId?: string;
}

/**
 * One phone push, recorded at send time so the admin can answer "how many did we
 * send and who opened them".
 *
 * `deviceCount` and `recipientCount` differ on purpose: one person with a phone
 * and a laptop is one recipient and two devices, and conflating them makes the
 * click-through rate wrong in both directions.
 */
export interface PushCampaign {
    id: string;
    title: string;
    body: string;
    /** Deep link the notification opens. `/` when the sender left it blank. */
    link: string;
    /** Which code path sent it — tells a broadcast apart from a payment receipt. */
    source: 'broadcast' | 'alert' | 'test' | 'system';
    audience: 'all' | 'user';
    /** Human label for the audience, e.g. "All devices" or the target's email. */
    audienceLabel?: string | null;
    sentBy?: string | null;
    sentByEmail?: string | null;
    sentAt: any;
    /** Tokens the send was attempted against. */
    deviceCount: number;
    /** Devices FCM accepted. */
    successCount: number;
    failureCount: number;
    /** Distinct users behind those devices. */
    recipientCount: number;
    /** Total opens, incremented by the recipient on click. Re-opens count. */
    clickCount?: number;
    lastClickAt?: any;
}

/**
 * Per-person delivery row under `push_campaigns/{id}/recipients/{userId}`.
 *
 * Name and email are denormalised at send time: the admin board needs to show
 * who clicked without reading a `users` doc per row, and a renamed or deleted
 * account should not rewrite history.
 */
export interface PushRecipient {
    id: string;
    userId: string;
    userName?: string | null;
    userEmail?: string | null;
    deviceCount: number;
    successCount: number;
    failureCount: number;
    sentAt: any;
    /** First open. Absent means this person never opened it. */
    clickedAt?: any;
    lastClickedAt?: any;
    clickCount?: number;
}

export interface SystemBroadcast {
    id: string;
    title: string;
    message: string;
    type: 'info' | 'warning' | 'alert';
    expiresAt: any; // Firestore Timestamp
    createdAt: any; // Firestore Timestamp
    isActive: boolean;
    createdBy: string;
    link?: string;
}



export interface SupportThread {
    id: string;
    userId: string;
    userName: string;
    userEmail: string;
    subject: string;
    status: 'open' | 'closed';
    lastMessageAt: any; // Timestamp
    lastMessageSnippet: string;
    isReadByAdmin: boolean;
    createdAt: any;
}

export interface SupportMessage {
    id: string;
    senderId: string;
    senderName: string;
    text: string;
    createdAt: any; // Timestamp
}


export interface PressArticle {
    title: string;
    publication: string;
    logoUrl?: string;
    url: string;
}

export interface AuditLog {
    id: string;
    businessId: string;
    userId: string;
    userName: string;
    userEmail: string;
    userRole?: string;
    action: string; // e.g., 'product.create', 'sale.void'
    entityType: string; // e.g., 'Product', 'Receipt'
    entityId: string;
    details: Record<string, any>; // e.g., { name: 'New Product' } or { changes: [...] }
    createdAt: any; // Firestore Timestamp
    branchId?: string;
}

export interface BusinessStats {
    id: string; // The businessId
    totalCustomers: number;
    totalProducts: number;
    totalRevenue: number;
    totalSales: number;
    totalUnitsSold?: number;
    updatedAt: any;
}

// --- Expenses & Procurement Management ---

export type ExpenseCategory =
    | 'rent'
    | 'utilities'
    | 'salaries'
    | 'logistics'
    | 'marketing'
    | 'maintenance'
    | 'packaging'
    | 'inventory_freight'
    | 'supplier_payment'
    | 'petty_cash'
    | 'taxes'
    | 'miscellaneous';

export type ExpensePaymentMethod = 'cash' | 'bank_transfer' | 'pos_card' | 'personal_funds' | 'other';

export type ExpenseDeductionSource = 'revenue' | 'net_profit' | 'excluded';

export interface Expense {
    id: string;
    businessId: string;
    amount: number;
    category: ExpenseCategory | string;
    paymentMethod: ExpensePaymentMethod;
    description: string;
    title?: string;
    recipient?: string;
    notes?: string;
    deductFromCashDrawer?: boolean;
    date: any; // Timestamp or ISO string
    paidBy?: string; // User display name or ID
    createdByName?: string;
    receiptUrl?: string; // Optional bill/receipt reference or URL
    isPaidFromDrawer?: boolean; // Whether cash was deducted from daily till / register
    deductionSource?: ExpenseDeductionSource; // 'revenue' (operational) or 'net_profit' (reinvestment)
    status?: 'paid' | 'pending';
    branchId?: string;
    createdAt?: any;
    updatedAt?: any;
}

export interface Supplier {
    id: string;
    businessId: string;
    name: string;
    contactPerson?: string;
    email?: string;
    phone: string;
    address?: string;
    paymentTerms?: string; // e.g. "Immediate", "Net 15", "Net 30", "Cash on Delivery"
    notes?: string;
    totalPurchases?: number;
    outstandingBalance?: number; // Total unpaid debt to supplier
    branchId?: string;
    createdAt?: any;
    updatedAt?: any;
}

export interface PurchaseOrderItem {
    productId?: string;
    productName: string;
    sku?: string;
    quantityOrdered: number;
    quantityReceived: number;
    /** Purchased unit name (e.g. 'Card', 'Pack', 'Carton', 'Bottle'). Defaults to product baseUnit. */
    unitName?: string;
    /** Base units per purchased unit (e.g. 10 for a Carton of 10 Packs). Defaults to 1. */
    unitMultiplier?: number;
    /** Cost per purchased unit (`unitName`). */
    unitCost: number;
    /** Snapshot of product's previous base costPrice before this purchase. */
    previousCostPrice?: number;
    /** Updated retail selling price per base unit (updates product.price live across all stock on receipt). */
    sellingPrice?: number;
    /** Snapshot of product's previous retail selling price before this purchase. */
    previousSellingPrice?: number;
    /** Updated wholesale selling price per base unit (when Wholesale pricing is enabled). */
    wholesalePrice?: number;
    /** Canonical YYYY-MM-DD expiry date for this purchased batch (feeds into FEFO batches). */
    expiryDate?: string;
    /** Optional supplier batch / lot number. */
    batchNumber?: string;
    totalCost: number;
}

export interface PurchasePaymentEntry {
    id: string;
    date: string;
    amount: number;
    method: ExpensePaymentMethod;
    note?: string;
    recordedBy?: string;
}

export type PurchaseOrderStatus = 'draft' | 'ordered' | 'received' | 'cancelled';
export type PurchasePaymentStatus = 'unpaid' | 'partially_paid' | 'paid';

export interface SupplierPurchase {
    id: string;
    businessId: string;
    purchaseNumber: string; // e.g., "PO-1001"
    /** Optional paper supplier invoice number / custom reference for reconciliation. */
    referenceNo?: string;
    supplierId: string;
    supplierName: string;
    supplierPhone?: string;
    orderDate: any;
    deliveryDate?: any;
    status: PurchaseOrderStatus;
    paymentStatus: PurchasePaymentStatus;
    paymentMethod?: ExpensePaymentMethod;
    deductionSource?: ExpenseDeductionSource; // 'revenue' (COGS) or 'net_profit' (reinvestment)
    items: PurchaseOrderItem[];
    subtotal?: number;
    discount?: number;
    tax?: number;
    shippingCost?: number;
    totalAmount: number;
    amountPaid: number;
    balanceDue: number;
    paymentHistory?: PurchasePaymentEntry[];
    notes?: string;
    autoUpdateStockOnReceive?: boolean; // Automatically increments product.stock on 'received'
    autoUpdateCostPrice?: boolean; // Updates product.costPrice with unitCost
    autoUpdateSellingPrice?: boolean; // Updates product.price (and wholesalePrice) on 'received'
    branchId?: string;
    createdAt?: any;
    updatedAt?: any;
    createdByName?: string;
    createdById?: string;
    editedByName?: string;
    editedAt?: any;
}

export type PromoToastColor = 'blue' | 'orange' | 'emerald' | 'purple' | 'amber';
export type PromoToastMode = 'poster' | 'card';
export type PromoToastTargetPlatform = 'all' | 'desktop' | 'web';

export interface PromoToastConfig {
    id: string; // Campaign ID, e.g. "promo-wps-2026-v1"
    enabled: boolean;
    displayMode: PromoToastMode; // 'poster' = full image graphic, 'card' = banner image + copy + button
    imageUrl: string; // custom image designed by admin
    badgeText: string; // e.g. "59% OFF" or "EXCLUSIVE OFFER"
    title: string; // e.g. "Upgrade to Zeneva Pro"
    description: string; // e.g. "Get unlimited stores, offline sync & AI stock insights."
    buttonText: string; // e.g. "Get my OFFER"
    targetUrl: string; // e.g. "/settings?tab=subscription" or checkout link
    themeColor: PromoToastColor; // blue (WPS style), orange (Zeneva), emerald, purple, amber
    targetPlatform: PromoToastTargetPlatform; // all, desktop, web
    cooldownHours: number; // e.g. 24
    autoShowDelaySec: number; // e.g. 3
    updatedAt?: any;
}

export interface InventoryTransaction {
    id?: string;
    businessId: string;
    productId: string;
    productName: string;
    type: 'in' | 'out' | 'adjustment' | 'return';
    quantity: number; // Positive number representing the change amount
    previousStock?: number; // The product's stock immediately before this transaction
    closingStock?: number; // The product's total stock immediately after this transaction
    date: any; // Business date of the movement (may be backdated)
    recordedAt?: any; // When the row was written; orders the ledger regardless of backdating
    notes?: string;
    referenceId?: string; // e.g., Receipt ID or PO ID
    createdBy?: string;
    cashierName?: string;
}

export type ReferralPhase = 'signed_up' | 'products_added' | 'first_sale_completed';

export interface ReferralRecord {
    id: string;
    referralCode: string;
    referrerBusinessId: string;
    referrerOwnerId: string;
    referrerBusinessName?: string;
    refereeBusinessId: string;
    refereeOwnerId: string;
    refereeBusinessName?: string;
    status: 'pending' | 'completed';
    currentPhase?: ReferralPhase;
    completedPhases?: ReferralPhase[];
    rewardDays: number;
    qualificationTrigger?: 'first_sale' | 'code_applied' | 'payment';
    createdAt: any;
    completedAt?: any;
}

export type AutomationTrackId =
  | 'weekly_performance'
  | 'win_back'
  | 'cheer_on'
  | 'onboarding';

export interface AutomationTrackMeta {
  id: AutomationTrackId;
  name: string;
  badge: string;
  description: string;
  schedule: string;
  enabled: boolean;
  lastRunAt: string | null;
  totalSent: number;
}

