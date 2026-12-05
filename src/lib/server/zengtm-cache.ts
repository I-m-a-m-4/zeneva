import * as zlib from 'zlib';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { redis } from '@/lib/redis';

const HAS_REDIS = Boolean(
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
);

// Anchor L1 cache & stats on globalThis so Next.js dev/module instances ALWAYS share the exact same cache!
const g = globalThis as unknown as {
  __zengtmL1Store?: Map<string, { value: any; expiresAt: number }>;
  __zengtmMemApiUsage?: Map<string, Record<string, { count: number; lastUsed: string | null }>>;
  __zengtmCacheStats?: {
    l1Hits: number;
    diskHits: number;
    redisHits: number;
    firestoreMisses: number;
    redisWrites: number;
    redisWriteErrors: number;
    lastRedisError: string | null;
    redisBackoffUntil: number;
    consecutiveRedisErrors: number;
  };
};

if (!g.__zengtmL1Store) g.__zengtmL1Store = new Map();
if (!g.__zengtmMemApiUsage) g.__zengtmMemApiUsage = new Map();
if (!g.__zengtmCacheStats) {
  g.__zengtmCacheStats = {
    l1Hits: 0,
    diskHits: 0,
    redisHits: 0,
    firestoreMisses: 0,
    redisWrites: 0,
    redisWriteErrors: 0,
    lastRedisError: null,
    redisBackoffUntil: 0,
    consecutiveRedisErrors: 0,
  };
}

const l1Store = g.__zengtmL1Store;
const memApiUsage = g.__zengtmMemApiUsage;
const cacheStats = g.__zengtmCacheStats;
const L1_MAX_ENTRIES = 250;

// Local gzip disk cache fallback (used automatically if Upstash is unreachable or on local laptop dev,
// surviving full Next.js restarts so ZenGTM NEVER burns thousands of Firestore reads!)
const DISK_CACHE_DIR = path.join(os.tmpdir(), 'zengtm-cache-v2');

function diskFilePath(key: string): string {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return path.join(DISK_CACHE_DIR, `${safe}.gz`);
}

function diskCacheGet<T>(key: string): T | null {
  try {
    const fp = diskFilePath(key);
    if (!fs.existsSync(fp)) return null;
    const raw = fs.readFileSync(fp);
    const parsed = JSON.parse(zlib.gunzipSync(raw).toString('utf8'));
    if (parsed && typeof parsed.expiresAt === 'number' && Date.now() < parsed.expiresAt) {
      return parsed.value as T;
    }
    try { fs.unlinkSync(fp); } catch (_) {}
  } catch (_) {}
  return null;
}

function diskCacheSet(key: string, value: any, ttlSec: number): void {
  try {
    if (!fs.existsSync(DISK_CACHE_DIR)) fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
    const fp = diskFilePath(key);
    const payload = JSON.stringify({ expiresAt: Date.now() + ttlSec * 1000, value });
    fs.writeFileSync(fp, zlib.gzipSync(Buffer.from(payload, 'utf8'), { level: 5 }));
  } catch (_) {}
}

function diskCacheDelete(key: string): void {
  try {
    if (key.endsWith('*')) {
      const prefix = key.slice(0, -1).replace(/[^a-zA-Z0-9._-]/g, '_');
      if (fs.existsSync(DISK_CACHE_DIR)) {
        for (const f of fs.readdirSync(DISK_CACHE_DIR)) {
          if (f.startsWith(prefix)) {
            try { fs.unlinkSync(path.join(DISK_CACHE_DIR, f)); } catch (_) {}
          }
        }
      }
      return;
    }
    const fp = diskFilePath(key);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch (_) {}
}

export function getZenGtmCacheStats() {
  return {
    hasRedis: HAS_REDIS,
    redisOnline: isRedisReady(),
    l1Keys: l1Store.size,
    l1Hits: cacheStats.l1Hits,
    diskHits: cacheStats.diskHits,
    redisHits: cacheStats.redisHits,
    firestoreMisses: cacheStats.firestoreMisses,
    redisWrites: cacheStats.redisWrites,
    redisWriteErrors: cacheStats.redisWriteErrors,
    lastRedisError: cacheStats.lastRedisError,
  };
}

function isRedisReady(): boolean {
  return HAS_REDIS && Date.now() >= cacheStats.redisBackoffUntil;
}

async function withRedisTimeout<T>(op: () => Promise<T>, timeoutMs = 2000): Promise<T | null> {
  if (!isRedisReady()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      op(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('redis_timeout')), timeoutMs);
      }),
    ]);
    cacheStats.consecutiveRedisErrors = 0;
    return result;
  } catch (err: any) {
    const msg = String(err?.cause?.code || err?.message || 'redis_error');
    cacheStats.lastRedisError = msg;
    cacheStats.consecutiveRedisErrors++;
    // If Upstash hostname is dead (ENOTFOUND), back off for 5 minutes immediately so requests stay sub-50ms!
    if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) {
      cacheStats.redisBackoffUntil = Date.now() + 5 * 60_000;
    } else if (cacheStats.consecutiveRedisErrors >= 2) {
      cacheStats.redisBackoffUntil = Date.now() + 60_000;
    }
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Gzip compression envelope for payloads > 2KB: shrinks 625 leads from ~900KB JSON down to ~85KB!
interface GzEnvelope {
  __zengtm_gz: 1;
  d: string;
}

function encodeForRedis(value: any): any {
  try {
    const json = JSON.stringify(value);
    if (json.length < 2048) return value;
    const gz = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 6 }).toString('base64');
    return { __zengtm_gz: 1, d: gz } satisfies GzEnvelope;
  } catch {
    return value;
  }
}

function decodeFromRedis<T>(raw: any): T | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object' && raw.__zengtm_gz === 1 && typeof raw.d === 'string') {
    try {
      const json = zlib.gunzipSync(Buffer.from(raw.d, 'base64')).toString('utf8');
      return JSON.parse(json) as T;
    } catch {
      return null;
    }
  }
  return raw as T;
}

export const ZENGTM_CACHE_KEYS = {
  campaigns: 'zengtm:v2:campaigns',
  leads: (campaignId: string) => `zengtm:v2:leads:${campaignId}`,
  offers: (campaignId: string) => `zengtm:v2:offers:${campaignId}`,
  sentHistory: 'zengtm:v2:sent_history',
  lifecycle: 'zengtm:v2:lifecycle',
  analytics: 'zengtm:v2:analytics',
  competitors: 'zengtm:v2:competitors',
  lookalikes: 'zengtm:v2:lookalikes',
  socialMentions: 'zengtm:v2:social_mentions',
  senders: 'zengtm:v2:senders',
  engineStatus: 'zengtm:v2:engine_status',
  activityLog: 'zengtm:v2:activity_log',
};

// Long TTLs because ALL ZenGTM mutations flow through `/api/admin/seo` and patch/update cache write-through!
export const ZENGTM_TTL = {
  leads: 6 * 3600,        // 6 hours in Upstash / disk (0 Firestore reads on tab/campaign switch & daemon ticks!)
  campaigns: 2 * 3600,    // 2 hours (rebuilt directly from cached leads -> 0 Firestore reads!)
  sentHistory: 2 * 3600,  // 2 hours
  analytics: 2 * 3600,    // 2 hours
  lifecycle: 3600,        // 1 hour
  offers: 6 * 3600,       // 6 hours
  competitors: 6 * 3600,  // 6 hours
  lookalikes: 6 * 3600,   // 6 hours
  socialMentions: 2 * 3600, // 2 hours
  senders: 2 * 3600,      // 2 hours
  activityLog: 15 * 60,   // 15 minutes
};

function l1Set(key: string, value: any, ttlSec: number): void {
  if (l1Store.size >= L1_MAX_ENTRIES) {
    const oldestKey = l1Store.keys().next().value;
    if (oldestKey) l1Store.delete(oldestKey);
  }
  const l1Ttl = Math.min(ttlSec, 1800);
  l1Store.set(key, { value, expiresAt: Date.now() + l1Ttl * 1000 });
}

export async function zengtmCacheGet<T>(key: string): Promise<T | null> {
  // Tier 1: Shared globalThis L1 RAM (<0.1ms, 0 Firestore, 0 Network)
  const hit = l1Store.get(key);
  if (hit) {
    if (Date.now() < hit.expiresAt) {
      cacheStats.l1Hits++;
      return hit.value as T;
    }
    l1Store.delete(key);
  }

  // Tier 2: Upstash Redis (gzip-compressed, shared across Vercel serverless instances!)
  const raw = await withRedisTimeout(() => redis.get<any>(key), 2000);
  const decoded = decodeFromRedis<T>(raw);
  if (decoded !== null && decoded !== undefined) {
    cacheStats.redisHits++;
    l1Set(key, decoded, 600);
    return decoded;
  }

  // Tier 3: Local gzip disk fallback (protects Firestore even if Upstash is unreachable or dev server restarted!)
  const diskVal = diskCacheGet<T>(key);
  if (diskVal !== null && diskVal !== undefined) {
    cacheStats.diskHits++;
    l1Set(key, diskVal, 600);
    return diskVal;
  }

  return null;
}

export async function zengtmCacheSet<T>(key: string, value: T, ttlSec: number): Promise<void> {
  // Populate L1 RAM + local gzip disk cache synchronously, and replicate gzip blob to Upstash non-blocking
  l1Set(key, value, ttlSec);
  diskCacheSet(key, value, ttlSec);
  if (isRedisReady()) {
    const encoded = encodeForRedis(value);
    void withRedisTimeout(() => redis.set(key, encoded, { ex: ttlSec }), 5000).then((ok) => {
      if (ok !== null) cacheStats.redisWrites++;
      else cacheStats.redisWriteErrors++;
    });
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
  cacheStats.firestoreMisses++;
  const fresh = await loader();
  await zengtmCacheSet(key, fresh, ttlSec);
  return fresh;
}

/**
 * Write-Through Cache Patcher for ZenGTM Campaign Leads:
 * Updates or inserts 1..N leads directly inside L1 + Disk + Upstash
 * so mutations NEVER wipe the 600-lead cache and NEVER trigger a 3,700-doc Firestore re-scan!
 */
export async function zengtmUpsertLeadsInCache(
  campaignId: string,
  upsertedLeads: Array<{ id: string; [key: string]: any }>,
): Promise<boolean> {
  if (!campaignId || !upsertedLeads.length) return false;
  const key = ZENGTM_CACHE_KEYS.leads(campaignId);
  const existing = await zengtmCacheGet<any[]>(key);
  if (!Array.isArray(existing)) return false;

  const byId = new Map<string, any>();
  for (const item of existing) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const patch of upsertedLeads) {
    if (!patch?.id) continue;
    const prev = byId.get(patch.id) || {};
    const { accountBrief: _drop, ...leanPatch } = patch;
    byId.set(patch.id, { ...prev, ...leanPatch });
  }

  const merged = Array.from(byId.values());
  await zengtmCacheSet(key, merged, ZENGTM_TTL.leads);
  await zengtmCacheInvalidate(ZENGTM_CACHE_KEYS.campaigns, ZENGTM_CACHE_KEYS.analytics);
  return true;
}

export async function zengtmCacheInvalidate(...keys: string[]): Promise<void> {
  const cleanKeys = keys.filter(Boolean);
  if (cleanKeys.length === 0) return;

  for (const k of cleanKeys) {
    diskCacheDelete(k);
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
    void withRedisTimeout(() => redis.del(...exactKeys), 2500);
  }
}

export function currentUsageMonthKey(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM (auto-resets every calendar month)
}

export async function zengtmIncrApiUsage(
  campaignId: string | undefined,
  provider: string,
  count: number = 1,
): Promise<void> {
  if (count <= 0) return;
  const now = new Date().toISOString();
  const month = currentUsageMonthKey();
  const safeCampaignId = (campaignId || 'global').replace(/[^a-zA-Z0-9_-]/g, '_');
  const targets = ['summary', `campaign_${safeCampaignId}`];

  for (const t of targets) {
    const memKey = `${month}:${t}`;
    const cur = memApiUsage.get(memKey) || {};
    cur[provider] = {
      count: Number(cur[provider]?.count || 0) + count,
      lastUsed: now,
    };
    memApiUsage.set(memKey, cur);
  }

  if (isRedisReady()) {
    void withRedisTimeout(
      () =>
        Promise.all(
          targets.map(async (t) => {
            const key = `zengtm:v2:api_usage:${month}:${t}`;
            await Promise.all([
              redis.hincrby(key, `${provider}:count`, count),
              redis.hset(key, { [`${provider}:lastUsed`]: now }),
              redis.expire(key, 45 * 86400),
            ]);
          }),
        ),
      3000,
    );
  }
}

export async function zengtmGetApiUsage(
  docKey: string,
  monthOverride?: string,
): Promise<Record<string, { count: number; lastUsed: string | null }>> {
  const month = monthOverride || currentUsageMonthKey();
  const out: Record<string, { count: number; lastUsed: string | null }> = {};

  const hash = await withRedisTimeout(
    () => redis.hgetall<Record<string, any>>(`zengtm:v2:api_usage:${month}:${docKey}`),
    2000,
  );
  if (hash && typeof hash === 'object' && Object.keys(hash).length > 0) {
    for (const [field, val] of Object.entries(hash)) {
      const [prov, prop] = field.split(':');
      if (!prov || !prop) continue;
      if (!out[prov]) out[prov] = { count: 0, lastUsed: null };
      if (prop === 'count') out[prov].count = Number(val || 0);
      if (prop === 'lastUsed') out[prov].lastUsed = val ? String(val) : null;
    }
    return out;
  }

  return memApiUsage.get(`${month}:${docKey}`) || out;
}
