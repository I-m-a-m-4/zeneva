import {
  isPaidPlan,
  isPaidPlanExpired,
  getTrialDurationDays,
  getTrialDaysRemaining,
  TRIAL_DURATION_DAYS,
  LEGACY_TRIAL_DURATION_DAYS,
  TRIAL_14_DAY_CUTOFF_MS,
  isTrialExpired,
  isTrialActive,
  isCoreFeatureBlocked,
  isAccountReadOnly,
  effectivePlan,
  featurePlan,
  hasProFeatures,
  hasGrowthFeatures,
  hasBusinessFeatures,
  staffLimit,
  aiMonthlyLimit,
  PLAN_MONTHLY_PRICE,
  FOUNDING_PRO_MONTHLY_NGN,
  LEGACY_BUSINESS_MONTHLY_NGN,
  isFoundingMerchantEmail,
  isFoundingMerchant,
  proMonthlyPriceNgn,
} from '../src/lib/plan';

let passed = 0;
let failed = 0;

function assert(desc: string, actual: any, expected: any) {
  if (actual === expected) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${desc} -> Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const now = Date.now();
const oneDayMs = 24 * 60 * 60 * 1000;

console.log('Testing plan and trial expiration logic...');

// 1. isPaidPlan
assert('starter is not paid', isPaidPlan({ plan: 'starter' }), false);
assert('null is not paid', isPaidPlan(null), false);
assert('pro is paid', isPaidPlan({ plan: 'pro' }), true);
assert('growth is paid', isPaidPlan({ plan: 'growth' }), true);
assert('business is paid', isPaidPlan({ plan: 'business' }), true);

// 2. isPaidPlanExpired
assert('lifetime is never expired', isPaidPlanExpired({ plan: 'pro', accessLevel: 'lifetime' }), false);
assert('starter is not considered paid-expired', isPaidPlanExpired({ plan: 'starter' }), false);
assert('pro with future expiry is not expired', isPaidPlanExpired({ plan: 'pro', trialExpiresAt: new Date(now + 10 * oneDayMs) }), false);
assert('pro with past expiry is expired', isPaidPlanExpired({ plan: 'pro', trialExpiresAt: new Date(now - 2 * oneDayMs) }), true);
assert('pro with missing expiry is expired', isPaidPlanExpired({ plan: 'pro', trialExpiresAt: null }), true);

// 3. getTrialDaysRemaining & 14-day vs grandfathered 30-day rollout
assert('new trial duration constant is 14', TRIAL_DURATION_DAYS, 14);
assert('legacy trial duration constant is 30', LEGACY_TRIAL_DURATION_DAYS, 30);
assert('lifetime trial days is 0', getTrialDaysRemaining({ accessLevel: 'lifetime' }), 0);
assert('pro trial days is 0', getTrialDaysRemaining({ plan: 'pro' }), 0);
assert('fresh starter trial duration is 14', getTrialDurationDays({ plan: 'starter', createdAt: new Date(now) }), 14);
assert('pre-cutoff starter trial duration stays grandfathered at 30', getTrialDurationDays({ plan: 'starter', createdAt: new Date(TRIAL_14_DAY_CUTOFF_MS - oneDayMs) }), 30);
assert('fresh starter trial days is 14', getTrialDaysRemaining({ plan: 'starter', createdAt: new Date(now) }), 14);
assert('grandfathered starter created 10 days ago (pre-cutoff) has 20 days', getTrialDaysRemaining({ plan: 'starter', createdAt: new Date(Math.min(now - 10 * oneDayMs, TRIAL_14_DAY_CUTOFF_MS - oneDayMs)) }), Math.max(0, Math.ceil(((Math.min(now - 10 * oneDayMs, TRIAL_14_DAY_CUTOFF_MS - oneDayMs) + 30 * oneDayMs) - now) / oneDayMs)));
assert('new starter created 10 days after cutoff (if now > cutoff + 10d) or created 5d ago', getTrialDaysRemaining({ plan: 'starter', createdAt: new Date(Math.max(now - 5 * oneDayMs, TRIAL_14_DAY_CUTOFF_MS + 1000)) }), Math.max(0, Math.ceil(((Math.max(now - 5 * oneDayMs, TRIAL_14_DAY_CUTOFF_MS + 1000) + 14 * oneDayMs) - now) / oneDayMs)));
assert('starter created 35 days ago has 0 days', getTrialDaysRemaining({ plan: 'starter', createdAt: new Date(now - 35 * oneDayMs) }), 0);
assert('starter with explicit future trialExpiresAt', getTrialDaysRemaining({ plan: 'starter', trialExpiresAt: new Date(now + 5 * oneDayMs) }), 5);
assert('starter with explicit past trialExpiresAt', getTrialDaysRemaining({ plan: 'starter', trialExpiresAt: new Date(now - 2 * oneDayMs) }), 0);

// 4. isTrialExpired
assert('lifetime trial is not expired', isTrialExpired({ accessLevel: 'lifetime' }), false);
assert('pro trial is not expired', isTrialExpired({ plan: 'pro' }), false);
assert('fresh starter trial is not expired', isTrialExpired({ plan: 'starter', createdAt: new Date(now) }), false);
assert('grandfathered starter at 25 days is not expired', isTrialExpired({ plan: 'starter', createdAt: new Date(now - 25 * oneDayMs) }), false);
assert('starter at 32 days is expired', isTrialExpired({ plan: 'starter', createdAt: new Date(now - 32 * oneDayMs) }), true);
assert('starter with future trialExpiresAt is not expired', isTrialExpired({ plan: 'starter', trialExpiresAt: new Date(now + 3 * oneDayMs) }), false);
assert('starter with past trialExpiresAt is expired', isTrialExpired({ plan: 'starter', trialExpiresAt: new Date(now - 1 * oneDayMs) }), true);

// 5. isCoreFeatureBlocked (Read-Only Mode)
assert('lifetime is never blocked', isCoreFeatureBlocked({ accessLevel: 'lifetime' }), false);
assert('deleted business is blocked', isCoreFeatureBlocked({ status: 'deleted' }), true);
assert('blocked business is blocked', isCoreFeatureBlocked({ status: 'blocked' }), true);
assert('active pro subscriber is NOT blocked', isCoreFeatureBlocked({ plan: 'pro', trialExpiresAt: new Date(now + 15 * oneDayMs) }), false);
assert('active business subscriber is NOT blocked', isCoreFeatureBlocked({ plan: 'business', trialExpiresAt: new Date(now + 30 * oneDayMs) }), false);
assert('starter within active trial is NOT blocked', isCoreFeatureBlocked({ plan: 'starter', createdAt: new Date(now - 5 * oneDayMs) }), false);
assert('starter past 30 days IS BLOCKED (Read-Only)', isCoreFeatureBlocked({ plan: 'starter', createdAt: new Date(now - 35 * oneDayMs) }), true);
assert('starter with past trialExpiresAt IS BLOCKED (Read-Only)', isCoreFeatureBlocked({ plan: 'starter', trialExpiresAt: new Date(now - 1 * oneDayMs) }), true);
assert('expired pro subscriber IS BLOCKED (Read-Only)', isCoreFeatureBlocked({ plan: 'pro', trialExpiresAt: new Date(now - 5 * oneDayMs) }), true);
assert('expired business subscriber IS BLOCKED (Read-Only)', isCoreFeatureBlocked({ plan: 'business', trialExpiresAt: new Date(now - 5 * oneDayMs) }), true);
assert('isAccountReadOnly is identical to isCoreFeatureBlocked', isAccountReadOnly({ plan: 'starter', createdAt: new Date(now - 40 * oneDayMs) }), true);

// 6. effectivePlan (true billing tier — trials MUST remain 'starter' for MRR)
assert('active pro is pro', effectivePlan({ plan: 'pro', trialExpiresAt: new Date(now + 5 * oneDayMs) }), 'pro');
assert('lapsed pro falls back to starter', effectivePlan({ plan: 'pro', trialExpiresAt: new Date(now - 5 * oneDayMs) }), 'starter');
assert('active business is business', effectivePlan({ plan: 'business', trialExpiresAt: new Date(now + 5 * oneDayMs) }), 'business');
assert('lifetime is business', effectivePlan({ accessLevel: 'lifetime' }), 'business');
assert('starter is starter', effectivePlan({ plan: 'starter' }), 'starter');
assert('active 30-day trial effectivePlan stays starter for billing/MRR', effectivePlan({ plan: 'starter', createdAt: new Date(now - 5 * oneDayMs) }), 'starter');
assert('active 30-day trial bills 0 MRR', PLAN_MONTHLY_PRICE[effectivePlan({ plan: 'starter', createdAt: new Date(now - 5 * oneDayMs) })].NGN, 0);

// 7. isTrialActive & 30-day Pro trial feature entitlements
const activeTrialBiz = { plan: 'starter', createdAt: new Date(now - 5 * oneDayMs) };
const expiredTrialBiz = { plan: 'starter', createdAt: new Date(now - 35 * oneDayMs) };
const blockedTrialBiz = { plan: 'starter', status: 'blocked', createdAt: new Date(now - 5 * oneDayMs) };
const lapsedProBiz = { plan: 'pro', trialExpiresAt: new Date(now - 5 * oneDayMs) };
const activeProBiz = { plan: 'pro', trialExpiresAt: new Date(now + 15 * oneDayMs) };
const activeGrowthBiz = { plan: 'growth', trialExpiresAt: new Date(now + 15 * oneDayMs) };
const lapsedGrowthBiz = { plan: 'growth', trialExpiresAt: new Date(now - 2 * oneDayMs) };
const lifetimeBiz = { plan: 'starter', accessLevel: 'lifetime' };

assert('fresh trial is active', isTrialActive(activeTrialBiz), true);
assert('expired trial is NOT active', isTrialActive(expiredTrialBiz), false);
assert('blocked trial is NOT active', isTrialActive(blockedTrialBiz), false);
assert('starter without createdAt is NOT active trial', isTrialActive({ plan: 'starter' }), false);
assert('lapsed pro does NOT get free trial', isTrialActive(lapsedProBiz), false);
assert('paid pro is NOT a trial', isTrialActive(activeProBiz), false);
assert('lifetime is NOT a trial', isTrialActive(lifetimeBiz), false);

assert('active trial featurePlan is pro', featurePlan(activeTrialBiz), 'pro');
assert('active trial unlocks Pro features', hasProFeatures(activeTrialBiz), true);
assert('active trial does NOT unlock Growth-only features', hasGrowthFeatures(activeTrialBiz), false);
assert('active trial does NOT unlock Business-only features', hasBusinessFeatures(activeTrialBiz), false);
assert('active trial gets Pro 3 staff limit', staffLimit(activeTrialBiz), 3);
assert('active trial keeps Starter AI credit cost guard', aiMonthlyLimit(activeTrialBiz), 3);

assert('expired trial featurePlan drops to starter', featurePlan(expiredTrialBiz), 'starter');
assert('expired trial loses Pro features', hasProFeatures(expiredTrialBiz), false);
assert('expired trial staff limit drops to 1', staffLimit(expiredTrialBiz), 1);

assert('lapsed pro featurePlan drops to starter', featurePlan(lapsedProBiz), 'starter');
assert('lapsed pro loses Pro features', hasProFeatures(lapsedProBiz), false);
assert('lapsed pro staff limit drops to 1', staffLimit(lapsedProBiz), 1);

assert('paid pro gets Pro features & 3 staff', hasProFeatures(activeProBiz) && staffLimit(activeProBiz) === 3, true);
assert('paid growth gets Growth features & 10 staff', hasGrowthFeatures(activeGrowthBiz) && !hasBusinessFeatures(activeGrowthBiz) && staffLimit(activeGrowthBiz) === 10, true);
assert('lapsed growth drops to starter & 1 staff', effectivePlan(lapsedGrowthBiz) === 'starter' && !hasGrowthFeatures(lapsedGrowthBiz) && staffLimit(lapsedGrowthBiz) === 1, true);
assert('lifetime gets Business features & unlimited staff', hasBusinessFeatures(lifetimeBiz) && staffLimit(lifetimeBiz) >= 1000000, true);

// 8. Pro ₦13,000, Growth ₦22,000 & Business ₦33,000 Pricing + Founding Merchant ₦10,000 Lock
assert('standard Pro NGN is 13,000', PLAN_MONTHLY_PRICE.pro.NGN, 13_000);
assert('standard Pro USD stays 10', PLAN_MONTHLY_PRICE.pro.USD, 10);
assert('standard Growth NGN is 22,000', PLAN_MONTHLY_PRICE.growth.NGN, 22_000);
assert('standard Growth USD is 20', PLAN_MONTHLY_PRICE.growth.USD, 20);
assert('standard Business NGN is 33,000', PLAN_MONTHLY_PRICE.business.NGN, 33_000);
assert('standard Business USD stays 30', PLAN_MONTHLY_PRICE.business.USD, 30);
assert('Legacy Business NGN rollout fallback is 30,000', LEGACY_BUSINESS_MONTHLY_NGN, 30_000);
assert('Founding Pro NGN lock is 10,000', FOUNDING_PRO_MONTHLY_NGN, 10_000);
assert('UV Electric email is Founding Merchant', isFoundingMerchantEmail('umahivictor2100@gmail.com'), true);
assert('Founding email match is case-insensitive', isFoundingMerchantEmail('Urahi?nope@x.com'), false);
assert('Founding email uppercase matches', isFoundingMerchantEmail('UMAHIVICTOR2100@GMAIL.COM'), true);
assert('Founding business flag unlocks price lock', isFoundingMerchant({ business: { isFoundingMerchant: true } }), true);
assert('Founding Merchant pays locked 10,000 NGN for Pro', proMonthlyPriceNgn({ email: 'umahivictor2100@gmail.com' }), 10_000);
assert('Standard merchant pays 13,000 NGN for Pro', proMonthlyPriceNgn({ email: 'newmerchant@shop.ng' }), 13_000);

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
