/**
 * Zeneva Live Web Intelligence Engine (Server-Only)
 *
 * Powers five merchant-facing capabilities backed by Keenable (high-velocity
 * live web search) + Exa AI (semantic & domain-targeted research), with
 * Upstash Redis caching (plus bounded in-memory fallback) so repeat lookups
 * across stores cost $0 and resolve in <50ms.
 *
 * Security & Architecture invariants:
 * - Reads API keys strictly from `process.env.KEENABLE_API_KEY` and
 *   `process.env.EXA_API_KEY` (never hardcoded).
 * - Never writes to Firestore or mutates store inventory (Law 3).
 * - Exports pure parsing & matching helpers so unit tests and the Stress Test
 *   Lab verify every calculation deterministically offline.
 */

import { z } from 'zod';
import { generateObjectWithCascade, isAIConfigured } from '@/ai/provider';
import { performImageSearch } from '@/app/api/images/search/route';

async function getRedisClient() {
  if (!process.env.UPSTASH_REDIS_REST_URL?.trim() || !process.env.UPSTASH_REDIS_REST_TOKEN?.trim()) {
    return null;
  }
  const mod = await import('@/lib/redis');
  return mod.redis;
}

export interface WebHit {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  source: 'keenable' | 'exa';
}

const HAS_REDIS = Boolean(
  process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
);

const memCache = new Map<string, { expiresAt: number; value: unknown }>();
const MAX_MEM_CACHE = 250;

function normalizeCacheKey(namespace: string, raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return `zeneva:webintel:v1:${namespace}:${slug || 'default'}`;
}

async function cacheGet<T>(key: string): Promise<T | null> {
  const mem = memCache.get(key);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value as T;
  }
  if (mem) memCache.delete(key);

  try {
    const client = await getRedisClient();
    if (client) {
      const cached = await client.get<T>(key);
      if (cached !== null && cached !== undefined) {
        memCache.set(key, { expiresAt: Date.now() + 5 * 60_000, value: cached });
        return cached;
      }
    }
  } catch {
    // Redis failure must never break live intelligence
  }
  return null;
}

async function cacheSet<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
  if (memCache.size >= MAX_MEM_CACHE) {
    const firstKey = memCache.keys().next().value;
    if (firstKey) memCache.delete(firstKey);
  }
  memCache.set(key, { expiresAt: Date.now() + Math.min(ttlSeconds, 1800) * 1000, value });

  try {
    const client = await getRedisClient();
    if (client) {
      await client.set(key, value, { ex: ttlSeconds });
    }
  } catch {
    // Best-effort cache write
  }
}

export function isWebIntelConfigured(): { keenable: boolean; exa: boolean; any: boolean } {
  const keenable = Boolean(process.env.KEENABLE_API_KEY?.trim());
  const exa = Boolean(process.env.EXA_API_KEY?.trim());
  return { keenable, exa, any: keenable || exa };
}

export async function keenableWebSearch(query: string, maxResults = 8): Promise<WebHit[]> {
  const apiKey = process.env.KEENABLE_API_KEY?.trim();
  if (!apiKey) return [];
  try {
    const res = await fetch('https://api.keenable.ai/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'X-Keenable-Title': 'Zeneva-Store-Intel',
      },
      body: JSON.stringify({ query, numResults: maxResults }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const raw: any[] = Array.isArray(data?.results)
      ? data.results
      : Array.isArray(data?.data)
        ? data.data
        : [];
    return raw
      .filter((r) => r && (r.url || r.link))
      .map((r) => ({
        title: String(r.title || '').trim(),
        url: String(r.url || r.link || '').trim(),
        snippet: String(r.snippet || r.content || r.description || r.text || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 700),
        publishedDate: r.publishedDate || r.date || undefined,
        source: 'keenable' as const,
      }));
  } catch {
    return [];
  }
}

export async function exaWebSearch(
  query: string,
  opts: {
    numResults?: number;
    includeDomains?: string[];
    startPublishedDate?: string;
    maxCharacters?: number;
  } = {},
): Promise<WebHit[]> {
  const apiKey = process.env.EXA_API_KEY?.trim();
  if (!apiKey) return [];
  try {
    const payload: Record<string, any> = {
      query,
      numResults: opts.numResults ?? 8,
      type: 'auto',
      contents: {
        text: { maxCharacters: opts.maxCharacters ?? 900 },
        highlights: { numSentences: 3 },
      },
    };
    if (opts.includeDomains && opts.includeDomains.length > 0) {
      payload.includeDomains = opts.includeDomains;
    }
    if (opts.startPublishedDate) {
      payload.startPublishedDate = opts.startPublishedDate;
    }
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const raw: any[] = Array.isArray(data?.results) ? data.results : [];
    return raw
      .filter((r) => r && r.url)
      .map((r) => {
        const hl = Array.isArray(r.highlights) ? r.highlights.join(' … ') : '';
        const text = String(hl || r.text || r.summary || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 800);
        return {
          title: String(r.title || '').trim(),
          url: String(r.url || '').trim(),
          snippet: text,
          publishedDate: r.publishedDate || undefined,
          source: 'exa' as const,
        };
      });
  } catch {
    return [];
  }
}

export async function dualWebSearch(
  query: string,
  opts: {
    maxResults?: number;
    preferExa?: boolean;
    includeDomains?: string[];
    startPublishedDate?: string;
  } = {},
): Promise<WebHit[]> {
  const limit = opts.maxResults ?? 8;
  const domainQuery =
    opts.includeDomains && opts.includeDomains.length > 0
      ? `(${opts.includeDomains.map((d) => `site:${d}`).join(' OR ')}) ${query}`
      : query;

  const [keenRes, exaRes] = await Promise.allSettled([
    keenableWebSearch(domainQuery, limit),
    exaWebSearch(query, {
      numResults: limit,
      includeDomains: opts.includeDomains,
      startPublishedDate: opts.startPublishedDate,
    }),
  ]);

  const keenHits = keenRes.status === 'fulfilled' ? keenRes.value : [];
  const exaHits = exaRes.status === 'fulfilled' ? exaRes.value : [];

  const ordered = opts.preferExa ? [...exaHits, ...keenHits] : [...keenHits, ...exaHits];
  const byUrl = new Map<string, WebHit>();
  for (const hit of ordered) {
    const norm = hit.url.replace(/\/+$/, '').toLowerCase();
    if (!norm) continue;
    const prev = byUrl.get(norm);
    if (!prev) {
      byUrl.set(norm, hit);
    } else if (hit.snippet.length > prev.snippet.length) {
      byUrl.set(norm, { ...prev, snippet: hit.snippet });
    }
  }
  return Array.from(byUrl.values()).slice(0, limit * 2);
}

/* -------------------------------------------------------------------------- *
 * Pure Deterministic Helpers (exported for offline unit & Stress Lab tests)
 * -------------------------------------------------------------------------- */

const CURRENCY_PATTERNS: Record<string, RegExp[]> = {
  NGN: [
    /(?:₦|NGN\s?|Naira\s?)\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]{2,7}(?:\.[0-9]{1,2})?)/gi,
    /(?:^|[\s(])N\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?)/g,
  ],
  USD: [/(?:\$|USD\s?)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/gi],
  GHS: [/(?:₵|GH₵|GHS\s?)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/gi],
  KES: [/(?:KSh\.?|KES\s?)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/gi],
  GBP: [/(?:£|GBP\s?)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/gi],
  EUR: [/(?:€|EUR\s?)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/gi],
};

/**
 * Extract realistic currency price mentions from a web snippet.
 * Filters out years, zero values, and absurd non-price integers.
 */
export function extractPriceMentions(text: string, currency = 'NGN'): number[] {
  if (!text) return [];
  const code = currency.toUpperCase();
  const patterns = CURRENCY_PATTERNS[code] || CURRENCY_PATTERNS.NGN;
  const minReasonable = code === 'NGN' ? 50 : 0.25;
  const maxReasonable = code === 'NGN' ? 5_000_000 : 100_000;

  const found: number[] = [];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const cleaned = m[1].replace(/,/g, '');
      const val = Number(cleaned);
      if (Number.isFinite(val) && val >= minReasonable && val <= maxReasonable) {
        found.push(Math.round(val * 100) / 100);
      }
    }
  }
  return found;
}

export type PricePositionStatus =
  | 'below_cost'
  | 'underpriced'
  | 'competitive'
  | 'above_market'
  | 'no_market_data';

export interface PricePositionResult {
  marketMin: number | null;
  marketMedian: number | null;
  marketMax: number | null;
  sampleCount: number;
  retailGapPct: number | null;
  status: PricePositionStatus;
  suggestedRetailPrice: number | null;
}

/**
 * Pure arithmetic market position comparison against store Cost/Retail/Wholesale prices.
 * Rejects extreme 10× outlier listings (e.g. a whole carton price sneaking into a single-unit query)
 * relative to the store's own price when sufficient samples exist.
 */
export function computePricePosition(args: {
  storeRetailPrice: number;
  storeWholesalePrice?: number | null;
  storeCostPrice?: number | null;
  marketPrices: number[];
}): PricePositionResult {
  const retail = Number(args.storeRetailPrice) || 0;
  const cost =
    args.storeCostPrice !== undefined && args.storeCostPrice !== null && Number(args.storeCostPrice) > 0
      ? Number(args.storeCostPrice)
      : null;

  // Keep market prices within a sane band around retail (0.15× to 6×) if retail > 0 so a
  // single bulk carton quote doesn't distort single-pack comparison.
  let filtered = args.marketPrices.filter((p) => Number.isFinite(p) && p > 0);
  if (retail > 0 && filtered.length >= 2) {
    const banded = filtered.filter((p) => p >= retail * 0.15 && p <= retail * 6);
    if (banded.length > 0) filtered = banded;
  }

  filtered.sort((a, b) => a - b);

  if (filtered.length === 0) {
    const isBelowCost = cost !== null && retail > 0 && retail < cost;
    return {
      marketMin: null,
      marketMedian: null,
      marketMax: null,
      sampleCount: 0,
      retailGapPct: null,
      status: isBelowCost ? 'below_cost' : 'no_market_data',
      suggestedRetailPrice: isBelowCost && cost ? Math.ceil(Math.round(cost * 115) / 100) : null,
    };
  }

  const mid = Math.floor(filtered.length / 2);
  const marketMedian =
    filtered.length % 2 === 1
      ? filtered[mid]
      : Math.round(((filtered[mid - 1] + filtered[mid]) / 2) * 100) / 100;
  const marketMin = filtered[0];
  const marketMax = filtered[filtered.length - 1];
  const retailGapPct =
    marketMedian > 0 ? Math.round(((retail - marketMedian) / marketMedian) * 1000) / 10 : null;

  let status: PricePositionStatus = 'competitive';
  if (cost !== null && retail < cost) {
    status = 'below_cost';
  } else if (retailGapPct !== null && retailGapPct <= -12) {
    status = 'underpriced';
  } else if (retailGapPct !== null && retailGapPct >= 18) {
    status = 'above_market';
  }

  let suggestedRetailPrice: number | null = null;
  if (status === 'below_cost' || status === 'underpriced') {
    const floor = cost !== null ? Math.ceil(Math.round(cost * 112) / 100) : 0;
    suggestedRetailPrice = Math.max(floor, Math.round(marketMedian));
  }

  return {
    marketMin,
    marketMedian,
    marketMax,
    sampleCount: filtered.length,
    retailGapPct,
    status,
    suggestedRetailPrice,
  };
}

const GENERIC_PHARMA_STOPWORDS = new Set([
  'tablet', 'tablets', 'tab', 'tabs', 'capsule', 'capsules', 'cap', 'caps',
  'syrup', 'suspension', 'solution', 'injection', 'cream', 'ointment', 'gel',
  'drops', 'spray', 'inhaler', 'powder', 'sachet', 'sachets', 'pack', 'packs',
  'box', 'boxes', 'bottle', 'bottles', 'carton', 'piece', 'pieces', 'strip',
  'mg', 'ml', 'mcg', 'gm', 'iu', 'extra', 'plus', 'forte', 'junior', 'adult',
  'kids', 'baby', 'oral', 'water', 'pharmaceutical', 'pharmaceuticals', 'limited',
  'nigeria', 'nafdac', 'alert', 'public', 'recall', 'product', 'batch', 'drug',
  'medicine', 'brand', 'original', 'generic', 'daily', 'care', 'health', 'with',
  'from', 'that', 'this', 'have', 'been', 'for', 'and', 'the',
]);

function significantTokens(input: string): string[] {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 4 && !/^\d+(mg|ml|mcg|g|iu)?$/.test(tok) && !GENERIC_PHARMA_STOPWORDS.has(tok));
}

function extractStrengthTokens(input: string): string[] {
  const matches = String(input || '').toLowerCase().match(/\b\d+(?:\.\d+)?\s*(?:mg|ml|mcg|g|iu)\b/g);
  return matches ? matches.map((s) => s.replace(/\s+/g, '')) : [];
}

export interface NafdacCatalogMatch {
  productId: string;
  productName: string;
  sku: string | null;
  severity: 'high' | 'watch';
  matchedTokens: string[];
  alertTitle: string;
  alertDate: string | null;
  alertUrl: string;
  alertExcerpt: string;
}

/**
 * Pure deterministic matcher linking live NAFDAC safety alerts to a pharmacy's catalog.
 * Requires strong non-generic token overlap so benign products are never false-alarmed.
 */
export function matchNafdacAlertsToCatalog(
  alerts: WebHit[],
  catalogProducts: Array<{
    id: string;
    name: string;
    sku?: string | null;
    manufacturer?: string | null;
    brand?: string | null;
  }>,
): NafdacCatalogMatch[] {
  const highSeverityRe = /\b(recall|recalled|falsified|counterfeit|fake|banned|substandard|unregistered|contaminated|withdraw|withdrawal|seize|seized)\b/i;
  const matches: NafdacCatalogMatch[] = [];
  const seenPairs = new Set<string>();

  for (const alert of alerts) {
    const alertText = `${alert.title} ${alert.snippet}`.toLowerCase();
    const alertTokens = new Set(significantTokens(alertText));
    if (alertTokens.size === 0) continue;
    const isHigh = highSeverityRe.test(alertText);

    for (const prod of catalogProducts) {
      const nameTokens = significantTokens(prod.name);
      if (nameTokens.length === 0) continue;

      const brandTokens = significantTokens(`${prod.brand || ''} ${prod.manufacturer || ''}`);
      const matchedName = nameTokens.filter((t) => alertTokens.has(t));
      const matchedBrand = brandTokens.filter((t) => alertTokens.has(t));

      // Require either the distinctive primary drug/product name (length >= 5) OR >= 2 tokens
      const strongSingle = matchedName.some((t) => t.length >= 6);
      const multiToken = matchedName.length >= 2 || (matchedName.length >= 1 && matchedBrand.length >= 1);
      if (!strongSingle && !multiToken) continue;

      const pairKey = `${prod.id}::${alert.url}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      matches.push({
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku ?? null,
        severity: isHigh ? 'high' : 'watch',
        matchedTokens: Array.from(new Set([...matchedName, ...matchedBrand])).slice(0, 4),
        alertTitle: alert.title || 'NAFDAC Public Alert',
        alertDate: alert.publishedDate || null,
        alertUrl: alert.url,
        alertExcerpt: alert.snippet.slice(0, 260),
      });
    }
  }

  return matches.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return b.matchedTokens.length - a.matchedTokens.length;
  });
}

export interface RankedAlternative {
  id: string;
  name: string;
  price: number;
  stock: number;
  baseUnit: string | null;
  category: string | null;
  dosage: string | null;
  manufacturer: string | null;
  imageUrl: string | null;
  matchScore: number;
  matchReason: string;
}

/**
 * Pure deterministic ranker matching resolved active ingredients & equivalent brand names
 * against a shop's actual IN-STOCK Zeneva catalog (`stock > 0`).
 */
export function rankCatalogAlternatives(
  targetName: string,
  activeIngredients: string[],
  equivalentBrands: string[],
  catalogProducts: Array<{
    id: string;
    name: string;
    price: number;
    stock: number;
    category?: string | null;
    categoryType?: string | null;
    dosage?: string | null;
    manufacturer?: string | null;
    description?: string | null;
    baseUnit?: string | null;
    imageUrl?: string | null;
  }>,
): RankedAlternative[] {
  const normTarget = targetName.trim().toLowerCase();
  const targetStrengths = extractStrengthTokens(targetName);
  const ingredientTokens = Array.from(
    new Set(activeIngredients.flatMap((ing) => significantTokens(ing))),
  );
  const brandTokens = Array.from(
    new Set(equivalentBrands.flatMap((b) => significantTokens(b))),
  );

  const scored: RankedAlternative[] = [];

  for (const p of catalogProducts) {
    if (!p || (p.stock ?? 0) <= 0) continue;
    if (p.categoryType === 'service') continue;
    if (p.name.trim().toLowerCase() === normTarget) continue;

    const hay = `${p.name} ${p.description || ''} ${p.dosage || ''} ${p.manufacturer || ''} ${p.category || ''}`.toLowerCase();
    const matchedIngs = ingredientTokens.filter((t) => hay.includes(t));
    const matchedBrands = brandTokens.filter((t) => hay.includes(t));
    if (matchedIngs.length === 0 && matchedBrands.length === 0) continue;

    let score = matchedIngs.length * 40 + matchedBrands.length * 30;
    const reasons: string[] = [];
    if (matchedIngs.length > 0) {
      reasons.push(`Contains ${matchedIngs.join(', ')}`);
    }
    if (matchedBrands.length > 0) {
      reasons.push(`Equivalent brand match (${matchedBrands[0]})`);
    }

    const candStrengths = extractStrengthTokens(`${p.name} ${p.dosage || ''}`);
    if (targetStrengths.length > 0 && targetStrengths.some((s) => candStrengths.includes(s))) {
      score += 20;
      reasons.push(`Matching strength (${targetStrengths.find((s) => candStrengths.includes(s))})`);
    }

    scored.push({
      id: p.id,
      name: p.name,
      price: p.price ?? 0,
      stock: p.stock ?? 0,
      baseUnit: p.baseUnit ?? null,
      category: p.category ?? null,
      dosage: p.dosage ?? null,
      manufacturer: p.manufacturer ?? null,
      imageUrl: p.imageUrl ?? null,
      matchScore: Math.min(100, score),
      matchReason: reasons.join(' · '),
    });
  }

  return scored
    .sort((a, b) => b.matchScore - a.matchScore || b.stock - a.stock)
    .slice(0, 8);
}

export function extractContactHints(text: string): { phone: string | null; email: string | null } {
  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = text.match(/(?:\+?234|0)[\s-]?(?:70|80|81|90|91)\d[\s-]?\d{3}[\s-]?\d{4}|\+\d{1,3}[\s-]?\d{3,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/);
  return {
    phone: phoneMatch ? phoneMatch[0].replace(/\s+/g, ' ').trim() : null,
    email: emailMatch ? emailMatch[0].toLowerCase() : null,
  };
}

/* -------------------------------------------------------------------------- *
 * 1. 1-Click Drug & Product Spec Auto-Fill (Add Product & Zen AI)
 * -------------------------------------------------------------------------- */

const ProductSpecSchema = z.object({
  canonicalName: z.string().describe('Clean official product or drug name including strength if applicable.'),
  brand: z.string().nullable().describe('Brand name if distinct from product name, else null.'),
  manufacturer: z.string().nullable().describe('Manufacturer or pharmaceutical company (e.g. GSK, Emzor, Fidson), else null.'),
  dosage: z.string().nullable().describe('Strength/dosage or size (e.g. 625mg, 500mg, 200ml), else null.'),
  activeIngredients: z.array(z.string()).describe('Active ingredients for pharmaceuticals/cosmetics, or empty array for general retail.'),
  category: z.string().nullable().describe('Best fitting category (preferring one from the provided category list if applicable).'),
  baseUnit: z.string().describe('Single individual selling unit (e.g. Tablet, Sachet, Capsule, Bottle, Piece).'),
  suggestedPackUnitName: z.string().nullable().describe('Common pack/box unit name (e.g. Pack, Card, Strip, Box, Carton) if sold in multi-packs, else null.'),
  suggestedPackMultiplier: z.number().int().min(2).max(1000).nullable().describe('How many base units are inside 1 pack (e.g. 14 tablets per pack, 10 sachets per pack), else null.'),
  description: z.string().describe('Concise, accurate 1-2 sentence customer/staff description.'),
});

export interface ProductAutoFillResult {
  query: string;
  canonicalName: string;
  brand: string | null;
  manufacturer: string | null;
  dosage: string | null;
  activeIngredients: string[];
  category: string | null;
  baseUnit: string;
  suggestedUom: { unitName: string; multiplier: number } | null;
  description: string;
  imageUrl: string | null;
  sources: Array<{ title: string; url: string }>;
  cached: boolean;
}

export async function lookupProductSpecFromWeb(args: {
  query: string;
  barcode?: string;
  industry?: string;
  availableCategories?: string[];
}): Promise<ProductAutoFillResult> {
  const cleanQuery = `${args.query || ''} ${args.barcode || ''}`.trim();
  if (!cleanQuery) {
    throw new Error('Enter a product name or barcode first.');
  }

  const cacheKey = normalizeCacheKey('autofill', `${cleanQuery}|${args.industry || ''}`);
  const cached = await cacheGet<ProductAutoFillResult>(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const industryHint = args.industry ? ` ${args.industry}` : '';
  const searchQuery = args.barcode
    ? `${cleanQuery} product specifications pack size manufacturer`
    : `${cleanQuery}${industryHint} manufacturer dosage pack size specifications Nigeria`;

  const [hits, images] = await Promise.all([
    dualWebSearch(searchQuery, { maxResults: 6 }),
    performImageSearch(args.query.trim() || cleanQuery, 3).catch(() => []),
  ]);

  const evidence = hits
    .slice(0, 6)
    .map((h, i) => `[${i + 1}] ${h.title}\nURL: ${h.url}\n${h.snippet}`)
    .join('\n\n');

  let spec: z.infer<typeof ProductSpecSchema> | null = null;
  if (isAIConfigured()) {
    try {
      const catList =
        args.availableCategories && args.availableCategories.length > 0
          ? `Store categories (prefer one of these if a close match exists): ${args.availableCategories.join(', ')}.`
          : '';
      const { object } = await generateObjectWithCascade({
        task: 'fast-json',
        schema: ProductSpecSchema,
        system:
          'You extract clean, factual retail & pharmaceutical product catalog metadata from live web search snippets. Never invent pack counts or manufacturers that contradict the snippets; return null for unknown optional fields. Keep descriptions crisp (max 2 sentences).',
        prompt: `Product lookup query: "${cleanQuery}"\nStore industry: "${args.industry || 'General Retail'}"\n${catList}\n\nWeb evidence:\n${evidence || '(No snippets returned — infer cautiously only from well-known product facts in the query.)'}`,
      });
      spec = object;
    } catch {
      spec = null;
    }
  }

  // Deterministic fallback if LLM extraction failed or is unconfigured
  const fallbackStrength = extractStrengthTokens(cleanQuery)[0] || null;
  const fallbackName = spec?.canonicalName?.trim() || args.query.trim() || cleanQuery;
  const result: ProductAutoFillResult = {
    query: cleanQuery,
    canonicalName: fallbackName,
    brand: spec?.brand ?? null,
    manufacturer: spec?.manufacturer ?? null,
    dosage: spec?.dosage ?? fallbackStrength,
    activeIngredients: spec?.activeIngredients ?? [],
    category: spec?.category ?? null,
    baseUnit: spec?.baseUnit?.trim() || (fallbackStrength ? 'Sachet' : 'Piece'),
    suggestedUom:
      spec?.suggestedPackUnitName && spec?.suggestedPackMultiplier && spec.suggestedPackMultiplier >= 2
        ? { unitName: spec.suggestedPackUnitName.trim(), multiplier: spec.suggestedPackMultiplier }
        : null,
    description:
      spec?.description?.trim() ||
      hits[0]?.snippet.slice(0, 200) ||
      `${fallbackName}${fallbackStrength ? ` (${fallbackStrength})` : ''}`,
    imageUrl: images[0]?.urls?.regular || images[0]?.urls?.small || null,
    sources: hits.slice(0, 4).map((h) => ({ title: h.title || h.url, url: h.url })),
    cached: false,
  };

  await cacheSet(cacheKey, result, 24 * 60 * 60);
  return result;
}

/* -------------------------------------------------------------------------- *
 * 2. Live Market Price Intelligence (Zen AI Read-Only Tool)
 * -------------------------------------------------------------------------- */

export interface MarketPriceItemReport {
  productId: string;
  productName: string;
  storeRetailPrice: number;
  storeWholesalePrice: number | null;
  storeCostPrice: number | null;
  marketMin: number | null;
  marketMedian: number | null;
  marketMax: number | null;
  sampleCount: number;
  retailGapPct: number | null;
  status: PricePositionStatus;
  suggestedRetailPrice: number | null;
  sources: Array<{ title: string; url: string }>;
}

export async function checkMarketPricesFromWeb(args: {
  items: Array<{
    id: string;
    name: string;
    price: number;
    wholesalePrice?: number | null;
    costPrice?: number | null;
    baseUnit?: string | null;
  }>;
  currency: string;
  country?: string;
  industry?: string;
}): Promise<{
  currency: string;
  country: string;
  checkedCount: number;
  underpricedCount: number;
  belowCostCount: number;
  items: MarketPriceItemReport[];
}> {
  const country = args.country || (args.currency === 'NGN' ? 'Nigeria' : '');
  const isPharma = /pharma|health|clinic|chemist|drug/i.test(args.industry || '');
  const capped = args.items.slice(0, 8);

  const reports = await Promise.all(
    capped.map(async (item): Promise<MarketPriceItemReport> => {
      const cacheKey = normalizeCacheKey('marketprice', `${item.name}|${args.currency}|${country}`);
      type CachedMarket = { prices: number[]; sources: Array<{ title: string; url: string }> };
      let market = await cacheGet<CachedMarket>(cacheKey);

      if (!market) {
        const domainHint =
          country.toLowerCase() === 'nigeria'
            ? isPharma
              ? 'Nigeria pharmacy price MedPlus HealthPlus DrugStoc OneWellness'
              : 'Nigeria price Jumia Konga Supermart online store'
            : `${country} retail price buy online`.trim();

        const hits = await dualWebSearch(`"${item.name}" ${domainHint}`, { maxResults: 6 });
        const prices: number[] = [];
        const sources: Array<{ title: string; url: string }> = [];

        for (const hit of hits) {
          const extracted = extractPriceMentions(`${hit.title} ${hit.snippet}`, args.currency);
          if (extracted.length > 0) {
            prices.push(...extracted.slice(0, 3));
            if (sources.length < 3) {
              sources.push({ title: hit.title || hit.url, url: hit.url });
            }
          }
        }
        market = { prices, sources };
        await cacheSet(cacheKey, market, 6 * 60 * 60);
      }

      const pos = computePricePosition({
        storeRetailPrice: item.price,
        storeWholesalePrice: item.wholesalePrice,
        storeCostPrice: item.costPrice,
        marketPrices: market.prices,
      });

      return {
        productId: item.id,
        productName: item.name,
        storeRetailPrice: item.price,
        storeWholesalePrice: item.wholesalePrice ?? null,
        storeCostPrice: item.costPrice ?? null,
        ...pos,
        sources: market.sources,
      };
    }),
  );

  return {
    currency: args.currency,
    country: country || 'Regional',
    checkedCount: reports.length,
    underpricedCount: reports.filter((r) => r.status === 'underpriced').length,
    belowCostCount: reports.filter((r) => r.status === 'below_cost').length,
    items: reports,
  };
}

/* -------------------------------------------------------------------------- *
 * 3. NAFDAC Recall & Safety Alert Scanner (Zen AI & Pharmacy Compliance)
 * -------------------------------------------------------------------------- */

export interface NafdacScanReport {
  scannedProducts: number;
  alertsReviewed: number;
  matches: NafdacCatalogMatch[];
  recentBulletins: Array<{ title: string; url: string; publishedDate: string | null; excerpt: string }>;
  disclaimer: string;
}

export async function scanNafdacSafetyAlertsFromWeb(args: {
  products: Array<{
    id: string;
    name: string;
    sku?: string | null;
    manufacturer?: string | null;
    brand?: string | null;
    category?: string | null;
  }>;
  focusQuery?: string;
  industry?: string;
}): Promise<NafdacScanReport> {
  const focus = (args.focusQuery || '').trim();
  const isPharma = /pharma|health|clinic|chemist|drug/i.test(args.industry || '');
  const isRegulatedConsumable = isPharma || /food|beverage|cosmetic|beauty|grocery|supermarket/i.test(args.industry || '') || !args.industry;
  const cacheKey = normalizeCacheKey('safety_alerts', `${focus || 'latest_recalls_2025_2026'}|${isRegulatedConsumable ? 'nafdac' : 'general'}`);
  let alerts = await cacheGet<WebHit[]>(cacheKey);

  if (!alerts) {
    const queries = focus
      ? [
          ...(isRegulatedConsumable
            ? [
                dualWebSearch(`NAFDAC public alert recall falsified "${focus}"`, {
                  maxResults: 8,
                  preferExa: true,
                  includeDomains: ['nafdac.gov.ng'],
                }),
              ]
            : []),
          dualWebSearch(`product recall OR safety alert OR counterfeit "${focus}"`, {
            maxResults: 6,
            preferExa: true,
          }),
        ]
      : isRegulatedConsumable
        ? [
            dualWebSearch('NAFDAC public alert recall falsified counterfeit product Nigeria', {
              maxResults: 12,
              preferExa: true,
              includeDomains: ['nafdac.gov.ng'],
              startPublishedDate: '2025-01-01',
            }),
            dualWebSearch('NAFDAC product recall OR falsified batch public alert Nigeria 2025 2026', {
              maxResults: 10,
              preferExa: true,
            }),
          ]
        : [
            dualWebSearch(`${args.industry || 'consumer'} product safety recall alert 2025 2026`, {
              maxResults: 12,
              preferExa: true,
            }),
          ];

    const settled = await Promise.allSettled(queries);
    const merged: WebHit[] = [];
    const seen = new Set<string>();
    for (const s of settled) {
      if (s.status !== 'fulfilled') continue;
      for (const h of s.value) {
        const k = h.url.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        merged.push(h);
      }
    }
    alerts = merged;
    await cacheSet(cacheKey, alerts, 12 * 60 * 60);
  }

  const targetCatalog = focus
    ? args.products.filter((p) => {
        const hay = `${p.name} ${p.brand || ''} ${p.manufacturer || ''}`.toLowerCase();
        return significantTokens(focus).some((tok) => hay.includes(tok)) || hay.includes(focus.toLowerCase());
      })
    : args.products;

  const matches = matchNafdacAlertsToCatalog(alerts, targetCatalog.length > 0 ? targetCatalog : args.products);

  return {
    scannedProducts: targetCatalog.length > 0 ? targetCatalog.length : args.products.length,
    alertsReviewed: alerts.length,
    matches: matches.slice(0, 15),
    recentBulletins: alerts.slice(0, 6).map((a) => ({
      title: a.title || 'Public Safety Alert',
      url: a.url,
      publishedDate: a.publishedDate || null,
      excerpt: a.snippet.slice(0, 220),
    })),
    disclaimer: isPharma
      ? 'Automated public-bulletin match for rapid screening only. Always verify batch numbers directly on nafdac.gov.ng with your Superintendent Pharmacist before quarantining or dispensing stock.'
      : 'Automated public-bulletin match for rapid screening only. Always verify exact batch or model numbers directly with the manufacturer or regulator before pulling stock.',
  };
}

/* -------------------------------------------------------------------------- *
 * 4. Out-of-Stock Alternative Finder (Zen AI + Active-Ingredient Matching)
 * -------------------------------------------------------------------------- */

const AlternativeExtractSchema = z.object({
  activeIngredients: z.array(z.string()).describe('Active pharmaceutical ingredients or core functional components (e.g. ["Amoxicillin", "Clavulanic Acid"]).'),
  therapeuticClass: z.string().nullable().describe('Short class or purpose (e.g. "Broad-spectrum antibiotic", "Analgesic").'),
  commonEquivalentBrands: z.array(z.string()).describe('Common generic/brand equivalents sold in Nigeria/West Africa or globally (max 10).'),
});

export interface AlternativeFinderResult {
  requestedProduct: string;
  activeIngredients: string[];
  therapeuticClass: string | null;
  commonEquivalentBrands: string[];
  inStockMatches: RankedAlternative[];
  sources: Array<{ title: string; url: string }>;
  disclaimer: string;
}

export async function resolveProductAlternativesFromWeb(args: {
  productName: string;
  industry?: string;
  catalogProducts: Array<{
    id: string;
    name: string;
    price: number;
    stock: number;
    category?: string | null;
    categoryType?: string | null;
    dosage?: string | null;
    manufacturer?: string | null;
    description?: string | null;
    baseUnit?: string | null;
    imageUrl?: string | null;
  }>;
}): Promise<AlternativeFinderResult> {
  const cleanName = args.productName.trim();
  const isPharma = /pharma|health|clinic|chemist|drug/i.test(args.industry || '') || /\b\d+\s*(?:mg|mcg|iu)\b/i.test(cleanName);
  const cacheKey = normalizeCacheKey('alternatives', `${cleanName}|${isPharma ? 'pharma' : 'retail'}`);

  type CachedEquiv = {
    activeIngredients: string[];
    therapeuticClass: string | null;
    commonEquivalentBrands: string[];
    sources: Array<{ title: string; url: string }>;
  };

  let equiv = await cacheGet<CachedEquiv>(cacheKey);
  if (!equiv) {
    const queryStr = isPharma
      ? `"${cleanName}" active ingredient generic equivalent brands pharmacy`
      : `"${cleanName}" comparable alternative brands equivalent products ${args.industry || ''}`.trim();
    const hits = await dualWebSearch(queryStr, { maxResults: 6 });
    const evidence = hits
      .slice(0, 6)
      .map((h, i) => `[${i + 1}] ${h.title}\n${h.snippet}`)
      .join('\n\n');

    let parsed: z.infer<typeof AlternativeExtractSchema> = {
      activeIngredients: significantTokens(cleanName),
      therapeuticClass: null,
      commonEquivalentBrands: [],
    };

    if (isAIConfigured()) {
      try {
        const { object } = await generateObjectWithCascade({
          task: 'fast-json',
          schema: AlternativeExtractSchema,
          system:
            'You identify core specs/active ingredients, product category/class, and common comparable substitute brands for any retail or pharmaceutical product from web evidence. Be concise and accurate.',
          prompt: `Product: "${cleanName}"\nStore industry: "${args.industry || 'General Retail'}"\n\nWeb evidence:\n${evidence || '(No snippets — use established comparable retail/product equivalents only.)'}`,
        });
        parsed = object;
      } catch {
        // Fall back to token extraction
      }
    }

    equiv = {
      activeIngredients: parsed.activeIngredients,
      therapeuticClass: parsed.therapeuticClass,
      commonEquivalentBrands: parsed.commonEquivalentBrands,
      sources: hits.slice(0, 3).map((h) => ({ title: h.title || h.url, url: h.url })),
    };
    await cacheSet(cacheKey, equiv, 7 * 24 * 60 * 60);
  }

  const inStockMatches = rankCatalogAlternatives(
    cleanName,
    equiv.activeIngredients,
    equiv.commonEquivalentBrands,
    args.catalogProducts,
  );

  return {
    requestedProduct: cleanName,
    activeIngredients: equiv.activeIngredients,
    therapeuticClass: equiv.therapeuticClass,
    commonEquivalentBrands: equiv.commonEquivalentBrands,
    inStockMatches,
    sources: equiv.sources,
    disclaimer: isPharma
      ? 'For stock-lookup convenience only — confirm clinical equivalence, dosage, and patient allergies with a licensed Pharmacist before dispensing any substitute.'
      : 'Suggested from live product specs and your in-stock catalog — confirm size, compatibility, and customer preference before substituting.',
  };
}

/* -------------------------------------------------------------------------- *
 * 5. Wholesale Supplier & Distributor Discovery (Reorder Modal + Zen AI)
 * -------------------------------------------------------------------------- */

const SupplierExtractSchema = z.object({
  suppliers: z.array(
    z.object({
      name: z.string(),
      location: z.string().nullable(),
      specialty: z.string().nullable(),
      website: z.string(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      whyRelevant: z.string(),
    }),
  ),
});

export interface DiscoveredSupplier {
  name: string;
  location: string | null;
  specialty: string | null;
  website: string;
  phone: string | null;
  email: string | null;
  whyRelevant: string;
}

export async function discoverWholesaleSuppliersFromWeb(args: {
  productNames: string[];
  industry?: string;
  country?: string;
  state?: string;
}): Promise<{
  querySummary: string;
  suppliers: DiscoveredSupplier[];
  cached: boolean;
}> {
  const cleanProducts = args.productNames.map((s) => s.trim()).filter(Boolean).slice(0, 5);
  const country = args.country || 'Nigeria';
  const region = [args.state, country].filter(Boolean).join(', ');
  const isPharma = /pharma|health|clinic|chemist|drug/i.test(args.industry || '');
  const topic = cleanProducts.length > 0 ? cleanProducts.slice(0, 3).join(', ') : args.industry || 'retail stock';

  const cacheKey = normalizeCacheKey('suppliers', `${topic}|${args.industry || ''}|${region}`);
  const cached = await cacheGet<DiscoveredSupplier[]>(cacheKey);
  if (cached) {
    return { querySummary: `${topic} (${region})`, suppliers: cached, cached: true };
  }

  const searchQuery = isPharma
    ? `verified pharmaceutical wholesale distributor supplier "${cleanProducts[0] || 'drugs'}" ${region} contact`
    : `wholesale distributor supplier "${cleanProducts[0] || topic}" ${args.industry || ''} ${region} contact`;

  const hits = await dualWebSearch(searchQuery, { maxResults: 8, preferExa: true });

  let suppliers: DiscoveredSupplier[] = [];
  if (hits.length > 0 && isAIConfigured()) {
    try {
      const evidence = hits
        .slice(0, 8)
        .map((h, i) => `[${i + 1}] ${h.title}\nURL: ${h.url}\n${h.snippet}`)
        .join('\n\n');
      const { object } = await generateObjectWithCascade({
        task: 'fast-json',
        schema: SupplierExtractSchema,
        system:
          'Extract verified wholesale distributors/suppliers from the provided web search hits. Only include real distributors present in the URLs/snippets; never fabricate phone numbers or emails. Return up to 6 entries.',
        prompt: `Looking for wholesale suppliers for: ${topic}\nIndustry: ${args.industry || 'General Retail'}\nRegion: ${region}\n\nSearch results:\n${evidence}`,
      });
      suppliers = object.suppliers.slice(0, 6);
    } catch {
      suppliers = [];
    }
  }

  if (suppliers.length === 0) {
    suppliers = hits.slice(0, 6).map((h) => {
      const hints = extractContactHints(h.snippet);
      return {
        name: h.title.split(/[|\-–]/)[0].trim() || h.url,
        location: region || null,
        specialty: isPharma ? 'Pharmaceutical Distribution' : args.industry || 'Wholesale Supply',
        website: h.url,
        phone: hints.phone,
        email: hints.email,
        whyRelevant: h.snippet.slice(0, 140),
      };
    });
  }

  await cacheSet(cacheKey, suppliers, 24 * 60 * 60);
  return {
    querySummary: `${topic} (${region})`,
    suppliers,
    cached: false,
  };
}
