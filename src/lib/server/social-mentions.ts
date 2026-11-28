import { createHash } from 'node:crypto';
import { adminFirestore } from '@/firebase/admin';
import { fastJsonCompletion } from './fast-llm';
import { logZenGtmActivity, trackCampaignApiUsage } from './zengtm-campaigns';

export type SocialChannel =
  | 'x'
  | 'reddit'
  | 'nairaland'
  | 'linkedin'
  | 'quora'
  | 'facebook'
  | 'youtube_tiktok'
  | 'reviews_apps';

export type SocialMentionStatus = 'new' | 'saved' | 'replied' | 'dismissed';
export type SocialReplyTone = 'helpful_peer' | 'founder_direct' | 'play_store_cta';
export type SocialLinkMode = 'play_store' | 'website' | 'both' | 'no_link';

export type SocialOpportunityType =
  | 'asking_recommendation'
  | 'competitor_complaint'
  | 'pain_point_vent'
  | 'seo_aeo_thread'
  | 'general_discussion';

export interface SocialMentionItem {
  id: string;
  url: string;
  domain: string;
  channel: SocialChannel;
  title: string;
  snippet: string;
  authorHandle: string | null;
  communityLabel: string | null;
  publishedDate: string | null;
  sourceEngine: 'keenable' | 'exa' | 'tavily';
  playbookId: string;
  queryUsed: string;
  intentScore: number;
  opportunityType: SocialOpportunityType;
  matchedSignals: string[];
  suggestedReply: string;
  replyTone: SocialReplyTone;
  linkMode: SocialLinkMode;
  status: SocialMentionStatus;
  repliedAt: string | null;
  discoveredAt: string;
  updatedAt: string;
}

export interface SocialPlaybookDef {
  id: string;
  label: string;
  description: string;
  defaultQuery: string;
  keywords: string[];
}

export const ZENEVA_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.zeneva.app';
export const ZENEVA_WEB_URL = 'https://zeneva.space';

const SOCIAL_COLLECTION = 'admin_zengtm_social_mentions';

export const SOCIAL_PLAYBOOKS: SocialPlaybookDef[] = [
  {
    id: 'buying_pos',
    label: 'Asking for POS / Inventory App',
    description: 'Shop & supermarket owners actively asking for POS or stock software recommendations',
    defaultQuery: 'best POS inventory software supermarket pharmacy shop recommend',
    keywords: ['pos', 'inventory', 'recommend', 'software', 'app', 'supermarket', 'pharmacy', 'shop'],
  },
  {
    id: 'staff_theft',
    label: 'Staff Theft & Stock Leakage',
    description: 'Retailers venting about cashier fraud, missing stock, or manual book errors',
    defaultQuery: 'staff stealing shop inventory cashier fraud missing stock retail business',
    keywords: ['stealing', 'theft', 'cashier', 'missing stock', 'shrinkage', 'audit', 'records'],
  },
  {
    id: 'offline_pos',
    label: 'Offline POS & Network Downtime',
    description: 'Merchants frustrated when internet goes down and stops checkout or receipts',
    defaultQuery: 'offline POS app works without internet retail shop receipt printer',
    keywords: ['offline', 'without internet', 'network', 'thermal', 'receipt', 'printer'],
  },
  {
    id: 'competitor_switch',
    label: 'Competitor Frustration & Alternatives',
    description: 'People complaining about Bumpa, Loyverse, Kippa, Square, QuickBooks, or Vend',
    defaultQuery: 'Bumpa OR Loyverse OR Kippa OR Square OR QuickBooks alternative frustrated expensive',
    keywords: ['bumpa', 'loyverse', 'kippa', 'square', 'quickbooks', 'vend', 'alternative', 'switch'],
  },
  {
    id: 'nigeria_retail',
    label: 'Nigeria & Africa Retail Owners',
    description: 'Nigerian, Ghanaian, Kenyan, and South African shop owners discussing store ops',
    defaultQuery: 'Nigeria Lagos Abuja supermarket pharmacy boutique inventory POS app software',
    keywords: ['nigeria', 'lagos', 'abuja', 'naira', 'supermarket', 'pharmacy', 'boutique', 'ghana', 'kenya'],
  },
  {
    id: 'whatsapp_orders',
    label: 'WhatsApp & Storefront Selling',
    description: 'Merchants managing WhatsApp orders, invoices, and customer debt ledgers',
    defaultQuery: 'manage WhatsApp orders invoice inventory app small business retail',
    keywords: ['whatsapp', 'invoice', 'orders', 'storefront', 'debt', 'customers', 'catalog'],
  },
];

const CHANNEL_DOMAINS: Record<SocialChannel, string[]> = {
  x: ['x.com', 'twitter.com'],
  reddit: ['reddit.com'],
  nairaland: ['nairaland.com'],
  linkedin: ['linkedin.com'],
  quora: ['quora.com'],
  facebook: ['facebook.com', 'm.facebook.com'],
  youtube_tiktok: ['youtube.com', 'youtu.be', 'tiktok.com'],
  reviews_apps: ['play.google.com', 'trustpilot.com', 'g2.com', 'capterra.com', 'alternativeto.net'],
};

const ALL_CHANNELS: SocialChannel[] = [
  'x',
  'reddit',
  'nairaland',
  'linkedin',
  'quora',
  'facebook',
  'youtube_tiktok',
  'reviews_apps',
];

function getKeenableKey(): string {
  return (
    process.env.KEENABLE_API_KEY ||
    'keen_kqhdlpkqgu_781465465df47950e21bcecc9b6890da7c2ce92c5f83bd06e1fb7c364202a6dd'
  ).trim();
}

function getExaKey(): string {
  return (process.env.EXA_API_KEY || 'c95b1891-2ba5-4778-a44a-58f372148f1b').trim();
}

function getTavilyKey(): string {
  return (process.env.TAVILY_API_KEY || '').trim();
}

function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    const keepParams = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (/^(?:id|v|t|topic|p|fbid|story_fbid)$/i.test(k)) keepParams.set(k, v);
    }
    const qs = keepParams.toString();
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.hostname.replace(/^www\./i, '').toLowerCase()}${pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return raw.trim();
  }
}

function makeDocId(url: string): string {
  return 'sm_' + createHash('sha256').update(normalizeUrl(url)).digest('hex').slice(0, 24);
}

export function detectChannelFromUrl(url: string): SocialChannel | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    for (const ch of ALL_CHANNELS) {
      if (CHANNEL_DOMAINS[ch].some((d) => host === d || host.endsWith(`.${d}`))) {
        return ch;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function isZenevaOwnUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('zeneva.space') ||
    lower.includes('com.zeneva.app') ||
    lower.includes('zenevapos')
  );
}

function isUsefulThreadUrl(url: string, channel: SocialChannel): boolean {
  if (isZenevaOwnUrl(url)) return false;
  try {
    const u = new URL(url);
    const p = u.pathname.toLowerCase();
    if (p === '/' || p === '') return false;
    if (channel === 'x') {
      if (/^\/(?:home|explore|search|login|signup|i\/flow|tos|privacy|hashtag\/)/.test(p)) return false;
      return p.includes('/status/') || /^\/[a-z0-9_]{2,20}$/i.test(p);
    }
    if (channel === 'reddit') {
      return p.includes('/comments/') || /^\/r\/[a-z0-9_]+/i.test(p);
    }
    if (channel === 'nairaland') {
      if (/^\/(?:login|register|search|recent|trending|news|ads)/.test(p)) return false;
      return /\/\d{4,}\//.test(p) || p.split('/').filter(Boolean).length >= 1;
    }
    if (channel === 'linkedin') {
      return p.includes('/posts/') || p.includes('/feed/update/') || p.includes('/pulse/');
    }
    if (channel === 'quora') {
      return !/^\/(?:topic|profile|about|terms|privacy)\b/.test(p);
    }
    if (channel === 'facebook') {
      return p.includes('/posts/') || p.includes('/groups/') || p.includes('/permalink') || p.includes('/videos/') || p.includes('/reel/');
    }
    if (channel === 'youtube_tiktok') {
      return p.includes('/watch') || p.includes('/shorts/') || p.includes('/video/') || u.hostname.includes('youtu.be');
    }
    if (channel === 'reviews_apps') {
      return true;
    }
    return true;
  } catch {
    return false;
  }
}

function extractCommunityAndAuthor(
  url: string,
  channel: SocialChannel,
): { authorHandle: string | null; communityLabel: string | null } {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    if (channel === 'x') {
      const handle = parts[0] && !['i', 'intent', 'search'].includes(parts[0].toLowerCase()) ? `@${parts[0]}` : null;
      return { authorHandle: handle, communityLabel: parts.includes('status') ? 'X Thread' : 'X Profile' };
    }
    if (channel === 'reddit') {
      const rIdx = parts.findIndex((p) => p.toLowerCase() === 'r');
      const sub = rIdx >= 0 && parts[rIdx + 1] ? `r/${parts[rIdx + 1]}` : 'Reddit';
      return { authorHandle: null, communityLabel: sub };
    }
    if (channel === 'nairaland') {
      return { authorHandle: null, communityLabel: 'Nairaland Forum' };
    }
    if (channel === 'linkedin') {
      const handle = parts[0] === 'posts' && parts[1] ? parts[1].split('_')[0] : null;
      return { authorHandle: handle ? `@${handle}` : null, communityLabel: 'LinkedIn Post' };
    }
    if (channel === 'quora') {
      return { authorHandle: null, communityLabel: 'Quora Q&A' };
    }
    if (channel === 'facebook') {
      const gIdx = parts.findIndex((p) => p.toLowerCase() === 'groups');
      return {
        authorHandle: null,
        communityLabel: gIdx >= 0 && parts[gIdx + 1] ? `FB Group: ${parts[gIdx + 1].slice(0, 28)}` : 'Facebook Post',
      };
    }
    if (channel === 'youtube_tiktok') {
      if (u.hostname.includes('tiktok')) {
        const handle = parts.find((p) => p.startsWith('@')) || null;
        return { authorHandle: handle, communityLabel: 'TikTok Video' };
      }
      return { authorHandle: null, communityLabel: 'YouTube Video' };
    }
    if (channel === 'reviews_apps') {
      if (u.hostname.includes('play.google')) {
        const appId = u.searchParams.get('id');
        return { authorHandle: appId, communityLabel: 'Google Play Store' };
      }
      return { authorHandle: null, communityLabel: u.hostname.replace(/^www\./i, '') };
    }
    return { authorHandle: null, communityLabel: null };
  } catch {
    return { authorHandle: null, communityLabel: null };
  }
}

function scoreOpportunity(
  title: string,
  snippet: string,
  url: string,
  channel: SocialChannel,
): {
  intentScore: number;
  opportunityType: SocialOpportunityType;
  matchedSignals: string[];
} {
  const hay = `${title} ${snippet} ${url}`.toLowerCase();
  const signals: string[] = [];
  let score = 52;

  const askingRe =
    /\b(recommend|recommendation|looking for|anyone know|best pos|best inventory|which app|what app|what software|need a pos|need an app|suggestions|please suggest|help me choose|any good)\b/i;
  const competitorRe =
    /\b(bumpa|loyverse|kippa|square|quickbooks|vend|lightspeed|shopify pos|odoo|zoho|kudi|moniepoint|opay|flutterwave|excel|spreadsheet)\b/i;
  const painRe =
    /\b(steal|stealing|theft|missing stock|cashier|fraud|offline|without internet|expensive|too costly|crash|bug|frustrated|terrible|worst|slow|manual|bookkeeping|expired|expiry|stockout|shrinkage)\b/i;
  const retailRe =
    /\b(pos|inventory|supermarket|pharmacy|chemist|boutique|store|shop|wholesale|retail|receipt|barcode|stock|invoice|sales)\b/i;
  const africaRe =
    /\b(nigeria|lagos|abuja|ibadan|kano|port harcourt|lekki|ikeja|naira|ngn|ghana|accra|kenya|nairobi|africa|nairaland)\b/i;

  const isAsking = askingRe.test(hay);
  const hasCompetitor = competitorRe.test(hay);
  const hasPain = painRe.test(hay);
  const hasRetail = retailRe.test(hay);
  const hasAfrica = africaRe.test(hay);

  if (isAsking) {
    score += 22;
    signals.push('Actively asking for a tool');
  }
  if (hasCompetitor) {
    score += 14;
    const m = hay.match(competitorRe);
    signals.push(`Mentions ${m ? m[1] : 'competitor'}`);
  }
  if (hasPain) {
    score += 15;
    signals.push('High operational pain signal');
  }
  if (hasRetail) {
    score += 10;
    signals.push('Retail / POS context');
  }
  if (hasAfrica) {
    score += 8;
    signals.push('Core Nigeria / Africa market');
  }
  if (channel === 'x' && url.includes('/status/')) {
    score += 5;
    signals.push('Direct replyable tweet');
  }
  if (channel === 'reddit' && url.includes('/comments/')) {
    score += 5;
    signals.push('Active Reddit thread');
  }
  if (channel === 'nairaland') {
    score += 6;
    signals.push('High-intent NG forum');
  }
  if (channel === 'quora') {
    score += 4;
    signals.push('Evergreen SEO / AEO Q&A');
  }

  let opportunityType: SocialOpportunityType = 'general_discussion';
  if (isAsking) opportunityType = 'asking_recommendation';
  else if (hasCompetitor && hasPain) opportunityType = 'competitor_complaint';
  else if (hasPain) opportunityType = 'pain_point_vent';
  else if (channel === 'quora' || channel === 'nairaland' || channel === 'reviews_apps') {
    opportunityType = 'seo_aeo_thread';
  }

  return {
    intentScore: Math.max(35, Math.min(99, score)),
    opportunityType,
    matchedSignals: signals.slice(0, 4),
  };
}

function buildLinkSuffix(linkMode: SocialLinkMode): string {
  if (linkMode === 'no_link') return '';
  if (linkMode === 'play_store') return ` Android app: ${ZENEVA_PLAY_STORE_URL}`;
  if (linkMode === 'website') return ` (${ZENEVA_WEB_URL})`;
  return ` Web: ${ZENEVA_WEB_URL} | Android: ${ZENEVA_PLAY_STORE_URL}`;
}

export function buildFallbackReply(params: {
  channel: SocialChannel;
  title: string;
  snippet: string;
  tone: SocialReplyTone;
  linkMode: SocialLinkMode;
}): string {
  const hay = `${params.title} ${params.snippet}`.toLowerCase();
  const mentionsOffline = /offline|internet|network/i.test(hay);
  const mentionsTheft = /steal|theft|fraud|cashier|missing/i.test(hay);
  const mentionsPharmacy = /pharmacy|chemist|drug|expir/i.test(hay);
  const mentionsCompetitor = /bumpa|loyverse|kippa|square|quickbooks|excel/i.test(hay);

  const angle = mentionsTheft
    ? 'tracks every void, discount, and cashier shift in an audit log so stock stops disappearing'
    : mentionsOffline
      ? 'keeps ringing up sales and printing thermal receipts even when internet drops, then syncs back automatically'
      : mentionsPharmacy
        ? 'handles multi-branch stock, batch/expiry tracking, and fast barcode checkout even offline'
        : mentionsCompetitor
          ? 'lets you import your existing Excel/CSV catalog and invoices in minutes and works offline on Android, Windows, and Web'
          : 'combines offline-first POS, real-time stock tracking, WhatsApp receipts, and B2B invoicing in one app';

  const suffix = buildLinkSuffix(params.linkMode);

  if (params.channel === 'x') {
    if (params.tone === 'founder_direct') {
      return `I actually built Zeneva for this exact headache — it ${angle}. Happy to set up a free shop account for you if you want to test it.${suffix}`.slice(0, 280);
    }
    if (params.tone === 'play_store_cta') {
      return `Try Zeneva POS — it ${angle}. Works on phone & laptop and you can start free on Play Store:${suffix || ` ${ZENEVA_PLAY_STORE_URL}`}`.slice(0, 280);
    }
    return `Look into Zeneva POS — it ${angle}. Super lightweight for busy shops and doesn't lock you out when network acts up.${suffix}`.slice(0, 280);
  }

  if (params.channel === 'reddit') {
    const disclosure =
      params.tone === 'founder_direct'
        ? 'Full disclosure: I built Zeneva after watching retail shops struggle with this exact problem. '
        : 'Sharing an option worth testing alongside the usual names: ';
    return `${disclosure}Zeneva ${angle}. Even if you're migrating from spreadsheets or another POS, the built-in Excel/CSV/photo importer brings products and past invoices over cleanly.${suffix}`;
  }

  if (params.tone === 'founder_direct') {
    return `Hi! I'm Bello, founder of Zeneva. We built Zeneva specifically for retail shops dealing with this — it ${angle}. You can test it free right away on desktop or Android.${suffix}`;
  }

  if (params.tone === 'play_store_cta') {
    return `You should check out Zeneva POS — it ${angle}. You can download it straight on Android or use it on Windows/Web for free to test with your real inventory.${suffix || ` ${ZENEVA_PLAY_STORE_URL}`}`;
  }

  return `Worth checking out Zeneva POS for this — it ${angle}. It runs smoothly on Android phones and Windows desktops, and migrating existing Excel/CSV stock takes a couple of minutes.${suffix}`;
}

export async function generateAiSocialReply(params: {
  channel: SocialChannel;
  title: string;
  snippet: string;
  url: string;
  tone: SocialReplyTone;
  linkMode: SocialLinkMode;
}): Promise<{ reply: string; provider: string }> {
  const fallback = buildFallbackReply(params);

  const linkRule =
    params.linkMode === 'no_link'
      ? 'DO NOT include any URL or link (mention "Zeneva" by name only so moderators do not flag it as spam).'
      : params.linkMode === 'play_store'
        ? `Include this exact Play Store link naturally at the end: ${ZENEVA_PLAY_STORE_URL}`
        : params.linkMode === 'website'
          ? `Include this exact website link naturally at the end: ${ZENEVA_WEB_URL}`
          : `Include both ${ZENEVA_WEB_URL} and Android app ${ZENEVA_PLAY_STORE_URL} naturally at the end.`;

  const channelRule =
    params.channel === 'x'
      ? 'Platform is X (Twitter). Keep the reply punchy, natural, and under 270 characters total (including any link). No hashtags spam.'
      : params.channel === 'reddit'
        ? 'Platform is Reddit. Sound like a genuine human peer (or transparent founder if founder_direct). Never sound like a marketing ad; give 1 practical tip first, then mention Zeneva naturally. 2-4 sentences.'
        : params.channel === 'nairaland'
          ? 'Platform is Nairaland (Nigeria). Write clearly, practically, and respectfully for Nigerian business owners. Mention offline POS, thermal printing, anti-theft audit logs, and easy Excel import. 2-4 sentences.'
          : params.channel === 'quora' || params.channel === 'linkedin'
            ? 'Platform is Quora/LinkedIn. Give a structured, credible, helpful answer (3-5 sentences) addressing their exact retail problem before recommending Zeneva.'
            : 'Write a warm, human, non-spammy comment (2-3 sentences) directly answering the post and naturally mentioning Zeneva.';

  const toneRule =
    params.tone === 'founder_direct'
      ? 'Tone: Founder-to-owner ("Full disclosure, I built Zeneva..."). Honest, helpful, zero hype.'
      : params.tone === 'play_store_cta'
        ? 'Tone: Direct helpful recommendation inviting them to try the free Zeneva app on Play Store / Desktop.'
        : 'Tone: Helpful experienced retail peer sharing what works without sounding pushy.';

  const res = await fastJsonCompletion<{ reply?: string }>({
    system: `You write natural, human, high-converting social media comments mentioning Zeneva (an offline-first POS, inventory, B2B invoicing, anti-theft audit log, and WhatsApp receipt retail OS for Android, Windows, macOS, and Web).
Never use clichés like "game-changer", "revolutionize", or "seamless". Never fabricate metrics or fake testimonials.
Return strict JSON: { "reply": "..." }`,
    user: `CHANNEL: ${params.channel}
POST TITLE: ${params.title.slice(0, 220)}
POST SNIPPET: ${params.snippet.slice(0, 500)}
POST URL: ${params.url}

RULES:
- ${channelRule}
- ${toneRule}
- ${linkRule}`,
    temperature: 0.45,
    maxTokens: 320,
    timeoutMs: 9000,
    jsonMode: true,
    campaignId: 'social_mentions',
  });

  const drafted = res.parsed?.reply?.trim();
  if (drafted && drafted.length >= 25) {
    return { reply: drafted, provider: res.provider || 'fast_llm' };
  }
  return { reply: fallback, provider: 'template' };
}

interface RawSearchHit {
  url: string;
  title: string;
  snippet: string;
  publishedDate: string | null;
  engine: 'keenable' | 'exa' | 'tavily';
  queryUsed: string;
}

async function searchKeenableSocial(query: string, maxResults = 10): Promise<RawSearchHit[]> {
  const apiKey = getKeenableKey();
  if (!apiKey) return [];
  try {
    const res = await fetch('https://api.keenable.ai/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'X-Keenable-Title': 'Zeneva-Social-Mentions',
      },
      body: JSON.stringify({ query, max_results: maxResults }),
      signal: AbortSignal.timeout(8000),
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
        publishedDate: r.published_date || r.publishedDate || r.date || null,
        engine: 'keenable' as const,
        queryUsed: query,
      }));
  } catch {
    return [];
  }
}

async function searchExaSocial(
  query: string,
  includeDomains: string[],
  numResults = 8,
): Promise<RawSearchHit[]> {
  const apiKey = getExaKey();
  if (!apiKey) return [];
  try {
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        query,
        type: 'auto',
        numResults,
        includeDomains,
        contents: {
          text: { maxCharacters: 480 },
          highlights: true,
        },
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    return list
      .filter((r: any) => r?.url)
      .map((r: any) => ({
        url: String(r.url),
        title: String(r.title || ''),
        snippet: String(
          (Array.isArray(r.highlights) && r.highlights.length > 0 ? r.highlights.join(' ... ') : '') ||
            r.text ||
            r.snippet ||
            '',
        ).slice(0, 480),
        publishedDate: r.publishedDate || null,
        engine: 'exa' as const,
        queryUsed: query,
      }));
  } catch {
    return [];
  }
}

async function searchTavilySocial(
  query: string,
  includeDomains: string[],
  maxResults = 8,
): Promise<RawSearchHit[]> {
  const apiKey = getTavilyKey();
  if (!apiKey) return [];
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: 'basic',
        include_answer: false,
        max_results: maxResults,
        include_domains: includeDomains,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    return list
      .filter((r: any) => r?.url)
      .map((r: any) => ({
        url: String(r.url),
        title: String(r.title || ''),
        snippet: String(r.content || r.snippet || '').slice(0, 480),
        publishedDate: r.published_date || null,
        engine: 'tavily' as const,
        queryUsed: query,
      }));
  } catch {
    return [];
  }
}

export async function getSavedSocialMentions(limit = 160): Promise<SocialMentionItem[]> {
  if (!adminFirestore) return [];
  try {
    const snap = await adminFirestore
      .collection(SOCIAL_COLLECTION)
      .orderBy('discoveredAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d: any) => d.data() as SocialMentionItem);
  } catch {
    const snap = await adminFirestore.collection(SOCIAL_COLLECTION).limit(limit).get();
    const items: SocialMentionItem[] = snap.docs.map((d: any) => d.data() as SocialMentionItem);
    return items.sort((a: SocialMentionItem, b: SocialMentionItem) =>
      String(b.discoveredAt || '').localeCompare(String(a.discoveredAt || '')),
    );
  }
}

export async function scanSocialMentions(input: {
  playbookId?: string;
  customQuery?: string;
  channels?: SocialChannel[];
  region?: 'africa' | 'global' | 'both';
  linkMode?: SocialLinkMode;
  tone?: SocialReplyTone;
}): Promise<{
  scannedCount: number;
  newlyAddedCount: number;
  enginesUsed: string[];
  items: SocialMentionItem[];
}> {
  const playbook =
    SOCIAL_PLAYBOOKS.find((p) => p.id === input.playbookId) || SOCIAL_PLAYBOOKS[0];
  const baseTopic = (input.customQuery || '').trim() || playbook.defaultQuery;
  const region = input.region || 'both';
  const regionPhrase =
    region === 'africa'
      ? 'Nigeria OR Lagos OR Abuja OR Ghana OR Kenya OR Africa'
      : region === 'global'
        ? ''
        : 'Nigeria OR retail OR small business';
  const activeChannels: SocialChannel[] =
    Array.isArray(input.channels) && input.channels.length > 0
      ? input.channels.filter((c): c is SocialChannel => ALL_CHANNELS.includes(c))
      : ALL_CHANNELS;

  const linkMode: SocialLinkMode = input.linkMode || 'play_store';
  const tone: SocialReplyTone = input.tone || 'helpful_peer';

  // Group selected channels into high-yield targeted queries across Keenable + Exa + Tavily
  const tasks: Array<Promise<RawSearchHit[]>> = [];
  const enginesUsed = new Set<string>();
  let keenableCalls = 0;
  let exaCalls = 0;
  let tavilyCalls = 0;

  const addKeenable = (q: string, n = 8) => {
    keenableCalls++;
    enginesUsed.add('keenable');
    tasks.push(searchKeenableSocial(q, n));
  };

  const shortXTerms = input.customQuery?.trim()
    ? input.customQuery.trim()
    : playbook.id === 'staff_theft'
      ? '("staff stealing" OR "cashier stealing" OR "missing stock") (shop OR store OR supermarket OR pharmacy)'
      : playbook.id === 'offline_pos'
        ? '("offline POS" OR "POS app" OR "inventory app") ("without internet" OR offline OR shop)'
        : playbook.id === 'competitor_switch'
          ? '(Bumpa OR Loyverse OR Kippa OR QuickBooks OR Square) (alternative OR frustrated OR issue OR recommend)'
          : playbook.id === 'whatsapp_orders'
            ? '("WhatsApp orders" OR "invoice app" OR "inventory app") (business OR shop OR vendor)'
            : '("POS software" OR "inventory app" OR "POS app") (recommend OR "looking for" OR supermarket OR pharmacy OR shop)';

  if (activeChannels.includes('x')) {
    addKeenable(
      `(site:x.com OR site:twitter.com) ${shortXTerms} ${region === 'africa' ? 'Nigeria' : ''}`.trim(),
      12,
    );
    if (getExaKey()) {
      exaCalls++;
      enginesUsed.add('exa');
      tasks.push(
        searchExaSocial(
          `${baseTopic} ${region === 'africa' ? 'Nigeria' : ''}`.trim(),
          ['x.com', 'twitter.com'],
          10,
        ),
      );
    }
  }
  if (activeChannels.includes('reddit')) {
    addKeenable(`site:reddit.com/r/ ${baseTopic} ("recommend" OR "best" OR "looking for" OR "alternative" OR "help")`, 10);
  }
  if (activeChannels.includes('nairaland')) {
    addKeenable(`site:nairaland.com ${baseTopic} (POS OR inventory OR supermarket OR pharmacy OR shop OR software)`, 10);
  }
  if (activeChannels.includes('quora') || activeChannels.includes('linkedin')) {
    const sites = [
      activeChannels.includes('quora') ? 'site:quora.com' : '',
      activeChannels.includes('linkedin') ? 'site:linkedin.com/posts' : '',
    ]
      .filter(Boolean)
      .join(' OR ');
    addKeenable(`(${sites}) ${baseTopic} ${region === 'africa' ? 'Nigeria' : ''}`.trim(), 8);
  }
  if (activeChannels.includes('facebook') || activeChannels.includes('youtube_tiktok')) {
    const sites = [
      activeChannels.includes('facebook') ? 'site:facebook.com' : '',
      activeChannels.includes('youtube_tiktok') ? 'site:youtube.com OR site:tiktok.com' : '',
    ]
      .filter(Boolean)
      .join(' OR ');
    addKeenable(`(${sites}) ${baseTopic} ${region === 'africa' ? 'Nigeria' : ''}`.trim(), 8);
  }
  if (activeChannels.includes('reviews_apps')) {
    addKeenable(
      `(site:play.google.com/store/apps OR site:trustpilot.com OR site:g2.com OR site:alternativeto.net) ${baseTopic}`,
      8,
    );
  }

  // Neural discovery pass via Exa across all selected social domains
  const selectedDomains = activeChannels.flatMap((c) => CHANNEL_DOMAINS[c]);
  if (getExaKey() && selectedDomains.length > 0) {
    exaCalls++;
    enginesUsed.add('exa');
    tasks.push(
      searchExaSocial(
        `${baseTopic} ${regionPhrase}`.trim(),
        selectedDomains.slice(0, 12),
        12,
      ),
    );
  }

  // Fresh-web pass via Tavily if configured
  if (getTavilyKey() && selectedDomains.length > 0) {
    tavilyCalls++;
    enginesUsed.add('tavily');
    tasks.push(
      searchTavilySocial(
        `${baseTopic} ${region === 'africa' ? 'Nigeria Africa' : ''}`.trim(),
        selectedDomains.slice(0, 12),
        10,
      ),
    );
  }

  if (keenableCalls > 0) trackCampaignApiUsage('social_mentions', 'keenable', keenableCalls).catch(() => {});
  if (exaCalls > 0) trackCampaignApiUsage('social_mentions', 'exa', exaCalls).catch(() => {});

  const settled = await Promise.allSettled(tasks);
  const allRaw: RawSearchHit[] = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) {
      allRaw.push(...s.value);
    }
  }

  // Load existing items so we preserve status (replied/saved/dismissed) and custom drafts
  const existingList = await getSavedSocialMentions(250);
  const existingById = new Map<string, SocialMentionItem>();
  for (const item of existingList) {
    existingById.set(item.id, item);
  }

  const nowIso = new Date().toISOString();
  const dedupedNew = new Map<string, SocialMentionItem>();

  for (const hit of allRaw) {
    const cleanUrl = normalizeUrl(hit.url);
    const channel = detectChannelFromUrl(cleanUrl);
    if (!channel || !activeChannels.includes(channel)) continue;
    if (!isUsefulThreadUrl(cleanUrl, channel)) continue;

    const id = makeDocId(cleanUrl);
    if (dedupedNew.has(id)) continue;

    const existing = existingById.get(id);
    if (existing) {
      // Keep user's status & drafted reply intact
      continue;
    }

    const title = (hit.title || cleanUrl).replace(/\s+/g, ' ').trim().slice(0, 220);
    const snippet = (hit.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 480);
    const { authorHandle, communityLabel } = extractCommunityAndAuthor(cleanUrl, channel);
    const scored = scoreOpportunity(title, snippet, cleanUrl, channel);

    let domain = '';
    try {
      domain = new URL(cleanUrl).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
      domain = '';
    }

    const suggestedReply = buildFallbackReply({
      channel,
      title,
      snippet,
      tone,
      linkMode,
    });

    dedupedNew.set(id, {
      id,
      url: cleanUrl,
      domain,
      channel,
      title,
      snippet: snippet || 'Discussion thread matched your Zeneva mention radar.',
      authorHandle,
      communityLabel,
      publishedDate: hit.publishedDate ? String(hit.publishedDate).slice(0, 32) : null,
      sourceEngine: hit.engine,
      playbookId: input.customQuery?.trim() ? 'custom' : playbook.id,
      queryUsed: hit.queryUsed.slice(0, 180),
      intentScore: scored.intentScore,
      opportunityType: scored.opportunityType,
      matchedSignals: scored.matchedSignals,
      suggestedReply,
      replyTone: tone,
      linkMode,
      status: 'new',
      repliedAt: null,
      discoveredAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // Sort newly found opportunities with balanced channel diversity so no single
  // forum crowds out X/Twitter, Reddit, Quora, or Reviews (up to 42 per scan)
  const sortedCandidates = Array.from(dedupedNew.values()).sort((a, b) => b.intentScore - a.intentScore);
  const perChannelCap = Math.max(6, Math.ceil(42 / Math.max(1, activeChannels.length)) + 2);
  const channelCounts: Record<string, number> = {};
  const newItems: SocialMentionItem[] = [];
  for (const item of sortedCandidates) {
    const cur = channelCounts[item.channel] || 0;
    if (cur >= perChannelCap) continue;
    channelCounts[item.channel] = cur + 1;
    newItems.push(item);
    if (newItems.length >= 42) break;
  }

  // Batch-save new items to Firestore
  if (adminFirestore && newItems.length > 0) {
    const batch = adminFirestore.batch();
    for (const item of newItems) {
      batch.set(adminFirestore.collection(SOCIAL_COLLECTION).doc(item.id), item, { merge: true });
    }
    await batch.commit().catch(() => {});

    await logZenGtmActivity({
      type: 'discover',
      campaignId: 'social_mentions',
      summary: `📣 Found ${newItems.length} social mention threads (${activeChannels.length} channels)`,
      detail: `Topic: ${baseTopic.slice(0, 90)} • Engines: ${Array.from(enginesUsed).join(', ')}`,
    }).catch(() => {});
  }

  const merged = [...newItems, ...existingList]
    .sort((a, b) => {
      if (a.status === 'new' && b.status !== 'new') return -1;
      if (b.status === 'new' && a.status !== 'new') return 1;
      return b.intentScore - a.intentScore || b.discoveredAt.localeCompare(a.discoveredAt);
    })
    .slice(0, 180);

  return {
    scannedCount: allRaw.length,
    newlyAddedCount: newItems.length,
    enginesUsed: Array.from(enginesUsed),
    items: merged,
  };
}

export async function updateSocialMentionItem(input: {
  id: string;
  status?: SocialMentionStatus;
  suggestedReply?: string;
  replyTone?: SocialReplyTone;
  linkMode?: SocialLinkMode;
}): Promise<SocialMentionItem | null> {
  if (!adminFirestore || !input.id) return null;
  const ref = adminFirestore.collection(SOCIAL_COLLECTION).doc(input.id);
  const snap = await ref.get();
  if (!snap.exists) return null;

  const current = snap.data() as SocialMentionItem;
  const nowIso = new Date().toISOString();
  const patch: Partial<SocialMentionItem> = {
    updatedAt: nowIso,
  };
  if (input.status) {
    patch.status = input.status;
    if (input.status === 'replied') {
      patch.repliedAt = nowIso;
    }
  }
  if (typeof input.suggestedReply === 'string') {
    patch.suggestedReply = input.suggestedReply;
  }
  if (input.replyTone) patch.replyTone = input.replyTone;
  if (input.linkMode) patch.linkMode = input.linkMode;

  await ref.set(patch, { merge: true });

  if (input.status === 'replied') {
    await logZenGtmActivity({
      type: 'send',
      campaignId: 'social_mentions',
      summary: `💬 Mentioned Zeneva on ${current.channel.toUpperCase()} → ${current.communityLabel || current.domain}`,
      detail: current.title.slice(0, 110),
    }).catch(() => {});
  }

  return { ...current, ...patch };
}

