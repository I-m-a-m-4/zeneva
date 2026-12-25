
import Database from '@tauri-apps/plugin-sql';

/**
 * Zeneva SQLite Sync Utility
 * This ensures that critical business data is mirrored to a local SQLite database
 * for absolute continuity even if IndexedDB (Firebase) is cleared or fails.
 */

let db: Database | null = null;
let initPromise: Promise<Database | null> | null = null;

/**
 * Has the local SQLite store ever been proven usable in this session?
 *
 * `null` = not yet determined, `true` = a handle was obtained and the schema
 * applied, `false` = `Database.load` or the `CREATE TABLE` pass failed.
 *
 * This exists because a silent SQLite failure is indistinguishable from an empty
 * shop to everything downstream, and desktop had *no other store*: the
 * localStorage blob is gated off by `isDesktopApp` and the IndexedDB mirror by
 * `isNativeApp()`. So when the driver was missing (see `src-tauri/Cargo.toml`),
 * the catalogue had nowhere to live and every offline launch showed an empty
 * till. Callers use this to keep a second store alive rather than trusting one
 * that has already failed.
 */
let dbUsable: boolean | null = null;

/** What the last `getOfflineDb()` attempt proved about the local store. */
export function offlineDbUsable(): boolean | null {
  return dbUsable;
}

/**
 * Current additive schema version.
 *
 * There was no migration path at all: `CREATE TABLE IF NOT EXISTS` cannot change
 * a table that already exists, so `sync_queue` could never gain the tenant column
 * and indexes could never be added to an installed database. Each step below is
 * additive and idempotent - no table is rebuilt and no row is deleted.
 */
const SCHEMA_VERSION = 1;

const REQUIRED_TABLES = [
  'sync_metadata',
  'business',
  'products',
  'customers',
  'receipts',
  'stats',
  'sync_queue',
  'profiles',
  'users',
  'audit_logs',
  'shadow_sessions',
  'shadow_observations',
  'shadow_candidates',
] as const;

/**
 * In-memory tenant guard for cached JSON rows.
 *
 * Rows carrying another business's `businessId` in their payload are skipped on
 * read so cold-boot hydration never has to block behind `purgeForeignRows()`'s
 * full-table write scans while still guaranteeing zero cross-tenant leakage.
 * Legacy rows with no payload `businessId` are preserved (matching `purgeForeignRows`).
 */
function belongsToTenant(parsed: any, businessId: string): boolean {
  if (!parsed || typeof parsed !== 'object') return false;
  if (typeof parsed.businessId === 'string' && parsed.businessId && parsed.businessId !== businessId) {
    return false;
  }
  return true;
}

async function ensureSchema(loadedDb: Database) {
  try {
    const queueColumns = await loadedDb.select<any[]>('PRAGMA table_info(sync_queue)');
    if (!queueColumns.some((c) => c.name === 'business_id')) {
      await executeWithRetry(loadedDb, 'ALTER TABLE sync_queue ADD COLUMN business_id TEXT');
    }
  } catch (err) {
    console.error('SQLite Migration Error (sync_queue.business_id):', err);
  }

  try {
    const sessCols = await loadedDb.select<any[]>('PRAGMA table_info(shadow_sessions)');
    if (sessCols.length > 0 && !sessCols.some((c) => c.name === 'target_title_filter')) {
      await executeWithRetry(loadedDb, 'ALTER TABLE shadow_sessions ADD COLUMN target_title_filter TEXT');
    }
  } catch (err) {
    console.error('SQLite Migration Error (shadow_sessions.target_title_filter):', err);
  }

  try {
    const obsCols = await loadedDb.select<any[]>('PRAGMA table_info(shadow_observations)');
    if (obsCols.length > 0 && !obsCols.some((c) => c.name === 'raw_text')) {
      await executeWithRetry(loadedDb, 'ALTER TABLE shadow_observations ADD COLUMN raw_text TEXT');
    }
  } catch (err) {
    console.error('SQLite Migration Error (shadow_observations.raw_text):', err);
  }

  /*
   * Every lookup the app makes addressed these tables by `business_id` with no
   * supporting index, so each read was a table scan plus a temporary B-tree. The
   * receipts index also covers `ORDER BY created_at DESC`, which is the receipts
   * page and the monthly-revenue query.
   *
   * The customer index is an expression index over the JSON payload because
   * `getCachedCustomerReceipts` filters on `$.customer.id`; it is partial so a
   * malformed blob cannot abort index creation, and each statement is guarded so
   * one unsupported index never takes the store down.
   */
  const statements = [
    'CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_customers_business ON customers(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_receipts_business_created ON receipts(business_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_users_business ON users(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_business ON audit_logs(business_id)',
    'CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status)',
    'CREATE INDEX IF NOT EXISTS idx_sync_queue_business_status ON sync_queue(business_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_shadow_obs_business_hash ON shadow_observations(business_id, content_hash)',
    'CREATE INDEX IF NOT EXISTS idx_shadow_cand_business_status ON shadow_candidates(business_id, status, kind)',
    "CREATE INDEX IF NOT EXISTS idx_receipts_customer ON receipts(business_id, json_extract(data, '$.customer.id')) WHERE json_valid(data)",
  ];
  for (const sql of statements) {
    try {
      await executeWithRetry(loadedDb, sql);
    } catch (err) {
      console.error('SQLite Index Creation Error:', err);
    }
  }

  try {
    await executeWithRetry(loadedDb, `PRAGMA user_version = ${SCHEMA_VERSION}`);
  } catch (err) {
    console.error('SQLite user_version Error:', err);
  }
}

let checkpointInterval: any = null;
let initialCheckpointTimer: any = null;

async function runIdleWalMaintenance() {
  try {
    if (db) {
      await db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
      await db.execute('PRAGMA optimize');
    }
  } catch {
    // Ignored: non-fatal if another connection is actively reading/writing
  }
}

/**
 * Periodically checkpoints and truncates the WAL file in the background (every 5 minutes by default),
 * plus a deferred idle pass 20s after boot so `getOfflineDb()` never blocks cold-start POS hydration
 * behind a multi-second `PRAGMA wal_checkpoint(TRUNCATE)` flush.
 */
export function startPeriodicWalCheckpointer(intervalMs = 5 * 60 * 1000) {
  if (typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__) return;
  if (checkpointInterval) return;

  initialCheckpointTimer = setTimeout(() => {
    initialCheckpointTimer = null;
    runIdleWalMaintenance();
  }, 20_000);
  if (typeof initialCheckpointTimer?.unref === 'function') {
    initialCheckpointTimer.unref();
  }

  checkpointInterval = setInterval(runIdleWalMaintenance, intervalMs);
  if (typeof checkpointInterval?.unref === 'function') {
    checkpointInterval.unref();
  }
}

/**
 * Prepares the SQLite store for a safe desktop auto-updater restart:
 * 1. Stops the periodic background checkpointer.
 * 2. Executes `PRAGMA wal_checkpoint(TRUNCATE)` to merge dirty WAL pages into the main .db file.
 * 3. Creates a local timestamped backup copy via `VACUUM INTO 'zeneva.db.bak-[timestamp]'`.
 * 4. Explicitly closes open database connection handles so Windows releases all file locks.
 */
export async function prepareForRestart(): Promise<{ ok: boolean; backupName?: string }> {
  if (initialCheckpointTimer) {
    clearTimeout(initialCheckpointTimer);
    initialCheckpointTimer = null;
  }
  if (checkpointInterval) {
    clearInterval(checkpointInterval);
    checkpointInterval = null;
  }

  if (!db) {
    return { ok: true };
  }

  try {
    // 1. Flush all journal/WAL memory into the base file
    try {
      await db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch (walErr) {
      console.warn('Pre-restart WAL checkpoint warning:', walErr);
    }

    // 2. Create an atomic, uncorrupted snapshot backup of the database
    const timestamp = Date.now();
    const backupName = `zeneva.db.bak-${timestamp}`;
    try {
      await db.execute(`VACUUM INTO '${backupName}'`);
      console.log(`Pre-update snapshot created successfully: ${backupName}`);
    } catch (vacErr) {
      console.warn('Pre-restart database backup snapshot warning (continuing shutdown):', vacErr);
    }

    // 3. Explicitly close the SQLite handle to release OS file locks
    try {
      if (typeof (db as any).close === 'function') {
        await (db as any).close();
      }
    } catch (closeErr) {
      console.warn('Pre-restart db.close() warning:', closeErr);
    }

    db = null;
    initPromise = null;
    return { ok: true, backupName };
  } catch (err) {
    console.error('prepareForRestart encountered error:', err);
    return { ok: false };
  }
}

export async function getOfflineDb() {
  if (db) return db;
  if (typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__) return null;

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      const loadedDb = await Database.load('sqlite:zeneva.db');

      // Configure lock tolerance & WAL cap BEFORE any DDL or reads so transient
      // antivirus/shutdown locks never fail startup with SQLITE_BUSY.
      try {
        await loadedDb.execute('PRAGMA busy_timeout = 10000');
      } catch (err) {
        console.error('SQLite busy_timeout Error:', err);
      }
      try {
        await loadedDb.execute('PRAGMA journal_size_limit = 4194304');
      } catch (err) {
        console.error('SQLite journal_size_limit Error:', err);
      }

      // Fast path for already-migrated databases: avoid 25+ write-locking DDL
      // statements on every cold launch so offline POS reads begin in <5ms.
      let needsSchemaInit = true;
      try {
        const versionRows = await loadedDb.select<any[]>('PRAGMA user_version');
        const currentVersion = Number(versionRows?.[0]?.user_version ?? 0);
        if (currentVersion >= SCHEMA_VERSION) {
          const tableRows = await loadedDb.select<any[]>(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
          );
          const existingTables = new Set(tableRows.map((row) => String(row?.name || '')));
          needsSchemaInit = REQUIRED_TABLES.some((tableName) => !existingTables.has(tableName));
        }
      } catch {
        // Damaged/corrupt database files fail here and fall through to CREATE TABLE,
        // which cleanly records dbUsable = false in the catch below.
        needsSchemaInit = true;
      }

      if (needsSchemaInit) {
        // Initialize tables
        await executeWithRetry(loadedDb, `
        CREATE TABLE IF NOT EXISTS sync_metadata (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          last_sync_timestamp INTEGER
        );
        
        CREATE TABLE IF NOT EXISTS business (
          id TEXT PRIMARY KEY,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        
        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        
        CREATE TABLE IF NOT EXISTS customers (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        
        CREATE TABLE IF NOT EXISTS receipts (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          data TEXT,
          created_at INTEGER,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        
        CREATE TABLE IF NOT EXISTS stats (
          id TEXT PRIMARY KEY,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS sync_queue (
          id TEXT PRIMARY KEY,
          action_type TEXT,
          payload TEXT,
          description TEXT,
          timestamp INTEGER,
          status TEXT DEFAULT 'pending',
          business_id TEXT
        );

        CREATE TABLE IF NOT EXISTS profiles (
          id TEXT PRIMARY KEY,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          data TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS shadow_sessions (
          business_id TEXT PRIMARY KEY,
          target_process TEXT,
          target_app_name TEXT,
          target_icon TEXT,
          target_title_filter TEXT,
          status TEXT,
          started_at INTEGER,
          expires_at INTEGER,
          pages_captured INTEGER DEFAULT 0,
          last_capture_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS shadow_observations (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          content_hash TEXT,
          source_app TEXT,
          window_title TEXT,
          method TEXT,
          raw_text TEXT,
          captured_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS shadow_candidates (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          kind TEXT,
          dedupe_key TEXT,
          name TEXT,
          payload TEXT,
          confidence REAL,
          sightings INTEGER DEFAULT 1,
          first_seen_at INTEGER,
          last_seen_at INTEGER,
          status TEXT DEFAULT 'staged'
        );
      `);
      
        await ensureSchema(loadedDb);
      }

      db = loadedDb;
      dbUsable = true;
      startPeriodicWalCheckpointer();
      return db;
    } catch (err) {
      console.error('Failed to initialize SQLite offline DB:', err);
      dbUsable = false;
      initPromise = null; // Reset so we can attempt to load again
      return null;
    }
  })();

  return initPromise;
}

/**
 * Executes a write query with an automatic exponential retry loop and jitter.
 * Designed to handle transient locks caused by antivirus scanners (Norton, Avast, Windows Defender)
 * hooking and reading SQLite WAL/SHM files during active cashier write bursts.
 */
async function executeWithRetry(
  database: Database,
  sql: string,
  binds: any[] = [],
  maxRetries = 3
): Promise<any> {
  let attempt = 0;
  while (true) {
    try {
      return await database.execute(sql, binds);
    } catch (err: any) {
      attempt++;
      const message = String(err?.message || err || '');
      const isLockError =
        /busy|locked|busy_timeout|SQLITE_BUSY|SQLITE_LOCKED/i.test(message);

      if (isLockError && attempt <= maxRetries) {
        // Backoff with jitter: 100ms, 250ms, 550ms + random 0-50ms jitter
        const delay = Math.floor(100 * Math.pow(2.2, attempt - 1) + Math.random() * 50);
        console.warn(`[SQLite] Lock detected (${message.trim()}). Retrying write attempt ${attempt}/${maxRetries} after ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Upserts many rows in as few round-trips as possible.
 *
 * This plugin build exposes no `batch` command - only `execute` - so a
 * row-at-a-time loop costs one IPC hop per row, which is thousands of hops for
 * a real catalog and leaves partial data behind if it is interrupted. One
 * multi-row INSERT per chunk is a single hop and a single atomic statement.
 *
 * Chunks are sized to stay under SQLite's 999 bound-variable ceiling; exceeding
 * it fails the whole statement with "too many SQL variables".
 */
const MAX_BIND_VARIABLES = 900;

async function upsertRows(
  db: Database,
  table: string,
  columns: string[],
  rows: any[][]
) {
  if (rows.length === 0) return;

  const rowsPerChunk = Math.max(1, Math.floor(MAX_BIND_VARIABLES / columns.length));
  const columnList = columns.join(', ');

  for (let offset = 0; offset < rows.length; offset += rowsPerChunk) {
    const chunk = rows.slice(offset, offset + rowsPerChunk);
    const placeholders: string[] = [];
    const binds: any[] = [];

    chunk.forEach((row, rowIndex) => {
      const base = rowIndex * columns.length;
      placeholders.push(`(${columns.map((_, i) => `$${base + i + 1}`).join(', ')})`);
      binds.push(...row);
    });

    // updated_at is omitted so its DEFAULT CURRENT_TIMESTAMP applies per row.
    /*
     * One multi-row INSERT is itself atomic in SQLite, which is the guarantee
     * that matters here: a chunk either applies completely or not at all.
     *
     * Do not wrap this in `BEGIN`/`COMMIT`. The Tauri plugin hands each `execute`
     * to a sqlx connection pool, so the two statements can land on different
     * connections - the transaction would then hold a write lock on one while the
     * insert waits on another, blocking the till until `busy_timeout` expires.
     */
    await executeWithRetry(
      db,
      `INSERT OR REPLACE INTO ${table} (${columnList}) VALUES ${placeholders.join(', ')}`,
      binds
    );
  }
}

export async function syncBusinessToOffline(business: any) {
  const db = await getOfflineDb();
  if (!db || !business?.id) return;
  
  try {
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO business (id, data, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)',
      [business.id, JSON.stringify(business)]
    );
  } catch (err) {
    console.error('SQLite Sync Error (Business):', err);
  }
}

/**
 * Returns whether the rows actually reached disk.
 *
 * The caller writes a `full_products_sync` stamp once the catalogue is
 * persisted, and that stamp is what lets the device skip the daily sync for 24
 * hours. This used to swallow its error and return `undefined`, so a failed
 * write still got stamped as persisted — a device that then lost its in-memory
 * state showed an empty catalogue and refused to re-fetch it. Report the
 * failure so the stamp can be withheld.
 *
 * `false` here means "not on disk"; `true` on a non-Tauri caller means "there is
 * no SQLite mirror on this platform", which is not a failure.
 */
export async function syncProductsToOffline(businessId: string, products: any[]): Promise<boolean> {
  const db = await getOfflineDb();
  if (!db) return typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__;
  if (products.length === 0) return true;

  try {
    // A caller can hand us a mixed page (e.g. a stale in-memory collection that
    // still holds the previous tenant's rows). Filing those under `businessId`
    // is how the column and the payload end up disagreeing, so drop them here.
    const rows = products
      .filter(p => p?.id && (!p.businessId || p.businessId === businessId))
      .map(p => [p.id, businessId, JSON.stringify(p)]);
    await upsertRows(db, 'products', ['id', 'business_id', 'data'], rows);
    return true;
  } catch (err) {
    console.error('SQLite Sync Error (Products):', err);
    return false;
  }
}

export async function syncProductToOffline(businessId: string, product: any) {
  const db = await getOfflineDb();
  if (!db || !product?.id) return;
  
  try {
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO products (id, business_id, data, updated_at) VALUES ($1, $2, $3, CURRENT_TIMESTAMP)',
      [product.id, businessId, JSON.stringify(product)]
    );
  } catch (err) {
    console.error('SQLite Sync Error (Single Product):', err);
  }
}

export async function deleteProductFromOffline(productId: string) {
  const db = await getOfflineDb();
  if (!db) return;
  
  try {
    await executeWithRetry(db, 'DELETE FROM products WHERE id = $1', [productId]);
  } catch (err) {
    console.error('SQLite Delete Error (Product):', err);
  }
}

/**
 * Removes products from the local mirror, and says whether it actually happened.
 *
 * Returns `boolean` for the same reason `syncProductsToOffline` above does, and
 * it is the same class of bug: on desktop this table is the *only* durable
 * product store, so a swallowed `DELETE` leaves a product the server no longer
 * has sitting in the mirror, ready to be hydrated back onto the shelf at the
 * next launch. That is the "I deleted it and it came back" report. The caller
 * checks the result and reports an anomaly, rather than assuming disk agreed.
 *
 * As there, `!db` off Tauri is normal and counts as success; a failed
 * `Database.load` on Tauri does not.
 */
export async function deleteMultipleProductsFromOffline(productIds: string[]): Promise<boolean> {
  const db = await getOfflineDb();
  if (!db) return typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__;
  if (productIds.length === 0) return true;

  try {
    for (const id of productIds) {
      await executeWithRetry(db, 'DELETE FROM products WHERE id = $1', [id]);
    }
    return true;
  } catch (err) {
    console.error('SQLite Delete Error (Multiple Products):', err);
    return false;
  }
}

/**
 * Reads the cached catalogue and says whether the *store* answered.
 *
 * On desktop this table is the only place products live — the localStorage blob
 * is reclaimed after the first successful hydration and never rewritten — while
 * `getLastSyncMetadata` falls back to localStorage when SQLite is unavailable.
 * So a locked, missing or recreated database used to return `[]` here and a
 * fresh timestamp there, and the app concluded the shop had no products and had
 * no reason to re-fetch them.
 *
 * `ok: false` means the store could not be read at all, which is a different
 * fact from a shop with nothing in it, and the only one worth re-syncing over.
 */
export async function getCachedProductsResult(
  businessId: string
): Promise<{ ok: boolean; rows: any[] }> {
  const db = await getOfflineDb();
  if (!db) {
    // No SQLite on this platform is normal; a failed Database.load is not.
    const isTauri = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
    return { ok: !isTauri, rows: [] };
  }

  try {
    const result: any[] = await db.select('SELECT data FROM products WHERE business_id = $1', [businessId]);
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // One corrupt row must not lose the rest of the catalogue.
      }
    }
    return { ok: true, rows };
  } catch (err) {
    console.error('SQLite Retrieval Error (Products):', err);
    return { ok: false, rows: [] };
  }
}

export async function getCachedProducts(businessId: string) {
  return (await getCachedProductsResult(businessId)).rows;
}

export async function setLastSyncMetadata(businessId: string, type: string, timestamp: number) {
  const key = `zeneva_sync_metadata_${businessId}_${type}`;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(key, timestamp.toString());
    } catch (e) {}
  }
 
  const db = await getOfflineDb();
  if (!db) return;
  const id = `${businessId}_${type}`;
  try {
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO sync_metadata (id, business_id, last_sync_timestamp) VALUES ($1, $2, $3)',
      [id, businessId, timestamp]
    );
  } catch (err) {
    console.error('SQLite Metadata Sync Error:', err);
  }
}

export async function getLastSyncMetadata(businessId: string, type: string): Promise<number> {
  const key = `zeneva_sync_metadata_${businessId}_${type}`;
  
  // 1. Attempt SQLite retrieval first if available
  const db = await getOfflineDb();
  if (db) {
    const id = `${businessId}_${type}`;
    try {
      const result: any[] = await db.select('SELECT last_sync_timestamp FROM sync_metadata WHERE id = $1', [id]);
      if (result.length > 0 && result[0].last_sync_timestamp) {
        return Number(result[0].last_sync_timestamp);
      }
    } catch (err) {}
  }

  // 2. Perfect fallback to localStorage if on Web or SQLite metadata is missing
  if (typeof window !== 'undefined') {
    try {
      const localVal = localStorage.getItem(key);
      if (localVal) return Number(localVal);
    } catch (e) {}
  }

  return 0;
}

/**
 * Read the cached customers, distinguishing an empty book from an unreadable one.
 *
 * Same contract and same reason as `getCachedProductsResult`: `getCachedCustomers`
 * returning `[]` cannot tell "this shop has no customers on file" from "the
 * SQLite store could not be opened", and only the second is worth re-syncing
 * over. A corrupt row is skipped rather than losing the whole book with it.
 */
export async function getCachedCustomersResult(
  businessId: string
): Promise<{ ok: boolean; rows: any[] }> {
  const db = await getOfflineDb();
  if (!db) {
    // No SQLite on this platform is normal; a failed Database.load is not.
    const isTauri = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
    return { ok: !isTauri, rows: [] };
  }

  try {
    const result: any[] = await db.select('SELECT data FROM customers WHERE business_id = $1', [businessId]);
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // One corrupt row must not lose the rest of the customer book.
      }
    }
    return { ok: true, rows };
  } catch (err) {
    console.error('SQLite Retrieval Error (Customers):', err);
    return { ok: false, rows: [] };
  }
}

export async function getCachedCustomers(businessId: string) {
  return (await getCachedCustomersResult(businessId)).rows;
}

export async function getCachedBusiness(businessId: string) {
  const db = await getOfflineDb();
  if (!db) return null;
  
  try {
    const result: any[] = await db.select('SELECT data FROM business WHERE id = $1', [businessId]);
    return result.length > 0 ? JSON.parse(result[0].data) : null;
  } catch (err) {
    console.error('SQLite Retrieval Error (Business):', err);
    return null;
  }
}

/**
 * The signed-in user's profile, keyed by uid.
 *
 * This is the row that makes the whole offline cache reachable: every getter
 * here is keyed by businessId, and offline that value can only come from the
 * cached profile. It used to live in localStorage alone, where a large catalog's
 * blobs would exhaust the quota and silently drop it - leaving a full SQLite
 * database that nothing could address.
 */
export async function syncProfileToOffline(profile: any) {
  const db = await getOfflineDb();
  if (!db || !profile?.id) return;

  try {
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO profiles (id, data, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)',
      [profile.id, JSON.stringify(profile)]
    );
  } catch (err) {
    console.error('SQLite Sync Error (Profile):', err);
  }
}

export async function getCachedProfile(userId: string) {
  const db = await getOfflineDb();
  if (!db || !userId) return null;

  try {
    const result: any[] = await db.select('SELECT data FROM profiles WHERE id = $1', [userId]);
    return result.length > 0 ? JSON.parse(result[0].data) : null;
  } catch (err) {
    console.error('SQLite Retrieval Error (Profile):', err);
    return null;
  }
}

export async function syncUsersToOffline(businessId: string, users: any[]) {
  const db = await getOfflineDb();
  if (!db || users.length === 0) return;

  try {
    const rows = users
      .filter(u => u?.id && (!u.businessId || u.businessId === businessId))
      .map(u => [u.id, businessId, JSON.stringify(u)]);
    await upsertRows(db, 'users', ['id', 'business_id', 'data'], rows);
  } catch (err) {
    console.error('SQLite Sync Error (Users):', err);
  }
}

export async function getCachedUsers(businessId: string) {
  const db = await getOfflineDb();
  if (!db) return [];

  try {
    const result: any[] = await db.select('SELECT data FROM users WHERE business_id = $1', [businessId]);
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // One corrupt row must not lose the rest of the staff list.
      }
    }
    return rows;
  } catch (err) {
    console.error('SQLite Retrieval Error (Users):', err);
    return [];
  }
}

export async function syncAuditLogsToOffline(businessId: string, logs: any[]) {
  const db = await getOfflineDb();
  if (!db || logs.length === 0) return;

  try {
    const rows = logs
      .filter(l => l?.id && (!l.businessId || l.businessId === businessId))
      .map(l => [l.id, businessId, JSON.stringify(l)]);
    await upsertRows(db, 'audit_logs', ['id', 'business_id', 'data'], rows);
  } catch (err) {
    console.error('SQLite Sync Error (Audit Logs):', err);
  }
}

export async function getCachedAuditLogs(businessId: string) {
  const db = await getOfflineDb();
  if (!db) return [];

  try {
    const result: any[] = await db.select('SELECT data FROM audit_logs WHERE business_id = $1', [businessId]);
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // One corrupt row must not lose the rest of the audit trail.
      }
    }
    return rows;
  } catch (err) {
    console.error('SQLite Retrieval Error (Audit Logs):', err);
    return [];
  }
}

export async function syncStatsToOffline(businessId: string, stats: any) {
  const db = await getOfflineDb();
  if (!db || !businessId) return;
  
  try {
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO stats (id, data, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)',
      [businessId, JSON.stringify(stats)]
    );
  } catch (err) {
    console.error('SQLite Sync Error (Stats):', err);
  }
}

export async function getCachedStats(businessId: string) {
  const db = await getOfflineDb();
  if (!db) return null;
  
  try {
    const result: any[] = await db.select('SELECT data FROM stats WHERE id = $1', [businessId]);
    return result.length > 0 ? JSON.parse(result[0].data) : null;
  } catch (err) {
    console.error('SQLite Retrieval Error (Stats):', err);
    return null;
  }
}

/**
 * Mirror customers to SQLite, reporting whether they reached disk.
 *
 * Returns `boolean` for the same reason `syncProductsToOffline` does: this used
 * to swallow its error and return `void`, so `fetchFullCustomers` wrote the
 * `full_customers_sync` stamp over a write that had failed. The stamp carries a
 * 24-hour throttle, so a device whose `zeneva.db` was locked or corrupt ended up
 * with zero customers and a fresh stamp saying the sync had succeeded — and then
 * refused to try again for a day. That is the same defect as the empty-POS bug
 * CLAUDE.md documents for products, one collection over.
 *
 * `false` means "not on disk"; `true` on a non-Tauri caller means "there is no
 * SQLite mirror on this platform", which is not a failure.
 */
export async function syncCustomersToOffline(businessId: string, customers: any[]): Promise<boolean> {
  const db = await getOfflineDb();
  if (!db) return typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__;
  if (customers.length === 0) return true;

  try {
    const rows = customers
      .filter(c => c?.id && (!c.businessId || c.businessId === businessId))
      .map(c => [c.id, businessId, JSON.stringify(c)]);
    await upsertRows(db, 'customers', ['id', 'business_id', 'data'], rows);
    return true;
  } catch (err) {
    console.error('SQLite Sync Error (Customers):', err);
    return false;
  }
}

/**
 * Seconds since the epoch for a receipt's createdAt.
 *
 * The value arrives in three shapes: a Firestore Timestamp ({seconds}) from a
 * server read, a JS Date from a just-completed sale re-injected into the cache,
 * and an ISO string once it has been through JSON (the offline queue, or any
 * cached copy that round-tripped through storage). Only the first has .seconds,
 * so reading that field alone quietly fell back to "now" for the other two -
 * which stamped backdated and offline sales with the current date in the
 * created_at column used for ordering and for monthly revenue grouping.
 */
function receiptCreatedAtSeconds(receipt: any): number {
  const raw = receipt?.createdAt;
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!raw) return nowSeconds;

  if (typeof raw.seconds === 'number') return raw.seconds;
  if (typeof raw.toDate === 'function') {
    const d = raw.toDate();
    return isNaN(d.getTime()) ? nowSeconds : Math.floor(d.getTime() / 1000);
  }

  const parsed = raw instanceof Date ? raw : new Date(raw);
  return isNaN(parsed.getTime()) ? nowSeconds : Math.floor(parsed.getTime() / 1000);
}

/**
 * Mirror receipts to SQLite, reporting whether the page reached disk.
 *
 * Same contract as `syncProductsToOffline`: the caller stamps
 * `full_receipts_sync`, and that stamp suppresses the next 24 hours of syncing.
 * This used to return `void` and swallow its error, so a failed write was
 * stamped as a successful full sync - the exact defect fixed for products and
 * customers, one collection over.
 */
export async function syncReceiptsToOffline(businessId: string, receipts: any[]): Promise<boolean> {
  const db = await getOfflineDb();
  if (!db) return typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__;
  if (receipts.length === 0) return true;

  try {
    const rows = receipts
      .filter(r => r?.id && (!r.businessId || r.businessId === businessId))
      .map(r => [r.id, businessId, JSON.stringify(r), receiptCreatedAtSeconds(r)]);
    await upsertRows(db, 'receipts', ['id', 'business_id', 'data', 'created_at'], rows);
    return true;
  } catch (err) {
    console.error('SQLite Sync Error (Receipts):', err);
    return false;
  }
}

export async function syncReceiptToOffline(businessId: string, receipt: any) {
  const db = await getOfflineDb();
  if (!db || !receipt?.id) return;

  try {
    const createdAt = receiptCreatedAtSeconds(receipt);
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO receipts (id, business_id, data, created_at, updated_at) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)',
      [receipt.id, businessId, JSON.stringify(receipt), createdAt]
    );
  } catch (err) {
    console.error('SQLite Sync Error (Single Receipt):', err);
  }
}

export async function deleteReceiptFromOffline(receiptId: string) {
  const db = await getOfflineDb();
  if (!db) return;
  
  try {
    await executeWithRetry(db, 'DELETE FROM receipts WHERE id = $1', [receiptId]);
  } catch (err) {
    console.error('SQLite Delete Error (Receipt):', err);
  }
}


export async function getCachedReceipts(businessId: string, limit: number = 0) {
  const db = await getOfflineDb();
  if (!db) return [];
  
  try {
    const result: any[] = limit > 0
      ? await db.select(
          'SELECT data FROM receipts WHERE business_id = $1 ORDER BY created_at DESC LIMIT $2',
          [businessId, limit]
        )
      : await db.select(
          'SELECT data FROM receipts WHERE business_id = $1 ORDER BY created_at DESC',
          [businessId]
        );
    // One corrupt row must not lose the rest of the sales history.
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // skip
      }
    }
    return rows;
  } catch (err) {
    console.error('SQLite Retrieval Error (Receipts):', err);
    return [];
  }
}

export async function getCachedReceiptsInRange(
  businessId: string,
  fromSeconds: number,
  toSeconds: number,
  limit: number = 0,
) {
  const db = await getOfflineDb();
  if (!db) return [];

  try {
    const result: any[] = limit > 0
      ? await db.select(
          'SELECT data FROM receipts WHERE business_id = $1 AND created_at >= $2 AND created_at <= $3 ORDER BY created_at DESC LIMIT $4',
          [businessId, Math.floor(fromSeconds), Math.ceil(toSeconds), limit]
        )
      : await db.select(
          'SELECT data FROM receipts WHERE business_id = $1 AND created_at >= $2 AND created_at <= $3 ORDER BY created_at DESC',
          [businessId, Math.floor(fromSeconds), Math.ceil(toSeconds)]
        );
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // skip corrupt row
      }
    }
    return rows;
  } catch (err) {
    console.error('SQLite Retrieval Error (Receipts Range):', err);
    return [];
  }
}

export async function getCachedCustomerReceipts(businessId: string, customerId: string) {
  const db = await getOfflineDb();
  if (!db) return [];
  
  try {
    /*
     * `json_valid` in the predicate matters: a single malformed blob used to
     * abort the whole query with "malformed JSON", so one corrupt receipt hid
     * every receipt for that customer. The expression index above carries the
     * same predicate, so the query remains eligible for it.
     */
    const result: any[] = await db.select(
      `SELECT data FROM receipts 
       WHERE business_id = $1 
       AND json_valid(data)
       AND json_extract(data, '$.customer.id') = $2
       ORDER BY created_at DESC`, 
      [businessId, customerId]
    );
    const rows: any[] = [];
    for (const r of result) {
      try {
        const parsed = JSON.parse(r.data);
        if (belongsToTenant(parsed, businessId)) rows.push(parsed);
      } catch {
        // skip the single corrupt row
      }
    }
    return rows;
  } catch (err) {
    console.error('SQLite Customer Receipts Error:', err);
    return [];
  }
}

/**
 * Persist a queued mutation with the tenant that created it.
 *
 * The queue was global: every pending write on the machine was replayed by
 * whoever logged in next, under that session's active `businessId`. Tagging the
 * row is what lets `getOfflineQueue` and `processQueue` leave another tenant's
 * work pending until its owner signs back in, instead of writing it into the
 * wrong business.
 */
export async function saveActionToOfflineQueue(action: any, businessId?: string) {
  const db = await getOfflineDb();
  if (!db) return;
  
  try {
    await executeWithRetry(
      db,
      'INSERT OR REPLACE INTO sync_queue (id, action_type, payload, description, timestamp, status, business_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [action.id, action.type, JSON.stringify(action.payload), action.description, action.timestamp, action.status, businessId || null]
    );
  } catch (err) {
    console.error('SQLite Queue Save Error:', err);
  }
}

/**
 * Pending writes belonging to `businessId`.
 *
 * Legacy rows (written before the tenant column existed) have no `business_id`.
 * They are attributed from the payload when it names a tenant, and otherwise
 * kept - dropping them would lose a queued sale that was never sent anywhere,
 * which is a worse outcome than the pre-existing behaviour. Corrupt payloads are
 * skipped rather than failing the whole read.
 */
export async function getOfflineQueue(businessId?: string) {
  const db = await getOfflineDb();
  if (!db) return [];
  
  try {
    const result: any[] = await db.select('SELECT * FROM sync_queue WHERE status != $1 ORDER BY timestamp ASC', ['synced']);
    const queue: any[] = [];
    for (const r of result) {
      let payload: any;
      try {
        payload = typeof r.payload === 'string' ? JSON.parse(r.payload) : null;
      } catch {
        console.error('SQLite Queue Retrieval Error: unparsable payload for action', r.id);
        continue;
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        console.error('SQLite Queue Retrieval Error: empty or non-object payload for action', r.id);
        continue;
      }

      if (businessId) {
        const owner =
          r.business_id ||
          payload?.businessId ||
          payload?.receiptData?.businessId ||
          payload?.product?.businessId ||
          payload?.customer?.businessId;
        if (owner && owner !== businessId) continue;
      }

      queue.push({
        id: r.id,
        type: r.action_type,
        payload,
        description: r.description,
        timestamp: r.timestamp,
        // Normalize stale 'processing' rows from an interrupted shutdown back to 'pending'
        status: r.status === 'processing' ? 'pending' : r.status
      });
    }
    return queue;
  } catch (err) {
    console.error('SQLite Queue Retrieval Error:', err);
    return [];
  }
}

export async function getMonthlyRevenue(businessId: string, monthCount: number = 12) {
  const db = await getOfflineDb();
  if (!db) return [];
  
  try {
    // Group by month and sum totals from JSON data
    const result: any[] = await db.select(`
      SELECT 
        strftime('%Y-%m', datetime(created_at, 'unixepoch')) as month,
        SUM(CAST(json_extract(data, '$.total') AS REAL)) as revenue
      FROM receipts 
      WHERE business_id = $1
      AND json_valid(data)
      GROUP BY month
      ORDER BY month DESC
      LIMIT $2
    `, [businessId, monthCount]);
    
    return result.map(r => ({
      month: r.month,
      revenue: r.revenue || 0
    }));
  } catch (err) {
    console.error('SQLite Monthly Revenue Error:', err);
    return [];
  }
}

export async function removeActionFromOfflineQueue(actionId: string) {
  const db = await getOfflineDb();
  if (!db) return;
  
  try {
    await executeWithRetry(db, 'DELETE FROM sync_queue WHERE id = $1', [actionId]);
  } catch (err) {
    console.error('SQLite Queue Delete Error:', err);
  }
}

/**
 * Batch-deletes multiple committed queue actions in minimal IPC round trips.
 * Chunks below SQLite's bind-variable cap so draining 500+ actions stays instant.
 */
export async function removeActionsFromOfflineQueue(actionIds: string[]) {
  const db = await getOfflineDb();
  if (!db || actionIds.length === 0) return;

  const CHUNK_SIZE = 200;
  try {
    for (let i = 0; i < actionIds.length; i += CHUNK_SIZE) {
      const slice = actionIds.slice(i, i + CHUNK_SIZE);
      const placeholders = slice.map((_, idx) => `$${idx + 1}`).join(', ');
      await executeWithRetry(db, `DELETE FROM sync_queue WHERE id IN (${placeholders})`, slice);
    }
  } catch (err) {
    console.error('SQLite Batch Queue Delete Error:', err);
  }
}

export async function updateOfflineQueueActionStatus(actionId: string, status: string) {
  const db = await getOfflineDb();
  if (!db || !actionId) return;

  try {
    await executeWithRetry(db, 'UPDATE sync_queue SET status = $1 WHERE id = $2', [status, actionId]);
  } catch (err) {
    console.error('SQLite Queue Status Update Error:', err);
  }
}

/**
 * Repair the mirror's tenancy, for the business that just signed in.
 *
 * Two misfilings are possible and both were observed in the live database,
 * because the continuity write used to file the whole in-memory state under the
 * freshly selected business:
 *
 *  - a row whose payload names this business but which was filed under another
 *    business's column - it is adopted, so the current tenant's cache is whole;
 *  - a row filed under this business's column whose payload names a different
 *    tenant - it is re-filed to its real owner, not deleted. The payload is the
 *    authoritative tenant, and re-filing repairs the other tenant's cache as a
 *    side effect instead of forcing it to re-sync what it already had locally.
 *
 * Rows with no `businessId` in the payload are left untouched: there is no
 * evidence about who they belong to, and guessing is how data gets destroyed.
 */
export async function purgeForeignRows(businessId: string): Promise<number> {
  const db = await getOfflineDb();
  if (!db || !businessId) return 0;

  const tables = ['products', 'customers', 'receipts', 'users', 'audit_logs'];
  let affected = 0;

  /*
   * Each statement is atomic on its own. No explicit transaction: the Tauri
   * plugin executes through a connection pool, so `BEGIN` and `COMMIT` are not
   * guaranteed to use the same connection. Both statements are idempotent, so a
   * failure between them simply retries on the next launch.
   */
  try {
    for (const table of tables) {
      const adopted: any = await executeWithRetry(
        db,
        `UPDATE ${table} SET business_id = $1
         WHERE json_valid(data)
           AND json_extract(data, '$.businessId') = $1
           AND (business_id IS NULL OR business_id <> $1)`,
        [businessId]
      );
      if (typeof adopted?.rowsAffected === 'number') affected += adopted.rowsAffected;

      const refiled: any = await executeWithRetry(
        db,
        `UPDATE ${table} SET business_id = json_extract(data, '$.businessId')
         WHERE business_id = $1
           AND json_valid(data)
           AND json_extract(data, '$.businessId') IS NOT NULL
           AND json_extract(data, '$.businessId') <> $1`,
        [businessId]
      );
      if (typeof refiled?.rowsAffected === 'number') affected += refiled.rowsAffected;
    }
  } catch (err) {
    console.error('SQLite Tenancy Repair Error:', err);
    return affected;
  }

  return affected;
}

/**
 * Wipe cached rows - all of them, or just one tenant's.
 *
 * Scoped mode exists for impersonation end: the impersonated tenant's rows are
 * removed (including any that were misfiled under the admin's column) while the
 * admin's own cache is left intact. The queue is never deleted: pending writes
 * are real work that has not reached the server, and it is now tenant-scoped at
 * read and replay time instead.
 *
 * There is deliberately no explicit transaction. The Tauri plugin executes
 * through a sqlx pool, so `BEGIN` and `COMMIT` are not guaranteed to run on the
 * same connection; the wipe stops at the first failed table and reports it, and
 * every step is a plain delete that is safe to repeat.
 */
export async function clearAllTables(businessId?: string): Promise<boolean> {
  const db = await getOfflineDb();
  if (!db) return typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__;

  const statements: Array<[string, any[]]> = [];
  const collection = (table: string): [string, any[]] =>
    businessId
      ? [
          /*
           * Delete by payload ownership, not by the column alone. A row filed
           * under this column but owned by another tenant is not this tenant's
           * to delete - it is left for that owner's `purgeForeignRows` to re-file.
           * Rows with no readable payload tenant fall back to the column.
           */
          `DELETE FROM ${table}
           WHERE (json_valid(data) AND json_extract(data, '$.businessId') = $1)
              OR (business_id = $1
                  AND (NOT json_valid(data) OR json_extract(data, '$.businessId') IS NULL))`,
          [businessId],
        ]
      : [`DELETE FROM ${table}`, []];

  for (const table of ['products', 'customers', 'receipts', 'users', 'audit_logs']) {
    statements.push(collection(table));
  }

  statements.push(
    businessId ? ['DELETE FROM business WHERE id = $1', [businessId]] : ['DELETE FROM business', []]
  );
  statements.push(
    businessId ? ['DELETE FROM stats WHERE id = $1', [businessId]] : ['DELETE FROM stats', []]
  );
  statements.push(
    businessId
      ? ['DELETE FROM sync_metadata WHERE business_id = $1', [businessId]]
      : ['DELETE FROM sync_metadata', []]
  );
  statements.push(
    businessId
      ? [`DELETE FROM profiles WHERE json_valid(data) AND json_extract(data, '$.businessId') = $1`, [businessId]]
      : ['DELETE FROM profiles', []]
  );
  statements.push(
    businessId
      ? ['DELETE FROM shadow_sessions WHERE business_id = $1', [businessId]]
      : ['DELETE FROM shadow_sessions', []]
  );
  statements.push(
    businessId
      ? ['DELETE FROM shadow_observations WHERE business_id = $1', [businessId]]
      : ['DELETE FROM shadow_observations', []]
  );
  statements.push(
    businessId
      ? ['DELETE FROM shadow_candidates WHERE business_id = $1', [businessId]]
      : ['DELETE FROM shadow_candidates', []]
  );

  try {
    for (const [sql, args] of statements) {
      await executeWithRetry(db, sql, args);
    }
    console.log(businessId ? `SQLite: Cleared rows for ${businessId}.` : 'SQLite: All tables cleared.');
    return true;
  } catch (err) {
    console.error('SQLite Clear Error:', err);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 48-Hour Shadow Migration Store (strictly scoped by businessId)
// ─────────────────────────────────────────────────────────────────────────────

export interface StoredShadowSession {
  businessId: string;
  targetProcess: string;
  targetAppName: string;
  targetIcon: string | null;
  targetTitleFilter?: string | null;
  status: 'active' | 'paused' | 'completed';
  startedAt: number;
  expiresAt: number;
  pagesCaptured: number;
  lastCaptureAt: number | null;
}

export interface StoredShadowSnippet {
  id: string;
  sourceApp: string;
  windowTitle: string;
  rawText: string;
  capturedAt: number;
}

export interface StoredShadowCandidate {
  id: string;
  businessId: string;
  kind: 'product' | 'customer' | 'sale';
  dedupeKey: string;
  name: string;
  payload: Record<string, any>;
  confidence: number;
  sightings: number;
  firstSeenAt: number;
  lastSeenAt: number;
  status: 'staged' | 'imported' | 'ignored';
}

const lsSessionKey = (businessId: string) => `zeneva_shadow_session_${businessId}`;
const lsCandidatesKey = (businessId: string) => `zeneva_shadow_candidates_${businessId}`;
const lsHashesKey = (businessId: string) => `zeneva_shadow_hashes_${businessId}`;
const lsSnippetsKey = (businessId: string) => `zeneva_shadow_snippets_${businessId}`;

export async function getShadowSession(businessId: string): Promise<StoredShadowSession | null> {
  if (!businessId) return null;
  const db = await getOfflineDb();
  if (db) {
    try {
      const rows = await db.select<any[]>(
        'SELECT * FROM shadow_sessions WHERE business_id = $1 LIMIT 1',
        [businessId],
      );
      if (rows.length > 0) {
        const r = rows[0];
        return {
          businessId: r.business_id,
          targetProcess: r.target_process || '',
          targetAppName: r.target_app_name || '',
          targetIcon: r.target_icon || null,
          targetTitleFilter: r.target_title_filter || null,
          status: (r.status as StoredShadowSession['status']) || 'paused',
          startedAt: Number(r.started_at) || 0,
          expiresAt: Number(r.expires_at) || 0,
          pagesCaptured: Number(r.pages_captured) || 0,
          lastCaptureAt: r.last_capture_at ? Number(r.last_capture_at) : null,
        };
      }
      return null;
    } catch (err) {
      console.warn('SQLite getShadowSession fallback:', err);
    }
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(lsSessionKey(businessId)) : null;
    return raw ? (JSON.parse(raw) as StoredShadowSession) : null;
  } catch {
    return null;
  }
}

export async function saveShadowSession(session: StoredShadowSession): Promise<void> {
  if (!session.businessId) return;
  const db = await getOfflineDb();
  if (db) {
    try {
      await executeWithRetry(
        db,
        `INSERT OR REPLACE INTO shadow_sessions
         (business_id, target_process, target_app_name, target_icon, target_title_filter, status, started_at, expires_at, pages_captured, last_capture_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          session.businessId,
          session.targetProcess,
          session.targetAppName,
          session.targetIcon,
          session.targetTitleFilter ?? null,
          session.status,
          session.startedAt,
          session.expiresAt,
          session.pagesCaptured,
          session.lastCaptureAt,
        ],
      );
      return;
    } catch (err) {
      console.warn('SQLite saveShadowSession fallback:', err);
    }
  }
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(lsSessionKey(session.businessId), JSON.stringify(session));
    }
  } catch {}
}

export async function deleteShadowSession(businessId: string): Promise<void> {
  if (!businessId) return;
  const db = await getOfflineDb();
  if (db) {
    try {
      await executeWithRetry(db, 'DELETE FROM shadow_sessions WHERE business_id = $1', [businessId]);
    } catch (err) {
      console.warn('SQLite deleteShadowSession warning:', err);
    }
  }
  try {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(lsSessionKey(businessId));
    }
  } catch {}
}

export async function hasShadowObservationHash(businessId: string, contentHash: string): Promise<boolean> {
  if (!businessId || !contentHash) return false;
  const db = await getOfflineDb();
  if (db) {
    try {
      const rows = await db.select<any[]>(
        'SELECT id FROM shadow_observations WHERE business_id = $1 AND content_hash = $2 LIMIT 1',
        [businessId, contentHash],
      );
      return rows.length > 0;
    } catch {}
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(lsHashesKey(businessId)) : null;
    const list: string[] = raw ? JSON.parse(raw) : [];
    return list.includes(contentHash);
  } catch {
    return false;
  }
}

export async function recordShadowObservation(obs: {
  id: string;
  businessId: string;
  contentHash: string;
  sourceApp: string;
  windowTitle: string;
  method: string;
  rawText?: string;
  capturedAt: number;
}): Promise<void> {
  if (!obs.businessId) return;
  const trimmedText = obs.rawText ? obs.rawText.slice(0, 3500) : '';
  const db = await getOfflineDb();
  if (db) {
    try {
      await executeWithRetry(
        db,
        `INSERT OR IGNORE INTO shadow_observations
         (id, business_id, content_hash, source_app, window_title, method, raw_text, captured_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          obs.id,
          obs.businessId,
          obs.contentHash,
          obs.sourceApp,
          obs.windowTitle,
          obs.method,
          trimmedText,
          obs.capturedAt,
        ],
      );
      // Keep local observation text bounded (most recent 80 distinct screens per tenant)
      await executeWithRetry(
        db,
        `DELETE FROM shadow_observations
         WHERE business_id = $1
           AND id NOT IN (
             SELECT id FROM shadow_observations
             WHERE business_id = $1
             ORDER BY captured_at DESC
             LIMIT 80
           )`,
        [obs.businessId],
      );
      return;
    } catch {}
  }
  try {
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(lsHashesKey(obs.businessId));
      const list: string[] = raw ? JSON.parse(raw) : [];
      if (!list.includes(obs.contentHash)) {
        list.push(obs.contentHash);
        localStorage.setItem(lsHashesKey(obs.businessId), JSON.stringify(list.slice(-500)));
      }
      if (trimmedText) {
        const rawSnips = localStorage.getItem(lsSnippetsKey(obs.businessId));
        const snips: StoredShadowSnippet[] = rawSnips ? JSON.parse(rawSnips) : [];
        snips.unshift({
          id: obs.id,
          sourceApp: obs.sourceApp,
          windowTitle: obs.windowTitle,
          rawText: trimmedText,
          capturedAt: obs.capturedAt,
        });
        localStorage.setItem(lsSnippetsKey(obs.businessId), JSON.stringify(snips.slice(0, 40)));
      }
    }
  } catch {}
}

export async function getShadowObservationSnippets(
  businessId: string,
  limit = 80,
): Promise<StoredShadowSnippet[]> {
  if (!businessId) return [];
  const db = await getOfflineDb();
  if (db) {
    try {
      const rows = await db.select<any[]>(
        `SELECT id, source_app, window_title, raw_text, captured_at
         FROM shadow_observations
         WHERE business_id = $1 AND raw_text IS NOT NULL AND length(trim(raw_text)) > 0
         ORDER BY captured_at DESC
         LIMIT $2`,
        [businessId, limit],
      );
      return rows.map((r) => ({
        id: r.id,
        sourceApp: r.source_app || 'Legacy POS',
        windowTitle: r.window_title || '',
        rawText: r.raw_text || '',
        capturedAt: Number(r.captured_at) || 0,
      }));
    } catch (err) {
      console.warn('SQLite getShadowObservationSnippets fallback:', err);
    }
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(lsSnippetsKey(businessId)) : null;
    const list: StoredShadowSnippet[] = raw ? JSON.parse(raw) : [];
    return list.slice(0, limit);
  } catch {
    return [];
  }
}

export async function getShadowCandidates(businessId: string): Promise<StoredShadowCandidate[]> {
  if (!businessId) return [];
  const db = await getOfflineDb();
  if (db) {
    try {
      const rows = await db.select<any[]>(
        'SELECT * FROM shadow_candidates WHERE business_id = $1 ORDER BY last_seen_at DESC',
        [businessId],
      );
      return rows.map((r) => ({
        id: r.id,
        businessId: r.business_id,
        kind: r.kind,
        dedupeKey: r.dedupe_key,
        name: r.name,
        payload: (() => {
          try {
            return JSON.parse(r.payload || '{}');
          } catch {
            return {};
          }
        })(),
        confidence: Number(r.confidence) || 0.75,
        sightings: Number(r.sightings) || 1,
        firstSeenAt: Number(r.first_seen_at) || 0,
        lastSeenAt: Number(r.last_seen_at) || 0,
        status: r.status || 'staged',
      }));
    } catch (err) {
      console.warn('SQLite getShadowCandidates fallback:', err);
    }
  }
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(lsCandidatesKey(businessId)) : null;
    return raw ? (JSON.parse(raw) as StoredShadowCandidate[]) : [];
  } catch {
    return [];
  }
}

export async function upsertShadowCandidates(
  businessId: string,
  candidates: StoredShadowCandidate[],
): Promise<void> {
  if (!businessId || candidates.length === 0) return;
  const db = await getOfflineDb();
  if (db) {
    try {
      // Chunked multi-row atomic INSERT via `upsertRows` so 200 staged items execute in
      // 2-3 SQLite statements instead of 200 sequential IPC hops contending with live POS checkouts.
      const rows = candidates.map((c) => [
        c.id,
        businessId,
        c.kind,
        c.dedupeKey,
        c.name,
        JSON.stringify(c.payload),
        c.confidence,
        c.sightings,
        c.firstSeenAt,
        c.lastSeenAt,
        c.status,
      ]);
      await upsertRows(
        db,
        'shadow_candidates',
        [
          'id',
          'business_id',
          'kind',
          'dedupe_key',
          'name',
          'payload',
          'confidence',
          'sightings',
          'first_seen_at',
          'last_seen_at',
          'status',
        ],
        rows,
      );
      return;
    } catch (err) {
      console.warn('SQLite upsertShadowCandidates fallback:', err);
    }
  }
  try {
    if (typeof window !== 'undefined') {
      const existing = await getShadowCandidates(businessId);
      const map = new Map(existing.map((c) => [c.id, c]));
      for (const c of candidates) map.set(c.id, c);
      localStorage.setItem(lsCandidatesKey(businessId), JSON.stringify([...map.values()]));
    }
  } catch {}
}

export async function updateShadowCandidateStatus(
  businessId: string,
  ids: string[],
  status: 'staged' | 'imported' | 'ignored',
): Promise<void> {
  if (!businessId || ids.length === 0) return;
  const db = await getOfflineDb();
  if (db) {
    try {
      for (const id of ids) {
        await executeWithRetry(
          db,
          'UPDATE shadow_candidates SET status = $1 WHERE id = $2 AND business_id = $3',
          [status, id, businessId],
        );
      }
      return;
    } catch (err) {
      console.warn('SQLite updateShadowCandidateStatus fallback:', err);
    }
  }
  try {
    if (typeof window !== 'undefined') {
      const idSet = new Set(ids);
      const list = (await getShadowCandidates(businessId)).map((c) =>
        idSet.has(c.id) ? { ...c, status } : c,
      );
      localStorage.setItem(lsCandidatesKey(businessId), JSON.stringify(list));
    }
  } catch {}
}

export async function clearShadowCandidates(businessId: string): Promise<void> {
  if (!businessId) return;
  const db = await getOfflineDb();
  if (db) {
    try {
      await executeWithRetry(db, 'DELETE FROM shadow_candidates WHERE business_id = $1', [businessId]);
      await executeWithRetry(db, 'DELETE FROM shadow_observations WHERE business_id = $1', [businessId]);
    } catch {}
  }
  try {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(lsCandidatesKey(businessId));
      localStorage.removeItem(lsHashesKey(businessId));
      localStorage.removeItem(lsSnippetsKey(businessId));
    }
  } catch {}
}
