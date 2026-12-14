import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/geo — Authoritative first-party country detection for regional pricing.
 *
 * Priority:
 *  1. Hosting edge GeoIP headers (`x-vercel-ip-country`, `cf-ipcountry`,
 *     `cloudfront-viewer-country`). On Vercel production this is populated on
 *     every request from the real client IP with zero third-party latency,
 *     zero rate limits, and zero ad-blocker interference — and works identically
 *     for Web, PWA, and Tauri Desktop/Mobile shells calling `https://zeneva.space/api/geo`.
 *  2. Server-side fallback IP lookup when running locally (`localhost`), where
 *     edge geo headers do not exist.
 *
 * Strictly `no-store` so no CDN or proxy ever caches one visitor's country for another.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store, no-cache, must-revalidate, private, max-age=0',
  Vary: 'Origin, x-vercel-ip-country, cf-ipcountry, cloudfront-viewer-country',
};

const VALID_ISO2_RE = /^[A-Z]{2}$/;
const INVALID_CODES = new Set(['XX', 'T1', 'ZZ']);

function normalizeIso2(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  if (!VALID_ISO2_RE.test(code) || INVALID_CODES.has(code)) return null;
  return code;
}

function iso2ToCountryName(code: string): string {
  if (code === 'NG') return 'Nigeria';
  if (code === 'US') return 'United States';
  if (code === 'GB') return 'United Kingdom';
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const display = new Intl.DisplayNames(['en'], { type: 'region' });
      const resolved = display.of(code);
      if (resolved && resolved !== code) return resolved;
    }
  } catch {
    // Fallback to code below
  }
  return code;
}

function extractClientIp(req: NextRequest): string | null {
  const candidates = [
    req.headers.get('x-forwarded-for')?.split(',')[0],
    req.headers.get('x-real-ip'),
    req.headers.get('cf-connecting-ip'),
  ];
  for (const raw of candidates) {
    const ip = raw?.trim();
    if (!ip) continue;
    // Skip local loopback / private RFC1918 addresses
    if (
      ip === '::1' ||
      ip === '127.0.0.1' ||
      ip.startsWith('::ffff:127.') ||
      ip.startsWith('10.') ||
      ip.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
    ) {
      continue;
    }
    return ip;
  }
  return null;
}

async function serverSideGeoFallback(clientIp: string | null): Promise<{ countryCode: string; country: string } | null> {
  const ipPath = clientIp ? encodeURIComponent(clientIp) : '';
  const providers: Array<{ url: string; read: (d: any) => { code?: string; name?: string } | null }> = [
    {
      url: ipPath ? `https://ipwho.is/${ipPath}` : 'https://ipwho.is/',
      read: (d) => (d?.success ? { code: d.country_code, name: d.country } : null),
    },
    {
      url: ipPath ? `https://api.country.is/${ipPath}` : 'https://api.country.is/',
      read: (d) => (d?.country ? { code: d.country } : null),
    },
    {
      url: ipPath ? `https://ipapi.co/${ipPath}/json/` : 'https://ipapi.co/json/',
      read: (d) => (d?.country_code ? { code: d.country_code, name: d.country_name } : null),
    },
  ];

  for (const provider of providers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(provider.url, {
        signal: controller.signal,
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) continue;
      const parsed = provider.read(await res.json());
      const code = normalizeIso2(parsed?.code);
      if (code) {
        return {
          countryCode: code,
          country: parsed?.name?.trim() || iso2ToCountryName(code),
        };
      }
    } catch {
      // Try next provider
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

export async function GET(req: NextRequest) {
  // 1. Authoritative edge headers (Vercel, Cloudflare, CloudFront)
  const edgeCode =
    normalizeIso2(req.headers.get('x-vercel-ip-country')) ||
    normalizeIso2(req.headers.get('cf-ipcountry')) ||
    normalizeIso2(req.headers.get('cloudfront-viewer-country')) ||
    normalizeIso2(req.headers.get('x-country-code'));

  if (edgeCode) {
    const isNigeria = edgeCode === 'NG';
    return NextResponse.json(
      {
        ok: true,
        countryCode: edgeCode,
        country: iso2ToCountryName(edgeCode),
        isNigeria,
        currency: isNigeria ? 'NGN' : 'USD',
        source: 'edge',
      },
      { status: 200, headers: corsHeaders },
    );
  }

  // 2. Local development / non-edge proxy fallback
  const clientIp = extractClientIp(req);
  const resolved = await serverSideGeoFallback(clientIp);
  if (resolved) {
    const isNigeria = resolved.countryCode === 'NG';
    return NextResponse.json(
      {
        ok: true,
        countryCode: resolved.countryCode,
        country: resolved.country,
        isNigeria,
        currency: isNigeria ? 'NGN' : 'USD',
        source: 'server-fallback',
      },
      { status: 200, headers: corsHeaders },
    );
  }

  return NextResponse.json(
    {
      ok: false,
      countryCode: '',
      country: 'Unknown',
      isNigeria: false,
      currency: 'USD',
      source: 'unknown',
    },
    { status: 200, headers: corsHeaders },
  );
}
