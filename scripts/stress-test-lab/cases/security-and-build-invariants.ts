import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { projectRoot } from '../session';
import {
  countryCodeToName,
  getPricingCurrencyForCountry,
  isNigeriaCountry,
  normalizeCountryCode,
} from '../../../src/lib/geo-pricing';
import {
  isActiveRegisteredBusiness,
  isRegisteredUserAccount,
} from '../../../src/lib/admin-metrics';
import { PLAN_MONTHLY_PRICE } from '../../../src/lib/plan';
import type { LabContext } from '../sqlite-harness';

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

/**
 * Extract the text body of a `match <pattern> { ... }` block in `firestore.rules`
 * using brace counting so nested subcollections are respected accurately.
 * When `targetDepth` is supplied (e.g. `2` for top-level collections inside
 * `service cloud.firestore { match /databases/{database}/documents { ... } }`),
 * only blocks opening at that exact brace nesting depth are returned.
 */
function findMatchBlocks(
  rules: string,
  headerPattern: RegExp,
  targetDepth?: number,
): Array<{ header: string; body: string }> {
  const blocks: Array<{ header: string; body: string }> = [];
  const regex = new RegExp(headerPattern.source, 'gm');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rules)) !== null) {
    if (targetDepth !== undefined) {
      // Compute brace depth immediately before this match header
      const prefix = rules.slice(0, match.index).replace(/\/\/.*$/gm, '');
      let preDepth = 0;
      for (const ch of prefix) {
        if (ch === '{') preDepth++;
        else if (ch === '}') preDepth--;
      }
      if (preDepth !== targetDepth) continue;
    }
    const openBrace = match.index + match[0].lastIndexOf('{');
    if (openBrace < match.index) continue;
    let depth = 1;
    let cursor = openBrace + 1;
    while (cursor < rules.length && depth > 0) {
      if (rules[cursor] === '{') depth++;
      else if (rules[cursor] === '}') depth--;
      cursor++;
    }
    blocks.push({
      header: match[0].trim(),
      body: rules.slice(openBrace + 1, cursor - 1),
    });
  }
  return blocks;
}

/**
 * Pre-Release Security, Tenancy & Native Build Structural Invariant Gate
 *
 * Catches high-impact regressions BEFORE a build ever reaches Vercel or Tauri CI:
 *   1. Firestore Rules structural invariants:
 *      - No `allow create` on `match /{path=**}/auditLogs/{logId}` (cross-tenant forgery hole).
 *      - No duplicate top-level `match /<collection>/{id}` blocks (Firestore OR-combines duplicates!).
 *      - `entitlementFieldsLocked`, `identityFieldsLocked`, `isNotSuspended`, `isSuperAdmin` present.
 *      - `fieldsUnchanged(['businessId'].toSet())` enforced on tenant collection updates.
 *      - `inventory_transactions` update restricted to `isSuperAdmin()` (append-only stock ledger).
 *   2. Zen AI Law 3 Server-Write Prohibition:
 *      - `src/app/api/chat/tools.ts` must NEVER write to merchant Firestore collections.
 *   3. Tauri Native Build Contract (`prepare-tauri.mjs` safety):
 *      - Zero stray `*.bak.tsx` / `*.bak.ts` files inside `src/app/`.
 *      - Zero `'use client'` modules performing runtime value imports from `@/lib/server/` or
 *        `@/firebase/admin` (which `prepare-tauri.mjs` deletes during native desktop/Android builds).
 */
export async function run(_context: LabContext) {
  // ── 1. Firestore Rules Structural Audit ────────────────────────────────────
  const rulesPath = join(projectRoot, 'firestore.rules');
  const rules = readFileSync(rulesPath, 'utf8');

  for (const helper of ['isSuperAdmin()', 'isNotSuspended()', 'isRequestingUserMemberOf(', 'entitlementFieldsLocked()', 'identityFieldsLocked()', 'fieldsUnchanged(']) {
    assert.ok(rules.includes(helper), `firestore.rules missing critical security helper: ${helper}`);
  }

  // 1a. Collection-group auditLogs must NEVER allow non-super-admin create
  const auditGroupBlocks = findMatchBlocks(rules, /match\s+\/\{path=\*\*\}\/auditLogs\/\{[^}]+\}\s*\{/);
  for (const block of auditGroupBlocks) {
    assert.equal(
      /\ballow\s+[^;]*\bcreate\b/.test(block.body),
      false,
      'SECURITY REGRESSION: match /{path=**}/auditLogs must NEVER contain `allow create` (OR-overrides tenant isolation!).',
    );
  }

  // 1b. Detect duplicate top-level `match /<collection>/{docId}` blocks (depth-1 inside /databases/{database}/documents)
  const topLevelCounts = new Map<string, number>();
  const lines = rules.split(/\r?\n/);
  let braceDepth = 0;
  for (const line of lines) {
    const clean = line.replace(/\/\/.*$/, '');
    // Inside service cloud.firestore (depth 1) -> match /databases/{database}/documents (depth 2)
    if (braceDepth === 2) {
      const m = clean.match(/^\s*match\s+(\/[a-zA-Z0-9_]+\/\{[^}]+\})\s*\{/);
      if (m) {
        const normalized = m[1].replace(/\{[^}]+\}/g, '{id}');
        topLevelCounts.set(normalized, (topLevelCounts.get(normalized) || 0) + 1);
      }
    }
    for (const ch of clean) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
    }
  }
  const duplicates = [...topLevelCounts.entries()].filter(([, count]) => count > 1);
  assert.deepEqual(
    duplicates,
    [],
    `SECURITY REGRESSION: Duplicate top-level match blocks in firestore.rules (Firestore OR-combines them!): ${JSON.stringify(duplicates)}`,
  );

  // 1c. Verify `fieldsUnchanged(['businessId'].toSet())` on top-level tenant collection updates
  for (const col of ['branches', 'products', 'customers', 'expenses', 'suppliers', 'supplier_purchases']) {
    const blocks = findMatchBlocks(rules, new RegExp(`match\\s+\\/${col}\\/\\{[^}]+\\}\\s*\\{`), 2);
    assert.equal(blocks.length, 1, `Expected exactly 1 top-level match block for /${col}`);
    assert.ok(
      blocks[0].body.includes("fieldsUnchanged(['businessId'].toSet())"),
      `SECURITY REGRESSION: /${col} update rule must enforce fieldsUnchanged(['businessId'].toSet()) to prevent cross-tenant re-parenting`,
    );
  }

  // 1d. Verify `inventory_transactions` is append-only for non-super-admins
  const ledgerBlocks = findMatchBlocks(rules, /match\s+\/inventory_transactions\/\{[^}]+\}\s*\{/, 2);
  assert.equal(ledgerBlocks.length, 1);
  assert.match(
    ledgerBlocks[0].body,
    /allow\s+update\s*:\s*if\s+isSuperAdmin\(\)\s*;/,
    'SECURITY REGRESSION: inventory_transactions update must stay restricted to isSuperAdmin() (append-only stock ledger).',
  );

  // ── 2. Zen AI Law 3 Server-Write Prohibition Audit ─────────────────────────
  const toolsPath = join(projectRoot, 'src/app/api/chat/tools.ts');
  const toolsSrc = readFileSync(toolsPath, 'utf8');
  const dbWriteMatches = [...toolsSrc.matchAll(/\bdb\.(?:collection|doc)\s*\(\s*['"]([^'"]+)['"]\s*\)[^;]{0,180}?\.(?:set|update|delete|add)\s*\(/g)];
  const forbiddenWrites = dbWriteMatches
    .map(m => m[1])
    .filter(col => col !== 'ai_unanswered_queries');
  assert.deepEqual(
    forbiddenWrites,
    [],
    `LAW 3 VIOLATION: Zen AI tools.ts must never mutate merchant Firestore collections on the server; found writes to: ${forbiddenWrites.join(', ')}`,
  );
  assert.equal(
    /\bdb\.batch\s*\(/.test(toolsSrc) || /\brunTransaction\s*\(/.test(toolsSrc),
    false,
    'LAW 3 VIOLATION: Zen AI tools.ts must never open a Firestore writeBatch or transaction.',
  );

  // ── 3. Tauri Native Build Contract & Hygiene Audit ─────────────────────────
  const appFiles = walkFiles(join(projectRoot, 'src/app'));
  const bakFiles = appFiles
    .filter(f => /\.bak\.(tsx?|jsx?)$/i.test(f))
    .map(f => relative(projectRoot, f).replaceAll('\\', '/'));
  assert.deepEqual(
    bakFiles,
    [],
    `HYGIENE FAILURE: Stray backup source file(s) found inside src/app/: ${bakFiles.join(', ')}`,
  );

  const srcFiles = walkFiles(join(projectRoot, 'src')).filter(f => /\.(ts|tsx)$/.test(f));
  const illegalClientServerImports: string[] = [];
  for (const file of srcFiles) {
    const rel = relative(projectRoot, file).replaceAll('\\', '/');
    if (rel.startsWith('src/app/api/') || rel.startsWith('src/lib/server/') || rel.startsWith('src/actions/')) continue;
    const content = readFileSync(file, 'utf8');
    const isClientModule = /^\s*['"]use client['"]\s*;?/.test(content);
    if (!isClientModule) continue;
    // Match statement-by-statement (never crossing `;`) so an earlier import cannot
    // swallow a later `import type`. Catch ALL runtime value imports from server-only
    // directories that `prepare-tauri.mjs` deletes during native desktop/Android builds.
    const runtimeImports = [
      ...content.matchAll(
        /^\s*import\s+(?!type\b)[^;]*?\bfrom\s+['"](@\/lib\/server\/[^'"]+|@\/firebase\/admin)['"]/gm,
      ),
    ];
    if (runtimeImports.length > 0) {
      illegalClientServerImports.push(`${rel} -> ${runtimeImports.map(m => m[1]).join(', ')}`);
    }
  }
  assert.deepEqual(
    illegalClientServerImports,
    [],
    `TAURI BUILD FAILURE: Client module(s) have runtime imports of server-only modules stripped by prepare-tauri.mjs: ${illegalClientServerImports.join('; ')}`,
  );

  // ── 4. Tauri Static Export Dynamic-Route Coverage Audit ────────────────────
  // Next.js `output: 'export'` fails hard on any dynamic `[param]` page that lacks
  // `generateStaticParams()` unless `scripts/prepare-tauri.mjs` deletes its subtree.
  const prepareSrc = readFileSync(join(projectRoot, 'scripts/prepare-tauri.mjs'), 'utf8');
  const deleteBlockMatch = prepareSrc.match(/const\s+pathsToDelete\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(deleteBlockMatch, 'scripts/prepare-tauri.mjs must declare pathsToDelete');
  const deletedPrefixes = [...deleteBlockMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(m =>
    m[1].replaceAll('\\', '/').replace(/\/$/, ''),
  );
  const dynamicPagesMissingExport: string[] = [];
  for (const file of appFiles) {
    if (!/(?:^|[\\/])page\.(tsx?|jsx?)$/.test(file)) continue;
    const rel = relative(projectRoot, file).replaceAll('\\', '/');
    if (!/\[[^\]]+\]/.test(rel)) continue;
    const strippedByTauri = deletedPrefixes.some(prefix => rel === prefix || rel.startsWith(`${prefix}/`));
    if (strippedByTauri) continue;
    const pageSrc = readFileSync(file, 'utf8');
    const hasStaticParams = /export\s+(?:async\s+)?(?:function|const)\s+generateStaticParams\b/.test(pageSrc);
    if (!hasStaticParams) {
      dynamicPagesMissingExport.push(rel);
    }
  }
  assert.deepEqual(
    dynamicPagesMissingExport,
    [],
    `TAURI STATIC EXPORT FAILURE: Dynamic page(s) lack generateStaticParams() and are not stripped by scripts/prepare-tauri.mjs: ${dynamicPagesMissingExport.join(', ')}`,
  );

  // ── 5. Supply-Chain Hygiene Guard ──────────────────────────────────────────
  const gitignoreSrc = readFileSync(join(projectRoot, '.gitignore'), 'utf8');
  assert.match(gitignoreSrc, /^\.env\*/m, 'SECURITY REGRESSION: .gitignore must ignore .env* files');
  assert.equal(existsSync(join(projectRoot, 'init')), false, 'SECURITY REGRESSION: unexpected root `init` script detected');
  const pkgJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  for (const key of ['dev', 'build', 'start']) {
    const script = String(pkgJson.scripts?.[key] || '');
    assert.equal(/\bnode\s+init\b/.test(script), false, `SECURITY REGRESSION: suspicious 'node init' hook in package.json scripts.${key}`);
  }

  // ── 6. Sidebar Role & Impersonation Cache Isolation Guard ──────────────────
  // A loaded `currentUserProfile` with `permissions: undefined` (standard admin owner)
  // must NEVER fall back to `cachedOfflineRole?.permissions` from localStorage, and
  // impersonating another user must never write into the super-admin's sidebar cache.
  const appLayoutSrc = readFileSync(join(projectRoot, 'src/app/(app)/layout.tsx'), 'utf8');
  assert.equal(
    /currentUserProfile\?\.permissions\s*\|\|\s*cachedOfflineRole\?\.permissions/.test(appLayoutSrc),
    false,
    'RBAC REGRESSION: layout.tsx must not fall back to cachedOfflineRole.permissions when currentUserProfile is loaded (causes impersonation sidebar link loss).',
  );
  assert.ok(
    /!sidebarRoleStorageKey \|\| !currentUserProfile\?\.role \|\| isImpersonating/.test(appLayoutSrc),
    'RBAC REGRESSION: layout.tsx must skip writing zeneva_sidebar_role cache while isImpersonating is true.',
  );

  // ── 7. Nigeria-Only Regional Pricing & No-Currency-Switcher Guard ──────────
  // Only visitors/merchants located in Nigeria (`NG`) receive Naira (`NGN`) pricing;
  // everyone outside Nigeria (and unknown locations) strictly receives `USD`, with
  // zero manual currency toggle between NGN and USD.
  for (const ngInput of ['NG', 'ng', 'NGA', 'Nigeria', '  nigeria  ', 'Federal Republic of Nigeria']) {
    assert.equal(isNigeriaCountry(ngInput), true, `Expected ${ngInput} to match Nigeria`);
    assert.equal(getPricingCurrencyForCountry(ngInput), 'NGN', `Expected ${ngInput} -> NGN`);
  }
  assert.equal(countryCodeToName('NG'), 'Nigeria');
  assert.equal(normalizeCountryCode('Nigeria'), 'NG');
  assert.equal(normalizeCountryCode('ng'), 'NG');
  assert.equal(normalizeCountryCode('XX'), '');

  for (const nonNg of ['US', 'GB', 'GH', 'KE', 'ZA', 'BG', 'KW', 'United States', 'Ghana', 'Unknown', '', null, undefined]) {
    assert.equal(isNigeriaCountry(nonNg), false, `Expected ${String(nonNg)} NOT to match Nigeria`);
    assert.equal(getPricingCurrencyForCountry(nonNg), 'USD', `Expected ${String(nonNg)} -> USD`);
  }

  const pricingContentSrc = readFileSync(join(projectRoot, 'src/app/pricing/pricing-content.tsx'), 'utf8');
  assert.ok(pricingContentSrc.includes('usePricingCurrency'), 'pricing-content.tsx must use usePricingCurrency()');
  assert.equal(/\bsetCurrency\b/.test(pricingContentSrc), false, 'pricing-content.tsx must NOT expose a manual NGN/USD toggle');
  assert.equal(pricingContentSrc.includes('Nigeria: ₦'), false, 'pricing-content.tsx must NOT leak NGN prices to non-Nigeria visitors');
  assert.equal(pricingContentSrc.includes('International: $'), false, 'pricing-content.tsx must NOT leak cross-currency prices');

  const subscriptionSectionSrc = readFileSync(join(projectRoot, 'src/components/settings/subscription-section.tsx'), 'utf8');
  assert.ok(subscriptionSectionSrc.includes('usePricingCurrency'), 'subscription-section.tsx must use usePricingCurrency()');
  assert.equal(/\bsetCurrency\b/.test(subscriptionSectionSrc), false, 'subscription-section.tsx must NOT expose a manual NGN/USD toggle');

  const homePricingSrc = readFileSync(join(projectRoot, 'src/components/home/pricing-plans.tsx'), 'utf8');
  assert.ok(
    homePricingSrc.includes('usePricingCurrency') &&
      homePricingSrc.includes('PLAN_MONTHLY_PRICE') &&
      homePricingSrc.includes('PLAN_MONTHLY_PRICE.pro.USD') &&
      homePricingSrc.includes('PLAN_MONTHLY_PRICE.pro.NGN') &&
      homePricingSrc.includes('PLAN_MONTHLY_PRICE.growth.USD') &&
      homePricingSrc.includes('PLAN_MONTHLY_PRICE.growth.NGN') &&
      PLAN_MONTHLY_PRICE.pro.USD === 10 &&
      PLAN_MONTHLY_PRICE.pro.NGN === 13_000 &&
      PLAN_MONTHLY_PRICE.growth.USD === 20 &&
      PLAN_MONTHLY_PRICE.growth.NGN === 22_000,
    'Homepage PricingPlans must use usePricingCurrency() and PLAN_MONTHLY_PRICE to show USD outside Nigeria instead of hardcoding NGN',
  );
  assert.equal(/\bsetCurrency\b/.test(homePricingSrc), false, 'Homepage PricingPlans must NOT expose a manual NGN/USD toggle');

  const geoRouteSrc = readFileSync(join(projectRoot, 'src/app/api/geo/route.ts'), 'utf8');
  assert.ok(
    geoRouteSrc.includes('x-vercel-ip-country') && geoRouteSrc.includes('no-store'),
    '/api/geo must read Vercel edge country header and never cache across visitors',
  );
  const middlewareSrc = readFileSync(join(projectRoot, 'src/middleware.ts'), 'utf8');
  assert.ok(
    middlewareSrc.includes('zeneva_geo_country') && middlewareSrc.includes('x-vercel-ip-country'),
    'middleware.ts must stamp zeneva_geo_country edge cookie for zero-flicker regional pricing',
  );

  // ── 8. /api/admin/seo Auth Gate, No Ghost Doc Creation & Admin Metric Filters ──
  // `/api/admin/seo` must enforce super-admin auth on GET/POST and must NEVER call
  // `.set({ ... }, { merge: true })` on `users` or `businessInstances` (which let
  // unauthenticated probes mint phantom user & business documents).
  const seoRouteSrc = readFileSync(join(projectRoot, 'src/app/api/admin/seo/route.ts'), 'utf8');
  assert.ok(
    seoRouteSrc.includes('requireSuperAdmin') &&
      seoRouteSrc.includes('authorizeSeoAdmin(req)') &&
      /export async function GET\(req: NextRequest\)[\s\S]{0,160}authorizeSeoAdmin\(req\)/.test(seoRouteSrc) &&
      /export async function POST\(req: NextRequest\)[\s\S]{0,160}authorizeSeoAdmin\(req\)/.test(seoRouteSrc),
    '/api/admin/seo GET and POST must enforce authorizeSeoAdmin / requireSuperAdmin',
  );
  assert.equal(
    /collection\(['"](users|businessInstances)['"]\)\.doc\([^)]+\)\.set\(/.test(seoRouteSrc),
    false,
    '/api/admin/seo must NEVER use .set(..., { merge: true }) on users or businessInstances (use exists check + .update() to block ghost document creation)',
  );

  // Pure admin metric predicates must reject bare phantom stubs while keeping real accounts/businesses
  assert.equal(isRegisteredUserAccount({ id: 'NOPE_1', phone: '+10000000001' }), false);
  assert.equal(isRegisteredUserAccount({ id: 'empty_1', status: 'active' }), false);
  assert.equal(isRegisteredUserAccount({ id: 'real_1', email: 'owner@shop.ng' }), true);
  assert.equal(isRegisteredUserAccount({ id: 'real_2', name: 'Grace Store' }), true);
  assert.equal(isRegisteredUserAccount({ id: 'real_3', phone: '+2348012345678', businessId: 'biz_1', role: 'staff' }), true);

  assert.equal(isActiveRegisteredBusiness({ id: 'NOPE_BI' }), false);
  assert.equal(isActiveRegisteredBusiness({ id: 'del_1', name: 'Old', status: 'deleted' }), false);
  assert.equal(isActiveRegisteredBusiness({ id: 'real_unnamed', ownerId: 'u_1', status: 'active', plan: 'starter' }), true);
  assert.equal(isActiveRegisteredBusiness({ id: 'real_named', name: 'Innolight Global Ltd', status: 'active' }), true);

  // ── 9. Desktop Cloud-Sync & Online Responsiveness Invariants (Innolight 364-Queue Postmortem) ──
  const firebaseInstanceSrc = readFileSync(join(projectRoot, 'src/firebase/instance.ts'), 'utf8');
  assert.ok(
    firebaseInstanceSrc.includes('experimentalForceLongPolling: true') &&
      firebaseInstanceSrc.includes('isDesktopTauriShell()') &&
      firebaseInstanceSrc.includes('return { localCache: memoryLocalCache() };'),
    'src/firebase/instance.ts must use experimentalForceLongPolling and memoryLocalCache on Desktop Tauri shells to avoid WebView2 IndexedDB deadlocks and WebChannel stalls',
  );

  const posContextSrc = readFileSync(join(projectRoot, 'src/context/pos-context.tsx'), 'utf8');
  for (const marker of [
    'QUEUE_REQUEST_TIMEOUT_MS',
    'QUEUE_BACKOFF_SCHEDULE_MS',
    'readInParallel(',
    'commitChunkSuccess(',
    'quarantineAction(',
    'removeActionsFromOfflineQueue(',
    'yieldToMainThread(',
    'queueRetryTimerRef',
    'retryFailedActions',
  ]) {
    assert.ok(posContextSrc.includes(marker), `pos-context.tsx missing critical sync-resilience invariant: ${marker}`);
  }
  assert.equal(
    posContextSrc.includes('clearFailedActions: () => {}') || posContextSrc.includes('removeFromQueue: () => {}'),
    false,
    'pos-context.tsx must expose real clearFailedActions and removeFromQueue handlers, not no-op stubs',
  );

  const customerDetailSrc = readFileSync(join(projectRoot, 'src/app/(app)/customers/details/page.tsx'), 'utf8');
  assert.equal(
    /const isLoading\s*=\s*isPosLoading\s*\|\|\s*isFetchingReceipts/.test(customerDetailSrc),
    false,
    'Customer details page must render immediately from local/SQLite customer state instead of blanking behind Firestore getDocs',
  );
}

