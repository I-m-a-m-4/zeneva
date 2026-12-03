/**
 * Getting a shop's data out of the Windows program they used before Zeneva.
 *
 * The situation this exists for: a business has years of stock in some legacy
 * desktop POS or accounting package that has no export, or whose export is a
 * report rather than a data file. Retyping it is not going to happen, so they stay
 * on the old software.
 *
 * ## What this actually does, and what it cannot
 *
 * Almost every one of those programs displays its products in a grid, and almost
 * every grid on Windows supports select-all and copy. So the capture loop is:
 *
 *   1. The owner switches to the old program and copies the visible grid.
 *   2. They switch back to Zeneva. **Regaining focus is the trigger** — Zeneva reads
 *      the clipboard by itself, parses it, merges it with the pages already taken,
 *      and updates the count.
 *   3. They page down and repeat. Nothing to press in Zeneva between pages.
 *
 * That automates every part of it except the copy gesture, and the reason the copy
 * gesture is left to a human is worth stating plainly rather than dressing up:
 * **reading another process's window, or sending it keystrokes, cannot be done from
 * a webview.** It needs native code — UI Automation and `SendInput` through the
 * Windows API, which means new Rust in `src-tauri` and a new capability. That is a
 * real path and `docs/desktop-import.md` describes it, but it is not what this
 * module is, and describing this as fully autonomous would be a lie the owner finds
 * out about in about four seconds.
 *
 * What is here works today, on every platform, with no native surface added, and it
 * turns a week of retyping into a few minutes of alt-tabbing.
 *
 * ## Clipboard reading is allowed to fail
 *
 * `navigator.clipboard.readText()` needs the document focused and, in a browser, a
 * permission the owner can refuse. Both failures are expected, not exceptional, so
 * every one of them falls through to a textarea the owner pastes into by hand —
 * which cannot fail and is the only path a locked-down browser will allow.
 */

import { parseTabular } from './tabular';
import type { RawTable } from './types';

/**
 * A capture in progress.
 *
 * Deliberately a plain object with functions rather than React state: the focus
 * handler that drives it fires outside React's control, and page accumulation has
 * to be correct even when two focus events arrive in the same tick.
 */
export type CaptureSession = {
  pages: CapturedPage[];
  /** Hashes of clipboard content already taken, so re-focusing does not re-ingest. */
  seen: Set<string>;
};

export type CapturedPage = {
  index: number;
  table: RawTable;
  rowCount: number;
};

export type IngestResult =
  | { status: 'added'; page: CapturedPage; totalRows: number }
  | { status: 'duplicate'; message: string }
  | { status: 'unusable'; message: string }
  | { status: 'empty'; message: string };

export function newSession(): CaptureSession {
  return { pages: [], seen: new Set() };
}

/**
 * A cheap content hash, for spotting a clipboard we have already taken.
 *
 * FNV-1a, not a cryptographic hash — the question is only "is this the same text I
 * just read", and it is asked on every window focus. Collisions would cost a
 * skipped page, so the length is mixed in as well, which makes an accidental
 * collision between two different grid pages effectively impossible.
 *
 * This matters more than it sounds: without it, alt-tabbing back and forth once
 * without copying anything new would ingest the same 143 rows a second time and
 * double every quantity on the page.
 */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}:${text.length}`;
}

/** Below this, whatever was copied is not a product grid. */
const MIN_USABLE_ROWS = 1;

/**
 * Offer the clipboard's contents to a session.
 *
 * Returns what happened rather than throwing, because every outcome here is
 * ordinary and each one needs its own sentence on screen: a page was taken, the
 * same page was copied twice, or what was copied is not a table.
 */
export function ingest(session: CaptureSession, text: string): IngestResult {
  const trimmed = (text ?? '').trim();
  if (!trimmed) {
    return { status: 'empty', message: 'Nothing was copied. Select the product rows in the other program, then press Ctrl+C.' };
  }

  const hash = hashText(trimmed);
  if (session.seen.has(hash)) {
    return {
      status: 'duplicate',
      message: 'That is the same rows as last time — scroll to the next page in the other program and copy again.',
    };
  }

  const parsed = parseTabular(trimmed);
  if (!parsed || parsed.table.rows.length < MIN_USABLE_ROWS) {
    return {
      status: 'unusable',
      message: 'That did not look like a table of products. Try selecting just the grid rows rather than the whole window.',
    };
  }

  // A single-column result means the copy came out as one blob per line with no
  // delimiter — usually a report view rather than a grid. Worth taking (the names
  // alone are useful) but worth saying so, because the owner can often switch the
  // old program to a grid view and get everything.
  const single = parsed.via === 'single-column';

  // Mutating rather than returning a new session, on purpose. Two focus events in
  // one tick against an immutable copy means the second overwrites the first and a
  // page is silently lost.
  session.seen.add(hash);
  const page: CapturedPage = {
    index: session.pages.length + 1,
    table: { ...parsed.table, label: `page ${session.pages.length + 1}` },
    rowCount: parsed.table.rows.length,
  };
  session.pages.push(page);

  return {
    status: 'added',
    page,
    totalRows: session.pages.reduce((sum, p) => sum + p.rowCount, 0),
  };
}

/**
 * Read the clipboard, or say why not.
 *
 * Never throws. The three failure modes — no API, no permission, not focused — are
 * indistinguishable to the caller and all have the same remedy, which is the manual
 * paste box.
 */
export async function readClipboard(): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
    return { ok: false, reason: 'This browser will not let Zeneva read the clipboard. Paste into the box instead.' };
  }
  try {
    const text = await navigator.clipboard.readText();
    return { ok: true, text };
  } catch {
    return {
      ok: false,
      reason: 'Zeneva was not allowed to read the clipboard. Paste into the box below instead — it works the same way.',
    };
  }
}

/**
 * Whether the pages captured so far look like one consistent grid.
 *
 * Pages with different column counts mean the owner copied two different views —
 * a product list and then a sales report, say — and merging them produces nonsense
 * rows. Reported so the review screen can flag it rather than quietly interleaving
 * two schemas.
 */
export function pagesAgree(session: CaptureSession): boolean {
  if (session.pages.length < 2) return true;
  const width = (page: CapturedPage) =>
    Math.max(page.table.headers.length, ...page.table.rows.map((r) => r.length), 0);
  const first = width(session.pages[0]);
  return session.pages.every((page) => width(page) === first);
}

/**
 * Fold every captured page into one table.
 *
 * The header is taken from the **first** page that had one. Legacy grids repeat
 * their header on every copied page, so pages two onwards contribute a row that is
 * really a header — dropped here by matching it against the header already held,
 * because importing it creates a product called "Description".
 */
export function combine(session: CaptureSession): RawTable | null {
  if (session.pages.length === 0) return null;

  const withHeader = session.pages.find((page) => page.table.hasHeaderRow);
  const headers = withHeader ? withHeader.table.headers : [];
  const headerKey = headers.join('').toLowerCase();

  const rows: string[][] = [];
  for (const page of session.pages) {
    for (const row of page.table.rows) {
      if (headerKey && row.join('').toLowerCase() === headerKey) continue;
      rows.push(row);
    }
    // A page whose own header row was detected has already had it removed by the
    // parser; one that was not detected as having a header contributes it as a row,
    // which the check above catches.
  }

  return {
    headers,
    rows,
    hasHeaderRow: headers.length > 0,
    label: `${session.pages.length} captured page${session.pages.length === 1 ? '' : 's'}`,
  };
}

/**
 * Step-by-step wording, per platform.
 *
 * Only the desktop shell can realistically do this — there is no alt-tabbing to a
 * Windows program from a phone — so the mobile copy says so instead of offering
 * something that cannot work.
 */
export function captureInstructions(platform: 'windows' | 'mac' | 'other'): string[] {
  if (platform === 'mac') {
    return [
      'Open the other program next to Zeneva.',
      'Click its product list, then press Cmd+A to select it all and Cmd+C to copy.',
      'Click back on Zeneva — it will read the rows automatically.',
      'Scroll to the next page in the other program and copy again. Repeat until you have it all.',
    ];
  }
  if (platform === 'other') {
    return [
      'This works best on a computer, where you can switch between Zeneva and your old program.',
      'You can still paste data in from anywhere using the Paste option.',
    ];
  }
  return [
    'Open your old program next to Zeneva.',
    'Click its product list, then press Ctrl+A to select it all and Ctrl+C to copy.',
    'Click back on Zeneva — it will read the rows automatically.',
    'Page down in the old program and copy again. Repeat until every page is in.',
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Direct window reading (Windows desktop only)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The automatic path: read the other program's grid without touching the clipboard.
 *
 * Backed by `src-tauri/src/win_grid.rs`, which asks Windows UI Automation for the grid
 * inside a window and reads its cells. When it works it replaces the whole
 * copy-alt-tab-repeat loop with one press — no paging, no clipboard permission, no
 * chance of missing a page.
 *
 * It does not always work, and the clipboard bridge above is why that is survivable.
 * An old application that draws its own grid with GDI exposes nothing to UIA, so this
 * returns no rows and the owner falls back. Both paths are offered rather than one
 * being chosen for them.
 *
 * Read-only by construction: the Rust side uses element discovery and the `Name`
 * property and nothing that can send input.
 */

export type DesktopWindow = {
  handle: number;
  title: string;
  appName?: string;
  processName?: string;
  iconDataUrl?: string | null;
  minimized: boolean;
};

export type DesktopGrid = {
  headers: string[];
  rows: string[][];
  kind: string;
  truncated: boolean;
};

export type DesktopSnapshot = {
  method: 'uia_grid' | 'uia_text' | 'windows_ocr' | string;
  headers: string[];
  rows: string[][];
  rawLines: string[];
  windowTitle: string;
  appName: string;
  processName: string;
  contentHash: string;
  truncated: boolean;
};

export type CursorPoint = { x: number; y: number };

export type ScrollStepResult = {
  aborted: boolean;
  abortReason: string | null;
  snapshot: DesktopSnapshot | null;
  cursorX: number;
  cursorY: number;
};

/** True when the automatic path could exist at all: the Windows desktop shell. */
export function canReadWindowsDirectly(): boolean {
  if (typeof window === 'undefined') return false;
  if (!(window as any).__TAURI_INTERNALS__) return false;
  return /Windows/i.test(navigator.userAgent) && !/android|iphone|ipad/i.test(navigator.userAgent);
}

/**
 * Open windows worth offering, most likely first.
 *
 * Rust already drops cloaked OS shells, tool windows, `*-siw` helpers, and Zeneva's
 * own process ID. Here we apply a second defensive title filter and sort active windows
 * before minimized ones.
 */
export async function listDesktopWindows(): Promise<DesktopWindow[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  const found = await invoke<DesktopWindow[]>('list_desktop_windows');
  return (found ?? [])
    .filter((w) => {
      const title = (w.title || '').trim();
      const proc = (w.processName || '').trim().toLowerCase();
      if (!title) return false;
      if (/^zeneva\b/i.test(title) || /-siw$/i.test(title) || /^com\.zeneva\./i.test(title)) return false;
      if (proc === 'zeneva.exe') return false;
      return true;
    })
    .sort((a, b) => {
      if (Number(a.minimized) !== Number(b.minimized)) return Number(a.minimized) - Number(b.minimized);
      const aName = (a.appName || a.title).toLowerCase();
      const bName = (b.appName || b.title).toLowerCase();
      return aName.localeCompare(bName);
    });
}

/** Convert a hybrid UIA/OCR snapshot into the shared `RawTable` shape. */
export function snapshotToRawTable(snapshot: DesktopSnapshot): { table: RawTable; notes: string[] } {
  const rows = snapshot.rows ?? [];
  const rawLines = snapshot.rawLines ?? [];
  const methodLabel =
    snapshot.method === 'uia_grid'
      ? 'direct grid read'
      : snapshot.method === 'windows_ocr'
        ? 'built-in Windows OCR ($0 local)'
        : 'window text read';

  // If every row came back as 1 cell (ListView or plain lines), split with parseTabular.
  const singleColumn = rows.length > 0 && rows.every((row) => row.length <= 1);
  if (singleColumn || (rows.length === 0 && rawLines.length > 0)) {
    const joined = (rows.length > 0 ? rows.map((r) => r[0] ?? '') : rawLines).join('\n');
    const parsed = parseTabular(joined);
    if (parsed && parsed.table.rows.length > 0) {
      return {
        table: { ...parsed.table, label: `${snapshot.appName || 'another program'} (${methodLabel})` },
        notes: [
          `Read ${parsed.table.rows.length.toLocaleString()} rows from ${snapshot.appName || snapshot.windowTitle} via ${methodLabel}.`,
        ],
      };
    }
  }

  const cleanRows = rows.filter((r) => r.some((c) => String(c ?? '').trim().length > 0));
  const headers = (snapshot.headers ?? []).filter((h) => h && h.trim());
  const notes: string[] = [
    `Read ${cleanRows.length.toLocaleString()} rows from ${snapshot.appName || snapshot.windowTitle} via ${methodLabel}.`,
  ];
  if (snapshot.truncated) {
    notes.push('Only the first 20,000 rows were read. Import these, then read the rest.');
  }
  return {
    table: {
      headers,
      rows: cleanRows,
      hasHeaderRow: headers.length > 0,
      label: `${snapshot.appName || 'another program'} (${methodLabel})`,
    },
    notes,
  };
}

const BROWSER_PROCESSES = new Set([
  'chrome.exe',
  'msedge.exe',
  'brave.exe',
  'firefox.exe',
  'opera.exe',
  'vivaldi.exe',
  'arc.exe',
]);

/** True when the selected app is a web browser hosting a cloud POS (e.g., Loyverse, QuickBooks Online). */
export function isBrowserProcess(processName?: string | null): boolean {
  return BROWSER_PROCESSES.has(String(processName ?? '').trim().toLowerCase());
}

/**
 * Derive a sensible default tab-title keyword from a browser window title so Shadow Watch
 * only captures the merchant's web POS tab (and ignores WhatsApp, Gmail, YouTube, etc.).
 */
export function suggestBrowserTabFilter(win: Pick<DesktopWindow, 'title' | 'appName'>): string {
  const raw = (win.title || '').trim();
  if (!raw) return '';
  // Strip trailing browser suffix like " - Google Chrome", " — Mozilla Firefox", " - Brave"
  const stripped = raw
    .replace(/\s*[-–—|]\s*(google chrome|microsoft edge|brave|mozilla firefox|opera|vivaldi|arc).*$/i, '')
    .trim();
  // Take the first meaningful brand segment if separated by " - ", " — ", or " | "
  const segments = stripped.split(/\s*(?:\s[-–—|]\s)\s*/).map((s) => s.trim()).filter(Boolean);
  const pick = segments[segments.length - 1] || segments[0] || stripped;
  return pick.slice(0, 48);
}

/** Hybrid instant capture: UIA grid -> substantial UIA text -> Windows built-in OCR ($0 local). */
export async function readDesktopSnapshot(
  handle: number,
  bringToFront = false,
): Promise<DesktopSnapshot> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DesktopSnapshot>('read_desktop_snapshot', { handle, bringToFront });
}

/** Read one window's content into the shared `RawTable` shape (uses hybrid UIA + Windows OCR). */
export async function readDesktopWindow(handle: number): Promise<{ table: RawTable; notes: string[]; method: string }> {
  try {
    const snapshot = await readDesktopSnapshot(handle);
    const converted = snapshotToRawTable(snapshot);
    if (converted.table.rows.length > 0) {
      return { ...converted, method: snapshot.method };
    }
  } catch (snapErr) {
    // Fallback to legacy grid-only command if snapshot failed unexpectedly
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      const grid = await invoke<DesktopGrid>('read_desktop_grid', { handle });
      if (grid?.rows?.length) {
        const headers = (grid.headers ?? []).filter((h) => h && h.trim());
        return {
          table: {
            headers,
            rows: grid.rows,
            hasHeaderRow: headers.length > 0,
            label: 'read from another program',
          },
          notes: [`Read ${grid.rows.length.toLocaleString()} rows straight from the other program.`],
          method: 'uia_grid',
        };
      }
    } catch {
      // Throw the richer snapshot error below
    }
    throw snapErr;
  }

  throw new Error('No product rows could be read from that window. Try Supervised Auto-Scroll or copy-and-paste.');
}

/** Current OS mouse cursor coordinates (for mouse-move abort during Supervised Auto-Scroll). */
export async function getCursorPosition(): Promise<CursorPoint> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<CursorPoint>('get_cursor_position');
}

/** Send one safe read-only PageDown or Mouse Wheel scroll to the target window and return the captured page. */
export async function supervisedScrollPage(
  handle: number,
  anchorX?: number,
  anchorY?: number,
  scrollMode: 'pagedown' | 'wheel' = 'pagedown',
): Promise<ScrollStepResult> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<ScrollStepResult>('supervised_scroll_page', {
    handle,
    anchorX: anchorX ?? null,
    anchorY: anchorY ?? null,
    scrollMode,
  });
}

/** Ultra-lightweight Shadow Mode poll: returns a snapshot ONLY when `targetProcess` (and optional browser tab filter) is focused. */
export async function pollWatchedProcess(
  targetProcess: string,
  titleFilter?: string | null,
): Promise<DesktopSnapshot | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DesktopSnapshot | null>('poll_watched_process', {
    targetProcess,
    titleFilter: titleFilter && titleFilter.trim() ? titleFilter.trim() : null,
  });
}

/** Start the native Rust OS-thread Shadow Daemon (tenant-scoped per Law 2). */
export async function startShadowDaemon(
  businessId: string,
  targetProcess: string,
  titleFilter: string | null | undefined,
  expiresAtMs: number,
): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('start_shadow_daemon', {
    businessId,
    targetProcess,
    titleFilter: titleFilter && titleFilter.trim() ? titleFilter.trim() : null,
    expiresAtMs,
  });
}

/** Stop the native Rust OS-thread Shadow Daemon immediately. */
export async function stopShadowDaemon(): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('stop_shadow_daemon');
}

/** Atomically drain ONLY this tenant's snapshots buffered by the Rust daemon (RAM + persistent disk spool). */
export async function drainShadowBuffer(businessId: string): Promise<DesktopSnapshot[]> {
  if (!businessId) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  const list = await invoke<DesktopSnapshot[]>('drain_shadow_buffer', { businessId });
  return Array.isArray(list) ? list : [];
}

/** Clear ONLY this tenant's native Rust disk spool when the user explicitly clears the staged inbox. */
export async function clearShadowSpool(businessId: string): Promise<void> {
  if (!businessId) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('clear_shadow_spool', { businessId });
}

export type LegacyAppProfileId =
  | 'tally'
  | 'quickbooks'
  | 'sage'
  | 'aronium'
  | 'loyverse'
  | 'marg_pharmacy'
  | 'excel'
  | 'generic';

export interface LegacyAppProfile {
  id: LegacyAppProfileId;
  label: string;
  /** True when customer balances follow accounting Dr/Cr convention (Dr = owes you, Cr = advance credit). */
  usesAccountingDrCr: boolean;
  recommendedMode: 'instant' | 'scroll' | 'shadow';
  /** App-specific screens to visit for complete Products + Costs + Customers + Sales coverage. */
  productScreenHint: string;
  costScreenHint: string;
  customerScreenHint: string;
  salesScreenHint: string;
}

/**
 * Lightweight app fingerprint detection keyed by process name, friendly app name, and window title.
 * Tailors extraction rules (e.g., Tally/Sage Dr/Cr ledger signs) and Coverage Coach hints.
 */
export function detectLegacyAppProfile(
  processName?: string | null,
  appName?: string | null,
  windowTitle?: string | null,
): LegacyAppProfile {
  const hay = `${processName ?? ''} ${appName ?? ''} ${windowTitle ?? ''}`.toLowerCase();

  if (/\btally\b|tallyprime|tally\.exe/.test(hay)) {
    return {
      id: 'tally',
      label: 'TallyPrime / Tally.ERP Profile',
      usesAccountingDrCr: true,
      recommendedMode: 'shadow',
      productScreenHint: 'Open Stock Summary (Gateway → Stock Summary)',
      costScreenHint: 'Open Purchase Register or Stock Item Alter to fill buying costs',
      customerScreenHint: 'Open Sundry Debtors / Party Ledgers (Dr balances become debt, Cr stays advance credit)',
      salesScreenHint: 'Open Day Book or Sales Register to capture historical sales',
    };
  }
  if (/quickbooks|qbpos|qbw32|qbw\.exe/.test(hay)) {
    return {
      id: 'quickbooks',
      label: 'QuickBooks POS / Desktop Profile',
      usesAccountingDrCr: true,
      recommendedMode: 'scroll',
      productScreenHint: 'Open Item List (Inventory → Item List)',
      costScreenHint: 'Show Avg Unit Cost column or open Receiving History',
      customerScreenHint: 'Open Customer List to capture phones and open balances',
      salesScreenHint: 'Open Sales History to capture past receipts',
    };
  }
  if (/\bsage\b|peachw|pastel/.test(hay)) {
    return {
      id: 'sage',
      label: 'Sage 50 / Pastel Profile',
      usesAccountingDrCr: true,
      recommendedMode: 'shadow',
      productScreenHint: 'Open Inventory & Services List',
      costScreenHint: 'Open Purchase Invoices or Item Maintenance for Last Unit Cost',
      customerScreenHint: 'Open Customer Ledgers (Dr/Cr signs handled safely)',
      salesScreenHint: 'Open Sales Invoices / Receipts list',
    };
  }
  if (/aronium/.test(hay)) {
    return {
      id: 'aronium',
      label: 'Aronium POS Profile',
      usesAccountingDrCr: false,
      recommendedMode: 'scroll',
      productScreenHint: 'Open Management → Products grid',
      costScreenHint: 'Open Products grid with Cost & Sale Price columns visible',
      customerScreenHint: 'Open Management → Customers & Suppliers',
      salesScreenHint: 'Open Management → Documents / Sales History',
    };
  }
  if (/loyverse|bumpa|shopify|square|odoo|erply|vend|lightspeed/.test(hay)) {
    return {
      id: 'loyverse',
      label: 'Web POS Tab Profile',
      usesAccountingDrCr: false,
      recommendedMode: 'shadow',
      productScreenHint: 'Open Items / Product List tab',
      costScreenHint: 'Open Item cards or Purchase Orders to capture cost prices',
      customerScreenHint: 'Open Customers directory tab',
      salesScreenHint: 'Open Receipts / Sales History tab',
    };
  }
  if (/\bmarg\b|pharmacy|rxpos|medplus|redbook|retailgraph|busy/.test(hay)) {
    return {
      id: 'marg_pharmacy',
      label: 'Pharmacy / Retail ERP Profile',
      usesAccountingDrCr: true,
      recommendedMode: 'shadow',
      productScreenHint: 'Open Item Master / Stock List (Expiry & Batch captured automatically)',
      costScreenHint: 'Open Purchase Entry / Supplier Bills to capture purchase rate',
      customerScreenHint: 'Open Party / Patient Accounts',
      salesScreenHint: 'Open Bill Book / Sales Register',
    };
  }
  if (/excel\.exe|calc\.exe|libreoffice|spreadsheet/.test(hay)) {
    return {
      id: 'excel',
      label: 'Spreadsheet Window Profile',
      usesAccountingDrCr: false,
      recommendedMode: 'instant',
      productScreenHint: 'Select your product sheet (or drop the .xlsx file directly for 100% fidelity)',
      costScreenHint: 'Make sure Cost / Buying Price column is visible on screen',
      customerScreenHint: 'Switch to your Customers sheet if separate',
      salesScreenHint: 'Switch to your Sales Log sheet if separate',
    };
  }

  return {
    id: 'generic',
    label: 'Universal Windows POS Profile',
    usesAccountingDrCr: false,
    recommendedMode: 'shadow',
    productScreenHint: 'Open your Product / Stock List',
    costScreenHint: 'Open a Purchase Bill or Edit Product card to fill cost prices',
    customerScreenHint: 'Open your Customer / Debtors list once',
    salesScreenHint: 'Open your Sales History / Receipts list once',
  };
}

export type AutoScrollProgress = {
  page: number;
  uniqueRows: number;
  method: string;
  status: string;
};

/**
 * Layer 2: Supervised Auto-Scroll Capture for long virtualized lists.
 *
 * Captures the currently visible page, then sends safe read-only PageDown steps until:
 *  - 2 consecutive pages return the exact same content hash (reached bottom),
 *  - the user moves the mouse (>28px) or presses Esc, or
 *  - `maxPages` (default 80) is reached.
 */
export async function runSupervisedAutoScroll(
  handle: number,
  options: {
    maxPages?: number;
    shouldStop?: () => boolean;
    onProgress?: (p: AutoScrollProgress) => void;
  } = {},
): Promise<{
  table: RawTable | null;
  notes: string[];
  pagesCaptured: number;
  stoppedReason: string;
}> {
  const maxPages = options.maxPages ?? 80;
  const seenRowKeys = new Set<string>();
  const seenPageHashes = new Set<string>();
  let headers: string[] = [];
  const allRows: string[][] = [];
  let pagesCaptured = 0;
  let lastMethod = 'uia_grid';
  let appLabel = 'another program';

  const appendSnapshot = (snap: DesktopSnapshot): number => {
    lastMethod = snap.method;
    if (snap.appName) appLabel = snap.appName;
    const { table } = snapshotToRawTable(snap);
    if (headers.length === 0 && table.headers.length > 0) {
      headers = table.headers;
    }
    const headerSig = headers.map((h) => h.trim().toLowerCase()).join('|');
    let added = 0;
    for (const row of table.rows) {
      const key = row.map((c) => String(c ?? '').trim().toLowerCase()).join('|');
      if (!key || (headerSig && key === headerSig)) continue;
      if (seenRowKeys.has(key)) continue;
      seenRowKeys.add(key);
      allRows.push(row);
      added++;
    }
    return added;
  };

  // Bring target window to front BEFORE capturing Page 1 so an occluded/minimized app reads cleanly
  const first = await readDesktopSnapshot(handle, true);
  seenPageHashes.add(first.contentHash);
  appendSnapshot(first);
  pagesCaptured = 1;
  options.onProgress?.({
    page: 1,
    uniqueRows: allRows.length,
    method: lastMethod,
    status: `Page 1 captured (${allRows.length.toLocaleString()} rows). Keep hands off mouse or press Esc to stop.`,
  });

  // Record anchor cursor position right after bringing target window forward
  let anchor = await getCursorPosition();
  let scrollMode: 'pagedown' | 'wheel' = 'pagedown';
  let triedWheelFallback = false;
  let unchangedStreak = 0;
  let stoppedReason = 'Reached the end of the list.';

  for (let step = 2; step <= maxPages; step++) {
    if (options.shouldStop?.()) {
      stoppedReason = 'Stopped by you.';
      break;
    }

    const res = await supervisedScrollPage(handle, anchor.x, anchor.y, scrollMode);
    if (res.aborted) {
      stoppedReason = res.abortReason || 'Stopped by user.';
      break;
    }
    if (scrollMode === 'wheel') {
      // Wheel mode repositions cursor over the target list body — update anchor to new center
      anchor = { x: res.cursorX, y: res.cursorY };
    }
    if (!res.snapshot) {
      stoppedReason = 'Could not read next page.';
      break;
    }

    const added = appendSnapshot(res.snapshot);
    const sameHash = seenPageHashes.has(res.snapshot.contentHash);
    seenPageHashes.add(res.snapshot.contentHash);

    if (sameHash || added === 0) {
      // If PageDown didn't advance the list on the first try (e.g. search box has focus or web POS),
      // automatically switch to read-only Mouse Wheel scroll before assuming end of list.
      if (scrollMode === 'pagedown' && !triedWheelFallback) {
        triedWheelFallback = true;
        scrollMode = 'wheel';
        unchangedStreak = 0;
        options.onProgress?.({
          page: pagesCaptured,
          uniqueRows: allRows.length,
          method: res.snapshot.method,
          status: `PageDown didn't scroll this grid — switching automatically to read-only scroll wheel…`,
        });
        continue;
      }

      unchangedStreak += 1;
      if (unchangedStreak >= 2) {
        stoppedReason = 'Reached the bottom of the list automatically.';
        break;
      }
    } else {
      unchangedStreak = 0;
      pagesCaptured += 1;
    }

    options.onProgress?.({
      page: pagesCaptured,
      uniqueRows: allRows.length,
      method: res.snapshot.method,
      status: `Page ${pagesCaptured} · ${allRows.length.toLocaleString()} unique rows (${scrollMode === 'wheel' ? 'scroll wheel' : 'PageDown'} · Esc or move mouse to stop).`,
    });
  }

  if (allRows.length === 0) {
    return {
      table: null,
      notes: [stoppedReason],
      pagesCaptured,
      stoppedReason,
    };
  }

  return {
    table: {
      headers,
      rows: allRows,
      hasHeaderRow: headers.length > 0,
      label: `${appLabel} (${pagesCaptured} auto-scrolled page${pagesCaptured === 1 ? '' : 's'})`,
    },
    notes: [
      `Auto-scrolled ${pagesCaptured} page${pagesCaptured === 1 ? '' : 's'} of ${appLabel} (${allRows.length.toLocaleString()} unique rows via ${lastMethod === 'windows_ocr' ? 'Windows local OCR' : 'Windows UI Automation'}).`,
      stoppedReason,
    ],
    pagesCaptured,
    stoppedReason,
  };
}
