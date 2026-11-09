import { extractContact } from './contact-extract';
import { DISCOVERY_USER_AGENT } from './lead-discovery-config';
import { fetchWithTimeout } from './fetch-timeout';

/**
 * Contact-page second pass.
 *
 * Search snippets rarely include a shop's email, but the shop's own /contact
 * page usually does. This is a bounded, best-effort fetch: at most two paths,
 * a short timeout, no redirects followed, and a hostname guard so the server
 * cannot be pointed at localhost or a private network address by a crafted
 * search result.
 */

export interface WebsiteContact {
  email?: string;
  phone?: string;
  sourceUrl?: string;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^0\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^\[?::1\]?$/,
  /\.local$/i,
  /\.internal$/i,
  /\.localhost$/i,
];

export function isSafePublicHost(host: string): boolean {
  const clean = String(host || '').trim().toLowerCase();
  if (!clean || !clean.includes('.')) return false;
  if (!/^[a-z0-9.-]+$/.test(clean)) return false;
  return !PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(clean));
}

const CONTACT_PATHS = ['/contact', '/contact-us'];

export async function fetchWebsiteContact(
  domain: string,
  timeoutMs = 8000,
): Promise<WebsiteContact> {
  if (!isSafePublicHost(domain)) return {};

  for (const path of CONTACT_PATHS) {
    const url = `https://${domain}${path}`;
    try {
      const response = await fetchWithTimeout(
        url,
        {
          headers: {
            'User-Agent': DISCOVERY_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml',
          },
          // Do not follow redirects: a public page could redirect to an internal
          // address, which the initial hostname check would never see.
          redirect: 'manual',
        },
        timeoutMs,
      );

      if (!response.ok) continue;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) continue;

      const html = (await response.text()).slice(0, 250_000);
      const contacts = extractContact(html);
      if (contacts.emails.length || contacts.phones.length) {
        return {
          email: contacts.emails[0],
          phone: contacts.phones[0],
          sourceUrl: url,
        };
      }
    } catch {
      // A shop with a broken contact page is not an error worth surfacing.
    }
  }

  return {};
}

/** Run `task` over `items` with a fixed concurrency ceiling. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length || 1) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await task(items[index]);
    }
  });

  await Promise.all(workers);
  return results;
}
