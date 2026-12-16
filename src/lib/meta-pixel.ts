'use client';

export const META_PIXEL_ID =
  process.env.NEXT_PUBLIC_META_PIXEL_ID || '994105346803834';

const META_ATTR_KEY = 'zeneva_meta_attr';
const GTM_ATTR_KEY = 'zeneva_gtm_attr';
const DEDUPE_PREFIX = 'zeneva_meta_evt_';

export interface MetaAttributionData {
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  fbclid: string;
  fbc: string;
  fbp: string;
  refLead: string;
  refBiz: string;
  refPost: string;
  landingPath: string;
  capturedAt: string;
}

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: unknown;
    __TAURI_INTERNALS__?: unknown;
  }
}

function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.__TAURI_INTERNALS__) ||
    window.location.protocol === 'tauri:' ||
    window.location.hostname === 'tauri.localhost'
  );
}

function getCookie(name: string): string {
  if (typeof document === 'undefined') return '';
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

function setFirstPartyCookie(name: string, value: string, days = 90) {
  if (typeof document === 'undefined' || !value) return;
  try {
    const expires = new Date(Date.now() + days * 86400 * 1000).toUTCString();
    document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
  } catch {
    // Ignore storage/cookie restrictions
  }
}

export function isMetaPixelActive(): boolean {
  if (typeof window === 'undefined') return false;
  if (!META_PIXEL_ID || isTauriRuntime()) return false;
  if (process.env.NODE_ENV === 'production') return true;
  try {
    return new URLSearchParams(window.location.search).get('meta_debug') === '1';
  } catch {
    return false;
  }
}

/**
 * Captures UTM parameters, fbclid, _fbc/_fbp cookies, and GTM referral params
 * on any landing route and persists them across client-side navigations so
 * Meta Ads visitors who land on `/` and later sign up on `/signup` retain full
 * attribution.
 */
export function captureMetaAttribution(): MetaAttributionData | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = (params.get('utm_source') || '').trim();
    const utmMedium = (params.get('utm_medium') || '').trim();
    const utmCampaign = (params.get('utm_campaign') || '').trim();
    const utmContent = (params.get('utm_content') || '').trim();
    const utmTerm = (params.get('utm_term') || '').trim();
    const fbclid = (params.get('fbclid') || '').trim();
    const refLead = (params.get('ref_lead') || '').trim();
    const refBiz = (params.get('ref_biz') || '').trim();
    const refPost = (params.get('ref_post') || '').trim();

    let fbc = getCookie('_fbc');
    if (!fbc && fbclid) {
      fbc = `fb.1.${Date.now()}.${fbclid}`;
      setFirstPartyCookie('_fbc', fbc, 90);
    }
    const fbp = getCookie('_fbp');

    const hasIncomingParams = Boolean(
      utmSource ||
        utmMedium ||
        utmCampaign ||
        utmContent ||
        utmTerm ||
        fbclid ||
        refLead ||
        refBiz ||
        refPost
    );

    const existing = getMetaAttribution();
    if (!hasIncomingParams) {
      if (existing && (fbc || fbp) && (!existing.fbc || !existing.fbp)) {
        const refreshed: MetaAttributionData = {
          ...existing,
          fbc: existing.fbc || fbc,
          fbp: existing.fbp || fbp,
        };
        const serialized = JSON.stringify(refreshed);
        sessionStorage.setItem(META_ATTR_KEY, serialized);
        localStorage.setItem(META_ATTR_KEY, serialized);
        return refreshed;
      }
      return existing;
    }

    const resolvedSource =
      utmSource || (fbclid ? 'meta' : existing?.utmSource || '');

    const data: MetaAttributionData = {
      utmSource: resolvedSource,
      utmMedium: utmMedium || (fbclid ? 'paid_social' : existing?.utmMedium || ''),
      utmCampaign: utmCampaign || existing?.utmCampaign || '',
      utmContent: utmContent || existing?.utmContent || '',
      utmTerm: utmTerm || existing?.utmTerm || '',
      fbclid: fbclid || existing?.fbclid || '',
      fbc: fbc || existing?.fbc || '',
      fbp: fbp || existing?.fbp || '',
      refLead: refLead || existing?.refLead || '',
      refBiz: refBiz || existing?.refBiz || '',
      refPost: refPost || utmContent || existing?.refPost || '',
      landingPath: window.location.pathname || '/',
      capturedAt: new Date().toISOString(),
    };

    const serialized = JSON.stringify(data);
    sessionStorage.setItem(META_ATTR_KEY, serialized);
    localStorage.setItem(META_ATTR_KEY, serialized);

    // Also mirror into zeneva_gtm_attr so existing /api/gtm/intent bridge records
    // Meta Ads signups on businessInstances.gtmAttribution automatically.
    sessionStorage.setItem(
      GTM_ATTR_KEY,
      JSON.stringify({
        refLead: data.refLead,
        refBiz: data.refBiz,
        utmSource: data.utmSource,
        utmContent: data.utmContent,
        utmCampaign: data.utmCampaign,
        refPost: data.refPost || data.utmContent,
      })
    );

    return data;
  } catch {
    return null;
  }
}

export function getMetaAttribution(): MetaAttributionData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      sessionStorage.getItem(META_ATTR_KEY) ||
      localStorage.getItem(META_ATTR_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as MetaAttributionData;
  } catch {
    return null;
  }
}

/**
 * Appends persisted UTM / fbclid params to an internal href (such as `/signup`)
 * without clobbering existing query parameters.
 */
export function appendAttributionToHref(href: string): string {
  if (typeof window === 'undefined') return href;
  try {
    const attr = getMetaAttribution();
    if (!attr) return href;
    const url = new URL(href, window.location.origin);
    const pairs: Array<[string, string]> = [
      ['utm_source', attr.utmSource],
      ['utm_medium', attr.utmMedium],
      ['utm_campaign', attr.utmCampaign],
      ['utm_content', attr.utmContent],
      ['utm_term', attr.utmTerm],
      ['fbclid', attr.fbclid],
    ];
    for (const [k, v] of pairs) {
      if (v && !url.searchParams.has(k)) {
        url.searchParams.set(k, v);
      }
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}

function hasFiredOnce(dedupeKey: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const key = `${DEDUPE_PREFIX}${dedupeKey}`;
    if (sessionStorage.getItem(key)) return true;
    sessionStorage.setItem(key, '1');
    return false;
  } catch {
    return false;
  }
}

function buildEventParams(extra?: Record<string, unknown>): Record<string, unknown> {
  const attr = getMetaAttribution();
  const base: Record<string, unknown> = { ...(extra || {}) };
  if (attr?.utmSource) base.utm_source = attr.utmSource;
  if (attr?.utmCampaign) base.utm_campaign = attr.utmCampaign;
  if (attr?.utmContent) base.utm_content = attr.utmContent;
  return base;
}

export function fbqTrack(
  eventName: string,
  params?: Record<string, unknown>,
  eventId?: string
) {
  if (!isMetaPixelActive()) return;
  try {
    if (typeof window.fbq !== 'function') return;
    const payload = params ? buildEventParams(params) : undefined;
    if (eventId) {
      window.fbq('track', eventName, payload || {}, { eventID: eventId });
    } else if (payload) {
      window.fbq('track', eventName, payload);
    } else {
      window.fbq('track', eventName);
    }
  } catch {
    // Never break UI flows if Meta Pixel is blocked
  }
}

export function trackMetaPageView() {
  fbqTrack('PageView');
}

export function trackMetaViewContent(args: {
  contentName: string;
  contentCategory?: string;
  value?: number;
  currency?: string;
}) {
  fbqTrack('ViewContent', {
    content_name: args.contentName,
    content_category: args.contentCategory || 'pos_software',
    ...(typeof args.value === 'number' ? { value: args.value } : {}),
    ...(args.currency ? { currency: args.currency } : {}),
  });
}

export function trackMetaContact(args: {
  channel: 'whatsapp' | 'email';
  source: string;
}) {
  fbqTrack('Contact', {
    content_name: `zeneva_${args.channel}_inquiry`,
    content_category: args.channel,
    source: args.source,
  });
}

export function trackMetaLead(args: {
  source: string;
  subject?: string;
}) {
  fbqTrack('Lead', {
    content_name: args.subject || 'zeneva_contact_inquiry',
    content_category: 'sales_inquiry',
    source: args.source,
  });
}

export function trackMetaCompleteRegistration(args: {
  method: 'password' | 'google' | 'google-redirect';
  uid: string;
  isInvited?: boolean;
}) {
  if (hasFiredOnce(`reg_${args.uid}`)) return;
  fbqTrack(
    'CompleteRegistration',
    {
      content_name: args.isInvited ? 'Zeneva Staff Invite Signup' : 'Zeneva 14-Day Pro Trial Signup',
      status: 'completed',
      registration_method: args.method,
      value: 0,
      currency: 'NGN',
    },
    `reg_${args.uid}`
  );
}

export function trackMetaStartTrial(args: {
  businessId: string;
  currency?: string;
}) {
  if (hasFiredOnce(`trial_${args.businessId}`)) return;
  const currency = args.currency === 'USD' ? 'USD' : 'NGN';
  fbqTrack(
    'StartTrial',
    {
      content_name: 'Zeneva 14-Day Free Pro Trial',
      value: 0,
      currency,
      predicted_ltv: currency === 'USD' ? 10 : 13000,
    },
    `trial_${args.businessId}`
  );
}

export function trackMetaInitiateCheckout(args: {
  plan: string;
  cycle: string;
  value: number;
  currency: string;
}) {
  fbqTrack('InitiateCheckout', {
    content_name: `Zeneva ${args.plan} (${args.cycle})`,
    content_category: 'subscription',
    value: args.value,
    currency: args.currency,
    num_items: 1,
  });
}

export function trackMetaSubscribe(args: {
  plan: string;
  cycle: string;
  value: number;
  currency: string;
  transactionId?: string;
}) {
  const dedupeId = args.transactionId || `${args.plan}_${args.value}_${Date.now()}`;
  if (hasFiredOnce(`sub_${dedupeId}`)) return;
  const payload = {
    content_name: `Zeneva ${args.plan} (${args.cycle})`,
    content_category: 'subscription',
    value: args.value,
    currency: args.currency,
    predicted_ltv: args.value,
  };
  fbqTrack('Subscribe', payload, `sub_${dedupeId}`);
  fbqTrack('Purchase', payload, `pur_${dedupeId}`);
}
