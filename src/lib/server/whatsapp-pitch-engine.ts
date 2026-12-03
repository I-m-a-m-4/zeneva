import { fastJsonCompletion } from './fast-llm';
import { trackCampaignApiUsage } from './zengtm-campaigns';

export type WhatsAppPitchStyle = 'safeway_direct' | 'two_step_confirm';

export interface ScrapedStoreEvidence {
  fetchedUrls: string[];
  pageTitle: string | null;
  pricesFound: string[];
  offeringsFound: string[];
  branchHints: string[];
  detectedPlatform: string | null;
  observedGapHint: string;
  rawExcerpt: string;
}

export interface CompellingWhatsAppPitch {
  directPitch: string;
  touch1Confirm: string;
  touch2AfterConfirm: string;
  step3DemoReply: string;
  evidenceSummary: string[];
  observedGap: string;
  provider: string;
  scrapedSite: boolean;
}

const ZENEVA_DEMO_VIDEO_BASE = 'https://zeneva.space/for';

function getKeenableKey(): string {
  return (
    process.env.KEENABLE_API_KEY ||
    'keen_kqhdlpkqgu_781465465df47950e21bcecc9b6890da7c2ce92c5f83bd06e1fb7c364202a6dd'
  ).trim();
}

async function fetchKeenableStoreSnippets(
  companyName: string,
  domain: string,
  location: string,
): Promise<{ text: string; titles: string[]; urls: string[] }> {
  const apiKey = getKeenableKey();
  if (!apiKey) return { text: '', titles: [], urls: [] };
  const city = (location || 'Nigeria').split(',')[0].trim();
  const query = domain
    ? `(site:${domain} OR "${companyName}") (₦ OR NGN OR price OR products OR services OR branches OR ${city})`
    : `"${companyName}" ${city} (₦ OR NGN OR products OR services OR store OR branches)`;
  try {
    const res = await fetch('https://api.keenable.ai/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'X-Keenable-Title': 'Zeneva-WA-Research',
      },
      body: JSON.stringify({ query, max_results: 6 }),
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { text: '', titles: [], urls: [] };
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    const titles: string[] = [];
    const urls: string[] = [];
    const chunks: string[] = [];
    for (const r of list) {
      if (r?.url) urls.push(String(r.url));
      if (r?.title) titles.push(String(r.title).trim());
      const snip = String(r?.snippet || r?.content || r?.description || '').trim();
      if (snip) chunks.push(`${r?.title || ''}: ${snip}`);
    }
    trackCampaignApiUsage('whatsapp_outreach', 'keenable', 1).catch(() => {});
    return {
      text: chunks.join(' | ').slice(0, 2400),
      titles: titles.slice(0, 6),
      urls: urls.slice(0, 4),
    };
  } catch {
    return { text: '', titles: [], urls: [] };
  }
}

function getWatGreeting(): 'Good morning' | 'Good afternoon' | 'Good evening' {
  // Lagos / West Africa Time (UTC+1)
  const watHour = (new Date().getUTCHours() + 1) % 24;
  if (watHour < 12) return 'Good morning';
  if (watHour < 17) return 'Good afternoon';
  return 'Good evening';
}

function stripAllLinks(text: string): string {
  return String(text || '')
    .replace(/https?:\/\/[^\s)]+/gi, '')
    .replace(/\bwww\.[^\s)]+/gi, '')
    .replace(/\bzeneva\.space(?:\/[^\s)]*)?/gi, 'Zeneva')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim();
}

function cleanDomain(raw?: string | null): string {
  const s = String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .split('?')[0]
    .toLowerCase();
  if (!s || !s.includes('.')) return '';
  if (/(?:instagram\.com|facebook\.com|linkedin\.com|twitter\.com|x\.com|tiktok\.com|wa\.me|whatsapp\.com|google\.com|linktr\.ee)/i.test(s)) {
    return '';
  }
  return s;
}

function extractPricesFromText(text: string): string[] {
  const matches = [
    ...(text.match(/(?:₦|NGN\s?|N\s?)\d{1,3}(?:,\d{3})+(?:\.\d{2})?/gi) || []),
    ...(text.match(/(?:₦|NGN\s?)\d{4,7}/gi) || []),
    ...(text.match(/(?:\$|USD\s?|£|AED\s?)\d{1,3}(?:,\d{3})*(?:\.\d{2})?/gi) || []),
  ];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const m of matches) {
    const norm = m.replace(/\s+/g, '').replace(/^NGN/i, '₦').replace(/^N(?=\d)/i, '₦');
    if (seen.has(norm)) continue;
    seen.add(norm);
    clean.push(norm);
    if (clean.length >= 6) break;
  }
  return clean;
}

function extractOfferingsFromHtml(html: string, plainText: string): string[] {
  const items: string[] = [];
  const seen = new Set<string>();
  const junkRe =
    /^(?:home|about|about us|contact|contact us|shop|cart|checkout|login|sign in|register|account|my account|search|menu|blog|faq|faqs|privacy|terms|shipping|returns|subscribe|newsletter|follow us|copyright|all rights reserved|read more|learn more|view all|add to cart|buy now|quick view|featured|categories|products|services|welcome|skip to content|close|open)$/i;

  // Pull headings (h1-h3), product titles, and meta descriptions first
  const tagMatches = [
    ...html.matchAll(/<(?:h1|h2|h3|h4)[^>]*>([\s\S]{3,110}?)<\/(?:h1|h2|h3|h4)>/gi),
    ...html.matchAll(/class="[^"]*(?:product[-_]?title|card[-_]?title|service[-_]?title|item[-_]?name)[^"]*"[^>]*>([\s\S]{3,100}?)<\//gi),
  ];

  for (const m of tagMatches) {
    const raw = m[1]
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#8358;/g, '₦')
      .replace(/&#x20A6;/gi, '₦')
      .replace(/&[a-z#0-9]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (raw.length < 4 || raw.length > 75) continue;
    if (junkRe.test(raw)) continue;
    if (/^(?:₦|\$|£)?\d[\d,.\s]*$/.test(raw)) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(raw);
    if (items.length >= 8) break;
  }

  // Fallback: pull meta description sentence fragments if headings were sparse
  if (items.length < 3) {
    const metaDesc = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{20,260})["']/i)?.[1];
    if (metaDesc) {
      const cleaned = metaDesc.replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      if (cleaned && !seen.has(cleaned.toLowerCase())) {
        items.push(cleaned.slice(0, 120));
      }
    }
  }

  if (items.length === 0 && plainText.length > 40) {
    items.push(plainText.slice(0, 120).trim());
  }

  return items.slice(0, 8);
}

function extractBranchHints(plainText: string): string[] {
  const hints: string[] = [];
  const multi = plainText.match(/\b(\d{1,2}\+?\s*(?:branches|locations|stores|outlets|pharmacies|showrooms))\b/i);
  if (multi) hints.push(multi[1]);
  const areas = [
    'Victoria Island', 'Lekki', 'Ikoyi', 'Ikeja', 'Surulere', 'Yaba', 'Ajah', 'Gbagada', 'Festac', 'Magodo',
    'Wuse', 'Maitama', 'Gwarinpa', 'Garki', 'Asokoro', 'Jabi', 'Utako',
    'Port Harcourt', 'GRA', 'Ibadan', 'Kano', 'Enugu', 'Kaduna', 'Benin City', 'Warri', 'Uyo', 'Abeokuta',
    'Accra', 'Nairobi', 'Dubai',
  ];
  const foundAreas = areas.filter((a) => new RegExp(`\\b${a}\\b`, 'i').test(plainText));
  if (foundAreas.length >= 2) {
    hints.push(`Locations mentioned: ${foundAreas.slice(0, 4).join(', ')}`);
  } else if (foundAreas.length === 1) {
    hints.push(`Area: ${foundAreas[0]}`);
  }
  return hints;
}

function detectPlatformAndGap(
  html: string,
  plainText: string,
  campaignTitle: string,
  detectedSoftware?: string | null,
  detectedTechStack?: string[],
): { platform: string | null; gapHint: string } {
  const lowerHtml = html.toLowerCase();
  const lowerText = plainText.toLowerCase();
  const vertical = `${campaignTitle} ${lowerText}`.toLowerCase();

  let platform: string | null = detectedSoftware || detectedTechStack?.[0] || null;
  if (!platform) {
    if (lowerHtml.includes('bumpa') || lowerHtml.includes('getbumpa')) platform = 'Bumpa';
    else if (lowerHtml.includes('shopify')) platform = 'Shopify';
    else if (lowerHtml.includes('woocommerce') || lowerHtml.includes('wp-content')) platform = 'WooCommerce';
    else if (lowerHtml.includes('flutterwave.com/store')) platform = 'Flutterwave Store';
    else if (lowerHtml.includes('paystack.shop')) platform = 'Paystack Storefront';
    else if (lowerHtml.includes('loyverse')) platform = 'Loyverse';
  }

  const hasWhatsAppOrderBtn =
    /wa\.me\/|api\.whatsapp\.com\/send|order\s+on\s+whatsapp|chat\s+to\s+order/i.test(lowerHtml);
  const hasCartCheckout = /add to cart|woocommerce-cart|shopify-checkout|checkout/i.test(lowerHtml);

  if (/pharmacy|chemist|pharmaceutical|drug|rx|clinic|dermatolog|medplus|healthplus/i.test(vertical)) {
    return {
      platform,
      gapHint:
        'managing prescriptions, imported skincare & OTC stock with batch/expiry dates and branch transfers — one missed expiry, stock mismatch, or unlogged cashier void quietly eats margin every week',
    };
  }
  if (/supermarket|grocery|grocer|minimart|mart|provisions/i.test(vertical)) {
    return {
      platform,
      gapHint:
        'managing fast-moving aisles across hundreds of daily SKUs where manual stock counts, branch reconciliation, and unlogged cashier voids/discounts quietly leak daily margin',
    };
  }
  if (/electronic|phone|gadget|laptop|solar|inverter|appliance|computer/i.test(vertical)) {
    return {
      platform,
      gapHint:
        'high-ticket electronics where every unit needs IMEI/serial tracking, instant thermal/WhatsApp warranty receipts, and strict cashier audit trails so nothing walks out unaccounted',
    };
  }
  if (/wholesale|distributor|bulk|fmcg|supply|trading/i.test(vertical)) {
    return {
      platform,
      gapHint:
        'carton-to-piece bulk stock, B2B credit invoices, and customer debt balances that easily drift out of sync when tracked across spreadsheets or separate books',
    };
  }
  if (hasWhatsAppOrderBtn && !hasCartCheckout) {
    return {
      platform,
      gapHint:
        'orders are handled through WhatsApp/DMs alongside walk-in sales — so live stock, receipts, and daily profit have to be reconciled by hand',
    };
  }
  if (platform) {
    return {
      platform,
      gapHint:
        `online orders run on ${platform}, while in-store walk-in sales, live branch inventory, thermal receipts, and cashier audit logs still sit disconnected`,
    };
  }
  return {
    platform,
    gapHint:
      'walk-in counter sales, stock levels across shelves/branches, WhatsApp orders, and end-of-day cashier balancing still have to be reconciled manually',
  };
}

/**
 * Fast, $0 live inspection of a lead's actual website (homepage + shop/services/about)
 * so the WhatsApp pitch names REAL products, REAL prices, and REAL branches — never generic fluff!
 */
export async function scrapeStoreEvidenceForWhatsApp(params: {
  companyName: string;
  domain?: string | null;
  url?: string | null;
  description?: string | null;
  location?: string | null;
  campaignTitle?: string | null;
  detectedSoftware?: string | null;
  detectedTechStack?: string[];
  buyingSignals?: string[];
}): Promise<ScrapedStoreEvidence> {
  const dom = cleanDomain(params.domain || params.url);
  const fetchedUrls: string[] = [];
  let combinedHtml = '';
  let combinedText = '';
  let pageTitle: string | null = null;

  if (dom) {
    const candidateUrls = [
      params.url && /^https?:\/\//i.test(params.url) && cleanDomain(params.url) === dom
        ? params.url
        : `https://${dom}`,
      `https://${dom}/shop`,
      `https://${dom}/products`,
      `https://${dom}/services`,
      `https://${dom}/about`,
    ];
    const uniqueTargets = Array.from(new Set(candidateUrls)).slice(0, 4);

    const settled = await Promise.allSettled(
      uniqueTargets.map(async (targetUrl) => {
        const res = await fetch(targetUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(3200),
        });
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('text/html') && !ct.includes('text/plain')) return null;
        const html = (await res.text()).slice(0, 95_000);
        return { url: targetUrl, html };
      }),
    );

    for (const s of settled) {
      if (s.status !== 'fulfilled' || !s.value) continue;
      fetchedUrls.push(s.value.url);
      const html = s.value.html;
      combinedHtml += `\n${html}`;
      if (!pageTitle) {
        const tm = html.match(/<title[^>]*>([^<]{3,140})<\/title>/i)?.[1];
        if (tm) {
          pageTitle = tm
            .replace(/&amp;/g, '&')
            .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, '-')
            .replace(/\s+/g, ' ')
            .trim();
        }
      }
      const stripped = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&#8358;|&#x20A6;/gi, '₦')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      combinedText += ` ${stripped.slice(0, 2200)}`;
    }
  }

  // If direct fetch was blocked by Cloudflare/bot-wall (or no website), pull live indexed
  // store pages, prices & offerings via Keenable so pitches ALWAYS cite real business facts!
  let keenableTitles: string[] = [];
  if (fetchedUrls.length === 0 || combinedText.length < 250) {
    const keen = await fetchKeenableStoreSnippets(
      params.companyName,
      dom,
      params.location || 'Nigeria',
    );
    if (keen.text) {
      combinedText = `${combinedText} ${keen.text}`.trim();
      keenableTitles = keen.titles;
      for (const u of keen.urls) {
        if (!fetchedUrls.includes(u)) fetchedUrls.push(u);
      }
    }
  }

  const fallbackContext = [
    params.description || '',
    ...(params.buyingSignals || []),
    params.location || '',
  ]
    .filter(Boolean)
    .join(' | ');

  const fullTextForExtraction = `${combinedText} ${fallbackContext}`.trim();
  const pricesFound = extractPricesFromText(fullTextForExtraction);
  const htmlOfferings = extractOfferingsFromHtml(combinedHtml, fullTextForExtraction);
  const offeringJunkRe =
    /\b(?:newsletter|sign up|signup|subscribe|log ?in|register|cookie|privacy|terms|copyright|all rights|glovo|jumia food|chowdeck|bolt food|download (?:the )?app|follow us|limited|ltd|plc|inc\.?)\b/i;
  const companyLower = params.companyName.toLowerCase();
  const offeringsFound = Array.from(
    new Set([
      ...htmlOfferings,
      ...keenableTitles
        .map((t) => t.split(/\s+[|\-–—]\s+/)[0].trim())
        .filter((t) => t.length >= 4 && t.length <= 65),
    ]),
  )
    .filter((o) => !offeringJunkRe.test(o))
    .filter((o) => !companyLower.includes(o.toLowerCase()) && !o.toLowerCase().includes(companyLower))
    .slice(0, 8);
  const branchHints = extractBranchHints(fullTextForExtraction);
  const { platform, gapHint } = detectPlatformAndGap(
    combinedHtml,
    fullTextForExtraction,
    params.campaignTitle || '',
    params.detectedSoftware,
    params.detectedTechStack,
  );

  return {
    fetchedUrls,
    pageTitle,
    pricesFound,
    offeringsFound,
    branchHints,
    detectedPlatform: platform,
    observedGapHint: gapHint,
    rawExcerpt: fullTextForExtraction.slice(0, 2600),
  };
}

function buildGroundedFallbackPitches(params: {
  companyName: string;
  recipientName?: string | null;
  location?: string | null;
  campaignTitle?: string | null;
  evidence: ScrapedStoreEvidence;
  leadId?: string;
}): CompellingWhatsAppPitch {
  const greeting = getWatGreeting();
  const city = (params.location || 'Nigeria').split(',')[0].trim();
  const verticalRaw = (params.campaignTitle || 'retail').toLowerCase();
  const verticalNoun = verticalRaw.includes('pharmac')
    ? 'pharmacies'
    : verticalRaw.includes('supermarket') || verticalRaw.includes('grocer')
      ? 'supermarkets'
      : verticalRaw.includes('electronic') || verticalRaw.includes('phone')
        ? 'electronics & gadget stores'
        : verticalRaw.includes('wholesale')
          ? 'wholesale distributors'
          : verticalRaw.includes('fashion') || verticalRaw.includes('boutique') || verticalRaw.includes('skincare')
            ? 'boutiques & skincare stores'
            : 'retail stores';

  const topOfferings = params.evidence.offeringsFound
    .filter((o) => o.length <= 55 && !o.toLowerCase().includes(params.companyName.toLowerCase()))
    .slice(0, 2);
  const priceSnippet =
    params.evidence.pricesFound.length >= 2
      ? `priced around ${params.evidence.pricesFound[0]}–${params.evidence.pricesFound[1]}`
      : params.evidence.pricesFound.length === 1
        ? `around ${params.evidence.pricesFound[0]}`
        : '';

  const proofLine =
    topOfferings.length > 0
      ? `I looked at ${params.companyName} — your catalog stands out (${topOfferings.join(', ')}${priceSnippet ? ` ${priceSnippet}` : ''})`
      : params.evidence.branchHints.length > 0
        ? `I looked at ${params.companyName} (${params.evidence.branchHints[0]})`
        : `I looked at ${params.companyName} in ${city}`;

  const solutionPicture = verticalRaw.includes('pharmac')
    ? 'a clean multi-branch pharmacy POS & inventory system that tracks batch expiry, syncs stock transfers across outlets, flags cashier voids automatically, and sends WhatsApp receipts directly to patients'
    : verticalRaw.includes('electronic') || verticalRaw.includes('phone')
      ? 'a clean store POS & inventory system with IMEI/serial tracking, instant WhatsApp warranty receipts, and strict cashier audit trails so every high-ticket unit is accounted for'
      : verticalRaw.includes('wholesale')
        ? 'a clean POS & inventory system that handles carton-to-piece stock, B2B credit invoices, and customer debt tracking smoothly from your phone or counter PC'
        : 'a clean POS & inventory system that keeps live stock, multi-branch sales, WhatsApp/thermal receipts, and cashier audit logs in one place you can check from your phone';

  const firstName = params.recipientName ? params.recipientName.split(' ')[0] : '';
  const salutation = firstName ? `${greeting} ${firstName}` : greeting;

  const touch1Confirm = `${salutation}, is this the official WhatsApp line for ${params.companyName}${city && city !== 'Global' && city !== 'Nigeria' ? ` in ${city}` : ''}?`;

  const corePitchBody = `${proofLine}, and noticed ${params.evidence.observedGapHint}. I build Zeneva specifically for ${verticalNoun} like yours — ${solutionPicture}. I have a short 60-second demo video showing how a store like yours runs it — would you like to see it?`;

  const directPitch = stripAllLinks(`${salutation}, Bello here. ${corePitchBody}`);
  const touch2AfterConfirm = stripAllLinks(`${greeting}, thank you for confirming. ${corePitchBody}`);

  const auditLink = params.leadId
    ? `${ZENEVA_DEMO_VIDEO_BASE}/${encodeURIComponent(params.leadId)}?company=${encodeURIComponent(params.companyName)}&sector=${encodeURIComponent(params.campaignTitle || 'Retail')}`
    : 'https://zeneva.space/download';

  const step3DemoReply = `Thank you! Here is the quick 60-second walkthrough tailored for ${params.companyName}: ${auditLink} — if you like what you see, I can import your current product sheet into a free workspace for your team in 3 minutes.`;

  const evidenceSummary: string[] = [];
  if (params.evidence.fetchedUrls.length > 0) evidenceSummary.push(`Inspected live site (${params.evidence.fetchedUrls.length} pg)`);
  if (params.evidence.pricesFound.length > 0) evidenceSummary.push(`Prices: ${params.evidence.pricesFound.slice(0, 3).join(', ')}`);
  if (topOfferings.length > 0) evidenceSummary.push(`Items: ${topOfferings.join(' • ')}`);
  if (params.evidence.branchHints.length > 0) evidenceSummary.push(params.evidence.branchHints[0]);
  if (params.evidence.detectedPlatform) evidenceSummary.push(`Stack: ${params.evidence.detectedPlatform}`);

  return {
    directPitch,
    touch1Confirm: stripAllLinks(touch1Confirm),
    touch2AfterConfirm,
    step3DemoReply,
    evidenceSummary,
    observedGap: params.evidence.observedGapHint,
    provider: 'grounded_template',
    scrapedSite: params.evidence.fetchedUrls.length > 0,
  };
}

/**
 * Generates a Safeway-style, hyper-compelling WhatsApp outreach suite grounded in
 * REAL facts scraped from the prospect's actual business website/profile.
 *
 * The 4-Beat Conversion Formula:
 * 1. Proof You Actually Looked (real products, real prices, real branches — never fabricated)
 * 2. Concrete Operational / Revenue Gap Observed
 * 3. Tangible Picture of What Zeneva Fixes (1 clean sentence, zero hype buzzwords)
 * 4. Zero-Friction Permission CTA ("I have a short 60-second demo video — would you like to see it?")
 *
 * STRICT ANTI-BAN: ZERO links in Touch 1 or Direct Pitch.
 */
export async function craftCompellingWhatsAppPitch(params: {
  leadId?: string;
  companyName: string;
  domain?: string | null;
  url?: string | null;
  recipientName?: string | null;
  location?: string | null;
  campaignTitle?: string | null;
  description?: string | null;
  detectedSoftware?: string | null;
  detectedTechStack?: string[];
  buyingSignals?: string[];
  primaryPainPoint?: string | null;
  skipLiveScrape?: boolean;
}): Promise<CompellingWhatsAppPitch> {
  const evidence: ScrapedStoreEvidence = params.skipLiveScrape
    ? {
        fetchedUrls: [],
        pageTitle: null,
        pricesFound: extractPricesFromText(`${params.description || ''} ${(params.buyingSignals || []).join(' ')}`),
        offeringsFound: [],
        branchHints: extractBranchHints(`${params.description || ''} ${params.location || ''}`),
        detectedPlatform: params.detectedSoftware || params.detectedTechStack?.[0] || null,
        observedGapHint:
          params.primaryPainPoint ||
          'walk-in counter sales, stock levels, and daily cashier balancing have to be reconciled manually',
        rawExcerpt: `${params.description || ''} ${(params.buyingSignals || []).join(' ')}`.slice(0, 1200),
      }
    : await scrapeStoreEvidenceForWhatsApp(params);

  const fallback = buildGroundedFallbackPitches({
    companyName: params.companyName,
    recipientName: params.recipientName,
    location: params.location,
    campaignTitle: params.campaignTitle,
    evidence,
    leadId: params.leadId,
  });

  const greeting = getWatGreeting();

  const llm = await fastJsonCompletion<{
    directPitch?: string;
    touch1Confirm?: string;
    touch2AfterConfirm?: string;
    observedGap?: string;
  }>({
    system: `You are Bello Imam, founder of Zeneva (a modern POS, real-time inventory, multi-branch management, B2B invoicing, WhatsApp/thermal receipt & cashier audit OS for retail businesses on Windows, Android, and Web — with offline reliability built in quietly under the hood).

Your job is to write a hyper-compelling WhatsApp outreach pitch modeled strictly on this proven winning benchmark that closed a paying Nigerian client:
BENCHMARK STYLE:
"Good morning, thank you for confirming. I looked at Safeway Dermatology & Laser Centre — your treatments are premium, from chemical peels at ₦35,000–₦55,000 and Hydrafacial at ₦60,000 to laser hair removal, Botox and PRP, but on your website they are sold through text price lists alone, so a client cannot see the treatment or the results before deciding. I create short, polished videos for skincare clinics — the treatment shown in motion, the key benefits on screen, and your contact details at the end — so clients can see the experience before they book. I have a sample video — would you like to see it?"

STUDY WHY THIS CONVERTED AND REPLICATE THE EXACT 4 BEATS FOR ZENEVA:
1. SPECIFIC PROOF YOU LOOKED: Name their real business + 2–3 REAL products, services, prices, or branches ONLY from the FACTS PROVIDED BELOW. NEVER invent prices, branches, or products that are not in the facts. If no prices appear in the facts, mention their real products/niche/city/platform instead — never make up numbers.
2. CONCRETE OBSERVED GAP: Point out the real operational/revenue gap tied to their exact items or storefront (e.g., manual batch expiry & multi-branch stock transfers, high-value stock without live cashier void/audit alerts, WhatsApp/DM orders disconnected from counter stock, or slow end-of-day spreadsheet reconciliation). NEVER make "internet drops" or "offline support" the main pain point or hook.
3. CRYSTAL-CLEAR PICTURE OF ZENEVA: In 1 crisp plain-English sentence, paint how Zeneva makes running their store and tracking inventory effortless (fast barcode checkout, live multi-branch inventory & expiry tracking, real-time cashier void & profit visibility on the owner's phone, WhatsApp receipts/invoices, and instant Excel catalog import). NEVER lead with or use "offline-first" or "prints receipts without internet" as the punchline — offline support is only a quiet background capability, never the headline.
4. PERMISSION MICRO-CTA: End with a warm, zero-pressure question like "I have a short 60-second demo video showing how a [their vertical] runs on it — would you like to see it?"

HARD RULES:
- ZERO URLs, ZERO links, ZERO "zeneva.space", ZERO hashtags, ZERO emojis in the messages (prevents WhatsApp bans and sounds like a calm, high-status founder).
- NEVER lead with "offline-first", "works offline", or "prints without internet" as the punchline — lead with making store management, inventory accuracy, branch tracking, and daily profit effortless.
- NEVER use hype buzzwords ("game-changer", "revolutionize", "leverage", "unlock", "skyrocket", "robust").
- Length: 55–85 words for directPitch and touch2AfterConfirm.
- Start directPitch with "${greeting}" (and recipient first name if known).
- Start touch2AfterConfirm with "${greeting}, thank you for confirming."
- Write naturally like a sharp human speaking to a respected business owner — NEVER say "without a robust digital system" or generic AI phrasing. Refer directly to their real catalog, prices, or branches from the evidence!
- Return STRICT JSON ONLY:
{
  "directPitch": "...",
  "touch2AfterConfirm": "...",
  "observedGap": "short 10-16 word summary of the gap"
}`,
    user: `BUSINESS: ${params.companyName}
RECIPIENT: ${params.recipientName || 'Owner / Manager'}
VERTICAL: ${params.campaignTitle || 'Retail Store'}
LOCATION: ${params.location || 'Nigeria'}
DETECTED PLATFORM / TECH: ${evidence.detectedPlatform || 'None detected'}
SCRAPED PAGE TITLE: ${evidence.pageTitle || 'N/A'}
REAL PRICES FOUND ON SITE: ${evidence.pricesFound.length > 0 ? evidence.pricesFound.join(', ') : 'None found (DO NOT invent prices)'}
REAL ITEMS / HEADINGS FOUND ON SITE: ${evidence.offeringsFound.length > 0 ? evidence.offeringsFound.join(' | ') : 'None scraped'}
BRANCH / AREA HINTS: ${evidence.branchHints.length > 0 ? evidence.branchHints.join(' | ') : 'None'}
EXISTING SIGNALS: ${(params.buyingSignals || []).slice(0, 3).join(' | ') || 'None'}
DESCRIPTION / PAGE EXCERPT:
${evidence.rawExcerpt.slice(0, 1400)}`,
    temperature: 0.4,
    maxTokens: 480,
    timeoutMs: 9500,
    jsonMode: true,
    campaignId: 'whatsapp_outreach',
  });

  if (llm.ok && llm.parsed?.directPitch && llm.parsed?.touch2AfterConfirm) {
    trackCampaignApiUsage('whatsapp_outreach', llm.provider || 'groq', 1).catch(() => {});
    return {
      directPitch: stripAllLinks(llm.parsed.directPitch),
      // Keep Touch #1 deterministic & crisp so it NEVER hallucinates "previous message"
      touch1Confirm: fallback.touch1Confirm,
      touch2AfterConfirm: stripAllLinks(llm.parsed.touch2AfterConfirm),
      step3DemoReply: fallback.step3DemoReply,
      evidenceSummary: fallback.evidenceSummary,
      observedGap: (llm.parsed.observedGap || fallback.observedGap).slice(0, 180),
      provider: llm.label || llm.provider || 'fast_llm',
      scrapedSite: evidence.fetchedUrls.length > 0,
    };
  }

  return fallback;
}

