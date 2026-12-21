import { adminFirestore, adminAuth } from '@/firebase/admin';
import { FieldValue } from 'firebase-admin/firestore';
import { notifyAdminsOfSubscription } from './notifications';
import { FOUNDING_PRO_MONTHLY_NGN, LEGACY_BUSINESS_MONTHLY_NGN, PLAN_MONTHLY_PRICE, PLAN_YEARLY_PRICE } from '@/lib/plan';

export type SubscriptionVerificationParams = {
  reference: string;
  planId?: string;
  cycleId?: string;
  currency?: 'NGN' | 'USD' | string;
  idToken?: string;
  userId?: string;
  businessId?: string;
  source?: string;
};

export type SubscriptionVerificationResult =
  | { ok: true; plan: string; expiresAt: string; businessId: string; alreadyProcessed?: boolean }
  | { ok: false; error: string; needsAdminIntervention?: boolean; retryable?: boolean };

const PRICES: Record<string, { ngn: number; usd: number }> = {
  pro: { ngn: PLAN_MONTHLY_PRICE.pro.NGN, usd: PLAN_MONTHLY_PRICE.pro.USD },
  growth: { ngn: PLAN_MONTHLY_PRICE.growth.NGN, usd: PLAN_MONTHLY_PRICE.growth.USD },
  business: { ngn: PLAN_MONTHLY_PRICE.business.NGN, usd: PLAN_MONTHLY_PRICE.business.USD },
};

/**
 * Valid monthly rates per plan/currency accepted by Paystack verification.
 *
 * Pro NGN accepts both the current standard rate (₦13,000) and the locked
 * Founding Merchant / legacy Desktop v3.5.10–v3.5.17 rate (₦10,000) so
 * Founding Merchants (e.g. UV Electric) and merchants paying from older
 * installed desktop builds never have real payments rejected.
 *
 * Growth NGN uses the ₦22,000/mo rate ($20/mo USD).
 *
 * Business NGN accepts both the current standard rate (₦33,000) and the
 * legacy Desktop v3.5.10–v3.5.18 rate (₦30,000) during app rollout so
 * merchants paying from older desktop installs never have payments rejected.
 *
 * All 20 discounted NGN cycle totals are mutually disjoint:
 *   Pro ₦13k:    13,000 | 37,050 |  70,200 | 132,600
 *   Pro ₦10k:    10,000 | 28,500 |  54,000 | 102,000
 *   Growth ₦22k: 22,000 | 62,700 | 118,800 | 224,400
 *   Biz ₦33k:    33,000 | 94,050 | 178,200 | 336,600
 *   Biz ₦30k:    30,000 | 85,500 | 162,000 | 306,000
 */
const ACCEPTED_MONTHLY_PRICES: Record<string, { ngn: number[]; usd: number[] }> = {
  pro: { ngn: [PLAN_MONTHLY_PRICE.pro.NGN, FOUNDING_PRO_MONTHLY_NGN], usd: [PLAN_MONTHLY_PRICE.pro.USD] },
  growth: { ngn: [PLAN_MONTHLY_PRICE.growth.NGN], usd: [PLAN_MONTHLY_PRICE.growth.USD] },
  business: { ngn: [PLAN_MONTHLY_PRICE.business.NGN, LEGACY_BUSINESS_MONTHLY_NGN], usd: [PLAN_MONTHLY_PRICE.business.USD] },
};

function expectedCycleAmounts(
  planKey: 'pro' | 'growth' | 'business',
  currencyKey: 'ngn' | 'usd',
  months: number,
  discountPct: number,
): number[] {
  const rates = ACCEPTED_MONTHLY_PRICES[planKey]?.[currencyKey] ?? [];
  const amounts = rates.map((rate) =>
    currencyKey === 'usd'
      ? Math.round(rate * months * (1 - discountPct / 100) * 100) / 100
      : Math.round(rate * months * (1 - discountPct / 100)),
  );
  // Also accept the clean annual USD list prices ($100 / $200 / $300) for 12-month cycles
  if (currencyKey === 'usd' && months === 12) {
    const cleanYearly = PLAN_YEARLY_PRICE[planKey]?.USD;
    if (cleanYearly && !amounts.includes(cleanYearly)) {
      amounts.push(cleanYearly);
    }
  }
  return amounts;
}

const CYCLES: Record<string, { months: number; discount: number }> = {
  '1m': { months: 1, discount: 0 },
  '3m': { months: 3, discount: 5 },
  '6m': { months: 6, discount: 10 },
  '12m': { months: 12, discount: 15 },
};

export async function verifyAndApplySubscription(
  params: SubscriptionVerificationParams
): Promise<SubscriptionVerificationResult> {
  const { reference, source = 'direct' } = params;

  if (!adminFirestore) {
    return { ok: false, error: 'Server database not configured.' };
  }
  if (!reference || typeof reference !== 'string') {
    return { ok: false, error: 'Missing or invalid payment reference.' };
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || secret.includes('xxx')) {
    return { ok: false, error: 'Paystack Secret Key is not configured on the server.' };
  }

  // Idempotency marker, checked before anything expensive (the Paystack
  // verify call below costs a network round-trip). The grant commits a
  // `processed_payments` doc with this reference as its id in the same
  // batch as the plan update, so a replayed webhook or a client callback
  // racing this one converges on this early return instead of granting
  // twice. The purchases check underneath stays as a backstop for
  // references recorded before the marker existed.
  const markerRef = adminFirestore.collection('processed_payments').doc(reference);
  const markerSnap = await markerRef.get();
  if (markerSnap.exists) {
    const m = markerSnap.data() || {};
    return {
      ok: true,
      plan: m.plan || 'pro',
      expiresAt: m.expiresAt || new Date().toISOString(),
      businessId: m.businessId || '',
      alreadyProcessed: true,
    };
  }

  // Check if reference is already recorded in purchases
  const existingPurchase = await adminFirestore
    .collection('purchases')
    .where('reference', '==', reference)
    .limit(1)
    .get();

  if (!existingPurchase.empty) {
    const pData = existingPurchase.docs[0].data();
    return {
      ok: true,
      plan: pData.plan || 'pro',
      expiresAt: pData.expiresAt || new Date().toISOString(),
      businessId: pData.businessId || '',
      alreadyProcessed: true,
    };
  }

  // 1. Verify with Paystack API
  let paystackPayload: any;
  try {
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    });
    paystackPayload = await res.json();
    if (!res.ok || !paystackPayload?.status || paystackPayload?.data?.status !== 'success') {
      const msg = paystackPayload?.data?.gateway_response || paystackPayload?.message || 'Payment could not be verified.';
      return { ok: false, error: msg };
    }
  } catch (err: any) {
    console.error('[subscription-service] Paystack API reach error:', err);
    // Retryable: a webhook receiving this must answer 500 so Paystack
    // redelivers, otherwise a network blip at the wrong moment strands a
    // paying customer with no grant.
    return { ok: false, error: 'Could not communicate with Paystack API.', retryable: true };
  }

  const txData = paystackPayload.data;
  const amountInUnits = (txData.amount || 0) / 100;
  const currency = (txData.currency || params.currency || 'NGN').toUpperCase();
  const customerEmail = txData.customer?.email || '';
  const metadata = txData.metadata || {};
  const customFields: Array<{ variable_name: string; value: any }> = Array.isArray(metadata.custom_fields)
    ? metadata.custom_fields
    : [];

  const metaBizId =
    metadata.business_id ||
    metadata.businessId ||
    customFields.find((f) => f.variable_name === 'business_id' || f.variable_name === 'businessId')?.value;

  const metaPlan =
    metadata.plan ||
    metadata.planId ||
    customFields.find((f) => f.variable_name === 'plan' || f.variable_name === 'planId')?.value;

  // 2. Identify target User ID (if possible)
  let targetUserId = params.userId || '';
  if (!targetUserId && params.idToken && adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(params.idToken, false);
      targetUserId = decoded.uid;
    } catch (e: any) {
      console.warn('[subscription-service] Token decode skipped/failed:', e.message);
    }
  }

  // 3. Resolve Target Business ID
  let targetBusinessId = params.businessId || metaBizId || '';

  // If not yet found, check user doc
  if (!targetBusinessId && targetUserId) {
    try {
      const uSnap = await adminFirestore.collection('users').doc(targetUserId).get();
      if (uSnap.exists) {
        targetBusinessId = uSnap.data()?.businessId || '';
      }
    } catch (e: any) {
      console.warn('[subscription-service] User doc lookup error:', e.message);
    }
  }

  // If not yet found, check prefix in reference: z-{prefix}-{timestamp}
  if (!targetBusinessId && reference.startsWith('z-')) {
    const parts = reference.split('-');
    if (parts.length >= 2) {
      const prefix = parts[1];
      try {
        const snap = await adminFirestore.collection('businessInstances').get();
        const match = snap.docs.find((d: any) => d.id.substring(0, 6) === prefix || d.id.startsWith(prefix));
        if (match) {
          targetBusinessId = match.id;
        }
      } catch (e: any) {
        console.warn('[subscription-service] Business prefix match failed:', e.message);
      }
    }
  }

  // If not yet found, look up by customer email
  if (!targetBusinessId && customerEmail) {
    try {
      const emailSnap = await adminFirestore.collection('users').where('email', '==', customerEmail).limit(1).get();
      if (!emailSnap.empty) {
        targetBusinessId = emailSnap.docs[0].data()?.businessId || '';
        if (!targetUserId) targetUserId = emailSnap.docs[0].id;
      }
    } catch (e: any) {
      console.warn('[subscription-service] Email user lookup error:', e.message);
    }
  }

  // If STILL not found, log to unmatched_payments so funds are never lost
  if (!targetBusinessId) {
    console.error(`[subscription-service] UNMATCHED PAYMENT for ref: ${reference}, amount: ${amountInUnits} ${currency}`);
    try {
      await adminFirestore.collection('unmatched_payments').doc(reference).set({
        reference,
        amount: amountInUnits,
        currency,
        customerEmail,
        metadata,
        txData: {
          id: txData.id,
          paidAt: txData.paid_at,
          channel: txData.channel,
        },
        receivedAt: FieldValue.serverTimestamp(),
        status: 'pending_manual_match',
      });
    } catch (e) {
      console.error('[subscription-service] Failed to record unmatched payment:', e);
    }
    return {
      ok: false,
      error: `Payment of ${currency} ${amountInUnits} was confirmed, but we could not automatically link it to your store. Please contact support with reference: ${reference}`,
      needsAdminIntervention: true,
    };
  }

  // 4. Resolve Target Plan
  const currencyKey = currency === 'USD' ? 'usd' : 'ngn';
  let targetPlan = (params.planId || metaPlan || '').toLowerCase();
  if (targetPlan !== 'pro' && targetPlan !== 'growth' && targetPlan !== 'business') {
    // Match exact cycle totals across Pro (13k & 10k), Growth (22k), and Business (33k & 30k)
    // so multi-month payments are never misclassified when webhook metadata omits `planId`.
    const cycleValues = Object.values(CYCLES) as Array<(typeof CYCLES)[keyof typeof CYCLES]>;
    const matchesPlanAmount = (planKey: 'pro' | 'growth' | 'business') =>
      cycleValues.some((cycle) =>
        expectedCycleAmounts(planKey, currencyKey, cycle.months, cycle.discount).some(
          (expected) => expected > 0 && Math.abs(amountInUnits - expected) <= 1,
        ),
      );

    if (matchesPlanAmount('pro')) {
      targetPlan = 'pro';
    } else if (matchesPlanAmount('growth')) {
      targetPlan = 'growth';
    } else if (matchesPlanAmount('business')) {
      targetPlan = 'business';
    } else if (amountInUnits >= 28000) {
      targetPlan = 'business';
    } else if (amountInUnits >= 18000) {
      targetPlan = 'growth';
    } else {
      targetPlan = 'pro';
    }
  }

  // 5. Resolve Duration / Cycle
  const typedPlan = (targetPlan === 'business' || targetPlan === 'growth' ? targetPlan : 'pro') as 'pro' | 'growth' | 'business';
  const monthlyPrice = PRICES[typedPlan]?.[currencyKey] ?? 0;
  let months = 1;
  let matchedCycle: (typeof CYCLES)[keyof typeof CYCLES] | null = null;

  if (params.cycleId && CYCLES[params.cycleId]) {
    months = CYCLES[params.cycleId].months;
    matchedCycle = CYCLES[params.cycleId];
  } else {
    // Deduce the cycle from the amount actually paid, matched against the
    // exact discounted price of each cycle across all accepted rates for the plan.
    const candidates = (Object.values(CYCLES) as Array<(typeof CYCLES)[keyof typeof CYCLES]>)
      .flatMap((cycle) =>
        expectedCycleAmounts(typedPlan, currencyKey, cycle.months, cycle.discount).map((price) => ({
          cycle,
          price,
        })),
      )
      .filter((c) => c.price > 0 && Math.abs(amountInUnits - c.price) <= 1)
      .sort((a, b) => b.cycle.months - a.cycle.months);

    if (candidates.length > 0) {
      months = candidates[0].cycle.months;
      matchedCycle = candidates[0].cycle;
    }
  }

  // 5b. Server-side price check. The client chooses the amount it sends to
  // Paystack, so a modded build could pay ₦100 and claim a year by passing
  // cycleId '12m' — the old code never compared the paid amount to the
  // plan's price. The paid amount is the one fact only Paystack holds, so
  // the grant is refused unless it matches one of the accepted plan rates
  // for the resolved cycle (±1 unit for floating-point rounding).
  if (monthlyPrice > 0) {
    const discountPct = matchedCycle?.discount ?? 0;
    const expectedAmounts = expectedCycleAmounts(typedPlan, currencyKey, months, discountPct);
    const amountMatches = expectedAmounts.some(
      (expected) => expected > 0 && Math.abs(amountInUnits - expected) <= 1,
    );
    const primaryExpected = expectedAmounts[0] ?? Math.round(monthlyPrice * months * (1 - discountPct / 100));

    if (!amountMatches) {
      console.error(
        `[subscription-service] Amount mismatch for ref ${reference}: paid ${currency} ${amountInUnits}, expected ${expectedAmounts.join(' or ')} for ${targetPlan}/${months}mo`
      );
      try {
        await adminFirestore.collection('unmatched_payments').doc(reference).set({
          reference,
          amount: amountInUnits,
          currency,
          customerEmail,
          metadata,
          businessId: targetBusinessId,
          reason: `amount_mismatch: paid ${amountInUnits}, expected ${primaryExpected} (${targetPlan}, ${months}mo)`,
          txData: {
            id: txData.id,
            paidAt: txData.paid_at,
            channel: txData.channel,
          },
          receivedAt: FieldValue.serverTimestamp(),
          status: 'pending_manual_match',
        });
      } catch (e) {
        console.error('[subscription-service] Failed to record mismatched payment:', e);
      }
      return {
        ok: false,
        error: `Payment of ${currency} ${amountInUnits} does not match the ${targetPlan} plan price. Please contact support with reference: ${reference}`,
        needsAdminIntervention: true,
      };
    }
  }

  // 6. Fetch Business Doc
  const businessRef = adminFirestore.collection('businessInstances').doc(targetBusinessId);
  const businessSnap = await businessRef.get();
  if (!businessSnap.exists) {
    return { ok: false, error: 'Target business instance not found.' };
  }
  const businessData = businessSnap.data() || {};

  // 7. Calculate New Expiry (extend active or start now)
  const currentExpiry = businessData.trialExpiresAt?.toDate ? businessData.trialExpiresAt.toDate() : null;
  const now = new Date();
  const startDate = currentExpiry && currentExpiry > now ? currentExpiry : now;
  const newExpiry = new Date(startDate);
  newExpiry.setMonth(newExpiry.getMonth() + months);

  // 8. Commit writes atomically in a Firestore Batch
  const batch = adminFirestore.batch();

  batch.update(businessRef, {
    plan: targetPlan,
    trialExpiresAt: newExpiry,
    accessLevel: null,
    updatedAt: FieldValue.serverTimestamp(),
  });

  const purchaseDocRef = adminFirestore.collection('purchases').doc();
  batch.set(purchaseDocRef, {
    userId: targetUserId || null,
    userEmail: customerEmail || businessData.email || '',
    businessId: targetBusinessId,
    businessName: businessData.name || 'Zeneva Store',
    plan: targetPlan,
    amount: amountInUnits,
    currency,
    reference,
    months,
    timestamp: FieldValue.serverTimestamp(),
    verifiedServerSide: true,
    source,
  });

  batch.set(businessRef.collection('subscription_history').doc(), {
    action: `Subscribed to ${targetPlan} plan for ${months} month(s)`,
    amount: amountInUnits,
    currency,
    reference,
    source,
    timestamp: FieldValue.serverTimestamp(),
  });

  // Idempotency marker, committed atomically with the grant. create() fails
  // if the document already exists, and it sits in the same batch as the
  // plan update, so two deliveries racing on the same reference cannot both
  // grant: one batch wins, the other's commit throws and converges on the
  // marker early-return above. Same pattern as the Dodo webhook handler.
  batch.create(markerRef, {
    reference,
    type: 'paystack',
    businessId: targetBusinessId,
    plan: targetPlan,
    months,
    expiresAt: newExpiry.toISOString(),
    processedAt: FieldValue.serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (commitErr: any) {
    // A lost race is a success, not a failure — the other delivery granted.
    const winner = await markerRef.get();
    if (winner.exists) {
      return {
        ok: true,
        plan: targetPlan,
        expiresAt: newExpiry.toISOString(),
        businessId: targetBusinessId,
        alreadyProcessed: true,
      };
    }
    throw commitErr;
  }

  console.log(
    `[subscription-service] Successfully upgraded ${businessData.name} (${targetBusinessId}) to ${targetPlan} for ${months} mo until ${newExpiry.toISOString()}`
  );

  // Send admin notification
  notifyAdminsOfSubscription({
    businessName: businessData.name || 'A Zeneva Store',
    planId: targetPlan,
    amount: amountInUnits,
    currency,
  }).catch((err) => {
    console.error('[subscription-service] Admin push notification failed:', err);
  });

  return {
    ok: true,
    plan: targetPlan,
    expiresAt: newExpiry.toISOString(),
    businessId: targetBusinessId,
  };
}
