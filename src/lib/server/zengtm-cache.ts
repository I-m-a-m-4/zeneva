import { redis } from '@/lib/redis';

const HAS_REDIS = Boolean(
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
);

// L1 in-process cache (sub-millisecond, zero Firestore, zero Redis network hops)
const l1Store = new Map<string, { value: any; expiresAt: number }>();
const L1_MAX_ENTRIES = 200;

// Short circuit-breaker: if Upstash Redis stalls on a flaky hotspot, stay on L1 memory for 60s
let redisBackoffUntil = 0;

function isRedisReady(): boolean {
  return HAS_REDIS && Date.now() >= redisBackoffUntil;
}

async function withRedisTimeout<T>(op: () => Promise<T>, timeoutMs = 1500): Promise<T | null> {
  if (!isRedisReady()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      op(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('redis_timeout')), timeoutMs);
      }),
    ]);
    return result;
  } catch {
    redisBackoffUntil = Date.now() + 60_000;
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const ZENGTM_CACHE_KEYS = {
  campaigns: 'zengtm:v1:campaigns',
  leads: (campaignId: string) => `zengtm:v1:leads:${campaignId}`,
  offers: (campaignId: string) => `zengtm:v1:offers:${campaignId}`,
  sentHistory: 'zengtm:v1:sent_history',
  lifecycle: 'zengtm:v1:lifecycle',
  analytics: 'zengtm:v1:analytics',
  competitors: 'zengtm:v1:competitors',
  lookalikes: 'zengtm:v1:lookalikes',
  senders: 'zengtm:v1:senders',
  engineStatus: 'zengtm:v1:engine_status',
};

function l1Set(key: string, value: any, ttlSec: number): void {
  if (l1Store.size >= L1_MAX_ENTRIES) {
    const oldestKey = l1Store.keys().next().value;
    if (oldestKey) l1Store.delete(oldestKey);
  }
  l1Store.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
}

export async function zengtmCacheGet<T>(key: string): Promise<T | null> {
  const hit = l1Store.get(key);
  if (hit) {
    if (Date.now() < hit.expiresAt) return hit.value as T;
    l1Store.delete(key);
  }

  const raw = await withRedisTimeout(() => redis.get<T>(key), 1500);
  if (raw !== null && raw !== undefined) {
    l1Set(key, raw, 90);
    return raw;
  }
  return null;
}

export async function zengtmCacheSet<T>(key: string, value: T, ttlSec: number): Promise<void> {
  // Always populate L1 synchronously (<0.1ms) and replicate to Upstash Redis non-blocking
  l1Set(key, value, ttlSec);
  if (isRedisReady()) {
    void withRedisTimeout(() => redis.set(key, value, { ex: ttlSec }), 2000);
  }
}

export async function zengtmCacheWrap<T>(
  key: string,
  ttlSec: number,
  loader: () => Promise<T>,
  forceRefresh = false,
): Promise<T> {
  if (!forceRefresh) {
    const cached = await zengtmCacheGet<T>(key);
    if (cached !== null) return cached;
  }
  const fresh = await loader();
  await zengtmCacheSet(key, fresh, ttlSec);
  return fresh;
}

export async function zengtmCacheInvalidate(...keys: string[]): Promise<void> {
  const cleanKeys = keys.filter(Boolean);
  if (cleanKeys.length === 0) return;

  for (const k of cleanKeys) {
    if (k.endsWith('*')) {
      const prefix = k.slice(0, -1);
      for (const existing of Array.from(l1Store.keys())) {
        if (existing.startsWith(prefix)) l1Store.delete(existing);
      }
    } else {
      l1Store.delete(k);
    }
  }

  const exactKeys = cleanKeys.filter((k) => !k.endsWith('*'));
  if (exactKeys.length > 0 && isRedisReady()) {
    await withRedisTimeout(() => redis.del(...exactKeys), 1500);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ZERO-FIRESTORE API USAGE COUNTERS (Stored in L1 Memory + Upstash Redis)
// Eliminates 2 Firestore writes per Keenable/Exa/Groq/Port-25 call completely!
// ─────────────────────────────────────────────────────────────────────────────
const memApiUsage = new Map<string, Record<string, { count: number; lastUsed: string | null }>>();

export async function zengtmIncrApiUsage(
  campaignId: string | undefined,
  provider: string,
  count: number = 1,
): Promise<void> {
  if (count <= 0) return;
  const now = new Date().toISOString();
  const safeCampaignId = (campaignId || 'global').replace(/[^a-zA-Z0-9_-]/g, '_');
  const targets = ['summary', `campaign_${safeCampaignId}`];

  for (const t of targets) {
    const cur = memApiUsage.get(t) || {};
    cur[provider] = {
      count: Number(cur[provider]?.count || 0) + count,
      lastUsed: now,
    };
    memApiUsage.set(t, cur);
  }

  if (isRedisReady()) {
    void withRedisTimeout(
      () =>
        Promise.all(
          targets.map(async (t) => {
            const key = `zengtm:v1:api_usage:${t}`;
            await Promise.all([
              redis.hincrby(key, `${provider}:count`, count),
              redis.hset(key, { [`${provider}:lastUsed`]: now }),
            ]);
          }),
        ),
      2000,
    );
  }
}

export async function zengtmGetApiUsage(
  docKey: string,
): Promise<Record<string, { count: number; lastUsed: string | null }>> {
  const out: Record<string, { count: number; lastUsed: string | null }> = {};

  const hash = await withRedisTimeout(
    () => redis.hgetall<Record<string, any>>(`zengtm:v1:api_usage:${docKey}`),
    1500,
  );
  if (hash && typeof hash === 'object') {
    for (const [field, val] of Object.entries(hash)) {
      const [prov, prop] = field.split(':');
      if (!prov || !prop) continue;
      if (!out[prov]) out[prov] = { count: 0, lastUsed: null };
      if (prop === 'count') out[prov].count = Number(val || 0);
      if (prop === 'lastUsed') out[prov].lastUsed = val ? String(val) : null;
    }
    return out;
  }

  return memApiUsage.get(docKey) || out;
}
