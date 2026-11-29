import assert from 'node:assert/strict';
import {
  currencySymbolFor,
  inferLocaleFromCountry,
  classifyActivationIntent,
  type ActivationMerchant,
} from '../src/lib/server/gtm-lifecycle';
import {
  evaluateRescueEligibility,
  buildFallbackRescuePack,
  generatePersonalizedRescuePack,
  renderFounderRescueEmailHtml,
} from '../src/lib/server/merchant-rescue-engine';
import { normalizeWhatsAppPhone } from '../src/lib/server/adb-whatsapp';

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  FAIL  ${name}: ${err?.message || err}`);
  }
}

const nowMs = Date.parse('2026-11-28T18:00:00.000Z');

// Real merchant profile modeled directly on Leila pharma et cosmetiques
const leilaBase: ActivationMerchant = {
  businessId: 'biz_leila_test',
  businessName: 'Leila pharma et cosmetiques',
  businessCategory: 'Pharmacy & Health',
  ownerName: 'Bendjina Derilus',
  ownerEmail: 'derilusbendjina611@gmail.com',
  ownerPhone: '+50938869656',
  country: 'Haiti',
  state: 'St michel',
  currency: 'HTG',
  currencySymbol: currencySymbolFor('HTG'),
  language: 'fr',
  languageLabel: 'Français',
  plan: 'starter',
  userStatus: 'active',
  createdAt: new Date(nowMs - 28 * 3600 * 1000).toISOString(),
  hoursSinceSignup: 28,
  totalUsageSeconds: 55 * 60 + 33, // 55m 33s
  lastSeenAt: new Date(nowMs - 17 * 3600 * 1000).toISOString(),
  hoursSinceLastSeen: 17,
  lastPage: '/inventory',
  topPages: [
    { page: '/inventory', views: 14 },
    { page: '/sales/pos/select-products', views: 6 },
  ],
  platform: 'Microsoft App',
  appVersion: '3.5.10',
  isOutdatedVersion: true,
  marketingOptOut: false,
  productsCount: 0,
  salesCount: 0,
  stage: 'signed_up',
  stalled: true,
  stallReason: null,
  intentTier: 'high_intent_dropoff',
  intentScore: 99,
  attributionSource: null,
  lastNudgedAt: null,
  rescueTouchCount: 0,
  lastRescuedAt: null,
  lastRescueLanguage: null,
  lastRescueSubject: null,
  whatsappRescueQueue: null,
};

async function main() {
  console.log('\n=== Zeneva Hyper-Personalized Merchant Rescue Verification ===\n');

  await check('1. Global currency symbols never default non-NGN currencies to Naira', () => {
    assert.equal(currencySymbolFor('HTG'), 'G');
    assert.equal(currencySymbolFor('XOF'), 'CFA');
    assert.equal(currencySymbolFor('USD'), '$');
    assert.equal(currencySymbolFor('NGN'), '₦');
    assert.equal(currencySymbolFor('BWP'), 'BWP ');
    assert.ok(!currencySymbolFor('HTG').includes('₦'));
  });

  await check('2. Country-to-locale fallback resolves Francophone, Spanish, Portuguese & Arabic stores', () => {
    assert.equal(inferLocaleFromCountry('Haiti'), 'fr');
    assert.equal(inferLocaleFromCountry("Côte d'Ivoire"), 'fr');
    assert.equal(inferLocaleFromCountry('Colombia'), 'es');
    assert.equal(inferLocaleFromCountry('Brazil'), 'pt');
    assert.equal(inferLocaleFromCountry('United Arab Emirates'), 'ar');
  });

  await check('3. Leila (55m 33s, 17h inactive, 0 sales) classifies as high_intent_dropoff score 99', () => {
    const res = classifyActivationIntent({
      totalUsageSeconds: leilaBase.totalUsageSeconds,
      productsCount: leilaBase.productsCount,
      salesCount: leilaBase.salesCount,
      hoursSinceSignup: leilaBase.hoursSinceSignup,
      hoursSinceLastSeen: leilaBase.hoursSinceLastSeen,
      stage: leilaBase.stage,
    });
    assert.equal(res.intentTier, 'high_intent_dropoff');
    assert.equal(res.stalled, true);
    assert.ok(res.intentScore >= 95, `Expected score >= 95, got ${res.intentScore}`);
    assert.ok(res.stallReason?.includes('55m'));
  });

  await check('4. Haiti phone (+50938869656) passes international WhatsApp ADB normalizer', () => {
    const norm = normalizeWhatsAppPhone('+50938869656', 'Haiti');
    assert.equal(norm.valid, true);
    assert.equal(norm.digits, '50938869656');
  });

  await check('5. Leila Touch 1 rescue pack is native French, cites 55 min, HTG, v3.5.10, custom workflow, and ZERO Nigeria/Naira leakage', async () => {
    const pack = await generatePersonalizedRescuePack(leilaBase, { touchNumber: 1, skipLlm: true });
    assert.equal(pack.language, 'fr');
    assert.equal(pack.touchNumber, 1);
    assert.ok(pack.subject.includes('Leila pharma et cosmetiques'));
    assert.ok(pack.emailText.includes('55'));
    assert.ok(pack.emailText.includes('HTG'));
    assert.ok(pack.emailText.includes('v3.5.10'));
    assert.ok(/sur mesure/i.test(pack.emailText));
    assert.ok(pack.whatsappMessage.includes('Leila pharma et cosmetiques'));
    assert.ok(/bonjour/i.test(pack.whatsappMessage));

    const combined = `${pack.subject}\n${pack.emailText}\n${pack.whatsappMessage}`;
    assert.ok(!/\bnigeria\b|\bnigerian\b|\bnaira\b|₦/i.test(combined), 'Must never mention Nigeria/Naira to a Haiti store');
  });

  await check('6. Leila Touch 2 rescue pack is concise French custom-software follow-up', () => {
    const pack = buildFallbackRescuePack(leilaBase, 2);
    assert.equal(pack.language, 'fr');
    assert.equal(pack.touchNumber, 2);
    assert.ok(/sur mesure/i.test(pack.emailText));
    assert.ok(pack.emailText.length < 550);
  });

  await check('7. Eligibility gate approves Leila for Touch 1 at 17h inactive', () => {
    const check1 = evaluateRescueEligibility(leilaBase, nowMs);
    assert.equal(check1.eligible, true);
    assert.equal(check1.touchNumber, 1);
  });

  await check('8. Hard anti-spam & opt-out invariants block ineligible merchants', () => {
    // Opted out
    assert.equal(evaluateRescueEligibility({ ...leilaBase, marketingOptOut: true }, nowMs).eligible, false);
    // Suspended
    assert.equal(evaluateRescueEligibility({ ...leilaBase, userStatus: 'suspended' }, nowMs).eligible, false);
    // Already activated
    assert.equal(evaluateRescueEligibility({ ...leilaBase, stage: 'activated', salesCount: 6 }, nowMs).eligible, false);
    // Reached 2-touch cap
    assert.equal(evaluateRescueEligibility({ ...leilaBase, rescueTouchCount: 2 }, nowMs).eligible, false);
    // Touch 2 cooldown (< 72h since Touch 1)
    assert.equal(
      evaluateRescueEligibility(
        {
          ...leilaBase,
          rescueTouchCount: 1,
          lastRescuedAt: new Date(nowMs - 24 * 3600 * 1000).toISOString(),
          lastSeenAt: new Date(nowMs - 40 * 3600 * 1000).toISOString(),
        },
        nowMs,
      ).eligible,
      false,
    );
    // User came back after Touch 1 -> stop sequence immediately!
    assert.equal(
      evaluateRescueEligibility(
        {
          ...leilaBase,
          rescueTouchCount: 1,
          lastRescuedAt: new Date(nowMs - 96 * 3600 * 1000).toISOString(),
          lastSeenAt: new Date(nowMs - 10 * 3600 * 1000).toISOString(),
        },
        nowMs,
      ).eligible,
      false,
    );
    // Touch 2 eligible when >= 72h since Touch 1 AND still no login AND 0 sales
    const t2 = evaluateRescueEligibility(
      {
        ...leilaBase,
        rescueTouchCount: 1,
        lastRescuedAt: new Date(nowMs - 80 * 3600 * 1000).toISOString(),
        lastSeenAt: new Date(nowMs - 100 * 3600 * 1000).toISOString(),
      },
      nowMs,
    );
    assert.equal(t2.eligible, true);
    assert.equal(t2.touchNumber, 2);
  });

  await check('9. Native multilingual fallback works cleanly across en, fr, es, pt, ar', () => {
    const cases: Array<{ lang: ActivationMerchant['language']; country: string; currency: string; expectedWord: RegExp }> = [
      { lang: 'en', country: 'United Kingdom', currency: 'GBP', expectedWord: /custom workflow/i },
      { lang: 'fr', country: 'Senegal', currency: 'XOF', expectedWord: /sur mesure/i },
      { lang: 'es', country: 'Mexico', currency: 'MXN', expectedWord: /a medida/i },
      { lang: 'pt', country: 'Brazil', currency: 'BRL', expectedWord: /sob medida/i },
      { lang: 'ar', country: 'UAE', currency: 'AED', expectedWord: /مخصصة/ },
    ];
    for (const c of cases) {
      const pack = buildFallbackRescuePack(
        { ...leilaBase, language: c.lang, country: c.country, currency: c.currency },
        1,
      );
      assert.equal(pack.language, c.lang);
      assert.ok(c.expectedWord.test(pack.emailText), `Missing expected localized phrase for ${c.lang}`);
      assert.ok(!/\bnigeria\b|\bnigerian\b|\bnaira\b|₦/i.test(pack.emailText), `Nigeria leak in ${c.lang}`);
    }
  });

  await check('10. HTML renderer escapes injection, honors RTL for Arabic, and links /api/unsubscribe?tid=...', () => {
    const htmlAr = renderFounderRescueEmailHtml('مرحباً <script>alert(1)</script>\n\nسطر ثاني', 'ar', 'tid-123');
    assert.ok(htmlAr.includes('dir="rtl"'));
    assert.ok(!htmlAr.includes('<script>'));
    assert.ok(htmlAr.includes('&lt;script&gt;'));
    assert.ok(htmlAr.includes('https://zeneva.space/api/unsubscribe?tid=tid-123'));
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

