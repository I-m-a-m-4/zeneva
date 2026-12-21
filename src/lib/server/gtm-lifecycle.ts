import { adminFirestore } from '@/firebase/admin';
import { sendEmail } from '@/lib/mailer';
import { AppConfig } from '@/lib/config';
import { resolveLocale, getLocaleDefinition, type LocaleCode } from '@/lib/i18n/config';
import { logZenGtmActivity } from './zengtm-campaigns';
import { decodeEmailSnippet, isAutomatedAckOrModeration } from './imap-replies';

export type ActivationIntentTier =
  | 'high_intent_dropoff'
  | 'first_sale_friction'
  | 'catalog_stuck'
  | 'quick_bounce'
  | 'active';

export interface WhatsAppRescueQueueItem {
  status: 'queued' | 'sent' | 'skipped';
  phone: string | null;
  message: string;
  language: string;
  touchNumber: number;
  queuedAt: string;
  sentAt?: string | null;
}

export interface ActivationMerchant {
  businessId: string;
  businessName: string;
  businessCategory: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string | null;
  country: string | null;
  state: string | null;
  currency: string;
  currencySymbol: string;
  language: LocaleCode;
  languageLabel: string;
  plan: string;
  userStatus: string;
  createdAt: string;
  hoursSinceSignup: number;
  totalUsageSeconds: number;
  lastSeenAt: string | null;
  hoursSinceLastSeen: number | null;
  lastPage: string | null;
  topPages: Array<{ page: string; views: number }>;
  platform: string | null;
  appVersion: string | null;
  isOutdatedVersion: boolean;
  marketingOptOut: boolean;
  productsCount: number;
  salesCount: number;
  stage: 'signed_up' | 'catalog_added' | 'first_sale' | 'activated';
  stalled: boolean;
  stallReason: string | null;
  intentTier: ActivationIntentTier;
  intentScore: number;
  attributionSource: string | null;
  lastNudgedAt: string | null;
  rescueTouchCount: number;
  lastRescuedAt: string | null;
  lastRescueLanguage: string | null;
  lastRescueSubject: string | null;
  whatsappRescueQueue: WhatsAppRescueQueueItem | null;
}

export interface ConversionCandidate {
  id: string;
  kind: 'failed_payment' | 'hot_reply' | 'hot_intent' | 'pql_trial';
  name: string;
  contactName: string | null;
  email: string;
  phone: string | null;
  plan: string;
  score: number;
  signalLabel: string;
  detail: string;
  receipts7d?: number;
  revenue7d?: number;
  productsCount?: number;
  staffCount?: number;
  currencySymbol?: string;
  amount?: number;
  currency?: string;
  gateway?: string;
  recoveryId?: string;
  domain?: string;
  location?: string;
  timestamp: string;
  receivedInbox?: string | null;
  businessId?: string;
  leadId?: string;
}

export interface RetentionMerchant {
  businessId: string;
  businessName: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string | null;
  plan: string;
  currencySymbol: string;
  receiptsLast3d: number;
  receiptsPrior14d: number;
  dailyRateLast3d: number;
  dailyRateBaseline: number;
  velocityDeltaPct: number;
  hoursSinceLastSale: number | null;
  riskLevel: 'critical' | 'slipping' | 'healthy';
  riskReason: string;
  lastRescuedAt: string | null;
}

export interface ExpansionMerchant {
  businessId: string;
  businessName: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string | null;
  plan: string;
  currencySymbol: string;
  opportunityType: 'upsell' | 'referral' | 'both';
  productsCount: number;
  staffCount: number;
  receipts14d: number;
  revenue14d: number;
  referralCode: string | null;
  reason: string;
  lastPitchedAt: string | null;
}

export interface FunnelOutcomeMetrics {
  signups30d: number;
  activated30d: number;
  signupToActivatedPct: number;
  paidMerchants: number;
  totalBusinesses: number;
  activatedToPaidPct: number;
  medianTimeToFirstSaleHrs: number | null;
  attributedSignups: number;
  attributedPaid: number;
  failedPaymentsPending: number;
  recoveredPaymentsCount: number;
}

export interface LifecycleSnapshot {
  generatedAt: string;
  summary: {
    stalledActivation: number;
    highIntentDropoffs: number;
    whatsappQueued: number;
    activatedRecent: number;
    failedPaymentsPending: number;
    hotReplies: number;
    hotIntent: number;
    pqlTrials: number;
    criticalChurn: number;
    slippingChurn: number;
    healthyActive: number;
    upsellReady: number;
    referralChampions: number;
  };
  funnelMetrics: FunnelOutcomeMetrics;
  activation: ActivationMerchant[];
  conversion: ConversionCandidate[];
  retention: RetentionMerchant[];
  expansion: ExpansionMerchant[];
}

function toMs(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isNaN(t) ? 0 : t;
  }
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  if (val instanceof Date) return val.getTime();
  return 0;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
  GHS: 'GH₵',
  KES: 'KSh',
  ZAR: 'R',
  HTG: 'G',
  XOF: 'CFA',
  XAF: 'FCFA',
  CAD: 'CA$',
  AUD: 'A$',
  INR: '₹',
  PKR: 'Rs',
  AED: 'AED ',
  SAR: 'SAR ',
  EGP: 'E£',
  MAD: 'MAD ',
  BRL: 'R$',
  MXN: 'MX$',
  JPY: '¥',
  CNY: '¥',
  KRW: '₩',
  PHP: '₱',
  TRY: '₺',
  TZS: 'TSh',
  UGX: 'USh',
  RWF: 'RF',
  ETB: 'Br',
  DOP: 'RD$',
  JMD: 'J$',
  TTD: 'TT$',
};

export function currencySymbolFor(code?: string | null): string {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return '₦';
  if (CURRENCY_SYMBOLS[clean]) return CURRENCY_SYMBOLS[clean];
  return `${clean} `;
}

export function inferLocaleFromCountry(country?: string | null): LocaleCode | null {
  const c = String(country || '').trim().toLowerCase();
  if (!c) return null;
  if (
    /haiti|haïti|france|senegal|sénégal|ivory coast|côte d'ivoire|cote d'ivoire|cameroon|cameroun|benin|bénin|togo|mali|burkina|niger|guinea|guinée|congo|gabon|madagascar|morocco|maroc|tunisia|tunisie|algeria|algérie|belgium|belgique|martinique|guadeloupe|reunion|réunion|mauritius|burundi|rwanda/i.test(
      c,
    )
  ) {
    return 'fr';
  }
  if (
    /spain|españa|mexico|méxico|colombia|argentina|peru|perú|chile|dominican|venezuela|ecuador|guatemala|honduras|bolivia|paraguay|uruguay|costa rica|panama|panamá|el salvador|nicaragua|puerto rico|cuba/i.test(
      c,
    )
  ) {
    return 'es';
  }
  if (/brazil|brasil|portugal|angola|mozambique|moçambique|cape verde|cabo verde/i.test(c)) {
    return 'pt';
  }
  if (/saudi|united arab emirates|uae|egypt|qatar|kuwait|oman|bahrain|jordan|lebanon|iraq|yemen|libya|sudan/i.test(c)) {
    return 'ar';
  }
  if (/germany|deutschland|austria|österreich/i.test(c)) return 'de';
  if (/italy|italia/i.test(c)) return 'it';
  if (/japan/i.test(c)) return 'ja';
  if (/korea/i.test(c)) return 'ko';
  if (/china|taiwan/i.test(c)) return 'zh';
  return null;
}

export function formatUsageMinutesLabel(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/**
 * Pure deterministic activation drop-off classifier.
 * Surfaces high-intent signups who invested real time (e.g. 55m in Zeneva) and paused
 * right at the top of Stage 02 so founder follow-ups catch them before they leave for good.
 */
export function classifyActivationIntent(input: {
  totalUsageSeconds: number;
  productsCount: number;
  salesCount: number;
  hoursSinceSignup: number;
  hoursSinceLastSeen: number | null;
  stage: ActivationMerchant['stage'];
}): {
  intentTier: ActivationIntentTier;
  intentScore: number;
  stalled: boolean;
  stallReason: string | null;
} {
  const usageSec = Math.max(0, Number(input.totalUsageSeconds || 0));
  const products = Math.max(0, Number(input.productsCount || 0));
  const sales = Math.max(0, Number(input.salesCount || 0));
  const signupHrs = Math.max(0, Number(input.hoursSinceSignup || 0));
  const inactiveHrs = input.hoursSinceLastSeen !== null ? Math.max(0, input.hoursSinceLastSeen) : signupHrs;

  if (input.stage === 'activated') {
    return {
      intentTier: 'active',
      intentScore: 20,
      stalled: false,
      stallReason: null,
    };
  }

  // Tier 1: High-intent drop-off — invested 10+ minutes in Zeneva, fewer than 5 sales, inactive >= 8h
  if (usageSec >= 600 && sales < 5 && inactiveHrs >= 8) {
    const score = Math.min(100, 88 + Math.min(12, Math.floor(usageSec / 300)));
    return {
      intentTier: 'high_intent_dropoff',
      intentScore: score,
      stalled: true,
      stallReason: `Invested ${formatUsageMinutesLabel(usageSec)} in Zeneva (${products} SKUs, ${sales} sales) then paused ${inactiveHrs}h ago — likely hit a missing workflow`,
    };
  }

  // Tier 2: Loaded products (>= 5 SKUs) but 0 sales after >= 10h inactive or >= 24h since signup
  if (products >= 5 && sales === 0 && (inactiveHrs >= 10 || signupHrs >= 24)) {
    const score = Math.min(87, 74 + Math.min(13, Math.floor(products / 3) + Math.floor(usageSec / 300)));
    return {
      intentTier: 'first_sale_friction',
      intentScore: score,
      stalled: true,
      stallReason: `${products} SKUs loaded (${formatUsageMinutesLabel(usageSec)} usage), 0 sales rung up after ${inactiveHrs}h — send first-receipt / custom setup offer`,
    };
  }

  // Tier 3: Spent >= 2 mins exploring, < 5 SKUs, paused >= 8h
  if (products < 5 && usageSec >= 120 && inactiveHrs >= 8) {
    const score = Math.min(73, 56 + Math.min(17, Math.floor(usageSec / 120)));
    return {
      intentTier: 'catalog_stuck',
      intentScore: score,
      stalled: true,
      stallReason: `Spent ${formatUsageMinutesLabel(usageSec)} with ${products} SKUs, inactive ${inactiveHrs}h — offer 3-min catalog import or custom feature check`,
    };
  }

  // Tier 4: Quick bounce (signed up >= 2h ago with < 5 SKUs and < 2 mins usage)
  if (input.stage === 'signed_up' && signupHrs >= 2) {
    const score = Math.min(54, 35 + Math.min(19, Math.floor(usageSec / 30)));
    return {
      intentTier: 'quick_bounce',
      intentScore: score,
      stalled: true,
      stallReason: `${products} SKUs added after ${signupHrs}h (${formatUsageMinutesLabel(usageSec)} usage) — offer 3-min Concierge Import`,
    };
  }

  return {
    intentTier: 'active',
    intentScore: 25,
    stalled: false,
    stallReason: null,
  };
}

function isPaidPlan(plan?: string): boolean {
  const p = String(plan || 'starter').toLowerCase();
  return p === 'pro' || p === 'business' || p === 'enterprise' || p === 'lifetime';
}

let cachedSnapshot: { data: LifecycleSnapshot; expiresAt: number } | null = null;

/**
 * Computes the complete live Stages 02–05 GTM Lifecycle snapshot directly from Firestore
 * using pure deterministic arithmetic and fast count() aggregations (zero full-catalog scans).
 */
export async function getFullLifecycleSnapshot(forceRefresh = false): Promise<LifecycleSnapshot> {
  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAt > Date.now()) {
    return cachedSnapshot.data;
  }

  const empty: LifecycleSnapshot = {
    generatedAt: new Date().toISOString(),
    summary: {
      stalledActivation: 0,
      highIntentDropoffs: 0,
      whatsappQueued: 0,
      activatedRecent: 0,
      failedPaymentsPending: 0,
      hotReplies: 0,
      hotIntent: 0,
      pqlTrials: 0,
      criticalChurn: 0,
      slippingChurn: 0,
      healthyActive: 0,
      upsellReady: 0,
      referralChampions: 0,
    },
    funnelMetrics: {
      signups30d: 0,
      activated30d: 0,
      signupToActivatedPct: 0,
      paidMerchants: 0,
      totalBusinesses: 0,
      activatedToPaidPct: 0,
      medianTimeToFirstSaleHrs: null,
      attributedSignups: 0,
      attributedPaid: 0,
      failedPaymentsPending: 0,
      recoveredPaymentsCount: 0,
    },
    activation: [],
    conversion: [],
    retention: [],
    expansion: [],
  };

  if (!adminFirestore) return empty;

  const nowMs = Date.now();
  const days17Ago = new Date(nowMs - 17 * 86400 * 1000);
  const days3Ms = 3 * 86400 * 1000;
  const days7Ms = 7 * 86400 * 1000;
  const days14Ms = 14 * 86400 * 1000;
  const days30Ms = 30 * 86400 * 1000;

  // Fetch lean collections in parallel (NEVER full-scan the global products collection!)
  const [bizSnap, usersSnap, receiptsSnap, leadsSnap, outreachSnap, failedPaySnap] = await Promise.all([
    adminFirestore.collection('businessInstances').get().catch(() => null),
    adminFirestore
      .collection('users')
      .select(
        'businessId',
        'email',
        'name',
        'phone',
        'role',
        'status',
        'totalUsageSeconds',
        'lastSeen',
        'lastPage',
        'pagesVisited',
        'pageViews',
        'language',
        'country',
        'deviceType',
        'platformsUsed',
        'appVersion',
        'marketingOptOut',
      )
      .get()
      .catch(() => null),
    adminFirestore
      .collection('receipts')
      .where('createdAt', '>=', days17Ago)
      .select('businessId', 'createdAt', 'total', 'status')
      .get()
      .catch(() => null),
    adminFirestore.collection('admin_autogtm_leads').where('intentClicks', '>', 0).get().catch(() => null),
    adminFirestore.collection('admin_outreach_emails').where('replied', '==', true).get().catch(() => null),
    adminFirestore.collection('admin_payment_recovery').get().catch(() => null),
  ]);

  // Index users by id and businessId
  const userById = new Map<string, any>();
  const staffCountByBiz = new Map<string, number>();
  const ownerByBiz = new Map<string, any>();

  if (usersSnap) {
    usersSnap.forEach((doc: any) => {
      const u = { id: doc.id, ...doc.data() };
      userById.set(doc.id, u);
      if (u.businessId) {
        staffCountByBiz.set(u.businessId, (staffCountByBiz.get(u.businessId) || 0) + 1);
        if (!ownerByBiz.has(u.businessId) || u.role === 'owner' || u.role === 'admin') {
          ownerByBiz.set(u.businessId, u);
        }
      }
    });
  }

  // Index 17-day receipt velocity, 7-day PQL metrics, and 14-day revenue per business
  const receiptStatsByBiz = new Map<
    string,
    {
      last3dCount: number;
      prior14dCount: number;
      last7dCount: number;
      last7dRev: number;
      last14dCount: number;
      last14dRev: number;
      activeDays7d: Set<string>;
      firstSaleMs: number;
      lastSaleMs: number;
    }
  >();

  if (receiptsSnap) {
    receiptsSnap.forEach((doc: any) => {
      const r = doc.data();
      if (!r?.businessId || r.status === 'voided') return;
      const ms = toMs(r.createdAt);
      if (!ms) return;
      const ageMs = nowMs - ms;
      const total = Number(r.total || 0);

      const st = receiptStatsByBiz.get(r.businessId) || {
        last3dCount: 0,
        prior14dCount: 0,
        last7dCount: 0,
        last7dRev: 0,
        last14dCount: 0,
        last14dRev: 0,
        activeDays7d: new Set<string>(),
        firstSaleMs: Infinity,
        lastSaleMs: 0,
      };

      if (ms < st.firstSaleMs) st.firstSaleMs = ms;
      if (ms > st.lastSaleMs) st.lastSaleMs = ms;
      if (ageMs <= days3Ms) {
        st.last3dCount++;
      } else if (ageMs <= days14Ms + days3Ms) {
        st.prior14dCount++;
      }
      if (ageMs <= days7Ms) {
        st.last7dCount++;
        st.last7dRev += total;
        st.activeDays7d.add(new Date(ms).toISOString().slice(0, 10));
      }
      if (ageMs <= days14Ms) {
        st.last14dCount++;
        st.last14dRev += total;
      }

      receiptStatsByBiz.set(r.businessId, st);
    });
  }

  // Fast server-side Firestore count() ONLY for recent signups (<30d) & active stores (newest first, max 60)
  const productsCountByBiz = new Map<string, number>();
  if (bizSnap && adminFirestore) {
    const targetBizCandidates: Array<{ id: string; createdMs: number; isRecent: boolean }> = [];
    bizSnap.forEach((doc: any) => {
      const biz = doc.data();
      if (!biz || biz.status === 'deleted') return;
      const createdMs = toMs(biz.createdAt);
      const isRecent = createdMs > 0 && nowMs - createdMs <= days30Ms;
      const isActive = receiptStatsByBiz.has(doc.id);
      if (isRecent || isActive) targetBizCandidates.push({ id: doc.id, createdMs, isRecent });
    });

    targetBizCandidates.sort(
      (a, b) => Number(b.isRecent) - Number(a.isRecent) || b.createdMs - a.createdMs,
    );

    await Promise.all(
      targetBizCandidates.slice(0, 60).map(async ({ id: bId }) => {
        try {
          const agg = await adminFirestore!.collection('products').where('businessId', '==', bId).count().get();
          productsCountByBiz.set(bId, agg.data().count || 0);
        } catch (_) {}
      }),
    );
  }

  const activation: ActivationMerchant[] = [];
  const conversion: ConversionCandidate[] = [];
  const retention: RetentionMerchant[] = [];
  const expansion: ExpansionMerchant[] = [];

  // 0. Add Pending Failed Payments to Top of Stage 03 (Conversion — Score 100!)
  let failedPaymentsPending = 0;
  let recoveredPaymentsCount = 0;

  if (failedPaySnap) {
    failedPaySnap.forEach((doc: any) => {
      const d = doc.data();
      if (d.status === 'recovered') {
        recoveredPaymentsCount++;
        return;
      }
      failedPaymentsPending++;
      const cur = String(d.currency || 'NGN').toUpperCase();
      const sym = currencySymbolFor(cur);
      const amt = Number(d.amount || 0);
      const amtStr = amt > 0 ? `${sym}${amt.toLocaleString()}` : String(d.planId || 'PRO');

      conversion.push({
        id: `failedpay_${doc.id}`,
        kind: 'failed_payment',
        name: d.businessName || d.customerEmail || 'Merchant',
        contactName: d.customerName || null,
        email: d.customerEmail || '',
        phone: d.customerPhone || null,
        plan: String(d.planId || 'PRO').toUpperCase(),
        score: 100,
        signalLabel: `💳 Failed Payment (${amtStr})`,
        detail: `${String(d.gateway || 'PAYSTACK').toUpperCase()} • ${d.failureReason || 'Card declined / OTP timeout'}`,
        currencySymbol: sym,
        amount: amt,
        currency: cur,
        gateway: d.gateway || 'paystack',
        recoveryId: doc.id,
        timestamp: d.createdAt || new Date().toISOString(),
        businessId: d.businessId || undefined,
      });
    });
  }

  // 1. Add Hot Replies & Hot Intent Clicks to Stage 03 (Conversion)
  let hotRepliesCount = 0;
  let hotIntentCount = 0;

  if (outreachSnap) {
    outreachSnap.forEach((doc: any) => {
      const d = doc.data();
      if (d.replySentiment === 'unsubscribe' || d.replySentiment === 'ooo') return;
      const decodedSnippet = decodeEmailSnippet(d.replySnippet || '');
      // Filter out automated acknowledgments & Mailman moderator holds even on legacy stored records!
      if (isAutomatedAckOrModeration(d.subject || '', decodedSnippet)) return;

      const isHot = d.replySentiment === 'hot' || !d.replySentiment;
      if (isHot) hotRepliesCount++;
      conversion.push({
        id: `reply_${doc.id}`,
        kind: 'hot_reply',
        name: d.companyName || d.leadEmail,
        contactName: null,
        email: d.leadEmail || '',
        phone: null,
        plan: 'Prospect',
        score: d.replySentiment === 'hot' ? 98 : 88,
        signalLabel: d.replySentiment === 'hot' ? '🔥 Hot Email Reply' : '💬 Prospect Replied',
        detail: decodedSnippet || `Replied to Offer ${d.offerVariant || 'A'} (${d.campaign || 'Outbound'})`,
        receivedInbox: d.replyReceivedInbox || d.senderEmail || null,
        timestamp: d.repliedAt || d.sentAt || new Date().toISOString(),
      });
    });
  }

  if (leadsSnap) {
    leadsSnap.forEach((doc: any) => {
      const d = doc.data();
      if (d.replied) return; // Already in hot_reply
      hotIntentCount++;
      const clicks = Number(d.intentClicks || 1);
      conversion.push({
        id: `intent_${doc.id}`,
        kind: 'hot_intent',
        name: d.company || d.domain,
        contactName: d.contactName || null,
        email: d.email || '',
        phone: d.whatsapp || d.phone || null,
        plan: 'Prospect',
        score: Math.min(96, 82 + clicks * 5),
        signalLabel: `🔥 Opened Audit Page (${clicks}×)`,
        detail: d.lastEstimatedLeakageNgn
          ? `Estimated ₦${Number(d.lastEstimatedLeakageNgn).toLocaleString()}/mo leakage on calculator`
          : `Visited personalized /for/${doc.id} snapshot`,
        timestamp: d.lastIntentVisitAt || new Date().toISOString(),
        leadId: doc.id,
      });
    });
  }

  // 2. Analyze every real Business Instance across Activation, PQL Conversion, Retention & Expansion
  let pqlTrialsCount = 0;
  let stalledActivation = 0;
  let highIntentDropoffs = 0;
  let whatsappQueued = 0;
  let activatedRecent = 0;
  let criticalChurn = 0;
  let slippingChurn = 0;
  let healthyActive = 0;
  let upsellReady = 0;
  let referralChampions = 0;
  let totalBusinesses = 0;
  let paidMerchants = 0;
  let activatedOrPaidCount = 0;
  let attributedSignups = 0;
  let attributedPaid = 0;
  const timeToFirstSaleHrsList: number[] = [];

  if (bizSnap) {
    bizSnap.forEach((doc: any) => {
      const biz = doc.data();
      if (!biz || biz.status === 'deleted') return;
      totalBusinesses++;

      const businessId = doc.id;
      const businessName = biz.name || 'Unnamed Store';
      const owner = (biz.ownerId ? userById.get(biz.ownerId) : null) || ownerByBiz.get(businessId);
      const ownerEmail = String(owner?.email || biz.settings?.email || '').trim();
      const ownerName = owner?.name || 'Merchant';
      const ownerPhone = owner?.phone || biz.settings?.phone || null;
      const plan = String(biz.plan || 'starter').toLowerCase();
      const paid = isPaidPlan(plan);
      const currencySymbol = currencySymbolFor(biz.settings?.currency);

      const createdMs = toMs(biz.createdAt);
      const ageMs = createdMs > 0 ? nowMs - createdMs : days30Ms + 1;
      const hoursSinceSignup = Math.max(0, Math.round(ageMs / 3600000));

      const productsCount = productsCountByBiz.get(businessId) || 0;
      const staffCount = staffCountByBiz.get(businessId) || 1;
      const rStats = receiptStatsByBiz.get(businessId) || {
        last3dCount: 0,
        prior14dCount: 0,
        last7dCount: 0,
        last7dRev: 0,
        last14dCount: 0,
        last14dRev: 0,
        activeDays7d: new Set<string>(),
        firstSaleMs: Infinity,
        lastSaleMs: 0,
      };
      const recentSales = rStats.last14dCount;

      if (paid) paidMerchants++;
      if (paid || recentSales >= 5 || productsCount >= 5) activatedOrPaidCount++;
      const hasAttribution = Boolean(biz.gtmAttribution?.source || biz.gtmAttribution?.refLead);
      if (hasAttribution) {
        attributedSignups++;
        if (paid) attributedPaid++;
      }
      if (createdMs > 0 && ageMs <= days30Ms && rStats.firstSaleMs < Infinity && rStats.firstSaleMs >= createdMs) {
        timeToFirstSaleHrsList.push(Math.round(((rStats.firstSaleMs - createdMs) / 3600000) * 10) / 10);
      }

      // ── STAGE 02: ACTIVATION (Signups within last 30 days) ──
      if (createdMs > 0 && ageMs <= days30Ms) {
        let stage: ActivationMerchant['stage'] = 'signed_up';
        if (recentSales >= 5) stage = 'activated';
        else if (recentSales >= 1) stage = 'first_sale';
        else if (productsCount >= 5) stage = 'catalog_added';

        const totalUsageSeconds = Math.max(0, Number(owner?.totalUsageSeconds || 0));
        const lastSeenMs = toMs(owner?.lastSeen);
        const lastSeenAt = lastSeenMs > 0 ? new Date(lastSeenMs).toISOString() : null;
        const hoursSinceLastSeen =
          lastSeenMs > 0 ? Math.max(0, Math.round((nowMs - lastSeenMs) / 3600000)) : null;

        const businessCategory =
          String(biz.settings?.industry || biz.category || biz.industry || '').trim() || null;
        const country =
          String(biz.settings?.country || biz.country || owner?.country || '').trim() || null;
        const state = String(biz.settings?.state || biz.state || '').trim() || null;
        const currency = String(biz.settings?.currency || 'NGN').trim().toUpperCase();
        const resolvedCurrencySymbol = currencySymbolFor(currency);

        const resolvedLang: LocaleCode =
          resolveLocale(owner?.language) ||
          resolveLocale(biz.settings?.language) ||
          inferLocaleFromCountry(country) ||
          'en';
        const languageLabel = getLocaleDefinition(resolvedLang).nativeLabel;

        const platformsList = Array.isArray(owner?.platformsUsed)
          ? owner.platformsUsed.filter(Boolean).map(String)
          : [];
        const platform =
          platformsList.length > 0
            ? platformsList[platformsList.length - 1]
            : owner?.deviceType
              ? String(owner.deviceType)
              : null;

        const appVersion = owner?.appVersion ? String(owner.appVersion).trim() : null;
        const isOutdatedVersion = Boolean(appVersion && appVersion !== AppConfig.version);
        const marketingOptOut = Boolean(owner?.marketingOptOut);
        const userStatus = String(owner?.status || 'active').toLowerCase();

        const rawPageViews =
          owner?.pageViews && typeof owner.pageViews === 'object' ? owner.pageViews : {};
        const topPages = Object.entries(rawPageViews)
          .map(([k, v]) => ({
            page: k === 'root' ? '/' : '/' + String(k).split('_').join('/'),
            views: Number(v || 0),
          }))
          .filter((p) => p.views > 0)
          .sort((a, b) => b.views - a.views)
          .slice(0, 4);

        const lastPage = owner?.lastPage ? String(owner.lastPage) : topPages[0]?.page || null;

        const intent = classifyActivationIntent({
          totalUsageSeconds,
          productsCount,
          salesCount: recentSales,
          hoursSinceSignup,
          hoursSinceLastSeen,
          stage,
        });

        const lifecycle = biz.gtmLifecycle || {};
        const rescueTouchCount = Math.max(0, Number(lifecycle.rescueTouchCount || 0));
        const lastRescuedAt =
          lifecycle.lastRescueTouchAt || lifecycle.lastActivationNudgeAt || null;
        const waQueueRaw = lifecycle.whatsappRescueQueue || null;
        const whatsappRescueQueue: WhatsAppRescueQueueItem | null =
          waQueueRaw && typeof waQueueRaw === 'object' && waQueueRaw.message
            ? {
                status:
                  waQueueRaw.status === 'sent' || waQueueRaw.status === 'skipped'
                    ? waQueueRaw.status
                    : 'queued',
                phone: waQueueRaw.phone || ownerPhone || null,
                message: String(waQueueRaw.message),
                language: String(waQueueRaw.language || resolvedLang),
                touchNumber: Number(waQueueRaw.touchNumber || rescueTouchCount || 1),
                queuedAt: String(waQueueRaw.queuedAt || lastRescuedAt || new Date(nowMs).toISOString()),
                sentAt: waQueueRaw.sentAt || null,
              }
            : null;

        if (intent.stalled) stalledActivation++;
        if (intent.intentTier === 'high_intent_dropoff') highIntentDropoffs++;
        if (whatsappRescueQueue?.status === 'queued') whatsappQueued++;
        if (stage === 'activated') activatedRecent++;

        activation.push({
          businessId,
          businessName,
          businessCategory,
          ownerName,
          ownerEmail,
          ownerPhone,
          country,
          state,
          currency,
          currencySymbol: resolvedCurrencySymbol,
          language: resolvedLang,
          languageLabel,
          plan,
          userStatus,
          createdAt: new Date(createdMs).toISOString(),
          hoursSinceSignup,
          totalUsageSeconds,
          lastSeenAt,
          hoursSinceLastSeen,
          lastPage,
          topPages,
          platform,
          appVersion,
          isOutdatedVersion,
          marketingOptOut,
          productsCount,
          salesCount: recentSales,
          stage,
          stalled: intent.stalled,
          stallReason: intent.stallReason,
          intentTier: intent.intentTier,
          intentScore: intent.intentScore,
          attributionSource: biz.gtmAttribution?.source || biz.gtmAttribution?.refLead || null,
          lastNudgedAt: biz.gtmLifecycle?.lastActivationNudgeAt || null,
          rescueTouchCount,
          lastRescuedAt,
          lastRescueLanguage: lifecycle.lastRescueLanguage || null,
          lastRescueSubject: lifecycle.lastRescueSubject || null,
          whatsappRescueQueue,
        });
      }

      // ── STAGE 03: PQL CONVERSION (Free/Starter stores with strong product usage) ──
      if (!paid && (productsCount >= 10 || rStats.last7dCount >= 5 || staffCount >= 2)) {
        const pqlScore = Math.min(
          99,
          Math.round(
            Math.min(25, productsCount * 0.5) +
              Math.min(35, rStats.last7dCount * 1.5) +
              Math.min(20, rStats.activeDays7d.size * 4) +
              Math.min(20, Math.max(0, staffCount - 1) * 10),
          ),
        );

        if (pqlScore >= 40) {
          pqlTrialsCount++;
          conversion.push({
            id: `pql_${businessId}`,
            kind: 'pql_trial',
            name: businessName,
            contactName: ownerName,
            email: ownerEmail,
            phone: ownerPhone,
            plan: plan.toUpperCase(),
            score: pqlScore,
            signalLabel: pqlScore >= 70 ? `🔥 Hot PQL (${pqlScore}/100)` : `Warm Trial (${pqlScore}/100)`,
            detail: `${rStats.last7dCount} receipts (${currencySymbol}${Math.round(rStats.last7dRev).toLocaleString()}) in 7d • ${productsCount} SKUs • ${staffCount} staff`,
            receipts7d: rStats.last7dCount,
            revenue7d: rStats.last7dRev,
            productsCount,
            staffCount,
            currencySymbol,
            timestamp: rStats.lastSaleMs ? new Date(rStats.lastSaleMs).toISOString() : new Date().toISOString(),
            businessId,
          });
        }
      }

      // ── STAGE 04: RETENTION (48–72h Receipt-Velocity Churn Radar for Active/Paid Stores) ──
      const wasActive = rStats.prior14dCount >= 3 || rStats.last3dCount >= 1 || paid;
      if (wasActive && (rStats.prior14dCount > 0 || rStats.last3dCount > 0 || paid)) {
        const dailyRateLast3d = Math.round((rStats.last3dCount / 3) * 10) / 10;
        const dailyRateBaseline = Math.round((rStats.prior14dCount / 14) * 10) / 10;
        const velocityDeltaPct =
          dailyRateBaseline > 0
            ? Math.round(((dailyRateLast3d - dailyRateBaseline) / dailyRateBaseline) * 100)
            : rStats.last3dCount > 0
              ? 100
              : 0;
        const hoursSinceLastSale =
          rStats.lastSaleMs > 0 ? Math.round((nowMs - rStats.lastSaleMs) / 3600000) : null;

        let riskLevel: RetentionMerchant['riskLevel'] = 'healthy';
        let riskReason = 'Consistent counter activity';

        if (rStats.last3dCount === 0 && (rStats.prior14dCount >= 3 || paid)) {
          riskLevel = 'critical';
          riskReason =
            rStats.prior14dCount >= 3
              ? `0 receipts in 72h (previously ${dailyRateBaseline}/day) — reach out now before they switch`
              : `Paid ${plan.toUpperCase()} store with 0 sales synced in last 17 days`;
          criticalChurn++;
        } else if (dailyRateBaseline >= 1 && velocityDeltaPct <= -60) {
          riskLevel = 'slipping';
          riskReason = `Daily receipts dropped ${Math.abs(velocityDeltaPct)}% (${dailyRateBaseline}/day → ${dailyRateLast3d}/day)`;
          slippingChurn++;
        } else {
          healthyActive++;
        }

        retention.push({
          businessId,
          businessName,
          ownerName,
          ownerEmail,
          ownerPhone,
          plan: plan.toUpperCase(),
          currencySymbol,
          receiptsLast3d: rStats.last3dCount,
          receiptsPrior14d: rStats.prior14dCount,
          dailyRateLast3d,
          dailyRateBaseline,
          velocityDeltaPct,
          hoursSinceLastSale,
          riskLevel,
          riskReason,
          lastRescuedAt: biz.gtmLifecycle?.lastChurnRescueAt || null,
        });
      }

      // ── STAGE 05: EXPANSION (Usage-Triggered Upsells & Peak-Delight Referrals) ──
      const isUpsellCandidate =
        (!paid && (productsCount >= 60 || staffCount >= 2 || rStats.last14dCount >= 35 || rStats.last14dRev >= 500_000)) ||
        (plan === 'pro' && (staffCount >= 3 || rStats.last14dRev >= 2_500_000)) ||
        (plan === 'growth' && (staffCount >= 8 || rStats.last14dRev >= 8_000_000));

      const isReferralChampion = rStats.last14dCount >= 25 || rStats.last14dRev >= 500_000;

      if (isUpsellCandidate || isReferralChampion) {
        if (isUpsellCandidate) upsellReady++;
        if (isReferralChampion) referralChampions++;

        const opportunityType: ExpansionMerchant['opportunityType'] =
          isUpsellCandidate && isReferralChampion ? 'both' : isUpsellCandidate ? 'upsell' : 'referral';

        const reasons: string[] = [];
        if (isUpsellCandidate) {
          reasons.push(
            plan === 'growth'
              ? `Enterprise scale (${staffCount} staff, ${currencySymbol}${Math.round(rStats.last14dRev).toLocaleString()} / 14d) → Pitch Business Unlimited`
              : plan === 'pro'
                ? `Growing fast (${staffCount} staff, ${currencySymbol}${Math.round(rStats.last14dRev).toLocaleString()} / 14d) → Pitch Growth Multi-Branch`
                : `Outgrowing Trial (${productsCount} SKUs, ${rStats.last14dCount} sales / 14d, ${staffCount} staff) → Pitch Pro or Growth`,
          );
        }
        if (isReferralChampion) {
          reasons.push(
            `Peak delight (${rStats.last14dCount} sales / 14d) → Share referral code ${biz.referralCode || 'ZEN-30D'} for 30 free days`,
          );
        }

        expansion.push({
          businessId,
          businessName,
          ownerName,
          ownerEmail,
          ownerPhone,
          plan: plan.toUpperCase(),
          currencySymbol,
          opportunityType,
          productsCount,
          staffCount,
          receipts14d: rStats.last14dCount,
          revenue14d: rStats.last14dRev,
          referralCode: biz.referralCode || null,
          reason: reasons.join(' • '),
          lastPitchedAt: biz.gtmLifecycle?.lastExpansionPitchAt || null,
        });
      }
    });
  }

  // Sort each queue by highest priority first (High-Intent Drop-Offs like 55m usage ALWAYS float to #1!)
  activation.sort(
    (a, b) =>
      Number(b.stalled) - Number(a.stalled) ||
      b.intentScore - a.intentScore ||
      b.totalUsageSeconds - a.totalUsageSeconds ||
      a.hoursSinceSignup - b.hoursSinceSignup,
  );
  conversion.sort((a, b) => b.score - a.score);
  const riskRank = { critical: 0, slipping: 1, healthy: 2 };
  retention.sort((a, b) => riskRank[a.riskLevel] - riskRank[b.riskLevel] || b.receiptsPrior14d - a.receiptsPrior14d);
  expansion.sort((a, b) => b.revenue14d - a.revenue14d || b.receipts14d - a.receipts14d);

  // Compute true business-outcome cohort metrics (pure arithmetic, zero fabricated numbers)
  const signups30d = activation.length;
  const signupToActivatedPct = signups30d > 0 ? Math.round((activatedRecent / signups30d) * 1000) / 10 : 0;
  const activatedToPaidPct =
    activatedOrPaidCount > 0 ? Math.round((paidMerchants / activatedOrPaidCount) * 1000) / 10 : 0;

  let medianTimeToFirstSaleHrs: number | null = null;
  if (timeToFirstSaleHrsList.length > 0) {
    const sorted = [...timeToFirstSaleHrsList].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianTimeToFirstSaleHrs =
      sorted.length % 2 === 1 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
  }

  const result: LifecycleSnapshot = {
    generatedAt: new Date().toISOString(),
    summary: {
      stalledActivation,
      highIntentDropoffs,
      whatsappQueued,
      activatedRecent,
      failedPaymentsPending,
      hotReplies: hotRepliesCount,
      hotIntent: hotIntentCount,
      pqlTrials: pqlTrialsCount,
      criticalChurn,
      slippingChurn,
      healthyActive,
      upsellReady,
      referralChampions,
    },
    funnelMetrics: {
      signups30d,
      activated30d: activatedRecent,
      signupToActivatedPct,
      paidMerchants,
      totalBusinesses,
      activatedToPaidPct,
      medianTimeToFirstSaleHrs,
      attributedSignups,
      attributedPaid,
      failedPaymentsPending,
      recoveredPaymentsCount,
    },
    activation: activation.slice(0, 100),
    conversion: conversion.slice(0, 60),
    retention: retention.slice(0, 60),
    expansion: expansion.slice(0, 60),
  };

  cachedSnapshot = { data: result, expiresAt: Date.now() + 60_000 };
  return result;
}

/**
 * Fires an instant, deduplicated Founder Hot-Lead Alert to zenevapos@gmail.com
 * whenever a prospect sends a Hot Reply, opens their /for/[slug] audit page, or signs up from ZenGTM.
 */
export async function sendFounderHotAlert(payload: {
  alertKey: string;
  title: string;
  company: string;
  contactEmail?: string;
  detail: string;
  suggestedReply?: string;
}): Promise<void> {
  const founderInbox = (
    process.env.FOUNDER_ALERT_EMAIL ||
    process.env.GMAIL_USER ||
    process.env.SMTP_USER ||
    'zenevapos@gmail.com'
  )
    .trim()
    .toLowerCase();
  if (!founderInbox) return;

  // Deduplicate alert per key for 6 hours so we never spam the founder's inbox
  if (adminFirestore) {
    try {
      const keyDocId = payload.alertKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
      const ref = adminFirestore.collection('admin_autogtm_alerts').doc(keyDocId);
      const snap = await ref.get();
      if (snap.exists) {
        const lastSentMs = toMs(snap.data()?.sentAt);
        if (lastSentMs > 0 && Date.now() - lastSentMs < 6 * 3600 * 1000) {
          return;
        }
      }
      await ref.set({ ...payload, sentAt: new Date().toISOString() }, { merge: true });
    } catch (_) {}
  }

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; color: #0f172a; line-height: 1.6;">
      <p style="font-size: 12px; font-weight: 700; text-transform: uppercase; color: #ea580c; margin: 0 0 6px;">ZenGTM Instant Hot Alert</p>
      <h2 style="font-size: 18px; margin: 0 0 12px;">${payload.title}</h2>
      <div style="padding: 14px; border-radius: 10px; background: #fff7ed; border: 1px solid #fed7aa; margin-bottom: 14px; font-size: 13px;">
        <strong>Store / Prospect:</strong> ${payload.company}<br/>
        ${payload.contactEmail ? `<strong>Email:</strong> ${payload.contactEmail}<br/>` : ''}
        <strong>Signal:</strong> ${payload.detail}
      </div>
      ${
        payload.suggestedReply
          ? `<p style="font-size: 12px; font-weight: 700; color: #475569; margin-bottom: 6px;">Suggested Quick Reply:</p>
             <div style="padding: 12px; border-radius: 8px; background: #f8fafc; border: 1px solid #e2e8f0; font-size: 13px; white-space: pre-wrap;">${payload.suggestedReply}</div>`
          : ''
      }
      <p style="font-size: 12px; color: #64748b; margin-top: 16px;">Open ZenGTM &rarr; <strong>03 Convert</strong> to respond within 5 minutes.</p>
    </div>
  `;

  await sendEmail({
    to: founderInbox,
    subject: `🔥 ${payload.title}: ${payload.company}`,
    html,
    fromName: 'ZenGTM Hot Alert',
  }).catch(() => {});
}

/**
 * Dispatches a structured Stage 02 / 03 / 04 / 05 lifecycle email directly to a merchant
 * using their real operational metrics and updates the merchant's `gtmLifecycle` timestamp.
 */
export async function sendLifecycleActionEmail(params: {
  stage: 'activate' | 'convert' | 'payment_recovery' | 'retain' | 'expand_upsell' | 'expand_referral';
  businessId?: string;
  email: string;
  businessName: string;
  ownerName?: string;
  statsSummary?: string;
  referralCode?: string | null;
  country?: string | null;
  currency?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  const to = String(params.email || '').trim().toLowerCase();
  if (!to.includes('@')) return { success: false, error: 'Merchant has no email address on file.' };

  const firstName = (params.ownerName || '').trim().split(' ')[0] || `${params.businessName} Team`;
  const isNigeria =
    String(params.currency || '').toUpperCase() === 'NGN' ||
    /nigeria/i.test(String(params.country || ''));
  let subject = '';
  let html = '';
  let fieldKey = 'lastLifecycleEmailAt';

  if (params.stage === 'activate') {
    subject = `Quick hand importing ${params.businessName}'s products (takes 3 mins)`;
    html = `<p>Hi ${firstName},</p><p>Saw you just created your Zeneva workspace for <strong>${params.businessName}</strong> — welcome!</p><p>Most store owners get stuck typing in products manually. If you reply to this email with your existing Excel price list (or even a WhatsApp photo of a supplier invoice), I will import your entire catalog into ${params.businessName} in under 3 minutes so your cashier can ring up the first sale today.</p><p>Just reply with the sheet or say "HELP" and I'll jump right in.<br><br>Best,<br>Bello Imam<br>Founder, Zeneva Retail OS</p>`;
    fieldKey = 'lastActivationNudgeAt';
  } else if (params.stage === 'payment_recovery') {
    subject = `Quick hand completing ${params.businessName}'s Zeneva upgrade`;
    const altPaymentNote = isNigeria
      ? `If you'd prefer a quick direct bank transfer instead, just reply here or message me on WhatsApp and I'll activate <strong>${params.businessName}</strong> within 2 minutes.`
      : `If your card was blocked for international checkout or you'd like an alternate payment link, just reply here or message me on WhatsApp and I'll help activate <strong>${params.businessName}</strong> right away.`;
    html = `<p>Hi ${firstName},</p><p>Saw your Zeneva upgrade checkout for <strong>${params.businessName}</strong> hit a quick bank/card hiccup (${params.statsSummary || 'card declined / OTP timeout'}).</p><p>Nothing was charged and your workspace is completely safe. You can retry directly here: <a href="https://zeneva.space/settings?tab=billing">Complete Zeneva Upgrade &rarr;</a></p><p>${altPaymentNote}<br><br>Best,<br>Bello Imam<br>Founder, Zeneva Retail OS</p>`;
    fieldKey = 'lastPaymentRecoveryAt';
  } else if (params.stage === 'convert') {
    subject = `${params.businessName} is flying on Zeneva — unlock full Pro control`;
    html = `<p>Hi ${firstName},</p><p>Awesome seeing <strong>${params.businessName}</strong> actively running on Zeneva (${params.statsSummary || 'strong counter activity this week'}).</p><p>Upgrading to <strong>Zeneva Pro</strong> unlocks full Blind Shift Balancing, mathematical Loss Prevention anomaly alerts, unlimited SKUs, and automated WhatsApp customer receipts/IOU reminders so nothing leaks as your volume grows.</p><p>Reply "PRO" if you'd like me to walk through activating it for ${params.businessName} (or upgrade directly inside Settings &rarr; Billing).<br><br>Best,<br>Bello Imam<br>Founder, Zeneva Retail OS</p>`;
    fieldKey = 'lastConversionPitchAt';
  } else if (params.stage === 'retain') {
    subject = `Quick check-in on ${params.businessName}`;
    html = `<p>Hi ${firstName},</p><p>I noticed no new receipts have synced from <strong>${params.businessName}</strong> over the last couple of days, and wanted to check in personally.</p><p>Did a thermal printer, barcode scanner, or staff login issue come up? Reply here (or message me on WhatsApp) and my team will fix it with you immediately so your counter never misses a beat.</p><p>Best,<br>Bello Imam<br>Founder, Zeneva Retail OS</p>`;
    fieldKey = 'lastChurnRescueAt';
  } else if (params.stage === 'expand_upsell') {
    subject = `Scaling ${params.businessName} — Multi-Branch & Forensic Audit ready`;
    html = `<p>Hi ${firstName},</p><p>Congrats on the volume at <strong>${params.businessName}</strong> (${params.statsSummary || 'consistent growth on Zeneva'})!</p><p>At your current store velocity, upgrading gives you live multi-branch stock transfers, blind cashier shift audits across every teller, and priority founder support.</p><p>Want me to enable a 7-day preview of the next tier for ${params.businessName} this week?<br><br>Best,<br>Bello Imam<br>Founder, Zeneva Retail OS</p>`;
    fieldKey = 'lastExpansionPitchAt';
  } else {
    const code = params.referralCode || 'ZEN-PARTNER';
    subject = `30 free days of Zeneva for ${params.businessName} + a fellow store owner`;
    html = `<p>Hi ${firstName},</p><p>Huge congrats on the momentum at <strong>${params.businessName}</strong> (${params.statsSummary || 'top-performing store on Zeneva'})!</p><p>If you know 1 fellow store owner or pharmacy/supermarket director who's tired of cash drawer shrinkage or messy spreadsheets, share your personal referral code <strong>${code}</strong> (link: https://zeneva.space/signup?ref=${encodeURIComponent(code)}).</p><p>The moment they activate, <strong>both ${params.businessName} and their store get 30 free days added automatically</strong>.<br><br>Appreciate you being part of Zeneva!<br>Bello Imam<br>Founder, Zeneva Retail OS</p>`;
    fieldKey = 'lastExpansionPitchAt';
  }

  const res = await sendEmail({
    to,
    subject,
    html,
    fromName: 'Bello from Zeneva',
  });

  if (res.success && adminFirestore) {
    const nowIso = new Date().toISOString();
    if (params.businessId) {
      await adminFirestore
        .collection('businessInstances')
        .doc(params.businessId)
        .set({ gtmLifecycle: { [fieldKey]: nowIso } }, { merge: true })
        .catch(() => {});
    }
    await adminFirestore
      .collection('admin_lifecycle_emails')
      .add({
        stage: params.stage,
        businessId: params.businessId || null,
        businessName: params.businessName,
        email: to,
        subject,
        sentAt: nowIso,
        provider: res.provider,
        messageId: res.messageId || null,
      })
      .catch(() => {});

    await logZenGtmActivity({
      type: 'send',
      campaignId: params.stage,
      summary: `[${params.stage.toUpperCase()}] Emailed ${params.businessName}`,
      detail: to,
    });
  }

  return { success: res.success, error: res.error };
}

