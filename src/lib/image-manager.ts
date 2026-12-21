/**
 * ImageManager tracks genuine image load failures and generates safe cache filenames.
 *
 * Important invariants:
 * 1. Never poison the unreachable list when local FS/HTTP caching fails — a Tauri ACL
 *    or local disk error does NOT mean the remote `https://` image is down. Previously,
 *    calling `markUnreachable(url)` inside `getLocalUri`'s catch block caused every
 *    product image to load fine on the first visit, then turn permanently broken
 *    (`ImageOff`) as soon as the user navigated away and returned to POS or Inventory.
 * 2. Never return `convertFileSrc(...)` (`http://asset.localhost/...`) unless the Tauri
 *    CSP explicitly permits `asset:` / `http://asset.localhost` in `img-src`; otherwise
 *    the WebView blocks every cached image on the second render.
 * 3. Filenames must hash the entire URL (not `btoa(url).substring(0, 32)`, which collided
 *    for every Firebase Storage / ImageKit URL sharing the same origin prefix).
 */

/** Short backoff for genuinely unreachable remote image URLs. */
const FAILURE_TTL_MS = 2 * 60 * 1000;

const LEGACY_FAILURE_STORE_KEY = 'zeneva_image_failures';
const FAILURE_STORE_KEY = 'zeneva_image_failures_v2';

const VALID_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif']);

const failedUrls = new Map<string, number>();
let failuresLoaded = false;

function loadFailures() {
  if (failuresLoaded || typeof window === 'undefined') return;
  failuresLoaded = true;
  try {
    // Purge the poisoned legacy v1 cache that persisted Tauri FS/ACL failures for 30 minutes.
    localStorage.removeItem(LEGACY_FAILURE_STORE_KEY);
    const raw = localStorage.getItem(FAILURE_STORE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    for (const [url, at] of Object.entries(parsed)) {
      if (typeof at === 'number' && now - at < FAILURE_TTL_MS) {
        failedUrls.set(url, at);
      }
    }
  } catch {
    // Corrupt or unavailable storage - start clean.
  }
}

function persistFailures() {
  if (typeof window === 'undefined') return;
  try {
    if (failedUrls.size === 0) {
      localStorage.removeItem(FAILURE_STORE_KEY);
    } else {
      localStorage.setItem(
        FAILURE_STORE_KEY,
        JSON.stringify(Object.fromEntries(failedUrls)),
      );
    }
  } catch {
    // Quota or private mode - in-memory map still works.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    failedUrls.clear();
    persistFailures();
  });
}

/** Deterministic 64-bit (dual FNV-1a 32-bit) hex digest across the full URL. */
function hashUrlFull(url: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < url.length; i++) {
    const ch = url.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export class ImageManager {
  /**
   * True only when an actual `<img>` element failed to load this URL very recently
   * while the device was online.
   */
  static isKnownUnreachable(url: string): boolean {
    if (!url) return false;
    const isTauri = typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
    if (!isTauri) return false;
    loadFailures();
    const failedAt = failedUrls.get(url);
    if (failedAt === undefined) return false;
    if (Date.now() - failedAt >= FAILURE_TTL_MS) {
      failedUrls.delete(url);
      persistFailures();
      return false;
    }
    return true;
  }

  /** Record a verified `<img>` network failure while online (Tauri only). */
  static markUnreachable(url: string) {
    if (!url) return;
    const isTauri = typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
    if (!isTauri) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    loadFailures();
    failedUrls.set(url, Date.now());
    persistFailures();
  }

  /** Clear a single URL from the unreachable cache once it loads successfully. */
  static markReachable(url: string) {
    if (!url) return;
    loadFailures();
    if (failedUrls.delete(url)) {
      persistFailures();
    }
  }

  /** Clear the skip list - used by any manual "retry images" action. */
  static clearUnreachable() {
    failedUrls.clear();
    persistFailures();
  }

  /**
   * Generate a collision-free, path-safe filename from any image URL.
   * Exposed for tests and future asset-protocol caching.
   */
  static getFilename(url: string): string {
    const digest = hashUrlFull(url);
    let ext = 'img';
    try {
      const parsed = new URL(url);
      const lastSeg = parsed.pathname.split('/').pop() || '';
      const dotIdx = lastSeg.lastIndexOf('.');
      if (dotIdx > 0) {
        const candidate = lastSeg.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (VALID_EXTENSIONS.has(candidate)) {
          ext = candidate;
        }
      }
    } catch {
      // Non-standard URL: keep safe default extension
    }
    return `${digest}.${ext}`;
  }

  /**
   * Returns a WebView-safe image URI.
   * WebView2 / WKWebView natively caches `https://` responses on disk under the
   * standard HTTP cache without violating `img-src 'self' data: blob: https:` CSP
   * or triggering Tauri FS/HTTP ACL rejections.
   */
  static async getLocalUri(url: string): Promise<string> {
    return url;
  }
}
