'use client';

/**
 * The per-source input panels.
 *
 * Kept together because they are variations on one idea — give us the data, we will
 * sort it out — and splitting four twenty-line components across four files makes the
 * shared wording harder to keep consistent than it makes anything easier to find.
 *
 * The interesting one is `DesktopPanel`. See `src/lib/import/desktop-capture.ts` for
 * what it can and cannot do; the short version is that regaining window focus is the
 * trigger, so the owner never presses anything in Zeneva between pages.
 */

import * as React from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Eye,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Monitor,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Zap,
} from 'lucide-react';
import NextImage from 'next/image';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import {
  canReadWindowsDirectly,
  captureInstructions,
  combine,
  detectLegacyAppProfile,
  ingest,
  isBrowserProcess,
  listDesktopWindows,
  newSession,
  pagesAgree,
  readClipboard,
  readDesktopSnapshot,
  readDesktopWindow,
  runSupervisedAutoScroll,
  snapshotToRawTable,
  suggestBrowserTabFilter,
  type AutoScrollProgress,
  type CaptureSession,
  type DesktopWindow,
} from '@/lib/import/desktop-capture';
import {
  getShadowActions,
  openShadowInbox,
  useShadowStatus,
} from '@/lib/shadow-status';
import type { RawTable } from '@/lib/import/types';

// ─────────────────────────────────────────────────────────────────────────────
// Paste
// ─────────────────────────────────────────────────────────────────────────────

export function PastePanel({
  onSubmit,
  onAiRead,
  aiQuote,
  busy,
}: {
  onSubmit: (text: string) => void;
  onAiRead: (text: string) => void;
  aiQuote: number;
  busy: string | null;
}) {
  const [text, setText] = React.useState('');
  const rowGuess = text.trim() ? text.trim().split(/\r?\n/).filter((l) => l.trim()).length : 0;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <ClipboardPaste className="h-4 w-4 text-primary" />
          Paste your data
        </h3>
        <p className="text-sm text-muted-foreground">
          Straight out of Excel, Google Sheets, WhatsApp or a note. Columns, or one product per
          line — either works.
        </p>
      </div>

      <Textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        spellCheck={false}
        placeholder={'Coca-Cola 50cl\t24\t1200\nIndomie Chicken 70g\t120\t450\n\nor\n\nCoke 50cl - 1200\nIndomie - 450'}
        className="font-mono text-xs"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {rowGuess > 0 ? `${rowGuess.toLocaleString()} line${rowGuess === 1 ? '' : 's'}` : 'Nothing pasted yet'}
          {' · '}
          Reading it is free.
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!text.trim() || !!busy}
            onClick={() => onAiRead(text)}
            className="gap-1.5"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Messy? Let AI read it
            <span className="ms-1 rounded bg-muted px-1.5 py-0.5 text-[10px]">~{aiQuote}</span>
          </Button>
          <Button size="sm" disabled={!text.trim() || !!busy} onClick={() => onSubmit(text)}>
            Continue
            <ArrowRight className="ms-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Natural language
// ─────────────────────────────────────────────────────────────────────────────

const TEXT_EXAMPLES = [
  'Add 20 cartons of Indomie Chicken at ₦12,000 each',
  '5 crates of Coke 50cl, cost ₦9,500, selling ₦450 a bottle',
  'Received 3 bags of rice at 62k, plus 2 cartons of Peak milk 400g',
];

export function TextPanel({
  onSubmit,
  quote,
  creditsLeft,
  busy,
}: {
  onSubmit: (text: string) => void;
  quote: number;
  creditsLeft: number | null;
  busy: string | null;
}) {
  const [text, setText] = React.useState('');

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <Sparkles className="h-4 w-4 text-primary" />
          Just describe it
        </h3>
        <p className="text-sm text-muted-foreground">
          Write it the way you would say it. Zeneva works out the products, quantities and prices.
        </p>
      </div>

      <Textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        placeholder="Add 20 cartons of Indomie Chicken at ₦12,000 each"
      />

      <div className="flex flex-wrap gap-1.5">
        {TEXT_EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => setText(example)}
            className="rounded-full border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {example}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          About {quote} credit{quote === 1 ? '' : 's'}
          {creditsLeft != null ? ` · ${creditsLeft.toLocaleString()} left` : ''}
        </p>
        <Button size="sm" disabled={!text.trim() || !!busy} onClick={() => onSubmit(text)}>
          {busy ? <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" /> : null}
          Read it
        </Button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Photo and invoice
// ─────────────────────────────────────────────────────────────────────────────

export function PhotoPanel({
  kind,
  onSubmit,
  onSwitchKind,
  quote,
  creditsLeft,
  busy,
  pendingFile,
}: {
  kind: 'photo' | 'invoice';
  onSubmit: (file: File, kind: 'photo' | 'invoice') => void;
  onSwitchKind?: (kind: 'photo' | 'invoice') => void;
  quote: number;
  creditsLeft: number | null;
  busy: string | null;
  pendingFile?: File | null;
}) {
  const [file, setFile] = React.useState<File | null>(pendingFile ?? null);
  const [preview, setPreview] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  // A file dropped on the picker arrives as a prop rather than through the input.
  React.useEffect(() => {
    if (pendingFile) setFile(pendingFile);
  }, [pendingFile]);

  React.useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    // Revoked on cleanup: an import session that goes through several photographs
    // otherwise holds every one of them in memory until the tab is closed.
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const isInvoice = kind === 'invoice';

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          {isInvoice ? <Receipt className="h-4 w-4 text-primary" /> : <Camera className="h-4 w-4 text-primary" />}
          {isInvoice ? 'Photograph your supplier invoice' : 'Photograph your stock'}
        </h3>
        <p className="text-sm text-muted-foreground">
          {isInvoice
            ? 'Zeneva reads the line items. The prices on an invoice are what you paid, so they go in as cost prices.'
            : 'Point at a shelf. Zeneva reads the products and counts what it can see.'}
        </p>
        {/* Which prompt to use is the one thing a photograph cannot tell us, and the
            two read the money in opposite directions — an invoice price is what the
            shop paid, a shelf tag is what they charge. So the switch stays visible
            rather than being buried behind the back button, which would also lose a
            file that was dropped rather than picked. */}
        {onSwitchKind && (
          <button
            type="button"
            onClick={() => onSwitchKind(isInvoice ? 'photo' : 'invoice')}
            className="text-xs font-medium text-primary underline underline-offset-2"
          >
            {isInvoice ? 'Actually, this is a photo of my stock' : 'This is a supplier invoice instead'}
          </button>
        )}
      </div>

      {preview ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-lg border bg-muted">
          <NextImage src={preview} alt="" fill className="object-contain" unoptimized />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 transition-colors hover:border-primary/50 hover:bg-muted/40"
        >
          <ImageIcon className="h-8 w-8 text-muted-foreground" />
          <span className="text-sm font-medium">Take a photo or choose one</span>
          <span className="text-xs text-muted-foreground">
            {isInvoice ? 'Lay it flat and fill the frame' : 'Get the labels facing the camera'}
          </span>
        </button>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          const picked = e.target.files?.[0] ?? null;
          e.target.value = '';
          if (picked) setFile(picked);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          About {quote} credit{quote === 1 ? '' : 's'}
          {creditsLeft != null ? ` · ${creditsLeft.toLocaleString()} left` : ''}
        </p>
        <div className="flex gap-2">
          {file && (
            <Button variant="outline" size="sm" onClick={() => setFile(null)} disabled={!!busy}>
              Change photo
            </Button>
          )}
          <Button size="sm" disabled={!file || !!busy} onClick={() => file && onSubmit(file, kind)}>
            {busy ? <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            Read {isInvoice ? 'invoice' : 'photo'}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Desktop capture
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Pull data out of the Windows program the shop used before Zeneva.
 *
 * The loop is driven by **window focus**: the owner copies in the other program and
 * alt-tabs back, and the return of focus is what makes Zeneva read the clipboard. So
 * there is nothing to press in here between pages, which is what makes forty pages
 * bearable.
 *
 * `session` is a ref rather than state on purpose. Two focus events can arrive in one
 * tick, and an immutable copy would let the second overwrite the first and silently
 * lose a page. The ref is mutated; a counter drives the re-render.
 */
export function DesktopPanel({
  onDone,
  busy,
  entityKind = 'products',
}: {
  onDone: (table: RawTable, notes: string[]) => void;
  busy: string | null;
  entityKind?: 'products' | 'sales' | 'customers';
}) {
  const { toast } = useToast();
  const shadow = useShadowStatus();

  const entityLabel =
    entityKind === 'sales'
      ? 'sales & invoices'
      : entityKind === 'customers'
        ? 'customers'
        : 'products';

  const session = React.useRef<CaptureSession>(newSession());
  const [, bump] = React.useState(0);
  const [status, setStatus] = React.useState<string | null>(null);
  const [armed, setArmed] = React.useState(false);
  const [manual, setManual] = React.useState('');

  // Windows 3-Layer Local Migration State
  const [windows, setWindows] = React.useState<DesktopWindow[] | null>(null);
  const [selectedHandle, setSelectedHandle] = React.useState<number | null>(null);
  const [tabFilter, setTabFilter] = React.useState<string>('');
  const [scanning, setScanning] = React.useState(false);
  const [activeMode, setActiveMode] = React.useState<'instant' | 'scroll' | 'shadow' | 'preview' | null>(null);
  const [testPreview, setTestPreview] = React.useState<{
    handle: number;
    method: string;
    rowCount: number;
    sampleRows: string[];
  } | null>(null);
  const [scrollProgress, setScrollProgress] = React.useState<AutoScrollProgress | null>(null);
  const stopScrollRef = React.useRef(false);
  const [autoError, setAutoError] = React.useState<string | null>(null);
  const [showClipboardGuide, setShowClipboardGuide] = React.useState(false);
  const canAuto = React.useMemo(() => canReadWindowsDirectly(), []);

  const totalStaged = shadow.stagedProducts + shadow.stagedCustomers + shadow.stagedSales;

  const scan = React.useCallback(async () => {
    setScanning(true);
    setAutoError(null);
    try {
      const list = await listDesktopWindows();
      setWindows(list);
      setSelectedHandle((prev) => (prev && list.some((w) => w.handle === prev) ? prev : null));
    } catch (err) {
      setAutoError(
        err instanceof Error ? err.message : 'Zeneva could not look at your open apps.',
      );
      setWindows([]);
    } finally {
      setScanning(false);
    }
  }, []);

  // Auto-populate the visual app picker right when opening on Windows Desktop
  React.useEffect(() => {
    if (canAuto && windows === null && !scanning) {
      void scan();
    }
  }, [canAuto, windows, scanning, scan]);

  const selectedWindow = React.useMemo(
    () => (windows ?? []).find((w) => w.handle === selectedHandle) ?? null,
    [windows, selectedHandle],
  );
  const selectedIsBrowser = React.useMemo(
    () => isBrowserProcess(selectedWindow?.processName),
    [selectedWindow?.processName],
  );
  const selectedProfile = React.useMemo(
    () =>
      selectedWindow
        ? detectLegacyAppProfile(selectedWindow.processName, selectedWindow.appName, selectedWindow.title)
        : null,
    [selectedWindow],
  );

  // Clear preview & auto-fill safe browser tab lock whenever selection changes
  React.useEffect(() => {
    setTestPreview((prev) => (prev && prev.handle === selectedHandle ? prev : null));
    if (selectedWindow && isBrowserProcess(selectedWindow.processName)) {
      setTabFilter(suggestBrowserTabFilter(selectedWindow));
    } else {
      setTabFilter('');
    }
  }, [selectedWindow, selectedHandle]);

  // 2-Second Live Test Read Preview (proves readability + catches UAC/DPI issues on second 1!)
  const runTestPreview = async (target: DesktopWindow) => {
    setActiveMode('preview');
    setAutoError(null);
    try {
      const snap = await readDesktopSnapshot(target.handle, false);
      const { table } = snapshotToRawTable(snap);
      const samples = (table.rows.length > 0 ? table.rows.map((r) => r.join(' · ')) : snap.rawLines)
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter((line) => line.length >= 3)
        .slice(0, 3);
      setTestPreview({
        handle: target.handle,
        method:
          snap.method === 'uia_grid'
            ? 'Windows UIA Grid'
            : snap.method === 'windows_ocr'
              ? 'Built-in Windows OCR ($0)'
              : 'Windows UIA Text',
        rowCount: Math.max(table.rows.length, snap.rawLines.length),
        sampleRows: samples,
      });
    } catch (err) {
      setTestPreview(null);
      setAutoError(
        err instanceof Error
          ? err.message
          : 'Could not preview that window right now. Make sure it is not minimized and try again.',
      );
    } finally {
      setActiveMode(null);
    }
  };

  // Layer 1: Instant UIA + Windows Built-In OCR Read ($0 local)
  const runInstantRead = async (target: DesktopWindow) => {
    setActiveMode('instant');
    setAutoError(null);
    try {
      const { table, notes } = await readDesktopWindow(target.handle);
      const label = target.appName || target.title;
      onDone(table, [`Read directly from ${label}.`, ...notes]);
    } catch (err) {
      setAutoError(
        err instanceof Error
          ? err.message
          : 'That app screen could not be read. Try Auto-Scroll, 48-Hour Shadow Watch, or copy-and-paste below.',
      );
    } finally {
      setActiveMode(null);
    }
  };

  // Layer 2: Supervised Auto-Scroll Capture ($0 local, read-only PageDown, Esc/mouse abort)
  const runAutoScroll = async (target: DesktopWindow) => {
    setActiveMode('scroll');
    setAutoError(null);
    stopScrollRef.current = false;
    setScrollProgress({
      page: 0,
      uniqueRows: 0,
      method: 'uia_grid',
      status: `Preparing to scroll ${target.appName || target.title}… Keep hands off mouse, or press Esc anytime to stop.`,
    });
    try {
      const res = await runSupervisedAutoScroll(target.handle, {
        maxPages: 80,
        shouldStop: () => stopScrollRef.current,
        onProgress: (p) => setScrollProgress(p),
      });
      if (!res.table || res.table.rows.length === 0) {
        setAutoError(res.stoppedReason || 'No rows were captured while scrolling that window.');
        return;
      }
      onDone(res.table, res.notes);
    } catch (err) {
      setAutoError(
        err instanceof Error ? err.message : 'Auto-scroll could not read that window.',
      );
    } finally {
      setActiveMode(null);
      setScrollProgress(null);
    }
  };

  // Layer 3: 48-Hour Passive Shadow Watch ($0 local, watches ONLY selected app / browser tab)
  const startShadowWatch = async (target: DesktopWindow) => {
    const controller = getShadowActions();
    if (!controller) {
      setAutoError('Shadow Watch is only available in the signed-in Zeneva Windows desktop app.');
      return;
    }
    const effectiveFilter = isBrowserProcess(target.processName) ? tabFilter.trim() || null : null;
    if (isBrowserProcess(target.processName) && !effectiveFilter) {
      setAutoError('Enter a short tab keyword (like "Loyverse" or "QuickBooks") so Zeneva ignores your other browser tabs.');
      return;
    }
    setActiveMode('shadow');
    setAutoError(null);
    try {
      await controller.start(target, 48, effectiveFilter);
      toast({
        title: `48-Hour Shadow Watch active on ${target.appName || target.title}`,
        description: effectiveFilter
          ? `Locked to tabs matching "${effectiveFilter}". Zeneva will quietly stage products, customers, and sales in the top bar.`
          : 'Keep working normally in your old software. Zeneva will quietly stage products, customers, and sales in the top bar for you to review.',
      });
    } catch (err) {
      setAutoError(
        err instanceof Error ? err.message : 'Could not start 48-Hour Shadow Watch for that app.',
      );
    } finally {
      setActiveMode(null);
    }
  };

  const platform: 'windows' | 'mac' | 'other' =
    typeof navigator === 'undefined'
      ? 'other'
      : /Win/i.test(navigator.userAgent)
        ? 'windows'
        : /Mac/i.test(navigator.userAgent)
          ? 'mac'
          : 'other';

  const take = React.useCallback((text: string) => {
    const result = ingest(session.current, text);
    bump((n) => n + 1);
    if (result.status === 'added') {
      setStatus(
        `Page ${result.page.index} captured — ${result.page.rowCount.toLocaleString()} rows. ${result.totalRows.toLocaleString()} in total. Go get the next page.`,
      );
    } else {
      setStatus(result.message);
    }
  }, []);

  // Focus is the trigger. `visibilitychange` is listened for as well because on
  // Windows an alt-tab back to a window that never lost DOM focus fires only that.
  React.useEffect(() => {
    if (!armed) return;

    let cancelled = false;
    const grab = async () => {
      const read = await readClipboard();
      if (cancelled) return;
      if (!read.ok) {
        setStatus(read.reason);
        return;
      }
      take(read.text);
    };

    const onFocus = () => void grab();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void grab();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [armed, take]);

  const pages = session.current.pages;
  const totalRows = pages.reduce((sum, page) => sum + page.rowCount, 0);
  const mismatched = !pagesAgree(session.current);

  const finish = () => {
    const combined = combine(session.current);
    if (!combined) return;
    const notes: string[] = [
      `Captured from another program in ${pages.length} page${pages.length === 1 ? '' : 's'}.`,
    ];
    if (mismatched) {
      notes.push(
        'The captured pages did not all have the same number of columns — check the rows carefully.',
      );
    }
    onDone(combined, notes);
  };

  return (
    <div className="space-y-3.5">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <Monitor className="h-4 w-4 text-primary" />
          Bring your store over from your old software
        </h3>
        <p className="text-sm text-muted-foreground">
          {canAuto
            ? 'Pick your old POS or accounting program below — read it instantly, auto-scroll long lists, or let Zeneva quietly learn over 48 hours at $0 cost.'
            : 'Zeneva watches the clipboard. Copy in the other program, come back here, and it reads the rows by itself — no export needed.'}
        </p>
      </div>

      {/* ── Active 48-Hour Shadow Watch / Staged Items Banner ── */}
      {canAuto && (shadow.status !== 'idle' || totalStaged > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/[0.06] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
              {shadow.targetIcon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shadow.targetIcon} alt={shadow.targetAppName} className="h-5 w-5 object-contain" />
              ) : (
                <Eye className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              )}
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-semibold truncate">
                {shadow.status === 'active' && (
                  <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                )}
                <span>
                  {shadow.status === 'active'
                    ? `Watching ${shadow.targetAppName}`
                    : shadow.status === 'paused'
                      ? `Shadow Watch paused (${shadow.targetAppName})`
                      : shadow.status === 'completed'
                        ? `48h Shadow Watch complete (${shadow.targetAppName})`
                        : 'Items staged from Shadow Watch'}
                </span>
              </p>
              <p className="text-[11px] text-muted-foreground">
                {shadow.stagedProducts} products · {shadow.stagedCustomers} customers · {shadow.stagedSales} sales ready to review
              </p>
            </div>
          </div>
          <Button size="sm" variant="default" className="h-7 text-xs shrink-0" onClick={() => openShadowInbox()}>
            Review Staged ({totalStaged})
          </Button>
        </div>
      )}

      {/* ── 3-Layer Zero-Cost Local Capture (Windows Desktop) ── */}
      {canAuto && (
        <div className="space-y-3 rounded-xl border border-primary/30 bg-card p-3.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold">1. Pick your old program</p>
              <p className="text-xs text-muted-foreground">
                Showing real desktop apps currently open on this PC.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void scan()}
              disabled={scanning || activeMode !== null}
              className="h-8 shrink-0 text-xs"
            >
              <RefreshCw className={cn('me-1.5 h-3.5 w-3.5', scanning && 'animate-spin')} />
              Refresh apps
            </Button>
          </div>

          {autoError && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              {autoError}
            </p>
          )}

          {scanning && windows === null && (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Looking for your open apps…
            </div>
          )}

          {windows !== null && windows.length === 0 && !autoError && !scanning && (
            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              No other apps found. Open your old POS or accounting software, then press <strong>Refresh apps</strong>.
            </div>
          )}

          {windows !== null && windows.length > 0 && (
            <div className="grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-2">
              {windows.map((target) => {
                const friendlyName = target.appName || target.title;
                const showSubtitle =
                  target.title && target.title.toLowerCase() !== friendlyName.toLowerCase();
                const selected = selectedHandle === target.handle;
                const isBeingWatched =
                  shadow.status === 'active' &&
                  shadow.targetProcess &&
                  target.processName &&
                  shadow.targetProcess.toLowerCase() === target.processName.toLowerCase();

                return (
                  <button
                    key={target.handle}
                    type="button"
                    onClick={() => setSelectedHandle(target.handle)}
                    disabled={activeMode !== null}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg border p-2.5 text-start transition-all disabled:opacity-60',
                      selected
                        ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/30'
                        : 'bg-background hover:border-primary/40 hover:bg-muted/40',
                    )}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-card">
                      {target.iconDataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={target.iconDataUrl}
                          alt={friendlyName}
                          className="h-6 w-6 object-contain"
                        />
                      ) : (
                        <Monitor className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {friendlyName}
                        </span>
                        {isBeingWatched && (
                          <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" title="Currently being watched" />
                        )}
                      </div>
                      {showSubtitle ? (
                        <p className="truncate text-[11px] text-muted-foreground">{target.title}</p>
                      ) : target.minimized ? (
                        <p className="text-[11px] text-muted-foreground">Minimised</p>
                      ) : null}
                    </div>
                    {selected ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                    ) : (
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* ── Live Supervised Auto-Scroll Progress ── */}
          {activeMode === 'scroll' && scrollProgress && (
            <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <span>
                    Auto-scrolling · Page {scrollProgress.page} · {scrollProgress.uniqueRows.toLocaleString()} unique rows
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    stopScrollRef.current = true;
                  }}
                >
                  <Square className="me-1 h-3 w-3" />
                  Stop
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">{scrollProgress.status}</p>
            </div>
          )}

          {/* ── Step 2: 3 Zero-Cost Local Capture Modes for Selected App ── */}
          {selectedWindow && activeMode !== 'scroll' && (
            <div className="space-y-2.5 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold">
                    2. Bring {entityLabel} from{' '}
                    <span className="text-primary">{selectedWindow.appName || selectedWindow.title}</span>
                  </p>
                  {selectedProfile && (
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">{selectedProfile.label}</span> ·{' '}
                      {selectedProfile.productScreenHint}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-[11px]"
                    disabled={activeMode !== null}
                    onClick={() => void runTestPreview(selectedWindow)}
                  >
                    {activeMode === 'preview' ? (
                      <Loader2 className="me-1 h-3 w-3 animate-spin" />
                    ) : (
                      <Eye className="me-1 h-3 w-3 text-primary" />
                    )}
                    Test read (2s)
                  </Button>
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                    100% Local · $0
                  </span>
                </div>
              </div>

              {testPreview && testPreview.handle === selectedWindow.handle && (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/[0.06] px-3 py-2 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      Readable via {testPreview.method} · {testPreview.rowCount.toLocaleString()} row
                      {testPreview.rowCount === 1 ? '' : 's'} detected
                    </span>
                    <span className="text-[10px] text-muted-foreground">Live sample</span>
                  </div>
                  {testPreview.sampleRows.length > 0 ? (
                    <ul className="space-y-0.5 font-mono text-[11px] text-foreground/90">
                      {testPreview.sampleRows.map((line, idx) => (
                        <li key={idx} className="truncate rounded bg-background/80 px-2 py-0.5">
                          {line}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Window is readable, but no product rows are visible yet — switch to your product list in the app.
                    </p>
                  )}
                </div>
              )}

              {selectedIsBrowser && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/25 bg-primary/[0.04] px-3 py-2">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <label className="text-[11px] font-medium text-foreground shrink-0">
                    Browser privacy lock (only watch tabs matching):
                  </label>
                  <Input
                    value={tabFilter}
                    onChange={(e) => setTabFilter(e.target.value)}
                    placeholder="e.g. Loyverse, QuickBooks, Bumpa"
                    className="h-7 max-w-[240px] flex-1 bg-background text-xs"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {/* Mode 1: Instant Read */}
                <button
                  type="button"
                  disabled={activeMode !== null}
                  onClick={() => void runInstantRead(selectedWindow)}
                  className="group flex flex-col justify-between gap-2 rounded-xl border bg-background p-3 text-start transition-all hover:border-primary hover:bg-primary/[0.03] disabled:opacity-60"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        {activeMode === 'instant' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Zap className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="text-[10px] font-medium text-muted-foreground">~2 sec</span>
                    </div>
                    <p className="text-xs font-semibold text-foreground">Instant Read</p>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      Grabs the visible {entityLabel} table right away using Windows UI + local OCR.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                    Read now <ArrowRight className="h-3 w-3" />
                  </span>
                </button>

                {/* Mode 2: Supervised Auto-Scroll */}
                <button
                  type="button"
                  disabled={activeMode !== null}
                  onClick={() => void runAutoScroll(selectedWindow)}
                  className="group flex flex-col justify-between gap-2 rounded-xl border bg-background p-3 text-start transition-all hover:border-primary hover:bg-primary/[0.03] disabled:opacity-60"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        <Layers className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[10px] font-medium text-muted-foreground">1–3 min</span>
                    </div>
                    <p className="text-xs font-semibold text-foreground">Auto-Scroll List</p>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      Read-only PageDown / scroll-wheel capture across every page. Move mouse or press Esc anytime to abort.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                    Scroll &amp; capture <ArrowRight className="h-3 w-3" />
                  </span>
                </button>

                {/* Mode 3: 48-Hour Passive Shadow Watch */}
                <button
                  type="button"
                  disabled={activeMode !== null}
                  onClick={() => void startShadowWatch(selectedWindow)}
                  className="group flex flex-col justify-between gap-2 rounded-xl border bg-background p-3 text-start transition-all hover:border-emerald-500 hover:bg-emerald-500/[0.03] disabled:opacity-60"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                        {activeMode === 'shadow' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Clock className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="text-[10px] font-medium text-muted-foreground">48 hrs</span>
                    </div>
                    <p className="text-xs font-semibold text-foreground">48h Shadow Watch</p>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      Quietly collects Products, Categories, Customers &amp; Sales over 2 days with 1-click Groq AI cleanup in the inbox.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Start 48h watch <ArrowRight className="h-3 w-3" />
                  </span>
                </button>
              </div>
            </div>
          )}

          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            Read-only &amp; private: Zeneva never clicks buttons, never saves screenshots to disk, and ignores password or banking windows.
          </p>
        </div>
      )}

      {/* ── Copy & Paste Fallback (Always primary on non-Windows, collapsible on Windows) ── */}
      {(!canAuto || showClipboardGuide || armed) ? (
        <div className="space-y-3">
          <ol className="space-y-1.5 rounded-lg border bg-muted/30 p-3 text-sm">
            {captureInstructions(platform).map((step, i) => (
              <li key={i} className="flex gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">
                  {i + 1}
                </span>
                <span className="text-muted-foreground">{step}</span>
              </li>
            ))}
          </ol>

          {!armed ? (
            <Button variant={canAuto ? 'outline' : 'default'} className="w-full" onClick={() => setArmed(true)}>
              Start watching the clipboard
            </Button>
          ) : (
            <div className="rounded-lg border border-primary/40 bg-primary/5 p-3">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                </span>
                Watching clipboard — {pages.length} page{pages.length === 1 ? '' : 's'},{' '}
                {totalRows.toLocaleString()} row{totalRows === 1 ? '' : 's'}
              </p>
              {status && <p className="mt-1 text-xs text-muted-foreground">{status}</p>}
            </div>
          )}
        </div>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="w-full text-xs text-muted-foreground"
          onClick={() => setShowClipboardGuide(true)}
        >
          <ClipboardPaste className="me-1.5 h-3.5 w-3.5" />
          Prefer manual copy &amp; paste (Ctrl+A, Ctrl+C)?
        </Button>
      )}

      {/* Always available: clipboard reading needs focus and a permission the owner
          can refuse, and both failures have this as their remedy. */}
      <details className="rounded-lg border p-2.5" open={!armed ? false : undefined}>
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
          Clipboard blocked? Paste a page here instead
        </summary>
        <div className="mt-2 space-y-2">
          <Textarea
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            rows={4}
            spellCheck={false}
            className="font-mono text-xs"
            placeholder="Ctrl+V here"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!manual.trim()}
            onClick={() => {
              take(manual);
              setManual('');
            }}
          >
            Add this page
          </Button>
        </div>
      </details>

      {pages.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            {totalRows.toLocaleString()} rows captured across {pages.length} page
            {pages.length === 1 ? '' : 's'}
          </p>
          <Button size="sm" onClick={finish} disabled={!!busy}>
            Continue with {totalRows.toLocaleString()} rows
            <ArrowRight className="ms-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Sheet picker
// ─────────────────────────────────────────────────────────────────────────────

/** Which worksheet to import. Asked rather than assumed — see `readSpreadsheet`. */
export function SheetPicker({
  sheets,
  onChoose,
}: {
  sheets: RawTable[];
  onChoose: (index: number) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">Which sheet holds your products?</h3>
        <p className="text-sm text-muted-foreground">
          That workbook has {sheets.length} sheets with data in them.
        </p>
      </div>
      <div className="space-y-2">
        {sheets.map((sheet, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onChoose(index)}
            className={cn(
              'flex w-full items-center justify-between rounded-lg border p-3 text-start transition-colors',
              'hover:border-primary/60 hover:bg-muted/50',
            )}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{sheet.label}</p>
              <p className="text-xs text-muted-foreground">
                {sheet.rows.length.toLocaleString()} row{sheet.rows.length === 1 ? '' : 's'}
                {sheet.hasHeaderRow && sheet.headers.length > 0
                  ? ` · ${sheet.headers.filter(Boolean).slice(0, 4).join(', ')}`
                  : ' · no header row'}
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </div>
  );
}
