import { safeToDate } from '@/lib/utils';

/**
 * Plan entitlements — the single source of truth.
 *
 * New users start on a 14-day Pro Free Trial that unlocks **Pro-tier features**
 * (up to 1,500 products, 3 staff, 1 branch, unlimited offline sales & POS, Smart Bulk Import,
 * web image search, WhatsApp/PDF receipts, Online Storefront) so merchants can
 * experience Zeneva Pro before paying.
 *
 * Businesses created before `TRIAL_14_DAY_CUTOFF_MS` are grandfathered on their
 * original 30-day Pro trial so existing trialing merchants are never shortened.
 *
 * `effectivePlan` always reflects the true billing tier (`'starter'` during a
 * free trial) so MRR, admin analytics, and AI credit cost controls never treat
 * trial accounts as paying subscribers. `featurePlan` promotes active trials
 * to `'pro'` purely for product feature entitlements.
 *
 * Once the free trial finishes (or a paid Pro/Growth/Business subscription lapses):
 * - `isTrialActive` returns `false` and `featurePlan` drops back to `'starter'`.
 * - The account switches to Read-Only mode (`isCoreFeatureBlocked` / `isAccountReadOnly` is true).
 * - Sales recording (POS checkout) and data modifications (inventory/customer additions and edits) are blocked.
 * - Merchants can still view all historical data (past sales, receipts, catalog, reports).
 * - Upgrading to Pro, Growth, or Business restores full trading operations and unlocks higher tiers.
 * - Accounts with lifetime access level never expire.
 */

export type PlanId = 'starter' | 'pro' | 'growth' | 'business';
export type PaidPlanId = 'pro' | 'growth' | 'business';
export type BillingCycleId = '1m' | '3m' | '6m' | '12m';

/** Maximum products per plan (Pro: 1,500 · Growth: 5,000 · Business: Unlimited). */
export const PRODUCT_LIMITS: Record<PlanId, number> = {
  starter: 50,
  pro: 1500,
  growth: 5000,
  business: Infinity,
};

/** Maximum staff accounts per plan. */
export const STAFF_LIMITS: Record<PlanId, number> = {
  starter: 1,
  pro: 3,
  growth: 10,
  business: 1000000,
};

/**
 * Monthly Zen AI **credit** allowance per plan.
 *
 * Credits, not messages. A turn costs one credit or twenty depending on the work it
 * does — see `src/lib/server/ai-credits.ts` for the token→credit derivation. Every
 * surface that renders these numbers must say "credits", because a shop promised 400
 * messages and cut off after 90 heavy ones has been lied to.
 *
 * ## Why these are small
 *
 * A credit costs the platform about **$0.006** of Gemini: `TOKENS_PER_CREDIT` is 20,000
 * weighted tokens, and the weighting exists so that figure holds however the tokens
 * split — 20,000 input at $0.30/1M is $0.0060, and the 2,500 output tokens that weigh
 * the same at $2.50/1M is $0.00625. The allowance is given away, so it is pure cost with
 * no revenue against it, and it has to be costed against the plan price rather than
 * waved through:
 *
 * | Plan     | Credits | Gemini cost | Plan price   | AI as % of revenue |
 * |----------|---------|-------------|--------------|--------------------|
 * | starter  | 3       | $0.018      | free         | pure cost          |
 * | pro      | 150     | $0.90       | ₦13,000 ≈ $8.67 | 10%             |
 * | business | 600     | $3.60       | ₦33,000 ≈ $22   | 16%             |
 *
 * These fell from 15/400/1,500, where Pro was 36% of revenue and Business 45% — before
 * Firestore, hosting or support. That is not a margin, and the shops that used the full
 * allowance were the ones costing the most while paying the same.
 *
 * `TOKENS_PER_CREDIT` was deliberately **not** touched to achieve this. Lowering it would
 * have made every credit buy less work, including credits already sitting on an account
 * as a grant — the number a shop was told it had would quietly be worth less than when
 * it was given. The allowance is a gift and can be resized; a balance already handed
 * over is a promise and cannot.
 *
 * **This allowance is the only way to get credits.** Overflow used to be sold as one-off
 * packs through `aiBonusCredits`; that product is scrapped, so a shop that needs more AI
 * moves up a tier. Which means these numbers *are* the AI product — an allowance too
 * small to work with cannot be topped up any more, it can only be upgraded past.
 * `aiBonusCredits` survives as the super-admin grant on `/admin-imamshaffy/ai-usage`.
 *
 * **Starter is 3, and that is intentional.** It is enough to watch Zen answer a question
 * or read one photograph — enough to want it — and nowhere near enough to run a shop on.
 * A free plan that cannot try Zen at all cannot sell Zen; a free plan that can run a
 * business on it will never sell anything.
 *
 * Changing any of these means changing the four places they are hand-typed: `plans.proF5`
 * and `plans.bizF3` across all eleven catalogs in `src/lib/i18n/messages/`,
 * `use-cases/page.tsx`, and `help-center/page.tsx`. A stale marketing number is a promise
 * the product then breaks.
 */
export const AI_MONTHLY_LIMITS: Record<PlanId, number> = {
  starter: 3,
  pro: 150,
  growth: 300,
  business: 600,
};

/**
 * Daily Zen Vision image allowance per plan.
 * Starter: 5 images/day
 * Pro: 10 images/day
 * Growth: 12 images/day
 * Business: 15 images/day
 */
export const AI_IMAGE_DAILY_LIMITS: Record<PlanId, number> = {
  starter: 5,
  pro: 10,
  growth: 12,
  business: 15,
};

/**
 * List price per month. Must match `components/settings/subscription-section.tsx`
 * and the marketing pages — this is the same number, not an approximation of it.
 *
 * Lives here because MRR is computed from the plan a business is on rather than
 * from what it last paid: an annual subscriber pays twelve months at once, and
 * counting the cheque as one month's revenue understates the run rate as badly
 * as counting it as twelve overstates it.
 */
export const PLAN_MONTHLY_PRICE: Record<PlanId, { NGN: number; USD: number }> = {
  starter: { NGN: 0, USD: 0 },
  pro: { NGN: 13_000, USD: 10 },
  growth: { NGN: 22_000, USD: 20 },
  business: { NGN: 33_000, USD: 30 },
};

/** Official yearly list price per plan (15% off NGN; clean 2-months-free annual USD). */
export const PLAN_YEARLY_PRICE: Record<PlanId, { NGN: number; USD: number }> = {
  starter: { NGN: 0, USD: 0 },
  pro: { NGN: 132_600, USD: 100 },
  growth: { NGN: 224_400, USD: 200 },
  business: { NGN: 336_600, USD: 300 },
};

export const PLAN_BILLING_CYCLES: Record<BillingCycleId, { id: BillingCycleId; months: number; discount: number; label: string }> = {
  '1m': { id: '1m', months: 1, discount: 0, label: '1 month' },
  '3m': { id: '3m', months: 3, discount: 5, label: '3 months' },
  '6m': { id: '6m', months: 6, discount: 10, label: '6 months' },
  '12m': { id: '12m', months: 12, discount: 15, label: '1 year' },
};

/**
 * Single source of truth for exact checkout & display totals across all 3 paid tiers
 * and all 4 billing cycles (1m, 3m -5%, 6m -10%, 12m -15% NGN / clean annual USD).
 */
export function getPlanCyclePrice(
  planId: PlanId,
  cycleId: BillingCycleId,
  currency: 'NGN' | 'USD',
  options?: { foundingProLock?: boolean },
): number {
  const cycle = PLAN_BILLING_CYCLES[cycleId] || PLAN_BILLING_CYCLES['1m'];
  if (currency === 'USD') {
    if (cycleId === '12m') return PLAN_YEARLY_PRICE[planId]?.USD ?? 0;
    const baseUsd = PLAN_MONTHLY_PRICE[planId]?.USD ?? 0;
    return Math.round(baseUsd * cycle.months * (1 - cycle.discount / 100) * 100) / 100;
  }

  const baseNgn =
    options?.foundingProLock && planId === 'pro'
      ? FOUNDING_PRO_MONTHLY_NGN
      : (PLAN_MONTHLY_PRICE[planId]?.NGN ?? 0);
  return Math.round(baseNgn * cycle.months * (1 - cycle.discount / 100));
}

/** Legacy Business monthly NGN rate accepted by server verification during app rollout. */
export const LEGACY_BUSINESS_MONTHLY_NGN = 30_000;

/**
 * Founding Merchant allow-list (grandfathered Pro rate).
 *
 * Founding Merchants keep their original ₦10,000/mo Pro rate even after the
 * standard Pro rate moves to ₦13,000/mo, and see the standard price slashed on
 * their Billing screen so they can see the loyalty rate they keep.
 */
export const FOUNDING_MERCHANT_EMAILS = new Set(['umahivictor2100@gmail.com']);

/** Grandfathered Pro monthly price in NGN for Founding Merchants. */
export const FOUNDING_PRO_MONTHLY_NGN = 10_000;

/** True when the given account email belongs to a Founding Merchant. */
export function isFoundingMerchantEmail(email?: string | null): boolean {
  if (!email) return false;
  return FOUNDING_MERCHANT_EMAILS.has(email.trim().toLowerCase());
}

/**
 * True when either the signed-in owner email OR the business record carries
 * Founding Merchant status (used for Pro price lock + Billing slash display).
 */
export function isFoundingMerchant(input?: {
  email?: string | null;
  business?: {
    isFoundingMerchant?: boolean | null;
    settings?: { email?: string | null } | null;
  } | null;
} | null): boolean {
  if (!input) return false;
  if (input.business?.isFoundingMerchant === true) return true;
  if (isFoundingMerchantEmail(input.email)) return true;
  if (isFoundingMerchantEmail(input.business?.settings?.email)) return true;
  return false;
}

/** Monthly NGN price for Pro, honoring Founding Merchant price locks. */
export function proMonthlyPriceNgn(input?: Parameters<typeof isFoundingMerchant>[0]): number {
  return isFoundingMerchant(input) ? FOUNDING_PRO_MONTHLY_NGN : PLAN_MONTHLY_PRICE.pro.NGN;
}

/** Only these plans are ever bought, so only these can lapse. */
const PAID_PLANS: PlanId[] = ['pro', 'growth', 'business'];

type BusinessLike = {
  plan?: string | null;
  accessLevel?: string | null;
  status?: string | null;
  trialExpiresAt?: any;
  createdAt?: any;
} | null | undefined;

/** True when the business bought Pro or Business (regardless of expiry). */
export function isPaidPlan(business: BusinessLike): boolean {
  return PAID_PLANS.includes((business?.plan || '') as PlanId);
}

/**
 * True when a *purchased* plan has run past the date it was paid through.
 * Always false for free users — the free plan has nothing to expire — and
 * always false for lifetime access.
 */
export function isPaidPlanExpired(business: BusinessLike): boolean {
  if (!business) return false;
  if (business.accessLevel === 'lifetime') return false;
  if (!isPaidPlan(business)) return false;
  if (!business.trialExpiresAt) return true;

  const expiry = safeToDate(business.trialExpiresAt);
  if (!expiry || Number.isNaN(expiry.getTime())) return true;
  return expiry.getTime() <= Date.now();
}

/** Official Pro Free Trial length for new businesses created on or after rollout. */
export const TRIAL_DURATION_DAYS = 14;

/** Grandfathered Pro Free Trial length for businesses created before the 14-day rollout. */
export const LEGACY_TRIAL_DURATION_DAYS = 30;

/**
 * Rollout cutoff for the 14-day Pro Free Trial policy (2026-12-14T19:15:00Z).
 * Businesses created strictly before this timestamp keep their original 30-day
 * trial so currently trialing merchants are not shortened retroactively.
 */
export const TRIAL_14_DAY_CUTOFF_MS = Date.UTC(2026, 11, 14, 19, 15, 0);

/**
 * Trial length (in days) applicable to a given business:
 * 30 days for grandfathered pre-cutoff accounts, 14 days for all new signups.
 */
export function getTrialDurationDays(business: BusinessLike): number {
  const created = safeToDate(business?.createdAt);
  if (
    created &&
    !Number.isNaN(created.getTime()) &&
    created.getTime() > 0 &&
    created.getTime() < TRIAL_14_DAY_CUTOFF_MS
  ) {
    return LEGACY_TRIAL_DURATION_DAYS;
  }
  return TRIAL_DURATION_DAYS;
}

/**
 * Number of days remaining in the Pro Free Trial (14 days for new signups;
 * 30 days for grandfathered pre-cutoff accounts).
 * Paid plans or lifetime access return 0.
 */
export function getTrialDaysRemaining(business: BusinessLike): number {
  if (!business) return 0;
  if (business.accessLevel === 'lifetime') return 0;
  if (isPaidPlan(business)) return 0;
  if (business.plan && business.plan !== 'starter') return 0;

  if (business.trialExpiresAt) {
    const expiry = safeToDate(business.trialExpiresAt);
    if (expiry && !Number.isNaN(expiry.getTime())) {
      const diffTime = expiry.getTime() - Date.now();
      return Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
    }
  }

  const created = safeToDate(business.createdAt);
  if (!created || Number.isNaN(created.getTime()) || created.getTime() === 0) return 0;

  const now = new Date();
  const diffTime = now.getTime() - created.getTime();
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
  const durationDays = getTrialDurationDays(business);

  const remaining = durationDays - diffDays;
  return Math.max(0, remaining);
}

/**
 * True when a Starter trial account is past its trial duration (14 days for new
 * signups, 30 days for grandfathered pre-cutoff accounts) or explicit `trialExpiresAt`.
 */
export function isTrialExpired(business: BusinessLike): boolean {
  if (!business) return false;
  if (business.accessLevel === 'lifetime') return false;
  if (isPaidPlan(business)) return false;
  if (business.plan && business.plan !== 'starter') return false;

  if (business.trialExpiresAt) {
    const expiry = safeToDate(business.trialExpiresAt);
    if (expiry && !Number.isNaN(expiry.getTime())) {
      return expiry.getTime() <= Date.now();
    }
  }

  const created = safeToDate(business.createdAt);
  // If we have no createdAt, we assume it's an old account and the trial is expired.
  if (!created || Number.isNaN(created.getTime()) || created.getTime() === 0) return true;

  const now = new Date();
  const diffTime = now.getTime() - created.getTime();
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
  const durationDays = getTrialDurationDays(business);
  return diffDays >= durationDays;
}

/**
 * True when a Starter account is currently inside its active Pro Free Trial.
 *
 * Paid plans (including lapsed ones), lifetime accounts, deleted/blocked
 * businesses, and expired trials all return `false`.
 */
export function isTrialActive(business: BusinessLike): boolean {
  if (!business) return false;
  if (business.status === 'deleted' || business.status === 'blocked') return false;
  if (business.accessLevel === 'lifetime') return false;
  if (isPaidPlan(business)) return false;
  if (business.plan && business.plan !== 'starter') return false;
  return !isTrialExpired(business);
}

/**
 * Core operations (recording sales, adding products, modifying stock or customer data)
 * are blocked once the free Pro trial or paid subscription has expired, turning the
 * store into Read-Only mode.
 */
export function isCoreFeatureBlocked(business: BusinessLike): boolean {
  if (!business) return false;
  if (business.status === 'deleted' || business.status === 'blocked') return true;
  if (business.accessLevel === 'lifetime') return false;

  // Lapsed paid plan (Pro/Business)
  if (isPaidPlan(business)) {
    return isPaidPlanExpired(business);
  }

  // Starter account past its Pro Free Trial
  return isTrialExpired(business);
}

/** Explicit alias for isCoreFeatureBlocked to denote Read-Only state */
export const isAccountReadOnly = isCoreFeatureBlocked;

/**
 * The true billing tier in force right now.
 *
 * Use this for revenue/MRR accounting, admin filters, and metered AI cost
 * caps. A lapsed paid subscription cleanly falls back to `'starter'`, and a
 * free trial stays `'starter'` so it is never counted as paying revenue.
 */
export function effectivePlan(business: BusinessLike): PlanId {
  if (!business) return 'starter';
  if (business.accessLevel === 'lifetime') return 'business';
  if (isPaidPlanExpired(business)) return 'starter';

  const plan = business.plan;
  if (plan === 'pro' || plan === 'growth' || plan === 'business') return plan;
  return 'starter';
}

/**
 * The product feature tier unlocked right now.
 *
 * Active Pro Free Trials (`isTrialActive` — 14 days for new signups, 30 days
 * for grandfathered pre-cutoff accounts) receive **Pro** feature access
 * (up to 3 staff accounts, 1 branch, Smart Bulk Import, web image search,
 * offline POS, WhatsApp/PDF receipts, Online Storefront) while
 * `effectivePlan` keeps reporting `'starter'` for billing and MRR.
 *
 * The instant the trial expires (or an account is blocked/deleted),
 * `featurePlan` drops back to `'starter'`.
 */
export function featurePlan(business: BusinessLike): PlanId {
  if (isTrialActive(business)) return 'pro';
  return effectivePlan(business);
}

/** Product cap in force right now. */
export function productLimit(business: BusinessLike): number {
  return PRODUCT_LIMITS[featurePlan(business)];
}

/** Staff-account cap in force right now (3 on Pro / Pro trial, 10 on Growth, unlimited on Business). */
export function staffLimit(business: BusinessLike): number {
  return STAFF_LIMITS[featurePlan(business)];
}

/** Monthly Zen AI allowance in force right now (tied to billing tier to guard API spend). */
export function aiMonthlyLimit(business: BusinessLike): number {
  return AI_MONTHLY_LIMITS[effectivePlan(business)];
}

/** Daily Zen Vision image allowance in force right now (tied to billing tier to guard Vision API spend). */
export function aiImageDailyLimit(business: BusinessLike): number {
  return AI_IMAGE_DAILY_LIMITS[effectivePlan(business)];
}

/** Pro-tier features: unlocked for active Pro Free Trials, Pro, Growth, Business, and lifetime. */
export function hasProFeatures(business: BusinessLike): boolean {
  const plan = featurePlan(business);
  return plan === 'pro' || plan === 'growth' || plan === 'business';
}

/** Growth-tier features: unlocked for Growth, Business, and lifetime (multi-branch, forensics, email receipts, webhooks, Pro reports). */
export function hasGrowthFeatures(business: BusinessLike): boolean {
  const plan = featurePlan(business);
  return plan === 'growth' || plan === 'business';
}

/** Business-tier only features (remains Business/lifetime only, even during Pro trial). */
export function hasBusinessFeatures(business: BusinessLike): boolean {
  return effectivePlan(business) === 'business';
}

/**
 * Whether the base app is usable.
 *
 * An expired date is deliberately *not* part of this. The free plan never
 * expires, and a lapsed paid plan downgrades to it, so no date locks anyone
 * out. Only a business that has actually been removed is shut off.
 */
export function isSubscriptionActive(business: BusinessLike): boolean {
  if (!business) return true;
  return business.status !== 'deleted';
}

/**
 * True when a paying customer has just lapsed and should be nudged to renew.
 * Drives upsell copy only — never access.
 */
export function shouldPromptRenewal(business: BusinessLike): boolean {
  return isPaidPlanExpired(business);
}
