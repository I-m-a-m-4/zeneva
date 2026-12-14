/**
 * Unified, authoritative regional pricing helpers.
 *
 * Business Rule:
 * - Only visitors/merchants located in Nigeria (`NG`) receive Naira (`NGN`, ₦) pricing.
 * - Everyone outside Nigeria (and any unverified/unknown location) receives USD (`$`) pricing.
 * - There is no manual currency toggle between NGN and USD.
 *
 * Detection Priority:
 *  1. First-party Vercel/CDN edge cookie (`zeneva_geo_country`) stamped on the initial
 *     HTML response by `src/middleware.ts` from `x-vercel-ip-country` / `cf-ipcountry`.
 *  2. First-party edge endpoint (`GET /api/geo`, calling `https://zeneva.space/api/geo`
 *     from Tauri native shells) — immune to ad-blockers, CORS blocks, and third-party
 *     free-tier rate limits.
 *  3. Ordered public GeoIP fallbacks (`ipwho.is` -> `api.country.is` -> `ipapi.co` ->
 *     `api.db-ip.com`) with proper ISO-2 normalization (`"NG"` -> `"Nigeria"`).
 *  4. Offline-only fallback: explicit saved `fallbackCountry` on the business profile
 *     (never defaults unknown/offline visitors to Naira).
 */

export type PricingCurrency = 'NGN' | 'USD';

export interface PricingRegionResult {
  country: string;
  countryCode: string;
  isNigeria: boolean;
  currency: PricingCurrency;
  source: 'cookie' | 'session-cache' | 'edge-api' | 'fallback-ip' | 'business-offline' | 'default';
}

const EDGE_COOKIE_NAME = 'zeneva_geo_country';
const SESSION_COUNTRY_KEY = 'zeneva_ip_country';
const SESSION_CODE_KEY = 'zeneva_ip_country_code';
const VALID_ISO2_RE = /^[A-Z]{2}$/;
const INVALID_CODES = new Set(['XX', 'T1', 'ZZ']);

let inFlightRegionPromise: Promise<PricingRegionResult> | null = null;

/**
 * Strictly checks whether a country name or ISO code represents Nigeria.
 * Handles `'NG'`, `'NGA'`, `'Nigeria'`, and `'Federal Republic of Nigeria'`.
 */
export function isNigeriaCountry(value?: string | null): boolean {
  if (!value) return false;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === 'ng' ||
    normalized === 'nga' ||
    normalized === 'nigeria' ||
    normalized === 'federal republic of nigeria'
  );
}

/**
 * Maps any country name or ISO code to the strictly allowed pricing currency.
 * Returns `'NGN'` ONLY for Nigeria; every other country or unknown value returns `'USD'`.
 */
export function getPricingCurrencyForCountry(country?: string | null): PricingCurrency {
  return isNigeriaCountry(country) ? 'NGN' : 'USD';
}

export function normalizeCountryCode(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (VALID_ISO2_RE.test(upper) && !INVALID_CODES.has(upper)) {
    return upper;
  }
  if (isNigeriaCountry(trimmed)) return 'NG';
  return '';
}

export function countryCodeToName(codeOrName?: string | null): string {
  if (!codeOrName) return 'Unknown';
  const trimmed = String(codeOrName).trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown') return 'Unknown';
  if (isNigeriaCountry(trimmed)) return 'Nigeria';

  const upper = trimmed.toUpperCase();
  if (VALID_ISO2_RE.test(upper) && !INVALID_CODES.has(upper)) {
    if (upper === 'US') return 'United States';
    if (upper === 'GB') return 'United Kingdom';
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
        const display = new Intl.DisplayNames(['en'], { type: 'region' });
        const name = display.of(upper);
        if (name && name !== upper) return name;
      }
    } catch {
      // Fall through to code
    }
    return upper;
  }
  return trimmed;
}

/**
 * Reads the edge-stamped `zeneva_geo_country` cookie synchronously in the browser.
 */
export function readEdgeGeoCookie(): string {
  if (typeof document === 'undefined' || !document.cookie) return '';
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === EDGE_COOKIE_NAME) {
      const val = decodeURIComponent(part.slice(eq + 1).trim());
      return normalizeCountryCode(val);
    }
  }
  return '';
}

/**
 * Synchronous read of already-verified region (edge cookie or current session cache).
 * Returns `null` when no verified lookup exists yet in this session.
 */
export function getCachedPricingRegionSync(): PricingRegionResult | null {
  if (typeof window === 'undefined') return null;

  // 1. Authoritative Vercel/CDN edge cookie stamped on HTML response
  const cookieCode = readEdgeGeoCookie();
  if (cookieCode) {
    const isNigeria = cookieCode === 'NG';
    return {
      country: countryCodeToName(cookieCode),
      countryCode: cookieCode,
      isNigeria,
      currency: isNigeria ? 'NGN' : 'USD',
      source: 'cookie',
    };
  }

  // 2. Previously verified sessionStorage cache
  try {
    const cachedCountry = sessionStorage.getItem(SESSION_COUNTRY_KEY);
    const cachedCode = sessionStorage.getItem(SESSION_CODE_KEY) || normalizeCountryCode(cachedCountry);
    if (cachedCountry && cachedCountry !== 'Unknown') {
      const normalizedName = countryCodeToName(cachedCountry);
      const isNigeria = isNigeriaCountry(cachedCode || normalizedName);
      return {
        country: normalizedName,
        countryCode: cachedCode,
        isNigeria,
        currency: isNigeria ? 'NGN' : 'USD',
        source: 'session-cache',
      };
    }
  } catch {
    // Ignore storage access failures
  }

  return null;
}

function persistRegionToSession(country: string, countryCode: string) {
  if (!country || country === 'Unknown') return;
  try {
    sessionStorage.setItem(SESSION_COUNTRY_KEY, country);
    if (countryCode) {
      sessionStorage.setItem(SESSION_CODE_KEY, countryCode);
    }
  } catch {
    // Ignore storage access failures
  }
}

function resolveGeoApiBase(): string {
  if (typeof window === 'undefined') return '';
  const isNative = !!(window as any).__TAURI_INTERNALS__;
  if (!isNative) return '';
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return '';
  return (process.env.NEXT_PUBLIC_BASE_URL || 'https://zeneva.space').replace(/\/+$/, '');
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 2800): Promise<any | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...(controller ? { signal: controller.signal } : {}),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function performLiveGeoLookup(): Promise<PricingRegionResult | null> {
  // 1. Primary: First-party Vercel/CDN edge geo endpoint (works on Web, PWA, Tauri Desktop & Mobile)
  const apiBase = resolveGeoApiBase();
  const geoData = await fetchJsonWithTimeout(`${apiBase}/api/geo`, 3000);
  if (geoData?.ok && (geoData.countryCode || (geoData.country && geoData.country !== 'Unknown'))) {
    const code = normalizeCountryCode(geoData.countryCode || geoData.country);
    const name = countryCodeToName(geoData.country || code);
    const isNigeria = isNigeriaCountry(code || name);
    persistRegionToSession(name, code);
    return {
      country: name,
      countryCode: code,
      isNigeria,
      currency: isNigeria ? 'NGN' : 'USD',
      source: 'edge-api',
    };
  }

  // 2. Public GeoIP fallback chain (normalized for both full names and ISO-2 codes like "NG")
  const providers: Array<{ url: string; read: (d: any) => { code?: string; name?: string } | null }> = [
    {
      url: 'https://ipwho.is/',
      read: (d) => (d?.success ? { code: d.country_code, name: d.country } : null),
    },
    {
      url: 'https://api.country.is/',
      read: (d) => (d?.country ? { code: d.country } : null),
    },
    {
      url: 'https://ipapi.co/json/',
      read: (d) => (d?.country_code || d?.country_name ? { code: d.country_code, name: d.country_name } : null),
    },
    {
      url: 'https://api.db-ip.com/v2/free/self',
      read: (d) => (d?.countryCode || d?.countryName ? { code: d.countryCode, name: d.countryName } : null),
    },
  ];

  for (const provider of providers) {
    const data = await fetchJsonWithTimeout(provider.url, 2500);
    if (!data) continue;
    const parsed = provider.read(data);
    if (!parsed) continue;
    const code = normalizeCountryCode(parsed.code || parsed.name);
    const name = countryCodeToName(parsed.name || code);
    if (name !== 'Unknown') {
      const isNigeria = isNigeriaCountry(code || name);
      persistRegionToSession(name, code);
      return {
        country: name,
        countryCode: code,
        isNigeria,
        currency: isNigeria ? 'NGN' : 'USD',
        source: 'fallback-ip',
      };
    }
  }

  return null;
}

/**
 * Resolves the visitor's real region and locked pricing currency.
 * Multiple simultaneous callers share a single deduped network lookup.
 */
export async function resolvePricingRegion(options?: {
  fallbackCountry?: string | null;
}): Promise<PricingRegionResult> {
  const cached = getCachedPricingRegionSync();
  if (cached) return cached;

  if (!inFlightRegionPromise) {
    inFlightRegionPromise = performLiveGeoLookup()
      .then((live): PricingRegionResult => {
        if (live) return live;
        return {
          country: 'Unknown',
          countryCode: '',
          isNigeria: false,
          currency: 'USD',
          source: 'default',
        };
      })
      .finally(() => {
        inFlightRegionPromise = null;
      });
  }

  const resolved = await inFlightRegionPromise;
  if (resolved.country !== 'Unknown') {
    return resolved;
  }

  // Offline / unreachable fallback: ONLY honor an explicit saved business country
  // when all live lookups failed (never guess Naira for anonymous unknown visitors).
  if (options?.fallbackCountry && options.fallbackCountry.trim() && options.fallbackCountry.toLowerCase() !== 'unknown') {
    const code = normalizeCountryCode(options.fallbackCountry);
    const name = countryCodeToName(options.fallbackCountry);
    const isNigeria = isNigeriaCountry(code || name);
    return {
      country: name,
      countryCode: code,
      isNigeria,
      currency: isNigeria ? 'NGN' : 'USD',
      source: 'business-offline',
    };
  }

  return resolved;
}
