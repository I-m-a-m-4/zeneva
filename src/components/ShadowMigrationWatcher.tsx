'use client';

import * as React from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { usePOS } from '@/context/pos-context';
import { useFirestore } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import {
  canReadWindowsDirectly,
  drainShadowBuffer,
  startShadowDaemon,
  stopShadowDaemon,
  type DesktopSnapshot,
  type DesktopWindow,
} from '@/lib/import/desktop-capture';
import {
  extractCandidatesFromSnapshot,
  findFuzzyCandidateMatch,
  mergeShadowCandidate,
  type ShadowCandidate,
} from '@/lib/import/shadow-extractor';
import {
  deleteShadowSession,
  getShadowCandidates,
  getShadowSession,
  hasShadowObservationHash,
  recordShadowObservation,
  saveShadowSession,
  upsertShadowCandidates,
  type StoredShadowCandidate,
  type StoredShadowSession,
} from '@/lib/sqlite-sync';
import {
  publishShadowStatus,
  registerShadowActions,
  resetShadowStatus,
  useShadowStatus,
} from '@/lib/shadow-status';
import { ShadowInboxDialog } from '@/components/inventory/smart-import/shadow-inbox-dialog';

const DEFAULT_WATCH_HOURS = 48;
const SENSITIVE_LINE_RE = /\b(password|passcode|pin\s*code|cvv|seed\s*phrase|secret\s*key)\b/i;

function countStaged(list: StoredShadowCandidate[]) {
  let stagedProducts = 0;
  let stagedCustomers = 0;
  let stagedSales = 0;
  for (const c of list) {
    if (c.status !== 'staged') continue;
    if (c.kind === 'product') stagedProducts++;
    else if (c.kind === 'customer') stagedCustomers++;
    else if (c.kind === 'sale') stagedSales++;
  }
  return { stagedProducts, stagedCustomers, stagedSales };
}

export function ShadowMigrationWatcher() {
  const { business } = usePOS();
  const firestore = useFirestore();
  const { toast } = useToast();
  const shadow = useShadowStatus();

  const businessId = business?.id || '';
  const sessionRef = React.useRef<StoredShadowSession | null>(null);
  const ingestingRef = React.useRef(false);
  const pendingQueueRef = React.useRef<DesktopSnapshot[]>([]);
  const notifiedTrayRef = React.useRef(false);
  const canWatch = React.useMemo(() => canReadWindowsDirectly(), []);

  // Flush any newly discovered Shadow categories that were queued while offline
  React.useEffect(() => {
    if (!businessId || !firestore || typeof window === 'undefined') return;
    const key = `zeneva_shadow_pending_cats_${businessId}`;
    const flush = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const pending: string[] = JSON.parse(raw);
        if (!Array.isArray(pending) || pending.length === 0) {
          localStorage.removeItem(key);
          return;
        }
        const existing: string[] = Array.isArray(business?.settings?.productCategories)
          ? business.settings.productCategories
          : [];
        const merged = [...new Set([...existing, ...pending])].sort((a, b) => a.localeCompare(b));
        updateDoc(doc(firestore, 'businessInstances', businessId), {
          'settings.productCategories': merged,
        })
          .then(() => {
            try {
              localStorage.removeItem(key);
            } catch {}
          })
          .catch(() => {});
      } catch {}
    };
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [businessId, firestore, business?.settings?.productCategories]);

  const refreshCounts = React.useCallback(async (forBusinessId?: string) => {
    const bid = forBusinessId ?? businessId;
    if (!bid) {
      publishShadowStatus({ stagedProducts: 0, stagedCustomers: 0, stagedSales: 0 });
      return;
    }
    const list = await getShadowCandidates(bid);
    publishShadowStatus(countStaged(list));
  }, [businessId]);

  /**
   * Process one or more snapshots captured by the native Rust background daemon.
   * Serialized via `ingestingRef` so rapid wake-up bursts from tray/minimize never race.
   */
  const ingestSnapshots = React.useCallback(
    async (snapshots: DesktopSnapshot[]) => {
      if (!businessId || snapshots.length === 0) return;
      pendingQueueRef.current.push(...snapshots);
      if (ingestingRef.current) return;

      ingestingRef.current = true;
      try {
        while (pendingQueueRef.current.length > 0) {
          const cur = sessionRef.current;
          if (!cur || cur.businessId !== businessId || cur.status !== 'active') {
            pendingQueueRef.current = [];
            break;
          }

          const batch = pendingQueueRef.current.splice(0, pendingQueueRef.current.length);
          const existingList = await getShadowCandidates(businessId);
          const byId = new Map(existingList.map((c) => [c.id, c]));
          const dirtyCandidates = new Map<string, StoredShadowCandidate>();
          let newPages = 0;
          let latestTs = cur.lastCaptureAt ?? 0;

          for (const snap of batch) {
            if (!snap || !snap.contentHash) continue;
            const alreadySeen = await hasShadowObservationHash(businessId, snap.contentHash);
            if (alreadySeen) continue;

            const now = Date.now();
            const rawText = (snap.rawLines || [])
              .filter((l) => l && !SENSITIVE_LINE_RE.test(l))
              .join('\n')
              .slice(0, 3500);

            await recordShadowObservation({
              id: `obs_${now}_${Math.random().toString(36).slice(2, 8)}`,
              businessId,
              contentHash: snap.contentHash,
              sourceApp: snap.appName || cur.targetAppName,
              windowTitle: snap.windowTitle || cur.targetAppName,
              method: snap.method,
              rawText,
              capturedAt: now,
            });

            const extracted = extractCandidatesFromSnapshot(businessId, snap, now);
            for (const incoming of extracted) {
              const prior = findFuzzyCandidateMatch(byId as Map<string, ShadowCandidate>, incoming);
              const merged: ShadowCandidate = prior
                ? mergeShadowCandidate(prior, incoming)
                : incoming;
              const stored = merged as StoredShadowCandidate;
              byId.set(stored.id, stored);
              dirtyCandidates.set(stored.id, stored);
            }

            if (rawText.trim().length > 0 || extracted.length > 0) {
              newPages++;
              latestTs = Math.max(latestTs, now);
            }
          }

          if (dirtyCandidates.size > 0) {
            await upsertShadowCandidates(businessId, [...dirtyCandidates.values()]);
          }

          if (newPages > 0) {
            const updatedSession: StoredShadowSession = {
              ...cur,
              pagesCaptured: cur.pagesCaptured + newPages,
              lastCaptureAt: latestTs || Date.now(),
            };
            sessionRef.current = updatedSession;
            await saveShadowSession(updatedSession);
            publishShadowStatus({
              pagesCaptured: updatedSession.pagesCaptured,
              lastCaptureAt: updatedSession.lastCaptureAt,
              ...countStaged([...byId.values()]),
            });
          }
        }
      } catch (err) {
        console.debug('Shadow snapshot ingest skipped:', err);
      } finally {
        ingestingRef.current = false;
      }
    },
    [businessId],
  );

  // Hydrate tenant-scoped shadow session & stop any previous tenant's native daemon (Law 2)
  React.useEffect(() => {
    let cancelled = false;
    sessionRef.current = null;
    pendingQueueRef.current = [];
    resetShadowStatus();

    if (!canWatch) return;
    void stopShadowDaemon().catch(() => {});

    if (!businessId) return;

    (async () => {
      const [stored, candidates] = await Promise.all([
        getShadowSession(businessId),
        getShadowCandidates(businessId),
      ]);
      if (cancelled) return;

      const counts = countStaged(candidates);

      if (!stored) {
        publishShadowStatus({
          status: 'idle',
          businessId,
          ...counts,
        });
        return;
      }

      let activeSession = stored;
      if (stored.status === 'active' && stored.expiresAt > 0 && Date.now() >= stored.expiresAt) {
        activeSession = { ...stored, status: 'completed' };
        await saveShadowSession(activeSession);
        if (cancelled) return;
      }

      sessionRef.current = activeSession;
      publishShadowStatus({
        status: activeSession.status,
        businessId,
        targetProcess: activeSession.targetProcess,
        targetAppName: activeSession.targetAppName,
        targetIcon: activeSession.targetIcon,
        targetTitleFilter: activeSession.targetTitleFilter ?? null,
        startedAt: activeSession.startedAt,
        expiresAt: activeSession.expiresAt,
        pagesCaptured: activeSession.pagesCaptured,
        lastCaptureAt: activeSession.lastCaptureAt,
        ...counts,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [canWatch, businessId]);

  // Register imperative actions used by DesktopPanel, TitleBar, and ShadowInboxDialog
  React.useEffect(() => {
    if (!canWatch || !businessId) {
      registerShadowActions(null);
      return;
    }

    registerShadowActions({
      start: async (
        target: DesktopWindow,
        durationHours = DEFAULT_WATCH_HOURS,
        titleFilter?: string | null,
      ) => {
        const now = Date.now();
        const processName = (target.processName || '').trim();
        if (!processName) {
          throw new Error('Could not identify that app process. Refresh the list and try again.');
        }
        const appName = (target.appName || target.title || processName).trim();
        const cleanFilter = titleFilter && titleFilter.trim() ? titleFilter.trim() : null;
        const sameTarget =
          sessionRef.current?.targetProcess === processName &&
          (sessionRef.current?.targetTitleFilter ?? null) === cleanFilter;
        const nextSession: StoredShadowSession = {
          businessId,
          targetProcess: processName,
          targetAppName: appName,
          targetIcon: target.iconDataUrl ?? null,
          targetTitleFilter: cleanFilter,
          status: 'active',
          startedAt: now,
          expiresAt: now + durationHours * 3_600_000,
          pagesCaptured: sameTarget ? sessionRef.current!.pagesCaptured : 0,
          lastCaptureAt: sameTarget ? sessionRef.current!.lastCaptureAt : null,
        };
        sessionRef.current = nextSession;
        await saveShadowSession(nextSession);
        const candidates = await getShadowCandidates(businessId);
        publishShadowStatus({
          status: 'active',
          businessId,
          targetProcess: nextSession.targetProcess,
          targetAppName: nextSession.targetAppName,
          targetIcon: nextSession.targetIcon,
          targetTitleFilter: nextSession.targetTitleFilter ?? null,
          startedAt: nextSession.startedAt,
          expiresAt: nextSession.expiresAt,
          pagesCaptured: nextSession.pagesCaptured,
          lastCaptureAt: nextSession.lastCaptureAt,
          ...countStaged(candidates),
        });
      },

      pause: async () => {
        const cur = sessionRef.current;
        if (!cur) return;
        await stopShadowDaemon().catch(() => {});
        const next: StoredShadowSession = { ...cur, status: 'paused' };
        sessionRef.current = next;
        await saveShadowSession(next);
        publishShadowStatus({ status: 'paused' });
      },

      resume: async () => {
        const cur = sessionRef.current;
        if (!cur) return;
        const now = Date.now();
        const expiresAt = cur.expiresAt > now ? cur.expiresAt : now + 24 * 3_600_000;
        const next: StoredShadowSession = { ...cur, status: 'active', expiresAt };
        sessionRef.current = next;
        await saveShadowSession(next);
        publishShadowStatus({ status: 'active', expiresAt });
      },

      stop: async () => {
        await stopShadowDaemon().catch(() => {});
        sessionRef.current = null;
        pendingQueueRef.current = [];
        await deleteShadowSession(businessId);
        const candidates = await getShadowCandidates(businessId);
        publishShadowStatus({
          status: 'idle',
          targetProcess: '',
          targetAppName: '',
          targetIcon: null,
          targetTitleFilter: null,
          startedAt: 0,
          expiresAt: 0,
          pagesCaptured: 0,
          lastCaptureAt: null,
          ...countStaged(candidates),
        });
      },

      refreshCounts: async () => {
        await refreshCounts(businessId);
      },
    });

    return () => {
      registerShadowActions(null);
    };
  }, [canWatch, businessId, refreshCounts]);

  // Native Rust OS-thread Daemon lifecycle + event subscription + tray wake-up buffer drain
  React.useEffect(() => {
    if (!canWatch || !businessId || shadow.status !== 'active') return;
    const cur = sessionRef.current;
    if (!cur || cur.businessId !== businessId || !cur.targetProcess) return;

    let cancelled = false;
    let unlistenSnap: (() => void) | null = null;
    let unlistenExp: (() => void) | null = null;
    let unlistenDiag: (() => void) | null = null;
    let unlistenTray: (() => void) | null = null;

    const drain = async () => {
      if (cancelled) return;
      try {
        const buffered = await drainShadowBuffer(businessId);
        if (!cancelled && buffered.length > 0) {
          await ingestSnapshots(buffered);
        }
      } catch {
        // Ignore transient IPC errors
      }
    };

    const handleExpired = async () => {
      const latest = sessionRef.current;
      if (!latest || latest.status !== 'active') return;
      await drain();
      const done: StoredShadowSession = { ...latest, status: 'completed' };
      sessionRef.current = done;
      await saveShadowSession(done);
      if (!cancelled) {
        publishShadowStatus({ status: 'completed', diagnostic: null });
        toast({
          title: '48-Hour Shadow Watch complete',
          description: `Open the Shadow Inbox in the top bar to review and import everything captured from ${done.targetAppName}.`,
        });
      }
    };

    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        if (cancelled) return;

        unlistenSnap = await listen<DesktopSnapshot>('zeneva://shadow-snapshot', () => {
          // Always drain the canonical tenant-scoped Rust buffer so events & wake-up drains never double-process
          void drain();
        });
        unlistenExp = await listen('zeneva://shadow-expired', () => {
          void handleExpired();
        });
        unlistenDiag = await listen<string>('zeneva://shadow-diagnostic', (event) => {
          if (cancelled) return;
          const msg = typeof event.payload === 'string' && event.payload.trim() ? event.payload.trim() : null;
          publishShadowStatus({ diagnostic: msg });
          if (msg) {
            toast({
              variant: 'destructive',
              title: 'Shadow Watch needs attention',
              description: msg,
            });
          }
        });
        unlistenTray = await listen('zeneva://shadow-hidden-to-tray', async () => {
          if (cancelled || notifiedTrayRef.current) return;
          notifiedTrayRef.current = true;
          try {
            const notif = await import('@tauri-apps/plugin-notification');
            let granted = await notif.isPermissionGranted();
            if (!granted) {
              granted = (await notif.requestPermission()) === 'granted';
            }
            if (granted) {
              notif.sendNotification({
                title: 'Zeneva Shadow Watch running in tray',
                body: `Still watching ${cur.targetAppName} quietly in the background. Click the Zeneva tray icon anytime to reopen.`,
              });
            }
          } catch {
            // Notification plugin permission optional — never block tray hide
          }
        });

        await startShadowDaemon(businessId, cur.targetProcess, cur.targetTitleFilter, cur.expiresAt);
        await drain();
      } catch (err) {
        console.warn('Could not start native Shadow Watch daemon:', err);
      }
    })();

    // Drain any screens buffered while minimized or hidden to tray the instant the window wakes up
    const onWake = () => void drain();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void drain();
    };
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onVisible);
    const periodicSweep = window.setInterval(() => void drain(), 15_000);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(periodicSweep);
      if (unlistenSnap) unlistenSnap();
      if (unlistenExp) unlistenExp();
      if (unlistenDiag) unlistenDiag();
      if (unlistenTray) unlistenTray();
      void stopShadowDaemon().catch(() => {});
    };
  }, [
    canWatch,
    businessId,
    shadow.status,
    shadow.targetProcess,
    shadow.targetTitleFilter,
    shadow.expiresAt,
    ingestSnapshots,
    toast,
  ]);

  if (!canWatch) return null;

  return <ShadowInboxDialog />;
}
