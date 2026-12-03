import { adminFirestore } from '@/firebase/admin';
import { sendEmail } from '@/lib/mailer';
import {
  isBlockedDirectoryOrNewsDomain,
  logZenGtmActivity,
  trackCampaignApiUsage,
} from './zengtm-campaigns';
import { sendFounderHotAlert } from './gtm-lifecycle';
import { fastJsonCompletion } from './fast-llm';

const EXA_API_KEY = process.env.EXA_API_KEY || 'c95b1891-2ba5-4778-a44a-58f372148f1b';
const KEENABLE_API_KEY =
  process.env.KEENABLE_API_KEY ||
  'keen_kqhdlpkqgu_781465465df47950e21bcecc9b6890da7c2ce92c5f83bd06e1fb7c364202a6dd';

const IGNORED_EMAIL_RE =
  /(?:wix|wordpress|sentry|example|schema|github|cloudflare|google|privacy|terms|domain|noreply|no-reply|donotreply|webmaster|mailer-daemon|postmaster|\.(?:png|jpg|jpeg|gif|svg|webp|css|js)$)/i;

// ═════════════════════════════════════════════════════════════════════════════
// 1. FAILED PAYMENT RECOVERY AUTOMATION (#12)
// ═════════════════════════════════════════════════════════════════════════════

export interface FailedPaymentRecord {
  id: string;
  gateway: 'paystack' | 'dodo';
  reference: string;
  businessId: string | null;
  businessName: string;
  customerEmail: string;
  customerName: string;
  customerPhone: string | null;
  planId: string;
  amount: number;
  currency: string;
  failureReason: string;
  status: 'pending' | 'recovered';
  recoveryEmailSentAt: string | null;
  recoveredAt: string | null;
  createdAt: string;
}

export async function recordFailedPaymentAndRecover(input: {
  gateway: 'paystack' | 'dodo';
  reference: string;
  businessId?: string | null;
  customerEmail?: string | null;
  planId?: string | null;
  amount?: number;
  currency?: string;
  failureReason?: string;
}): Promise<{ ok: boolean; recordId?: string; emailed: boolean }> {
  const email = String(input.customerEmail || '').trim().toLowerCase();
  const businessId = input.businessId ? String(input.businessId).trim() : null;
  const reference = String(input.reference || `${input.gateway}_${Date.now()}`).trim();
  const planId = String(input.planId || 'pro').trim().toUpperCase();
  const amount = Number(input.amount || 0);
  const currency = String(input.currency || (input.gateway === 'dodo' ? 'USD' : 'NGN')).toUpperCase();
  const failureReason = String(input.failureReason || 'Card declined or bank authorization timeout').slice(0, 220);

  let businessName = 'Your Store';
  let customerName = 'Merchant';
  let resolvedEmail = email;
  let customerPhone: string | null = null;

  if (adminFirestore) {
    if (businessId) {
      try {
        const bSnap = await adminFirestore.collection('businessInstances').doc(businessId).get();
        if (bSnap.exists) {
          const b = bSnap.data() || {};
          businessName = b.name || businessName;
          customerPhone = b.settings?.phone || null;
          if (!resolvedEmail && b.settings?.email) resolvedEmail = String(b.settings.email).toLowerCase();
          if (b.ownerId) {
            const uSnap = await adminFirestore.collection('users').doc(b.ownerId).get().catch(() => null);
            if (uSnap?.exists) {
              const u = uSnap.data() || {};
              customerName = u.name || customerName;
              if (!resolvedEmail && u.email) resolvedEmail = String(u.email).toLowerCase();
              if (!customerPhone && u.phone) customerPhone = u.phone;
            }
          }
        }
      } catch (_) {}
    } else if (resolvedEmail) {
      try {
        const uQuery = await adminFirestore
          .collection('users')
          .where('email', '==', resolvedEmail)
          .limit(1)
          .get();
        if (!uQuery.empty) {
          const u = uQuery.docs[0].data() || {};
          customerName = u.name || customerName;
          customerPhone = u.phone || null;
          if (u.businessId) {
            const bSnap = await adminFirestore.collection('businessInstances').doc(u.businessId).get().catch(() => null);
            if (bSnap?.exists) businessName = bSnap.data()?.name || businessName;
          }
        }
      } catch (_) {}
    }
  }

  const docId = `${input.gateway}_${reference.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}`;
  const nowIso = new Date().toISOString();

  // Deduplicate if already logged
  if (adminFirestore) {
    try {
      const existing = await adminFirestore.collection('admin_payment_recovery').doc(docId).get();
      if (existing.exists && existing.data()?.recoveryEmailSentAt) {
        return { ok: true, recordId: docId, emailed: false };
      }
    } catch (_) {}
  }

  const symbol = currency === 'USD' ? '$' : currency === 'GBP' ? '£' : '₦';
  const amountFormatted = amount > 0 ? `${symbol}${amount.toLocaleString()}` : planId;
  const firstName = customerName.split(' ')[0] || `${businessName} Team`;
  const retryUrl = `https://zeneva.space/settings?tab=billing&recover=${encodeURIComponent(docId)}`;

  let emailed = false;
  if (resolvedEmail && resolvedEmail.includes('@')) {
    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; color: #0f172a; line-height: 1.6; font-size: 14px;">
        <p>Hi ${firstName},</p>
        <p>We noticed your <strong>${planId}</strong> upgrade payment (${amountFormatted}) for <strong>${businessName}</strong> didn&apos;t go through (${failureReason}).</p>
        <p>This usually happens because of a quick bank OTP timeout or temporary card limit. Nothing was charged, and your workspace &amp; inventory are completely safe.</p>
        <p style="margin: 18px 0;">
          <a href="${retryUrl}" style="display: inline-block; background: #059669; color: #ffffff; text-decoration: none; font-weight: 700; padding: 10px 18px; border-radius: 8px; font-size: 13px;">
            Complete ${planId} Activation &rarr;
          </a>
        </p>
        <p>Prefer paying by quick bank transfer instead? Just reply to this email (or message me on WhatsApp at +234 806 492 0042) and I&apos;ll activate <strong>${businessName}</strong> immediately.</p>
        <p>Best,<br/>Bello Imam<br/>Founder, Zeneva Retail OS</p>
      </div>
    `;

    const sendRes = await sendEmail({
      to: resolvedEmail,
      subject: `Quick hand completing ${businessName}'s Zeneva ${planId} upgrade`,
      html,
      fromName: 'Bello from Zeneva',
    }).catch(() => ({ success: false }));
    emailed = Boolean(sendRes.success);
  }

  const record: FailedPaymentRecord = {
    id: docId,
    gateway: input.gateway,
    reference,
    businessId,
    businessName,
    customerEmail: resolvedEmail,
    customerName,
    customerPhone,
    planId,
    amount,
    currency,
    failureReason,
    status: 'pending',
    recoveryEmailSentAt: emailed ? nowIso : null,
    recoveredAt: null,
    createdAt: nowIso,
  };

  if (adminFirestore) {
    await adminFirestore.collection('admin_payment_recovery').doc(docId).set(record, { merge: true }).catch(() => {});
  }

  await logZenGtmActivity({
    type: 'reply',
    campaignId: 'convert',
    summary: `💳 Failed Payment (${amountFormatted}): ${businessName}`,
    detail: `${input.gateway.toUpperCase()} • ${failureReason}`,
  });

  await sendFounderHotAlert({
    alertKey: `failed_pay_${docId}`,
    title: `Failed ${input.gateway.toUpperCase()} Payment (${amountFormatted})`,
    company: businessName,
    contactEmail: resolvedEmail || undefined,
    detail: `Tried to pay ${amountFormatted} for ${planId} — Reason: ${failureReason}. Auto-recovery email ${emailed ? 'sent' : 'pending'}.`,
    suggestedReply: `Hi ${firstName}, saw your ${planId} checkout for ${businessName} hit a bank hiccup — want me to send our direct transfer details so we activate your account in 2 minutes?`,
  });

  return { ok: true, recordId: docId, emailed };
}

export async function markPaymentRecovered(input: {
  reference?: string | null;
  businessId?: string | null;
  customerEmail?: string | null;
}): Promise<void> {
  if (!adminFirestore) return;
  const nowIso = new Date().toISOString();
  try {
    const snap = await adminFirestore
      .collection('admin_payment_recovery')
      .where('status', '==', 'pending')
      .get();
    if (snap.empty) return;

    const targetEmail = String(input.customerEmail || '').trim().toLowerCase();
    for (const doc of snap.docs) {
      const d = doc.data();
      const matches =
        (input.businessId && d.businessId === input.businessId) ||
        (targetEmail && String(d.customerEmail || '').toLowerCase() === targetEmail) ||
        (input.reference && d.reference === input.reference);
      if (matches) {
        await doc.ref.set({ status: 'recovered', recoveredAt: nowIso }, { merge: true }).catch(() => {});
        await logZenGtmActivity({
          type: 'reply',
          campaignId: 'convert',
          summary: `💰 Payment Recovered: ${d.businessName || targetEmail}`,
          detail: `${d.currency || 'NGN'} ${Number(d.amount || 0).toLocaleString()}`,
        });
      }
    }
  } catch (_) {}
}

// ═════════════════════════════════════════════════════════════════════════════
// SHARED SEARCH & CRAWL HELPERS (KEENABLE + EXA)
// ═════════════════════════════════════════════════════════════════════════════

async function searchKeenable(query: string, maxResults = 8): Promise<Array<{ url: string; title: string; snippet: string }>> {
  try {
    const res = await fetch('https://api.keenable.ai/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${KEENABLE_API_KEY}`,
        'X-Keenable-Title': 'Zeneva-GTM-Intel',
      },
      body: JSON.stringify({ query, max_results: maxResults }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    return list
      .filter((r: any) => r?.url)
      .map((r: any) => ({
        url: String(r.url),
        title: String(r.title || ''),
        snippet: String(r.snippet || r.content || r.description || ''),
      }));
  } catch {
    return [];
  }
}

async function searchExa(query: string, numResults = 6): Promise<Array<{ url: string; title: string; snippet: string }>> {
  try {
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': EXA_API_KEY },
      body: JSON.stringify({ query, type: 'neural', numResults }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    return list
      .filter((r: any) => r?.url)
      .map((r: any) => ({
        url: String(r.url),
        title: String(r.title || ''),
        snippet: String(r.text || r.snippet || ''),
      }));
  } catch {
    return [];
  }
}

async function searchExaFindSimilar(
  url: string,
  numResults = 8,
): Promise<Array<{ url: string; title: string; snippet: string }>> {
  if (!url || !/^https?:\/\//i.test(url)) return [];
  try {
    const res = await fetch('https://api.exa.ai/findSimilar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': EXA_API_KEY },
      body: JSON.stringify({
        url,
        numResults,
        excludeSourceDomain: true,
        contents: { text: { maxCharacters: 450 } },
      }),
      signal: AbortSignal.timeout(7500),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    return list
      .filter((r: any) => r?.url)
      .map((r: any) => ({
        url: String(r.url),
        title: String(r.title || ''),
        snippet: String(r.text || r.snippet || ''),
      }));
  } catch {
    return [];
  }
}

async function quickFetchPageText(
  domainOrUrl: string,
): Promise<{ text: string; email: string | null; phone: string | null; whatsapp: string | null; instagram: string | null; externalLinks: string[] }> {
  const isFullUrl = /^https?:\/\//i.test(domainOrUrl);
  const cleanDom = domainOrUrl.replace(/^https?:\/\//i, '').split('/')[0].replace(/^www\./i, '').trim().toLowerCase();
  if (!cleanDom) return { text: '', email: null, phone: null, whatsapp: null, instagram: null, externalLinks: [] };

  let combinedText = '';
  let foundEmail: string | null = null;
  let foundPhone: string | null = null;
  let foundWhatsapp: string | null = null;
  let foundInstagram: string | null = null;
  const externalLinks = new Set<string>();

  const targets = isFullUrl ? [domainOrUrl] : [`https://${cleanDom}`, `https://${cleanDom}/contact`, `https://${cleanDom}/about`];

  const settled = await Promise.allSettled(
    targets.map(async (u) => {
      const res = await fetch(u, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ZenevaBot/1.0; +https://zeneva.space)' },
        redirect: 'follow',
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return '';
      return res.text();
    }),
  );

  for (const s of settled) {
    if (s.status !== 'fulfilled' || !s.value) continue;
    // Cap raw HTML size to 120KB so massive hydrated pages can never stall the JS event loop
    const html = s.value.slice(0, 120_000);

    if (!foundEmail) {
      const mailtos = [...html.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi)]
        .map((m) => m[1].toLowerCase())
        .filter((e) => !IGNORED_EMAIL_RE.test(e));
      const raw = (html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
        .map((e) => e.toLowerCase())
        .filter((e) => !IGNORED_EMAIL_RE.test(e));
      const cands = [...new Set([...mailtos, ...raw])];
      foundEmail = cands.find((e) => e.endsWith(`@${cleanDom}`)) || cands[0] || null;
    }

    if (!foundWhatsapp) {
      const wa = html.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\d{10,15})/i);
      if (wa) foundWhatsapp = wa[1];
    }

    if (!foundPhone) {
      const intl = html.match(/(?:\+|00)(?:234|971|44|1|233|254|27|966|65|61|91)[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}/);
      const ng = html.match(/(?:\+234|0)[789][01]\d{8}/);
      if (intl) foundPhone = intl[0].trim();
      else if (ng) foundPhone = ng[0];
    }

    if (!foundInstagram) {
      const ig = html.match(/instagram\.com\/([a-zA-Z0-9._]{2,30})(?:\/|"|'|\?|\s|$)/i);
      if (
        ig &&
        !/^(?:p|reel|reels|explore|stories|accounts|share|sharer|tv|direct|rsrc\.php|static|about|legal)$/i.test(ig[1]) &&
        !/\.(?:php|js|css|png|jpg|svg|webp)$/i.test(ig[1])
      ) {
        foundInstagram = `@${ig[1]}`;
      }
    }

    for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"/gi)) {
      const href = m[1];
      try {
        const d = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
        if (
          d &&
          d !== cleanDom &&
          !d.endsWith(`.${cleanDom}`) &&
          !/(?:google|apple|facebook|twitter|x\.com|instagram|linkedin|youtube|tiktok|w3\.org|cdn|fonts|cloudflare|intercom|whatsapp|wa\.me|play\.google|apps\.apple|vimeo|pinterest|medium\.com|substack|forms\.gle|bit\.ly)/i.test(
            d,
          )
        ) {
          externalLinks.add(href);
        }
      } catch (_) {}
    }

    const stripped = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    combinedText += ` ${stripped.slice(0, 1600)}`;
  }

  if (!foundWhatsapp && foundPhone) {
    const digits = foundPhone.replace(/[^0-9]/g, '');
    if (digits.startsWith('0') && digits.length === 11) foundWhatsapp = `234${digits.slice(1)}`;
    else if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) foundWhatsapp = digits;
  }

  return {
    text: combinedText.slice(0, 3600),
    email: foundEmail,
    phone: foundPhone,
    whatsapp: foundWhatsapp,
    instagram: foundInstagram,
    externalLinks: Array.from(externalLinks).slice(0, 10),
  };
}

async function scrapeWithFirecrawlIfNeeded(url: string): Promise<string> {
  const key = (process.env.FIRECRAWL_API_KEY || '').trim();
  if (!key) return '';
  try {
    const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return '';
    const json = await res.json();
    return String(json?.data?.markdown || '').slice(0, 4000);
  } catch {
    return '';
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. COMPETITOR CUSTOMER, NEGATIVE-REVIEW & PRICING MONITOR (#1, #2, #13)
// ═════════════════════════════════════════════════════════════════════════════

export interface CompetitorDef {
  id: string;
  name: string;
  domain: string;
  positioning: string;
}

export const DEFAULT_COMPETITOR_TARGETS: CompetitorDef[] = [
  { id: 'loyverse', name: 'Loyverse', domain: 'loyverse.com', positioning: 'Free base POS with costly paid USD add-ons (inventory, staff)' },
  { id: 'bumpa', name: 'Bumpa', domain: 'getbumpa.com', positioning: 'Mobile-first Nigerian SME commerce app — limited multi-lane POS & forensic shift control' },
  { id: 'quickbooks', name: 'QuickBooks POS', domain: 'quickbooks.intuit.com', positioning: 'Expensive USD accounting suite — discontinued desktop POS & poor local support' },
  { id: 'odoo', name: 'Odoo POS', domain: 'odoo.com', positioning: 'Heavy ERP requiring paid consultants, steep onboarding & complex cashier UI' },
  { id: 'erply', name: 'Erply', domain: 'erply.com', positioning: 'Legacy USD retail POS with pricey per-register licenses' },
  { id: 'tally', name: 'TallyPrime', domain: 'tallysolutions.com', positioning: 'Old accounting-first desktop tool — zero cloud mobile visibility or WhatsApp receipts' },
  { id: 'storeharmony', name: 'StoreHarmony', domain: 'storeharmony.com', positioning: 'Local retail POS with slower UI and manual catalog onboarding' },
];

export interface CompetitorComplaintBucket {
  category: string;
  count: number;
  sampleQuotes: Array<{ snippet: string; sourceUrl: string }>;
}

export interface CompetitorCustomerLead {
  company: string;
  domain: string;
  url: string;
  snippet: string;
  competitorName: string;
  detectedIssue: string;
  switchability: 'High' | 'Medium';
  email: string | null;
  phone: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  proofUrl?: string | null;
  proofLabel?: string | null;
}

export interface CompetitorIntelRecord {
  id: string;
  name: string;
  domain: string;
  positioning: string;
  lastScannedAt: string | null;
  pricingSnapshot: string | null;
  pricingUrl: string | null;
  battlecard?: {
    pricingTrap: string;
    topRealPain: string;
    zenevaEdge: string;
    displacementOpener: string;
  };
  complaintBuckets: CompetitorComplaintBucket[];
  totalComplaintsFound: number;
  discoveredCustomers: CompetitorCustomerLead[];
}

const NON_STORE_COMPETITOR_DOMAINS =
  /(?:doi\.org|researchgate\.net|academia\.edu|arxiv\.org|sciencedirect\.com|springer\.com|skuplugs\.com|zapier\.com|make\.com|integrately\.com|capterra\.com|g2\.com|getapp\.com|softwareadvice\.com|sourceforge\.net|trustradius\.com|crozdesk\.com|saasworthy\.com|slashdot\.org|alternativeto\.net|shopify\.com|squarespace\.com|woocommerce\.com|wordpress\.org|wix\.com|github\.com|gitlab\.com|stackoverflow\.com|quora\.com|play\.google\.com|apps\.apple\.com|youtube\.com|vimeo\.com|slideshare\.net|scribd\.com|pdf|edu\.ng|edu$)/i;

function stripMarkdownNoise(raw: string): string {
  return String(raw || '')
    .replace(/#{1,6}\s*/g, '')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const COMPLAINT_RULES: Array<[string, RegExp]> = [
  ['Expensive USD / Add-on Pricing', /expensive|price|pricing|cost|overpriced|subscription|usd|dollar|hidden fee|add-?on|billing|charged/i],
  ['Inventory & Sync Inaccuracies', /inventory|stock|sync|discrepancy|mismatch|wrong count|duplicate|missing|crash|freeze|bug/i],
  ['Poor Customer Support', /support|customer service|unresponsive|no reply|rude|slow response|ticket|helpless|terrible service/i],
  ['Multi-Branch & Reporting Gaps', /branch|multi-?store|location|report|export|analytics|limited|dashboard/i],
  ['Hard Setup & Onboarding Friction', /difficult|complex|hard to use|confusing|onboarding|setup|learning curve|clunky/i],
  ['Offline & Checkout Reliability', /offline|internet|slow|lag|disconnect|printer|barcode|receipt/i],
];

export async function getSavedCompetitorIntel(): Promise<CompetitorIntelRecord[]> {
  const byId = new Map<string, CompetitorIntelRecord>();
  for (const def of DEFAULT_COMPETITOR_TARGETS) {
    byId.set(def.id, {
      ...def,
      lastScannedAt: null,
      pricingSnapshot: null,
      pricingUrl: `https://${def.domain}/pricing`,
      complaintBuckets: [],
      totalComplaintsFound: 0,
      discoveredCustomers: [],
    });
  }

  if (adminFirestore) {
    try {
      const snap = await adminFirestore.collection('admin_autogtm_competitors').get();
      snap.forEach((doc: any) => {
        const d = doc.data();
        if (byId.has(doc.id)) {
          byId.set(doc.id, { ...byId.get(doc.id)!, ...d, id: doc.id });
        } else if (d?.name && d?.domain) {
          byId.set(doc.id, { id: doc.id, ...d });
        }
      });
    } catch (_) {}
  }

  return Array.from(byId.values());
}

export async function scanCompetitorIntelligence(competitorId: string): Promise<CompetitorIntelRecord> {
  const all = await getSavedCompetitorIntel();
  const target = all.find((c) => c.id === competitorId) || {
    id: competitorId.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    name: competitorId,
    domain: `${competitorId.toLowerCase().replace(/[^a-z0-9]/g, '')}.com`,
    positioning: 'Competing POS / inventory platform',
    lastScannedAt: null,
    pricingSnapshot: null,
    pricingUrl: null,
    complaintBuckets: [],
    totalComplaintsFound: 0,
    discoveredCustomers: [],
  };

  trackCampaignApiUsage('competitor_intel', 'keenable', 3).catch(() => {});
  trackCampaignApiUsage('competitor_intel', 'exa', 1).catch(() => {});

  // 1. Mine public complaints, pricing, competitor's OWN testimonials/merchant-spotlight pages & "Powered by" storefronts in parallel
  const poweredByQuery =
    target.id === 'bumpa'
      ? `site:bumpa.shop OR "Powered by Bumpa" -site:getbumpa.com`
      : `"Powered by ${target.name}" OR "built with ${target.name}" -site:${target.domain}`;

  const [reviewHits, pricingHits, spotlightHits, poweredByHits, exaStories] = await Promise.all([
    searchKeenable(`"${target.name}" ("worst" OR "frustrated" OR "problem" OR "disappointed" OR "hidden fee" OR "switched from" OR "too expensive" OR "bad support") (Trustpilot OR Reddit OR G2 OR Capterra OR review)`, 10),
    searchKeenable(`"${target.name}" pricing plans monthly cost USD NGN`, 4),
    searchKeenable(`site:${target.domain} ("merchant spotlight" OR "success stories" OR "case study" OR testimonial OR "customer story" OR "customers" OR "how" "manages" OR "automated sales")`, 8),
    searchKeenable(poweredByQuery, 8),
    searchExa(`${target.name} merchant spotlight customer success story retail store case study`, 6),
  ]);

  // 2. Categorize ONLY genuinely negative/friction quotes (skip generic marketing intros & glowing praise)
  const bucketMap = new Map<string, { count: number; sampleQuotes: Array<{ snippet: string; sourceUrl: string }> }>();
  let totalComplaintsFound = 0;
  const rawNegativeEvidence: string[] = [];

  const POSITIVE_ONLY_RE = /\b(?:excellent pos|best pos|love this|highly recommend|great software|amazing app)\b/i;
  const NEGATIVE_SIGNAL_RE = /\b(?:expensive|cost|fee|usd|price|slow|bug|crash|freeze|missing|limit|lack|bad|poor|worst|horrible|terrible|issue|problem|discrepancy|sync|support|no reply|cancel|switch|hidden|charge|charged|paid add-?on|hard to|confusing|doesn't|does not|cannot|can't|won't|unable)\b/i;

  for (const hit of reviewHits) {
    const cleanSnippet = stripMarkdownNoise(hit.snippet);
    const cleanTitle = stripMarkdownNoise(hit.title);
    const text = `${cleanTitle} ${cleanSnippet}`.trim();
    if (!text) continue;
    if (POSITIVE_ONLY_RE.test(text) && !NEGATIVE_SIGNAL_RE.test(text)) continue;
    if (!NEGATIVE_SIGNAL_RE.test(text)) continue;

    let matchedAny = false;
    for (const [cat, re] of COMPLAINT_RULES) {
      if (re.test(text)) {
        matchedAny = true;
        const cur = bucketMap.get(cat) || { count: 0, sampleQuotes: [] };
        cur.count++;
        if (cur.sampleQuotes.length < 1 && cleanSnippet) {
          cur.sampleQuotes.push({ snippet: cleanSnippet.slice(0, 170), sourceUrl: hit.url });
        }
        bucketMap.set(cat, cur);
      }
    }
    if (matchedAny) {
      totalComplaintsFound++;
      if (rawNegativeEvidence.length < 5 && cleanSnippet) {
        rawNegativeEvidence.push(cleanSnippet.slice(0, 220));
      }
    }
  }

  const complaintBuckets: CompetitorComplaintBucket[] = Array.from(bucketMap.entries())
    .map(([category, val]) => ({ category, count: val.count, sampleQuotes: val.sampleQuotes }))
    .sort((a, b) => b.count - a.count);

  // 3. Extract clean pricing monitor snapshot
  const pricingHit = pricingHits.find((p) => /pricing|plan|\$|₦|month/i.test(`${p.title} ${p.snippet}`)) || pricingHits[0];
  const pricingSnapshot = pricingHit
    ? stripMarkdownNoise(`${pricingHit.title}: ${pricingHit.snippet}`).slice(0, 210)
    : `No public pricing snippet captured for ${target.name}.`;

  // 4. Synthesize a crisp 3-Second Founder Battlecard via Groq (so founder grasps everything in 3 seconds!)
  const topComplaint = complaintBuckets[0]?.category || target.positioning;
  const isLocalNigeriaCompetitor = target.id === 'bumpa' || target.id === 'storeharmony';
  const marketLabel = isLocalNigeriaCompetitor ? 'Nigerian & African retail' : 'global multi-branch retail';
  const pricingEdgeLabel = isLocalNigeriaCompetitor
    ? 'Transparent local Naira pricing, effortless multi-branch inventory & POS management, Blind Shift Balancing (cashier theft protection), AI 3-min Excel importer, and built-in offline reliability.'
    : 'Transparent multi-currency pricing with zero per-register add-on traps, seamless multi-branch inventory & POS control, Blind Shift Balancing, AI 3-min catalog import, and built-in offline support.';
  let battlecard = {
    pricingTrap: pricingSnapshot.slice(0, 130),
    topRealPain: `${topComplaint} — ${target.positioning}`,
    zenevaEdge: pricingEdgeLabel,
    displacementOpener: `Hi [Store Name] — noticed you're using ${target.name}. A lot of growing store owners switching to Zeneva got tired of ${topComplaint.toLowerCase()}. Want a 2-min demo showing how we import your catalog in 3 mins and keep multi-branch inventory & sales effortless?`,
  };

  const groqKey = process.env.GROQ_API_KEY;
  const compDom = target.domain.replace(/^www\./i, '').toLowerCase();
  const seenDomains = new Set<string>([compDom]);
  const seenNames = new Set<string>();

  type ExtractedCustomerSeed = {
    company: string;
    domain?: string | null;
    url?: string | null;
    snippet: string;
    proofUrl: string;
    proofLabel: string;
  };
  const seeds: ExtractedCustomerSeed[] = [];

  // 4 & 5A IN PARALLEL: Synthesize 3-Second Founder Battlecard WHILE crawling top 4 competitor testimonial / spotlight pages!
  const cleanSpotlights = [...spotlightHits, ...exaStories.filter((h) => h.url.toLowerCase().includes(compDom))]
    .filter((v, idx, arr) => arr.findIndex((x) => x.url === v.url) === idx)
    .slice(0, 4);

  const battlecardPromise = (async () => {
    try {
      const bcRes = await fastJsonCompletion<{
        pricingTrap?: string;
        topRealPain?: string;
        zenevaEdge?: string;
        displacementOpener?: string;
      }>({
        system: `You turn messy competitor web scrapes into a razor-sharp 3-second B2B founder battlecard for Zeneva Retail OS (${marketLabel}). Output ONLY valid JSON with short, punchy 1-sentence values. Zero markdown symbols.`,
        user: `Competitor: ${target.name} (${target.positioning})
Pricing snippet: ${pricingSnapshot}
Top complaint buckets: ${complaintBuckets.slice(0, 3).map((b) => `${b.category} (${b.count}x)`).join(', ')}
Sample negative snippets: ${rawNegativeEvidence.join(' | ') || 'None'}

Return JSON:
{
  "pricingTrap": "1 short crisp sentence explaining their pricing cost/trap vs Zeneva transparent multi-currency pricing",
  "topRealPain": "1 short crisp sentence summarizing the #1 real customer headache",
  "zenevaEdge": "1 short crisp sentence on why Zeneva beats them specifically",
  "displacementOpener": "1 ready-to-send 2-sentence WhatsApp/email opener to poach a ${target.name} user"
}`,
        temperature: 0.25,
        maxTokens: 350,
        timeoutMs: 7000,
        campaignId: 'competitor_intel',
      });
      if (bcRes.ok && bcRes.parsed) {
        const parsed = bcRes.parsed;
        return {
          pricingTrap: stripMarkdownNoise(parsed.pricingTrap || battlecard.pricingTrap),
          topRealPain: stripMarkdownNoise(parsed.topRealPain || battlecard.topRealPain),
          zenevaEdge: stripMarkdownNoise(parsed.zenevaEdge || battlecard.zenevaEdge),
          displacementOpener: stripMarkdownNoise(parsed.displacementOpener || battlecard.displacementOpener),
        };
      }
    } catch (_) {}
    return battlecard;
  })();

  const spotlightsPromise = Promise.all(
    cleanSpotlights.map(async (sp, idx) => {
      const page = await quickFetchPageText(sp.url).catch(() => ({
        text: '',
        email: null,
        phone: null,
        whatsapp: null,
        instagram: null,
        externalLinks: [] as string[],
      }));
      let text = page.text;
      // Fallback to Firecrawl for top 2 JS-rendered testimonial pages if HTML fetch was empty
      if (text.length < 250 && idx < 2) {
        const fcMd = await scrapeWithFirecrawlIfNeeded(sp.url);
        if (fcMd) text = stripMarkdownNoise(fcMd);
      }
      return {
        url: sp.url,
        title: stripMarkdownNoise(sp.title),
        snippet: stripMarkdownNoise(sp.snippet),
        text: text.slice(0, 1200),
        externalLinks: page.externalLinks,
      };
    }),
  );

  const [resolvedBattlecard, crawledSpotlights] = await Promise.all([battlecardPromise, spotlightsPromise]);
  battlecard = resolvedBattlecard;

  // Extract real cited customer brand names + URLs from the spotlight pages via Cerebras + Groq JSON (zero guesswork!)
  if (crawledSpotlights.length > 0) {
    try {
      const spContext = crawledSpotlights
        .map(
          (s, i) =>
            `[${i + 1}] URL: ${s.url}\nTitle: ${s.title}\nSnippet: ${s.snippet}\nExternal Links Found: ${s.externalLinks.slice(0, 5).join(', ') || 'none'}\nExcerpt: ${s.text.slice(0, 700)}`,
        )
        .join('\n\n');

      const exRes = await fastJsonCompletion<{ customers?: any[] }>({
        system:
          'Extract REAL retail/merchant customer businesses featured in these competitor testimonial or case-study pages. NEVER include the competitor itself, generic articles, or software review blogs. Return ONLY valid JSON: {"customers":[{"company":"Exact Brand Name","websiteUrl":"https://... or null","context":"1 short line of scale/quote from testimonial","proofUrl":"exact spotlight URL"}]}',
        user: `Competitor: ${target.name} (${compDom})\n\nPages:\n${spContext}`,
        temperature: 0.1,
        maxTokens: 700,
        timeoutMs: 9000,
        campaignId: 'competitor_intel',
      });
      if (exRes.ok && Array.isArray(exRes.parsed?.customers)) {
        for (const c of exRes.parsed.customers) {
          const name = String(c.company || '').trim();
          if (!name || name.length < 2 || name.toLowerCase().includes(target.id)) continue;
          if (seenNames.has(name.toLowerCase())) continue;
          seenNames.add(name.toLowerCase());
          let dom: string | null = null;
          if (c.websiteUrl && /^https?:\/\//i.test(c.websiteUrl)) {
            try {
              const d = new URL(c.websiteUrl).hostname.replace(/^www\./i, '').toLowerCase();
              if (d && d !== compDom && !d.endsWith(`.${compDom}`) && !NON_STORE_COMPETITOR_DOMAINS.test(d)) dom = d;
            } catch (_) {}
          }
          seeds.push({
            company: name,
            domain: dom,
            url: dom ? c.websiteUrl : null,
            snippet: stripMarkdownNoise(c.context || `Featured customer on ${target.name}`),
            proofUrl: c.proofUrl || cleanSpotlights[0]?.url || `https://${compDom}`,
            proofLabel: `Featured on ${compDom}`,
          });
        }
      }
    } catch (_) {}
  }

  // Deterministic title fallback for spotlight articles (e.g. "How FruityLife Manages Its Business With Bumpa")
  if (seeds.length === 0 && crawledSpotlights.length > 0) {
    for (const sp of crawledSpotlights) {
      const m = sp.title.match(
        /(?:How|Why|Meet)\s+([A-Z][A-Za-z0-9&'’.\-]+(?:\s+[A-Z][A-Za-z0-9&'’.\-]+){0,3})\s+(?:Manages|Uses|Grew|Scaled|Automated|Boosted|Doubled|Runs|Achieved|Streamlined|Transformed|Handles|Built)/,
      );
      const candidate = m?.[1]?.trim();
      if (candidate && candidate.length >= 3 && !candidate.toLowerCase().includes(target.id) && !seenNames.has(candidate.toLowerCase())) {
        seenNames.add(candidate.toLowerCase());
        seeds.push({
          company: candidate,
          domain: null,
          url: null,
          snippet: sp.snippet.slice(0, 160) || sp.title,
          proofUrl: sp.url,
          proofLabel: `Featured on ${compDom}`,
        });
      }
    }
  }

  const LINK_IN_BIO_DOMAINS = /(?:^|\.)(?:flow\.page|msha\.ke|linktr\.ee|bio\.link|beacons\.ai|taplink\.cc|campsite\.bio|linkr\.bio|selar\.co|paystack\.shop|bumpa\.shop)$/i;

  // 5B. Also add direct "Powered by <Competitor>" live merchant storefronts (strictly blocking blogs/review/academic sites & bare competitor roots)
  for (const item of [...poweredByHits, ...exaStories]) {
    try {
      const dom = new URL(item.url).hostname.replace(/^www\./, '').toLowerCase();
      if (
        !dom ||
        seenDomains.has(dom) ||
        dom === compDom ||
        dom.endsWith(`.${compDom}`) ||
        dom === `${target.id}.shop` ||
        dom === `${target.id}.io` ||
        dom === `${target.id}.com` ||
        dom === `${target.id}.app` ||
        dom.endsWith(`.${target.id}.com`) ||
        dom.endsWith(`.${target.id}.io`) ||
        dom.endsWith(`.${target.id}.app`)
      ) {
        continue;
      }
      if (NON_STORE_COMPETITOR_DOMAINS.test(dom) || NON_STORE_COMPETITOR_DOMAINS.test(item.url)) continue;
      if (isBlockedDirectoryOrNewsDomain(dom, item.url, item.title)) continue;
      if (/\b(?:powered by|build commerce|integration|case study of|effect of|research|journal|thesis|review|alternatives|vs\.|comparison|best pos|which pos|pos software|202\d guide|top \d+|pricing)\b/i.test(item.title)) continue;
      seenDomains.add(dom);
      const cleanName = stripMarkdownNoise(item.title).split(/\s*[-–—|:]\s*/)[0]?.trim() || dom;
      if (seenNames.has(cleanName.toLowerCase())) continue;
      seenNames.add(cleanName.toLowerCase());
      seeds.push({
        company: cleanName.length >= 2 ? cleanName : dom,
        domain: dom,
        url: item.url,
        snippet: stripMarkdownNoise(item.snippet).slice(0, 160) || `Live storefront powered by ${target.name}`,
        proofUrl: item.url,
        proofLabel: `Powered by ${target.name}`,
      });
    } catch (_) {}
  }

  // 5C. Resolve real domain + crawl live Email, WhatsApp & Instagram handle for up to 6 extracted competitor customers IN PARALLEL!
  const discoveredCustomers: CompetitorCustomerLead[] = (
    await Promise.all(
      seeds.slice(0, 6).map(async (seed) => {
        let resolvedDomain = seed.domain || '';
        let resolvedUrl = seed.url || '';
        let snippetEmail: string | null = null;
        let snippetPhone: string | null = null;
        let snippetWa: string | null = null;
        let snippetIg: string | null = null;

        // Always run a fast contact lookup when domain is missing OR when we want WhatsApp/email/Instagram from public listings
        const lookup = await searchKeenable(
          resolvedDomain
            ? `"${seed.company}" (${resolvedDomain} OR whatsapp OR email OR contact OR instagram)`
            : `"${seed.company}" (official website OR whatsapp OR email OR contact OR instagram)`,
          4,
        );
        for (const hit of lookup) {
          const combined = `${hit.title} ${hit.snippet} ${hit.url}`;
          if (!snippetEmail) {
            const em = combined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
            if (em && !IGNORED_EMAIL_RE.test(em[0])) snippetEmail = em[0].toLowerCase();
          }
          if (!snippetWa) {
            const wa = combined.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\d{10,15})/i);
            if (wa) snippetWa = wa[1];
          }
          if (!snippetPhone) {
            const ph = combined.match(/(?:\+234|0)[789][01]\d{8}|(?:\+|00)(?:971|44|1|233|254|27)[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}/);
            if (ph) snippetPhone = ph[0].trim();
          }
          if (!snippetIg) {
            const ig = hit.url.match(/instagram\.com\/([a-zA-Z0-9._]{2,30})/i);
            if (ig && !/^(?:p|reel|reels|explore|stories|accounts|tv|direct)$/i.test(ig[1])) snippetIg = `@${ig[1]}`;
          }
          if (!resolvedDomain) {
            try {
              const d = new URL(hit.url).hostname.replace(/^www\./i, '').toLowerCase();
              if (
                d &&
                d !== compDom &&
                !d.endsWith(`.${compDom}`) &&
                d !== `${target.id}.shop` &&
                d !== `${target.id}.io` &&
                !NON_STORE_COMPETITOR_DOMAINS.test(d) &&
                !isBlockedDirectoryOrNewsDomain(d, hit.url, hit.title)
              ) {
                resolvedDomain = d;
                resolvedUrl = hit.url;
              }
            } catch (_) {}
          }
        }

        // Crawl the customer's actual storefront! For link-in-bio / hosted storefronts, crawl the EXACT path URL (never the platform root!)
        const crawlTarget =
          resolvedDomain && LINK_IN_BIO_DOMAINS.test(resolvedDomain)
            ? resolvedUrl || ''
            : resolvedDomain;

        const crawled = crawlTarget
          ? await quickFetchPageText(crawlTarget).catch(() => ({
              text: '',
              email: null,
              phone: null,
              whatsapp: null,
              instagram: null,
              externalLinks: [] as string[],
            }))
          : { text: '', email: null, phone: null, whatsapp: null, instagram: null, externalLinks: [] as string[] };

        const rawEmail = crawled.email || snippetEmail || null;
        // On link-in-bio platforms (flow.page, msha.ke, linktr.ee), reject unrelated platform-example emails unless they match the brand or free webmail
        const brandSlug = seed.company.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
        const finalEmail =
          rawEmail && resolvedDomain && LINK_IN_BIO_DOMAINS.test(resolvedDomain)
            ? /@(?:gmail|yahoo|outlook|hotmail|icloud|live|proton)\.com$/i.test(rawEmail) ||
              (brandSlug.length >= 3 && rawEmail.toLowerCase().includes(brandSlug))
              ? rawEmail
              : null
            : rawEmail;
        const finalPhone = crawled.phone || snippetPhone || null;
        let finalWa = crawled.whatsapp || snippetWa || null;
        if (!finalWa && finalPhone) {
          const digits = finalPhone.replace(/[^0-9]/g, '');
          if (digits.startsWith('0') && digits.length === 11) finalWa = `234${digits.slice(1)}`;
          else if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) finalWa = digits;
        }
        const finalIg = crawled.instagram || snippetIg || null;

        if (!resolvedDomain && !finalEmail && !finalWa && !finalIg) {
          return null;
        }

        return {
          company: seed.company,
          domain: resolvedDomain || `${seed.company.toLowerCase().replace(/[^a-z0-9]/g, '')}.store`,
          url: resolvedUrl || seed.proofUrl,
          snippet: seed.snippet.slice(0, 170),
          competitorName: target.name,
          detectedIssue: battlecard.topRealPain,
          switchability: (complaintBuckets.length >= 2 || finalWa || finalEmail ? 'High' : 'Medium') as 'High' | 'Medium',
          email: finalEmail,
          phone: finalPhone,
          whatsapp: finalWa,
          instagram: finalIg,
          proofUrl: seed.proofUrl,
          proofLabel: seed.proofLabel,
        };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);

  const record: CompetitorIntelRecord = {
    ...target,
    lastScannedAt: new Date().toISOString(),
    pricingSnapshot,
    pricingUrl: pricingHit?.url || target.pricingUrl,
    battlecard,
    complaintBuckets: complaintBuckets.slice(0, 4),
    totalComplaintsFound,
    discoveredCustomers,
  };

  if (adminFirestore) {
    await adminFirestore.collection('admin_autogtm_competitors').doc(record.id).set(record, { merge: true }).catch(() => {});
  }

  await logZenGtmActivity({
    type: 'discover',
    campaignId: 'competitor_intel',
    summary: `Scanned ${target.name}: ${totalComplaintsFound} complaints, ${discoveredCustomers.length} switchable accounts`,
    detail: topComplaint,
  });

  return record;
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. ON-DEMAND AI ACCOUNT RESEARCH BRIEF (#4 — PRE-CALL DOSSIER)
// ═════════════════════════════════════════════════════════════════════════════

export interface AccountResearchBrief {
  company: string;
  domain: string;
  generatedAt: string;
  businessModel: string;
  branchFootprint: string;
  techStack: string[];
  recentDevelopments: string[];
  topPainPoints: string[];
  likelyObjections: Array<{ objection: string; counter: string }>;
  demoScript3Min: string[];
  recommendedOpeningLine: string;
}

export async function generateAccountResearchBrief(input: {
  leadId?: string;
  company: string;
  domain?: string;
  location?: string;
  campaign?: string;
  buyingSignals?: string[];
  detectedTechStack?: string[];
  description?: string;
}): Promise<AccountResearchBrief> {
  const company = String(input.company || 'Target Store').trim();
  const domain = String(input.domain || '').replace(/^https?:\/\//i, '').split('/')[0].trim().toLowerCase();

  trackCampaignApiUsage('account_brief', 'keenable', 2).catch(() => {});

  // 1. Live crawl + Keenable recent news & hiring signals in parallel (global)
  const regionCtx = input.location && input.location !== 'Global' ? input.location : '';
  const [siteCrawl, newsHits, hiringHits] = await Promise.all([
    domain ? quickFetchPageText(domain) : Promise.resolve({ text: '', email: null, phone: null }),
    searchKeenable(`"${company}" ${regionCtx} (expansion OR branch OR launch OR store OR pharmacy OR supermarket)`.trim(), 4),
    searchKeenable(`"${company}" hiring ("inventory manager" OR "store manager" OR "pharmacist" OR "accountant" OR "supervisor") ${regionCtx}`.trim(), 3),
  ]);

  const newsLines = newsHits.map((n) => `${n.title}: ${n.snippet.slice(0, 140)}`).slice(0, 3);
  const hiringLines = hiringHits.map((h) => `${h.title}: ${h.snippet.slice(0, 120)}`).slice(0, 2);

  const fallbackBrief: AccountResearchBrief = {
    company,
    domain: domain || 'unknown',
    generatedAt: new Date().toISOString(),
    businessModel: `${input.campaign || 'Physical retail'} operator in ${input.location || 'its regional market'}. ${input.description || ''}`.trim(),
    branchFootprint: siteCrawl.text.match(/\b(\d+\+?\s+(?:branches|locations|outlets))\b/i)?.[1] || `Active commercial presence in ${input.location || 'global retail'}`,
    techStack: input.detectedTechStack || [],
    recentDevelopments: [...newsLines, ...hiringLines].slice(0, 4),
    topPainPoints:
      input.buyingSignals && input.buyingSignals.length > 0
        ? input.buyingSignals
        : ['Cashier drawer leakage & unverified voids', 'Manual end-of-month stock reconciliation', 'Lack of live daily net profit visibility on owner phone'],
    likelyObjections: [
      {
        objection: 'We already use Excel / another POS and migrating 3,000+ SKUs will stall our counters.',
        counter: 'Zeneva AI Smart Importer converts your existing Excel sheet or supplier invoice photos in under 3 minutes with zero disruption.',
      },
      {
        objection: 'Our staff won’t adapt to complex new software.',
        counter: 'Cashier lane is 3 clicks (Scan → Pay → Print/WhatsApp Receipt) and works smoothly even if MTN/Airtel dips.',
      },
    ],
    demoScript3Min: [
      '0:00–0:45 — Show AI Smart Importer loading a sample of their exact product list in seconds.',
      '0:45–1:45 — Show 0.1s barcode checkout + instant WhatsApp receipt + Blind Shift Balancing (cashier declares cash before seeing expected totals).',
      '1:45–3:00 — Show Owner Dashboard (live daily net profit, dead/expiring stock alerts, and mathematical Loss Prevention cashier audit).',
    ],
    recommendedOpeningLine: `Hi ${company} team — took a quick look at your operations in ${input.location || 'Nigeria'}. Before I show anything, what's currently taking more of your energy each week: reconciling cashier shift totals or tracking stock/expiry across items?`,
  };

  try {
    const prompt = `Create a crisp, factual 1-page pre-call Sales Account Brief for Bello Imam (Founder of Zeneva Retail OS: cloud-synced POS, Inventory, Loss Prevention / Blind Shift Balancing, Multi-Branch Dashboard, AI Smart Importer, WhatsApp Receipts & B2B Debt Ledger, with built-in offline resilience).

Prospect Evidence:
- Company: ${company} (${domain || 'no domain'})
- Location: ${input.location || 'Nigeria'}
- Sector: ${input.campaign || 'Retail'}
- Known Signals: ${(input.buyingSignals || []).join('; ') || 'None'}
- Detected Tech Stack: ${(input.detectedTechStack || []).join(', ') || 'None detected'}
- Live Website Excerpt: ${siteCrawl.text.slice(0, 1400) || input.description || 'N/A'}
- Recent Web/News Hits: ${newsLines.join(' | ') || 'None'}
- Hiring Hits: ${hiringLines.join(' | ') || 'None'}

Return ONLY valid JSON with exact keys:
{
  "businessModel": "2 concise factual sentences",
  "branchFootprint": "factual branch/location assessment — NEVER invent branch counts not in evidence",
  "techStack": ["string"],
  "recentDevelopments": ["up to 3 factual bullets from evidence"],
  "topPainPoints": ["3 sharp operational pain points relevant to this store"],
  "likelyObjections": [{"objection": "...", "counter": "..."}, {"objection": "...", "counter": "..."}],
  "demoScript3Min": ["3 timed steps tailored to this store"],
  "recommendedOpeningLine": "natural founder call opening question"
}`;

    const llm = await fastJsonCompletion<Partial<AccountResearchBrief>>({
      system: 'You are an elite B2B GTM research analyst. Never hallucinate facts not in the provided evidence. Output valid JSON only.',
      user: prompt,
      temperature: 0.25,
      maxTokens: 900,
      timeoutMs: 11000,
      campaignId: 'account_brief',
    });

    if (llm.ok && llm.parsed) {
      const parsed = llm.parsed;
      const brief: AccountResearchBrief = {
        company,
        domain: domain || 'unknown',
        generatedAt: new Date().toISOString(),
        businessModel: parsed.businessModel || fallbackBrief.businessModel,
        branchFootprint: parsed.branchFootprint || fallbackBrief.branchFootprint,
        techStack: Array.isArray(parsed.techStack) ? parsed.techStack : fallbackBrief.techStack,
        recentDevelopments: Array.isArray(parsed.recentDevelopments) ? parsed.recentDevelopments : fallbackBrief.recentDevelopments,
        topPainPoints: Array.isArray(parsed.topPainPoints) ? parsed.topPainPoints : fallbackBrief.topPainPoints,
        likelyObjections: Array.isArray(parsed.likelyObjections) ? parsed.likelyObjections : fallbackBrief.likelyObjections,
        demoScript3Min: Array.isArray(parsed.demoScript3Min) ? parsed.demoScript3Min : fallbackBrief.demoScript3Min,
        recommendedOpeningLine: parsed.recommendedOpeningLine || fallbackBrief.recommendedOpeningLine,
      };

      if (adminFirestore && input.leadId) {
        await adminFirestore
          .collection('admin_autogtm_leads')
          .doc(input.leadId)
          .set({ accountBrief: brief, accountBriefGeneratedAt: brief.generatedAt }, { merge: true })
          .catch(() => {});
      }
      return brief;
    }
  } catch (_) {}

  if (adminFirestore && input.leadId) {
    await adminFirestore
      .collection('admin_autogtm_leads')
      .doc(input.leadId)
      .set({ accountBrief: fallbackBrief, accountBriefGeneratedAt: fallbackBrief.generatedAt }, { merge: true })
      .catch(() => {});
  }
  return fallbackBrief;
}

// ═════════════════════════════════════════════════════════════════════════════
// 4. JOB-POSTING & EXPANSION SIGNAL HUNTER (#3 UPGRADE)
// ═════════════════════════════════════════════════════════════════════════════

export async function huntHiringSignalLeads(input: {
  campaignId: string;
  campaignTitle: string;
  city?: string;
  roleKeyword?: string;
}): Promise<any[]> {
  const city = (input.city || 'Global').trim();
  const isGlobal = /^global$/i.test(city);
  const locationClause = isGlobal ? '' : `"${city}"`;
  const roleByCampaign: Record<string, string> = {
    pharmacy_chains: 'Superintendent Pharmacist OR Pharmacy Inventory Manager',
    supermarkets_grocers: 'Supermarket Store Manager OR Inventory Officer',
    wholesale_distributors: 'Warehouse Manager OR Procurement Officer',
    electronics_gadgets: 'Showroom Manager OR Stock Controller',
    fashion_boutiques: 'Retail Store Supervisor OR Inventory Coordinator',
    private_schools_academies: 'School Bursar OR Accounts Officer',
  };
  const roleQuery = input.roleKeyword || roleByCampaign[input.campaignId] || 'Inventory Manager OR Store Supervisor';

  trackCampaignApiUsage(input.campaignId, 'keenable', 2).catch(() => {});
  const jobHits = await searchKeenable(
    `(${roleQuery}) vacancy OR hiring ${locationClause} retail OR pharmacy OR supermarket OR school`.replace(/\s+/g, ' ').trim(),
    12,
  );

  const resolvedTargets: Array<{ domain: string; companyName: string; hit: { url: string; title: string; snippet: string } }> = [];
  const boardLookups: Array<{ companyName: string; hit: { url: string; title: string; snippet: string } }> = [];
  const seenDomains = new Set<string>();

  const JOB_LISTING_TITLE_RE =
    /^(?:superintendent|pharmacy\s+superintendent|inventory|warehouse|store\s+manager|store\s+supervisor|procurement|stock\s+controller|school\s+bursar|accounts\s+officer|bursar|pharmacist|vacancy|job|hiring|apply)/i;

  for (const hit of jobHits) {
    // 1. Check if the result URL itself is the employer's own site (NOT a job board & NOT a raw job-title listing)
    let matchedDirect = false;
    try {
      const dom = new URL(hit.url).hostname.replace(/^www\./, '').toLowerCase();
      const looksLikeJobListing = JOB_LISTING_TITLE_RE.test(hit.title.trim()) || /\/(?:jobs?|vacanc|apply|position|opening)/i.test(hit.url);
      if (dom && !looksLikeJobListing && !isBlockedDirectoryOrNewsDomain(dom, hit.url, hit.title) && !seenDomains.has(dom)) {
        seenDomains.add(dom);
        resolvedTargets.push({
          domain: dom,
          companyName: hit.title.split(/\s*[-–—|:]\s*/)[0]?.trim() || dom,
          hit,
        });
        matchedDirect = true;
      }
    } catch (_) {}

    // 2. Extract the REAL hiring employer name from the job post ("Role at Company Name") and resolve their corporate domain!
    if (!matchedDirect && boardLookups.length < 5) {
      const combinedText = `${hit.title} — ${hit.snippet}`;
      const atMatch = combinedText.match(
        /(?:\bat\b|@|\bfor\b)\s+([A-Z][A-Za-z0-9&'.\-\s]{2,44}?)(?:\s+(?:in|at|\||-|–|—|,|\(|Nigeria|Lagos|Abuja|Ikeja|Lekki|Port Harcourt|Ibadan|Kano)\b|$)/,
      );
      if (atMatch && atMatch[1]) {
        const companyName = atMatch[1].replace(/\s+/g, ' ').trim();
        const isGeneric = /^(?:a\s+|an\s+|the\s+|our\s+|reputable|leading|fast|growing|lagos|abuja|nigeria)/i.test(companyName);
        if (
          companyName.length >= 3 &&
          !isGeneric &&
          !boardLookups.some((b) => b.companyName.toLowerCase() === companyName.toLowerCase())
        ) {
          boardLookups.push({ companyName, hit });
        }
      }
    }
  }

  // Resolve job-board employers' real corporate domains IN PARALLEL
  if (boardLookups.length > 0 && resolvedTargets.length < 6) {
    const lookups = await Promise.all(
      boardLookups.map(async (b) => {
        const res = await searchKeenable(`"${b.companyName}" ${isGlobal ? '' : city} official website contact email`.trim(), 3);
        for (const cand of res) {
          try {
            const d = new URL(cand.url).hostname.replace(/^www\./, '').toLowerCase();
            if (d && !isBlockedDirectoryOrNewsDomain(d, cand.url, cand.title)) {
              return { domain: d, companyName: b.companyName, hit: b.hit };
            }
          } catch (_) {}
        }
        return null;
      }),
    );
    for (const item of lookups) {
      if (item && !seenDomains.has(item.domain)) {
        seenDomains.add(item.domain);
        resolvedTargets.push(item);
      }
    }
  }

  // Crawl all resolved employer domains IN PARALLEL
  const discoveredLeads = await Promise.all(
    resolvedTargets.slice(0, 6).map(async ({ domain: targetDomain, companyName, hit }) => {
      const crawled = await quickFetchPageText(targetDomain).catch(() => ({ text: '', email: null, phone: null }));
      const roleMatch = `${hit.title} ${hit.snippet}`.match(
        /(Superintendent Pharmacist|Inventory Manager|Warehouse Manager|Store Manager|Store Supervisor|Procurement Officer|Stock Controller|School Bursar|Accounts Officer)/i,
      );
      const detectedRole = roleMatch ? roleMatch[1] : roleQuery.split(' OR ')[0];

      const lead = {
        id: `${input.campaignId}_${targetDomain.replace(/\./g, '_')}`,
        company: companyName || targetDomain,
        domain: targetDomain,
        url: `https://${targetDomain}`,
        description: `Hiring signal: Recruiting ${detectedRole} in ${city}, Nigeria. ${hit.snippet.slice(0, 160)}`,
        location: `${city}, Nigeria`,
        email: crawled.email,
        phone: crawled.phone,
        whatsapp: crawled.phone
          ? crawled.phone.replace(/[^0-9]/g, '').startsWith('0')
            ? '234' + crawled.phone.replace(/[^0-9]/g, '').slice(1)
            : crawled.phone.replace(/[^0-9]/g, '')
          : null,
        campaign: input.campaignTitle,
        campaignId: input.campaignId,
        contactName: null,
        contactRole: 'Managing Director / Operations Head',
        source: 'hiring_signal',
        hiringRole: detectedRole,
        hiringEvidenceUrl: hit.url,
        buyingSignals: [
          `💼 Active Hiring Signal: Recruiting ${detectedRole} in ${city} — proves operational scale & budget`,
          `📊 Owner Visibility: Scaling team needs blind shift balancing & real-time stock control`,
        ],
        fitScore: 95,
        fitBand: 'A',
        primaryPainPoint: `Scaling operations while hiring ${detectedRole} — needs structured inventory & staff audit controls`,
        status: 'auto_discovered',
        discoveredAt: new Date().toISOString(),
        emailCrawledAt: new Date().toISOString(),
      };

      if (adminFirestore) {
        await adminFirestore.collection('admin_autogtm_leads').doc(lead.id).set(lead, { merge: true }).catch(() => {});
      }
      return lead;
    }),
  );

  if (discoveredLeads.length > 0) {
    await logZenGtmActivity({
      type: 'discover',
      campaignId: input.campaignId,
      summary: `💼 Hiring Hunter found ${discoveredLeads.length} scaling storefronts in ${city}`,
      detail: discoveredLeads.map((l) => l.company).slice(0, 3).join(', '),
    });
  }

  return discoveredLeads;
}

// ═════════════════════════════════════════════════════════════════════════════
// 5. INSTAGRAM & CLIENT LOOKALIKE FINDER (EXA /findSimilar + KEENABLE + FIRECRAWL + GROQ)
// ═════════════════════════════════════════════════════════════════════════════

export interface LookalikeSeedProfile {
  rawInput: string;
  handle: string | null;
  instagramUrl: string | null;
  websiteUrl: string | null;
  businessName: string;
  niche: string;
  priceTier: string;
  location: string;
  products: string[];
  lookalikeKeywords: string[];
  socialProofPitch: string;
}

export interface LookalikeLead {
  company: string;
  domain: string;
  url: string;
  instagram: string | null;
  instagramUrl: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  location: string;
  similarityScore: number;
  matchReason: string;
  sourceEngine: 'exa_similar' | 'exa_neural' | 'keenable_ig' | 'keenable_web';
  snippet: string;
  tailoredOpener: string;
}

export interface LookalikeSearchRecord {
  id: string;
  seedInput: string;
  scope: 'local' | 'global' | 'both';
  includeClientName: boolean;
  createdAt: string;
  profile: LookalikeSeedProfile;
  lookalikes: LookalikeLead[];
}

function parseSeedInput(raw: string): {
  isInstagram: boolean;
  handle: string | null;
  instagramUrl: string | null;
  websiteUrl: string | null;
  seedDomain: string | null;
  displaySeed: string;
} {
  const cleaned = String(raw || '').trim();
  const igUrlMatch = cleaned.match(/instagram\.com\/([a-zA-Z0-9._]{2,30})/i);
  if (igUrlMatch && !/^(?:p|reel|reels|explore|stories|accounts|tv|direct)$/i.test(igUrlMatch[1])) {
    const handle = igUrlMatch[1].replace(/\/$/, '').toLowerCase();
    return {
      isInstagram: true,
      handle,
      instagramUrl: `https://www.instagram.com/${handle}/`,
      websiteUrl: null,
      seedDomain: null,
      displaySeed: `@${handle}`,
    };
  }
  if (cleaned.startsWith('@') || (!cleaned.includes('.') && /^[a-zA-Z0-9._]{2,30}$/.test(cleaned))) {
    const handle = cleaned.replace(/^@+/, '').toLowerCase();
    return {
      isInstagram: true,
      handle,
      instagramUrl: `https://www.instagram.com/${handle}/`,
      websiteUrl: null,
      seedDomain: null,
      displaySeed: `@${handle}`,
    };
  }
  const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(withProto);
    const dom = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    return {
      isInstagram: false,
      handle: null,
      instagramUrl: null,
      websiteUrl: withProto,
      seedDomain: dom,
      displaySeed: dom,
    };
  } catch {
    const handle = cleaned.replace(/[^a-zA-Z0-9._]/g, '').toLowerCase();
    return {
      isInstagram: true,
      handle: handle || null,
      instagramUrl: handle ? `https://www.instagram.com/${handle}/` : null,
      websiteUrl: null,
      seedDomain: null,
      displaySeed: cleaned,
    };
  }
}

export async function getSavedLookalikeRuns(limit = 8): Promise<LookalikeSearchRecord[]> {
  if (!adminFirestore) return [];
  try {
    const snap = await adminFirestore
      .collection('admin_autogtm_lookalikes')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d: any) => ({ id: d.id, ...d.data() }) as LookalikeSearchRecord);
  } catch {
    return [];
  }
}

export async function findLookalikeBusinessesFromSeed(input: {
  seedInput: string;
  scope?: 'local' | 'global' | 'both';
  includeClientName?: boolean;
  customHint?: string;
}): Promise<LookalikeSearchRecord> {
  const scope: 'local' | 'global' | 'both' =
    input.scope === 'local' || input.scope === 'global' ? input.scope : 'both';
  const includeClientName = Boolean(input.includeClientName);
  const customHint = String(input.customHint || '').trim();
  const parsedSeed = parseSeedInput(input.seedInput);

  trackCampaignApiUsage('lookalike_finder', 'keenable', 4).catch(() => {});
  trackCampaignApiUsage('lookalike_finder', 'exa', 2).catch(() => {});

  // 1. PROFILE THE SEED CLIENT (Keenable IG index + Web crawl + Firecrawl fallback)
  let seedWebsiteUrl = parsedSeed.websiteUrl;
  let seedDomain = parsedSeed.seedDomain;
  let seedInstagramHandle = parsedSeed.handle;
  let seedTextFragments: string[] = [];

  if (parsedSeed.isInstagram && parsedSeed.handle) {
    const h = parsedSeed.handle;
    const [igHits, brandHits] = await Promise.all([
      searchKeenable(`site:instagram.com/${h} OR "instagram.com/${h}"`, 5),
      searchKeenable(`"@${h}" OR "${h}" (shop OR store OR website OR whatsapp OR contact OR products)`, 5),
    ]);

    for (const hit of [...igHits, ...brandHits]) {
      seedTextFragments.push(`${stripMarkdownNoise(hit.title)} — ${stripMarkdownNoise(hit.snippet)}`);
      if (!seedWebsiteUrl) {
        try {
          const d = new URL(hit.url).hostname.replace(/^www\./i, '').toLowerCase();
          if (
            d &&
            !d.includes('instagram.com') &&
            !NON_STORE_COMPETITOR_DOMAINS.test(d) &&
            !isBlockedDirectoryOrNewsDomain(d, hit.url, hit.title)
          ) {
            seedWebsiteUrl = hit.url;
            seedDomain = d;
          }
        } catch (_) {}
      }
    }

    // If a website/link-in-bio was discovered for this IG account, crawl it too
    if (seedWebsiteUrl) {
      const crawled = await quickFetchPageText(seedWebsiteUrl).catch(() => null);
      if (crawled?.text) seedTextFragments.push(crawled.text.slice(0, 1200));
    } else if (parsedSeed.instagramUrl && seedTextFragments.join(' ').length < 180) {
      // Optional Firecrawl fallback on public IG profile URL when index is sparse
      const fcMd = await scrapeWithFirecrawlIfNeeded(parsedSeed.instagramUrl);
      if (fcMd) seedTextFragments.push(stripMarkdownNoise(fcMd).slice(0, 1200));
    }
  } else if (seedWebsiteUrl) {
    const [crawled, siteHits] = await Promise.all([
      quickFetchPageText(seedWebsiteUrl).catch(() => null),
      searchKeenable(`site:${seedDomain} OR "${seedDomain}" instagram store products`, 4),
    ]);
    if (crawled?.text) seedTextFragments.push(crawled.text.slice(0, 1500));
    if (crawled?.instagram && !seedInstagramHandle) {
      seedInstagramHandle = crawled.instagram.replace(/^@/, '').toLowerCase();
    }
    if (!crawled?.text || crawled.text.length < 250) {
      const fcMd = await scrapeWithFirecrawlIfNeeded(seedWebsiteUrl);
      if (fcMd) seedTextFragments.push(stripMarkdownNoise(fcMd).slice(0, 1200));
    }
    for (const hit of siteHits) {
      seedTextFragments.push(`${stripMarkdownNoise(hit.title)} — ${stripMarkdownNoise(hit.snippet)}`);
    }
  }

  const rawEvidence = `${customHint ? `Founder Hint: ${customHint}\n` : ''}${seedTextFragments.join('\n').slice(0, 3200)}`;

  // 2. EXTRACT LOOKALIKE DNA PROFILE VIA GROQ JSON
  const fallbackName = parsedSeed.handle
    ? parsedSeed.handle.replace(/[._]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : (seedDomain || input.seedInput).split('.')[0].replace(/\b\w/g, (c) => c.toUpperCase());

  let dna = {
    businessName: fallbackName,
    niche: customHint || 'Retail Store & E-Commerce Brand',
    priceTier: 'Mid-Market Retail',
    location: 'Global',
    products: ['retail merchandise'],
    lookalikeKeywords: [customHint || fallbackName],
    igSearchQuery: customHint || `${fallbackName} store shop`,
    webSearchQuery: customHint || `${fallbackName} retail store`,
    socialProofPitch: `Hi [Store Name] — we work with a fast-growing ${customHint || 'retail'} brand with a very similar catalog & order flow, helping them sync walk-in POS, inventory, and WhatsApp orders automatically. Worth a quick 2-min look at Zeneva?`,
  };

  try {
    const dnaRes = await fastJsonCompletion<Record<string, any>>({
      system:
        'You are an elite B2B growth researcher for Zeneva Retail OS (seamless multi-branch POS, real-time inventory tracking, cashier audit trails, WhatsApp receipts & storefront, with offline support built in). Given a paying client seed (Instagram profile or website), extract their exact Lookalike DNA so we can find 10+ identical retail businesses to pitch. Output ONLY valid JSON. Zero markdown.',
      user: `Seed Input: ${input.seedInput}
Instagram Handle: ${seedInstagramHandle ? `@${seedInstagramHandle}` : 'Unknown'}
Website: ${seedWebsiteUrl || 'Unknown'}
Search Scope: ${scope}
Include Client Name in Opener: ${includeClientName ? 'YES' : 'NO (keep client anonymized as "a similar brand")'}
Crawled Evidence:
${rawEvidence || 'Limited public text — rely carefully on handle/domain name and Founder Hint.'}

Return JSON:
{
  "businessName": "Clean brand name of this client",
  "niche": "Ultra-specific retail vertical (e.g. 'Abuja Luxury Abaya & Modest Fashion Boutique', 'Lagos Organic Skincare & Perfumery Store', 'Pharmacy & Wellness Chain')",
  "priceTier": "Budget | Mid-Market | Premium | Wholesale",
  "location": "Detected city/country (e.g. 'Lagos, Nigeria', 'Dubai, UAE', 'London, UK') or 'Global' if unclear",
  "products": ["3 to 5 specific products they sell"],
  "lookalikeKeywords": ["3 to 5 short niche terms"],
  "igSearchQuery": "Concise 4-7 word search query to find identical competing stores on Instagram (NO site: operator, NO quotes around whole phrase, NO brand name of seed)",
  "webSearchQuery": "Concise 4-7 word search query to find identical independent retail websites (NO brand name of seed)",
  "socialProofPitch": "Crisp 2-sentence WhatsApp/email opener using [Store Name] placeholder referencing how Zeneva helps ${includeClientName ? 'this exact client' : 'a fast-growing peer in their exact niche'} manage inventory, walk-in POS & WhatsApp orders cleanly"
}`,
      temperature: 0.2,
      maxTokens: 550,
      timeoutMs: 8000,
      campaignId: 'lookalike_finder',
    });
    if (dnaRes.ok && dnaRes.parsed) {
      const parsed = dnaRes.parsed;
      dna = {
        businessName: stripMarkdownNoise(parsed.businessName || dna.businessName),
        niche: stripMarkdownNoise(parsed.niche || dna.niche),
        priceTier: stripMarkdownNoise(parsed.priceTier || dna.priceTier),
        location: stripMarkdownNoise(parsed.location || dna.location),
        products: Array.isArray(parsed.products) && parsed.products.length ? parsed.products.slice(0, 5) : dna.products,
        lookalikeKeywords:
          Array.isArray(parsed.lookalikeKeywords) && parsed.lookalikeKeywords.length
            ? parsed.lookalikeKeywords.slice(0, 5)
            : dna.lookalikeKeywords,
        igSearchQuery: stripMarkdownNoise(parsed.igSearchQuery || dna.igSearchQuery),
        webSearchQuery: stripMarkdownNoise(parsed.webSearchQuery || dna.webSearchQuery),
        socialProofPitch: stripMarkdownNoise(parsed.socialProofPitch || dna.socialProofPitch),
      };
    }
  } catch (_) {}

  // 3. MULTI-ENGINE LOOKALIKE HUNT IN PARALLEL (Exa /findSimilar + Exa Neural + Keenable IG + Keenable Web)
  const localLoc = dna.location && dna.location.toLowerCase() !== 'global' ? dna.location : '';
  const scopeGeo =
    scope === 'local' && localLoc
      ? localLoc
      : scope === 'global'
        ? '(UK OR US OR Dubai OR UAE OR Kenya OR Ghana OR South Africa OR Canada)'
        : localLoc
          ? `(${localLoc} OR Lagos OR Abuja OR Accra OR Nairobi OR Dubai OR London)`
          : '';

  const seedExclude = seedDomain ? `-site:${seedDomain}` : '';
  const handleExclude = seedInstagramHandle ? `-site:instagram.com/${seedInstagramHandle}` : '';
  const similarAnchorUrl = seedWebsiteUrl || parsedSeed.instagramUrl || '';

  const [exaSimilarHits, exaNeuralHits, keenableIgHits, keenableWebHits] = await Promise.all([
    similarAnchorUrl ? searchExaFindSimilar(similarAnchorUrl, 8) : Promise.resolve([]),
    searchExa(`${dna.niche} ${dna.products.slice(0, 3).join(' ')} online store shop ${scope === 'local' ? localLoc : ''}`.trim(), 8),
    searchKeenable(
      `site:instagram.com ${dna.igSearchQuery} ${scope === 'local' ? localLoc : ''} ("whatsapp" OR "dm to order" OR "link in bio" OR "shop" OR "store" OR "delivery") ${handleExclude}`.trim(),
      10,
    ),
    searchKeenable(
      `${dna.webSearchQuery} ${scopeGeo} ("shop" OR "store" OR "whatsapp" OR "contact" OR "email") ${seedExclude}`.trim(),
      10,
    ),
  ]);

  // 4. DEDUPLICATE & COLLECT TOP LOOKALIKE CANDIDATES
  const LINK_IN_BIO_DOMAINS =
    /(?:^|\.)(?:flow\.page|msha\.ke|linktr\.ee|bio\.link|beacons\.ai|taplink\.cc|campsite\.bio|linkr\.bio|selar\.co|paystack\.shop|bumpa\.shop)$/i;

  type CandidateSeed = {
    company: string;
    domain: string | null;
    url: string;
    instagram: string | null;
    instagramUrl: string | null;
    snippet: string;
    sourceEngine: LookalikeLead['sourceEngine'];
    baseScore: number;
  };

  const candidates: CandidateSeed[] = [];
  const seenKeys = new Set<string>();
  if (seedDomain) seenKeys.add(seedDomain);
  if (seedInstagramHandle) seenKeys.add(`ig:${seedInstagramHandle}`);
  const seedNameLower = dna.businessName.toLowerCase();

  const pushCandidate = (
    hit: { url: string; title: string; snippet: string },
    sourceEngine: LookalikeLead['sourceEngine'],
    baseScore: number,
  ) => {
    try {
      const u = new URL(hit.url);
      const dom = u.hostname.replace(/^www\./i, '').toLowerCase();

      // Case A: Instagram lookalike store
      if (dom === 'instagram.com' || dom.endsWith('.instagram.com')) {
        const m = hit.url.match(/instagram\.com\/([a-zA-Z0-9._]{2,30})(?:\/|\?|$)/i);
        if (!m) return;
        const h = m[1].toLowerCase();
        if (/^(?:p|reel|reels|explore|stories|accounts|tags|tv|direct|about|legal|developer)$/i.test(h)) return;
        if (seedInstagramHandle && h === seedInstagramHandle) return;
        if (seenKeys.has(`ig:${h}`)) return;
        seenKeys.add(`ig:${h}`);
        const rawTitle = stripMarkdownNoise(hit.title)
          .replace(/\(@[^)]+\).*$/i, '')
          .replace(/[•|–—-]\s*Instagram.*$/i, '')
          .trim();
        const company = rawTitle.length >= 2 && rawTitle.length <= 60 ? rawTitle : h.replace(/[._]+/g, ' ');
        if (company.toLowerCase() === seedNameLower) return;
        candidates.push({
          company,
          domain: null,
          url: `https://www.instagram.com/${h}/`,
          instagram: `@${h}`,
          instagramUrl: `https://www.instagram.com/${h}/`,
          snippet: stripMarkdownNoise(hit.snippet).slice(0, 180),
          sourceEngine,
          baseScore,
        });
        return;
      }

      // Case B: Independent web storefront / Bumpa / Shopify-custom store
      if (!dom || seenKeys.has(dom) || (seedDomain && (dom === seedDomain || dom.endsWith(`.${seedDomain}`)))) return;
      if (
        /(?:^|\.)(?:threads\.com|threads\.net|facebook\.com|fb\.com|tiktok\.com|twitter\.com|x\.com|reddit\.com|linkedin\.com|pinterest\.com|amazon\.com|etsy\.com|ebay\.com|alibaba\.com|aliexpress\.com|jumia\.|konga\.|jiji\.)/i.test(
          dom,
        )
      ) {
        return;
      }
      if (NON_STORE_COMPETITOR_DOMAINS.test(dom) || NON_STORE_COMPETITOR_DOMAINS.test(hit.url)) return;
      if (isBlockedDirectoryOrNewsDomain(dom, hit.url, hit.title)) return;
      if (/\b(?:top \d+|best \d+|guide|review|vs\.|alternatives|reddit|wikipedia|youtube|linkedin|facebook|pinterest|tiktok)\b/i.test(hit.title)) return;
      seenKeys.add(dom);

      const cleanTitle = stripMarkdownNoise(hit.title).split(/\s*[-–—|:]\s*/)[0]?.trim() || dom;
      if (cleanTitle.toLowerCase() === seedNameLower) return;
      candidates.push({
        company: cleanTitle.length >= 2 && cleanTitle.length <= 65 ? cleanTitle : dom,
        domain: dom,
        url: hit.url,
        instagram: null,
        instagramUrl: null,
        snippet: stripMarkdownNoise(hit.snippet).slice(0, 180),
        sourceEngine,
        baseScore,
      });
    } catch (_) {}
  };

  for (const h of exaSimilarHits) pushCandidate(h, 'exa_similar', 93);
  for (const h of keenableIgHits) pushCandidate(h, 'keenable_ig', 90);
  for (const h of exaNeuralHits) pushCandidate(h, 'exa_neural', 87);
  for (const h of keenableWebHits) pushCandidate(h, 'keenable_web', 84);

  // 5. PARALLEL CONTACT EXTRACTION (Email, WhatsApp, Phone, Website, Instagram) FOR TOP 10 LOOKALIKES
  const kwList = dna.lookalikeKeywords.map((k) => k.toLowerCase()).filter((k) => k.length >= 3);

  const enrichedLookalikes: LookalikeLead[] = (
    await Promise.all(
      candidates.slice(0, 10).map(async (cand) => {
        let resolvedDomain = cand.domain || '';
        let resolvedUrl = cand.url;
        let foundEmail: string | null = null;
        let foundPhone: string | null = null;
        let foundWhatsapp: string | null = null;
        let foundInstagram: string | null = cand.instagram;

        // First scan snippet itself for direct email / WhatsApp / phone
        const snip = `${cand.company} ${cand.snippet}`;
        const snipEmail = snip.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        if (snipEmail && !IGNORED_EMAIL_RE.test(snipEmail[0])) foundEmail = snipEmail[0].toLowerCase();
        const snipWa = snip.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\d{10,15})/i);
        if (snipWa) foundWhatsapp = snipWa[1];
        const snipPhone = snip.match(
          /(?:\+234|0)[789][01]\d{8}|(?:\+|00)(?:971|44|1|233|254|27|966|65|61)[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}/,
        );
        if (snipPhone) foundPhone = snipPhone[0].trim();

        // For IG-native candidates without a website yet, run 1 quick Keenable contact lookup to find their storefront / WhatsApp / email
        if (!resolvedDomain && cand.instagram) {
          const handleBare = cand.instagram.replace(/^@/, '');
          const contactHits = await searchKeenable(
            `"${handleBare}" OR "${cand.company}" (website OR whatsapp OR email OR "linktr.ee" OR "bumpa.shop" OR contact)`,
            3,
          );
          for (const ch of contactHits) {
            const text = `${ch.title} ${ch.snippet} ${ch.url}`;
            if (!foundEmail) {
              const em = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
              if (em && !IGNORED_EMAIL_RE.test(em[0])) foundEmail = em[0].toLowerCase();
            }
            if (!foundWhatsapp) {
              const wa = text.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\d{10,15})/i);
              if (wa) foundWhatsapp = wa[1];
            }
            if (!foundPhone) {
              const ph = text.match(
                /(?:\+234|0)[789][01]\d{8}|(?:\+|00)(?:971|44|1|233|254|27|966)[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}/,
              );
              if (ph) foundPhone = ph[0].trim();
            }
            if (!resolvedDomain) {
              try {
                const d = new URL(ch.url).hostname.replace(/^www\./i, '').toLowerCase();
                if (
                  d &&
                  !d.includes('instagram.com') &&
                  !NON_STORE_COMPETITOR_DOMAINS.test(d) &&
                  !isBlockedDirectoryOrNewsDomain(d, ch.url, ch.title)
                ) {
                  resolvedDomain = d;
                  resolvedUrl = ch.url;
                }
              } catch (_) {}
            }
          }
        }

        // Crawl actual web storefront (or exact link-in-bio URL) in parallel
        if (resolvedDomain) {
          const crawlTarget = LINK_IN_BIO_DOMAINS.test(resolvedDomain) ? resolvedUrl : resolvedDomain;
          const crawled = await quickFetchPageText(crawlTarget).catch(() => null);
          if (crawled) {
            if (!foundEmail && crawled.email) {
              const brandSlug = cand.company.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
              if (
                !LINK_IN_BIO_DOMAINS.test(resolvedDomain) ||
                /@(?:gmail|yahoo|outlook|hotmail|icloud|live|proton)\.com$/i.test(crawled.email) ||
                (brandSlug.length >= 3 && crawled.email.toLowerCase().includes(brandSlug))
              ) {
                foundEmail = crawled.email;
              }
            }
            if (!foundWhatsapp && crawled.whatsapp) foundWhatsapp = crawled.whatsapp;
            if (!foundPhone && crawled.phone) foundPhone = crawled.phone;
            if (!foundInstagram && crawled.instagram) foundInstagram = crawled.instagram;
          }
        }

        if (!foundWhatsapp && foundPhone) {
          const digits = foundPhone.replace(/[^0-9]/g, '');
          if (digits.startsWith('0') && digits.length === 11) foundWhatsapp = `234${digits.slice(1)}`;
          else if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) foundWhatsapp = digits;
        }

        const corpus = `${cand.company} ${cand.snippet}`.toLowerCase();
        const kwHits = kwList.filter((kw) => corpus.includes(kw)).length;
        const contactBoost = (foundEmail ? 2 : 0) + (foundWhatsapp ? 2 : 0);
        const similarityScore = Math.min(98, Math.max(76, cand.baseScore + Math.min(3, kwHits) + contactBoost - 1));

        const engineReason =
          cand.sourceEngine === 'exa_similar'
            ? `Exa neural twin of ${dna.businessName}`
            : cand.sourceEngine === 'keenable_ig'
              ? `Lookalike Instagram storefront in ${dna.niche}`
              : cand.sourceEngine === 'exa_neural'
                ? `Semantic match for ${dna.niche}`
                : `Independent storefront matching ${dna.products[0] || dna.niche}`;

        const tailoredOpener = dna.socialProofPitch.replace(/\[Store Name\]/gi, cand.company);

        const inferredLocation = (() => {
          const t = `${resolvedDomain} ${cand.snippet}`;
          if (/\.ng\b|lagos|abuja|lekki|ikeja|nigeria|\+234/i.test(t)) return 'Nigeria';
          if (/\.gh\b|accra|ghana|\+233/i.test(t)) return 'Ghana';
          if (/\.ke\b|nairobi|kenya|\+254/i.test(t)) return 'Kenya';
          if (/\.ae\b|dubai|abu dhabi|uae|\+971/i.test(t)) return 'UAE';
          if (/\.uk\b|london|manchester|\+44/i.test(t)) return 'United Kingdom';
          if (/\.za\b|johannesburg|cape town|\+27/i.test(t)) return 'South Africa';
          return dna.location || 'Global';
        })();

        return {
          company: cand.company,
          domain: resolvedDomain || (foundInstagram ? `instagram.com/${foundInstagram.replace(/^@/, '')}` : cand.url),
          url: resolvedUrl,
          instagram: foundInstagram,
          instagramUrl:
            cand.instagramUrl ||
            (foundInstagram ? `https://www.instagram.com/${foundInstagram.replace(/^@/, '')}/` : null),
          email: foundEmail,
          phone: foundPhone,
          whatsapp: foundWhatsapp,
          location: inferredLocation,
          similarityScore,
          matchReason: engineReason,
          sourceEngine: cand.sourceEngine,
          snippet: cand.snippet || `Lookalike business in ${dna.niche}`,
          tailoredOpener,
        };
      }),
    )
  ).sort((a, b) => {
    const aReach = (a.whatsapp ? 2 : 0) + (a.email ? 2 : 0);
    const bReach = (b.whatsapp ? 2 : 0) + (b.email ? 2 : 0);
    return bReach - aReach || b.similarityScore - a.similarityScore;
  });

  const recordId = `lookalike_${(seedInstagramHandle || seedDomain || input.seedInput)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 48)}_${scope}`;

  const record: LookalikeSearchRecord = {
    id: recordId,
    seedInput: input.seedInput,
    scope,
    includeClientName,
    createdAt: new Date().toISOString(),
    profile: {
      rawInput: input.seedInput,
      handle: seedInstagramHandle ? `@${seedInstagramHandle}` : null,
      instagramUrl: parsedSeed.instagramUrl || (seedInstagramHandle ? `https://www.instagram.com/${seedInstagramHandle}/` : null),
      websiteUrl: seedWebsiteUrl,
      businessName: dna.businessName,
      niche: dna.niche,
      priceTier: dna.priceTier,
      location: dna.location,
      products: dna.products,
      lookalikeKeywords: dna.lookalikeKeywords,
      socialProofPitch: dna.socialProofPitch,
    },
    lookalikes: enrichedLookalikes,
  };

  if (adminFirestore) {
    await adminFirestore
      .collection('admin_autogtm_lookalikes')
      .doc(recordId)
      .set(record, { merge: true })
      .catch(() => {});
  }

  await logZenGtmActivity({
    type: 'discover',
    campaignId: 'lookalike_finder',
    summary: `✨ Cloned ${dna.businessName} → ${enrichedLookalikes.length} lookalike stores`,
    detail: `${dna.niche} (${scope})`,
  });

  return record;
}

// ═════════════════════════════════════════════════════════════════════════════
// 6. OWNER-GMAIL SOCIAL MINER (INSTAGRAM BIO + FACEBOOK PAGES + STOREFRONTS)
//    & LINKEDIN FOUNDER-NAME RESOLVER (FOR $0 M365 CEO EMAIL PERMUTATION)
// ═════════════════════════════════════════════════════════════════════════════

const CAMPAIGN_SOCIAL_KEYWORDS: Record<string, string> = {
  pharmacy_chains: 'pharmacy',
  supermarkets_grocers: 'supermarket',
  wholesale_distributors: 'wholesale distributor',
  electronics_gadgets: 'electronics phone store',
  fashion_boutiques: 'fashion boutique',
  private_schools_academies: 'private school academy',
};

export interface OwnerGmailLead {
  id: string;
  company: string;
  domain: string;
  url: string;
  description: string;
  location: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  instagram: string | null;
  campaign: string;
  campaignId: string;
  contactName: string | null;
  contactRole: string;
  source: 'owner_ig_gmail' | 'owner_fb_gmail' | 'owner_storefront';
  buyingSignals: string[];
  fitScore: number;
  fitBand: 'A' | 'B' | 'C';
  primaryPainPoint: string;
  status: string;
  discoveredAt: string;
  emailCrawledAt: string;
}

export async function huntOwnerGmailsFromSocial(input: {
  campaignId: string;
  campaignTitle: string;
  verticalQuery?: string;
  location?: string;
}): Promise<OwnerGmailLead[]> {
  const locRaw = String(input.location || '').trim();
  const isGlobal = !locRaw || /^global$/i.test(locRaw);
  const cityToken = isGlobal ? '' : locRaw.split(',')[0].trim();
  const kw =
    CAMPAIGN_SOCIAL_KEYWORDS[input.campaignId] ||
    String(input.verticalQuery || input.campaignTitle || 'retail store').trim().split(/\s+/).slice(0, 2).join(' ');

  trackCampaignApiUsage(input.campaignId, 'keenable', 4).catch(() => {});

  // 4 Clean Natural Keenable Queries IN PARALLEL (empirically proven on Keenable — zero heavy nested Boolean!)
  const [directGmailHits, igHits, fbHits, storeHits] = await Promise.all([
    searchKeenable(`${kw} ${cityToken} "@gmail.com" whatsapp`.replace(/\s+/g, ' ').trim(), 10),
    searchKeenable(`instagram ${kw} ${cityToken} "@gmail.com"`.replace(/\s+/g, ' ').trim(), 8),
    searchKeenable(`facebook ${kw} ${cityToken} "@gmail.com"`.replace(/\s+/g, ' ').trim(), 8),
    searchKeenable(`site:bumpa.shop ${kw} ${cityToken}`.replace(/\s+/g, ' ').trim(), 6),
  ]);

  const seenEmails = new Set<string>();
  const seenKeys = new Set<string>();
  const nowIso = new Date().toISOString();

  type RawHit = {
    hit: { url: string; title: string; snippet: string };
    source: OwnerGmailLead['source'];
  };
  const combinedHits: RawHit[] = [
    ...directGmailHits.map((hit) => ({ hit, source: 'owner_storefront' as const })),
    ...igHits.map((hit) => ({ hit, source: 'owner_ig_gmail' as const })),
    ...fbHits.map((hit) => ({ hit, source: 'owner_fb_gmail' as const })),
    ...storeHits.map((hit) => ({ hit, source: 'owner_storefront' as const })),
  ];

  const results: OwnerGmailLead[] = [];

  // Process up to 18 hits in parallel (only quick-crawl up to 8 non-social sites missing email, with 3.5s hard cap)
  let crawlBudget = 8;
  const settled = await Promise.all(
    combinedHits.slice(0, 18).map(async ({ hit, source }) => {
      try {
        const u = new URL(hit.url);
        const host = u.hostname.replace(/^www\./i, '').toLowerCase();
        if (NON_STORE_COMPETITOR_DOMAINS.test(host) || isBlockedDirectoryOrNewsDomain(host, hit.url, hit.title)) {
          if (!host.includes('instagram.com') && !host.includes('facebook.com')) return null;
        }
        const text = `${hit.title} ${hit.snippet} ${hit.url}`;

        // Extract real owner personal/business email (prioritizing @gmail.com directly from bio/contact!)
        const emails = (text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])
          .map((e) => e.toLowerCase())
          .filter((e) => !IGNORED_EMAIL_PATTERN_SOCIAL.test(e));
        let ownerEmail =
          emails.find((e) => /@(?:gmail|yahoo|outlook|hotmail|icloud)\.com$/i.test(e)) || emails[0] || null;

        // Extract WhatsApp / international phone directly from bio/snippet
        const waMatch = text.match(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(\d{10,15})/i);
        const phoneMatch = text.match(
          /(?:\+234|0)[789][01]\d{8}|(?:\+|00)(?:971|44|1|233|254|27|966|65|61)[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}/,
        );
        let whatsapp = waMatch ? waMatch[1] : null;
        let phone = phoneMatch ? phoneMatch[0].trim() : null;

        // If this is a real non-social store website and snippet missed email, crawl quickly with 3.5s cap!
        if (!ownerEmail && !host.includes('instagram.com') && !host.includes('facebook.com') && crawlBudget > 0) {
          crawlBudget--;
          const crawled = await Promise.race([
            quickFetchPageText(hit.url).catch(() => null),
            new Promise<null>((r) => setTimeout(() => r(null), 3500)),
          ]);
          if (crawled) {
            if (!ownerEmail && crawled.email && !IGNORED_EMAIL_PATTERN_SOCIAL.test(crawled.email)) {
              ownerEmail = crawled.email;
            }
            if (!whatsapp && crawled.whatsapp) whatsapp = crawled.whatsapp;
            if (!phone && crawled.phone) phone = crawled.phone;
          }
        }

        if (!whatsapp && phone) {
          const digits = phone.replace(/[^0-9]/g, '');
          if (digits.startsWith('0') && digits.length === 11) whatsapp = `234${digits.slice(1)}`;
          else if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) whatsapp = digits;
        }

        // Extract Instagram handle from URL OR from title pattern `(@handle)` (catches Reels/Posts too!)
        let igHandle: string | null = null;
        const titleHandle = hit.title.match(/\(@([a-zA-Z0-9._]{2,30})\)/);
        if (titleHandle) {
          igHandle = `@${titleHandle[1].toLowerCase()}`;
        } else if (host.includes('instagram.com')) {
          const hm = hit.url.match(/instagram\.com\/([a-zA-Z0-9._]{2,30})(?:\/|\?|$)/i);
          if (hm && !/^(?:p|reel|reels|explore|stories|accounts|tags|tv|direct)$/i.test(hm[1])) {
            igHandle = `@${hm[1].toLowerCase()}`;
          }
        }

        // Must have at least an Owner Email OR a WhatsApp number (never save empty shells!)
        if (!ownerEmail && !whatsapp) return null;

        const rawTitle = stripMarkdownNoise(hit.title)
          .replace(/\(@[^)]+\).*$/i, '')
          .replace(/^(?:contact\s+us|contact|welcome\s+to|home)\s*[-–—|:]?\s*/i, '')
          .replace(/[•|–—-]\s*(?:Instagram|Facebook|Posts|Photos|Home|About|Contact).*$/i, '')
          .trim();
        const company =
          rawTitle.length >= 2 && rawTitle.length <= 65
            ? rawTitle
            : igHandle
              ? igHandle.replace(/^@/, '').replace(/[._]+/g, ' ')
              : host;

        if (/^(?:instagram|facebook|bumpa|paystack|flutterwave|login|sign up|home|contact)$/i.test(company)) return null;

        const inferredLoc = (() => {
          const lower = text.toLowerCase();
          if (/\blagos|abuja|lekki|ikeja|port harcourt|kano|ibadan|nigeria|\+234\b/i.test(lower)) return 'Nigeria';
          if (/\baccra|kumasi|ghana|\+233\b/i.test(lower)) return 'Ghana';
          if (/\bnairobi|mombasa|kenya|\+254\b/i.test(lower)) return 'Kenya';
          if (/\bdubai|abu dhabi|sharjah|uae|\+971\b/i.test(lower)) return 'Dubai, UAE';
          if (/\blondon|manchester|birmingham|uk|\+44\b/i.test(lower)) return 'United Kingdom';
          if (/\bjohannesburg|cape town|south africa|\+27\b/i.test(lower)) return 'South Africa';
          if (/\btoronto|canada\b/i.test(lower)) return 'Canada';
          return !isGlobal ? locRaw : 'Global';
        })();

        const slug = (ownerEmail || company).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 56);
        const id = `${input.campaignId}_own_${slug}`;
        const displayDomain =
          host === 'instagram.com' && igHandle
            ? `instagram.com/${igHandle.replace(/^@/, '')}`
            : host === 'facebook.com'
              ? `facebook.com/${company.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24)}`
              : host;

        const isGmail = Boolean(ownerEmail && /@gmail\.com$/i.test(ownerEmail));
        const lead: OwnerGmailLead = {
          id,
          company,
          domain: displayDomain,
          url: hit.url,
          description:
            stripMarkdownNoise(hit.snippet).slice(0, 220) ||
            `Owner-managed ${input.campaignTitle} store discovered directly via ${source}.`,
          location: inferredLoc,
          email: ownerEmail,
          phone,
          whatsapp,
          instagram: igHandle,
          campaign: input.campaignTitle,
          campaignId: input.campaignId,
          contactName: null,
          contactRole: 'Store Owner / Founder',
          source,
          buyingSignals: [
            isGmail
              ? `👑 Direct Owner Gmail: ${ownerEmail} (owner-monitored inbox — zero receptionist gatekeeper!)`
              : `🏪 Direct Owner Storefront Contact extracted from ${displayDomain}`,
            ...(whatsapp ? [`💬 Direct Owner WhatsApp (+${whatsapp}) — ready for 1-tap no-link opener or Double-Tap`] : []),
          ],
          fitScore: isGmail && whatsapp ? 97 : isGmail ? 95 : 92,
          fitBand: 'A',
          primaryPainPoint: `Owner-operated ${input.campaignTitle.toLowerCase()} managing walk-in sales, WhatsApp/IG orders & staff stock checks`,
          status: 'auto_discovered',
          discoveredAt: nowIso,
          emailCrawledAt: nowIso,
        };
        return lead;
      } catch {
        return null;
      }
    }),
  );

  for (const lead of settled) {
    if (!lead) continue;
    if (lead.email && seenEmails.has(lead.email)) continue;
    const dedupeKey = lead.email || `${lead.domain}_${lead.company.toLowerCase().slice(0, 20)}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    if (lead.email) seenEmails.add(lead.email);
    results.push(lead);
  }

  return results.slice(0, 18);
}

const IGNORED_EMAIL_PATTERN_SOCIAL =
  /(?:wix|wordpress|sentry|example|schema|github|cloudflare|google|privacy|terms|domain|noreply|no-reply|donotreply|webmaster|mailer-daemon|postmaster|support@instagram|support@facebook|^(?:complaints|governance|dpo|legal|abuse|reservations?|admissions?|hr|careers|jobs)@|\.(?:png|jpg|jpeg|gif|svg|webp|css|js)$)/i;

const GENERIC_NON_HUMAN_FIRST_NAMES = new Set([
  'the', 'our', 'new', 'best', 'top', 'store', 'shop', 'pharmacy', 'supermarket', 'market', 'group',
  'limited', 'ltd', 'inc', 'llc', 'plc', 'company', 'nigeria', 'lagos', 'abuja', 'dubai', 'london',
  'managing', 'director', 'founder', 'owner', 'chief', 'executive', 'officer', 'contact', 'about',
  'team', 'admin', 'sales', 'info', 'hello', 'support', 'linkedin', 'profile', 'profiles', 'view',
]);

/**
 * Multi-Source Executive Finder (Amplemarket Emulation at $0):
 * 1) Public LinkedIn Founder / MD / CEO / Owner / Superintendent Pharmacist profiles
 * 2) Public Web / Press / About-Us leadership snippets parsed via Cerebras + Groq (zero hallucination)
 * Used to upgrade generic `info@` M365 stores into direct `first@domain` Boss emails for $0!
 */
export async function discoverFounderNameForCompany(
  company: string,
  domain: string,
  campaignId?: string,
): Promise<{ firstName: string; lastName: string; fullName: string; role: string } | null> {
  const cleanComp = String(company || '').trim();
  const cleanDom = String(domain || '').replace(/^www\./i, '').toLowerCase();
  if (!cleanComp || cleanComp.length < 3) return null;

  trackCampaignApiUsage(campaignId || 'founder_finder', 'keenable', 3).catch(() => {});
  // 3 Clean Natural Keenable Queries IN PARALLEL (LinkedIn Founder + LinkedIn MD/CEO + Web Leadership Press)
  const [liHits, ceoHits, webLeadershipHits] = await Promise.all([
    searchKeenable(`linkedin founder "${cleanComp}"`, 5),
    searchKeenable(`linkedin "managing director" OR CEO OR owner "${cleanComp}"`, 5),
    searchKeenable(`"${cleanComp}" founder OR "managing director" OR "chief executive" OR "superintendent pharmacist"`, 5),
  ]);

  const compWord =
    cleanComp
      .toLowerCase()
      .split(/\s+/)
      .find((w) => w.length >= 4 && !/^(?:pharmacy|supermarket|group|limited|store|clinic|stores|nigeria|global|international|enterprise|enterprises|ventures|academy|school)$/.test(w)) ||
    cleanComp.toLowerCase().split(/\s+/)[0] ||
    '';
  const domRoot = cleanDom.split('.')[0] || '';

  // PASS 1: Deterministic LinkedIn `/in/` Profile Parser (fastest, highest precision)
  for (const hit of [...liHits, ...ceoHits]) {
    if (!/linkedin\.com\/in\//i.test(hit.url)) continue;
    const titleClean = stripMarkdownNoise(hit.title)
      .replace(/^(?:Dr\.?|Pharm\.?|Chief|Engr\.?|Alhaji|Alhaja|Mrs?\.?|Ms\.?|Prof\.?|Barr\.?|Pastor|Rev\.?)\s+/i, '')
      .trim();
    const m = titleClean.match(/^([A-Z][a-z]{1,18})\s+([A-Z][a-z'\-]{1,22})(?:\s+[A-Z][a-z'\-]{1,18})?(?:\s*[-–—|]\s*(.+?))?$/);
    if (!m) continue;
    const firstName = m[1].trim();
    const lastName = m[2].trim();
    if (
      GENERIC_NON_HUMAN_FIRST_NAMES.has(firstName.toLowerCase()) ||
      GENERIC_NON_HUMAN_FIRST_NAMES.has(lastName.toLowerCase())
    ) {
      continue;
    }
    const combined = `${titleClean} ${hit.snippet}`.toLowerCase();
    const mentionsCompany =
      (compWord.length >= 3 && combined.includes(compWord)) ||
      (domRoot.length >= 4 && combined.includes(domRoot));
    if (!mentionsCompany) continue;

    const roleText = `${m[3] || ''} ${stripMarkdownNoise(hit.snippet).slice(0, 180)}`;
    const roleMatch = roleText.match(
      /(Co-?Founder|Founder|Managing Director|Chief Executive Officer|CEO|Owner|Superintendent Pharmacist|Operations Director|Head of Retail|General Manager|Proprietor|Director)/i,
    );
    return {
      firstName,
      lastName,
      fullName: `${firstName} ${lastName}`,
      role: roleMatch ? roleMatch[1] : 'Managing Director / Leadership',
    };
  }

  // PASS 2: Extract real Founder / MD / CEO from Web / Press / Leadership snippets via Cerebras + Groq (strict zero-hallucination!)
  const evidenceSnippets = [...webLeadershipHits, ...liHits, ...ceoHits]
    .filter((h) => {
      const c = `${h.title} ${h.snippet}`.toLowerCase();
      return (compWord.length >= 3 && c.includes(compWord)) || (domRoot.length >= 4 && c.includes(domRoot));
    })
    .slice(0, 5)
    .map((h) => `${stripMarkdownNoise(h.title)}: ${stripMarkdownNoise(h.snippet).slice(0, 220)}`)
    .join('\n');

  if (evidenceSnippets.length >= 40) {
    const llm = await fastJsonCompletion<{ firstName?: string | null; lastName?: string | null; role?: string | null }>({
      system:
        'Extract the REAL human Founder, Owner, CEO, Managing Director, or Superintendent Pharmacist explicitly named in the evidence for this exact company. NEVER guess or invent a name! If no specific person is clearly named as leader of this company, return {"firstName":null,"lastName":null,"role":null}. Strip titles like Dr./Pharm./Chief/Alhaji. Return JSON only.',
      user: `Company: ${cleanComp} (${cleanDom})\n\nEvidence:\n${evidenceSnippets}`,
      temperature: 0.0,
      maxTokens: 100,
      timeoutMs: 4500,
      campaignId: campaignId || 'founder_finder',
    });
    const fn = String(llm.parsed?.firstName || '').replace(/[^a-zA-Z'\-]/g, '').trim();
    const ln = String(llm.parsed?.lastName || '').replace(/[^a-zA-Z'\-]/g, '').trim();
    if (
      llm.ok &&
      fn.length >= 2 &&
      ln.length >= 2 &&
      !GENERIC_NON_HUMAN_FIRST_NAMES.has(fn.toLowerCase()) &&
      !GENERIC_NON_HUMAN_FIRST_NAMES.has(ln.toLowerCase()) &&
      evidenceSnippets.toLowerCase().includes(fn.toLowerCase()) &&
      evidenceSnippets.toLowerCase().includes(ln.toLowerCase())
    ) {
      return {
        firstName: fn,
        lastName: ln,
        fullName: `${fn} ${ln}`,
        role: String(llm.parsed?.role || 'Founder / Managing Director').slice(0, 48),
      };
    }
  }

  return null;
}

