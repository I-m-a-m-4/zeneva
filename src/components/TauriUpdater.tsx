'use client';

import { useEffect, useRef } from 'react';
import { check } from '@tauri-apps/plugin-updater';
import { exit, relaunch } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import {
  onCheckRequested,
  onRestartRequested,
  publishUpdate,
  resetUpdate,
  type UpdateCheckOptions,
  type UpdateCheckResult,
} from '@/lib/update-status';
import { prepareForRestart } from '@/lib/sqlite-sync';

type StandaloneInstall = {
  path: string;
  version: string;
};

/**
 * Headless updater: checks for and downloads signed GitHub Release updates in
 * the background (and on manual trigger from Settings), publishing live progress
 * to the shared update store consumed by BOTH DesktopTitleBar and Settings.
 *
 * Also runs on Microsoft Store (`WindowsApps`) installs: once the user clicks
 * Restart, the signed currentUser NSIS installer installs the auto-updating
 * standalone build, hands off directly to it via `launch_standalone_app`, and
 * `WindowsInstallCoordinator` backs up Store offline data and uproots the old
 * Store copy (`Remove-AppxPackage`) so only one Zeneva app remains.
 */
export function TauriUpdater() {
  const updateRef = useRef<any>(null);
  const readyRef = useRef(false);
  const inFlightRef = useRef<Promise<UpdateCheckResult> | null>(null);
  const storeInstallRef = useRef<boolean | null>(null);

  const detectStoreInstall = async (): Promise<boolean> => {
    if (storeInstallRef.current !== null) return storeInstallRef.current;
    try {
      const { resourceDir } = await import('@tauri-apps/api/path');
      const res = await resourceDir();
      const insideStore = !!res && /windowsapps/i.test(res);
      storeInstallRef.current = insideStore;
      publishUpdate({ isStoreInstall: insideStore });
      return insideStore;
    } catch {
      storeInstallRef.current = false;
      return false;
    }
  };

  const handleRestart = async () => {
    publishUpdate({ restarting: true });
    try {
      // 1. Checkpoint SQLite, create pre-update snapshot backup, and close open DB handles
      try {
        await prepareForRestart();
      } catch (prepErr) {
        console.warn('Pre-restart SQLite snapshot error (proceeding with relaunch):', prepErr);
      }

      // 2. Install downloaded payload when user explicitly triggers restart
      if (updateRef.current && typeof updateRef.current.install === 'function') {
        await updateRef.current.install();
      }

      // 3. When upgrading out of a Microsoft Store (`WindowsApps`) container,
      //    `update.install()` runs the silent currentUser NSIS installer to
      //    place the auto-updating standalone app in `%LOCALAPPDATA%\zeneva`.
      //    Wait briefly for NSIS to finish writing the new binary & uninstall
      //    registry entry, then launch the standalone app directly (instead of
      //    relaunching the old Store exe) so `WindowsInstallCoordinator`
      //    immediately backs up Store data and uproots the Store copy cleanly.
      const isStoreInstall = await detectStoreInstall();
      if (isStoreInstall) {
        const targetVersion = String(updateRef.current?.version || '').trim();
        let fallbackPath: string | null = null;
        for (let attempt = 0; attempt < 25; attempt++) {
          try {
            const standalone = await invoke<StandaloneInstall | null>('standalone_install_status');
            if (standalone?.path) {
              fallbackPath = standalone.path;
              if (!targetVersion || standalone.version === targetVersion) {
                await invoke('launch_standalone_app', { path: standalone.path });
                await exit(0);
                return;
              }
            }
          } catch (handoffErr) {
            console.warn('Standalone handoff attempt failed:', handoffErr);
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        if (fallbackPath) {
          try {
            await invoke('launch_standalone_app', { path: fallbackPath });
            await exit(0);
            return;
          } catch {}
        }
      }

      await relaunch();
    } catch (err) {
      console.error('Failed to install and relaunch:', err);
      try {
        await relaunch();
      } catch {
        window.location.reload();
      }
    } finally {
      publishUpdate({ restarting: false });
    }
  };

  useEffect(() => {
    // Only run in Tauri desktop environment
    if (typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__) return;

    const runUpdateCheck = async (options?: UpdateCheckOptions): Promise<UpdateCheckResult> => {
      const manual = options?.manual === true;
      const isStoreInstall = await detectStoreInstall();

      // Already downloaded and waiting on the user; don't pull the same package again.
      if (readyRef.current && updateRef.current) {
        const version = String(updateRef.current.version || '');
        publishUpdate({ phase: 'ready', version, progress: 100, error: null });
        return { status: 'ready', version };
      }

      // If a check or background download is already running, join it instead of duplicating.
      if (inFlightRef.current) {
        return inFlightRef.current;
      }

      // Keep `isStoreInstall` published for Settings/handoff, while allowing BOTH
      // standalone and Microsoft Store builds to check & download signed GitHub
      // releases automatically in the background (so Store users never stay stuck
      // behind Store cache delays and seamlessly migrate to the single auto-updating app).
      void isStoreInstall;

      const task = (async (): Promise<UpdateCheckResult> => {
        if (manual) {
          publishUpdate({ phase: 'checking', error: null });
        }

        try {
          const update = await check();
          if (!update) {
            if (manual) {
              publishUpdate({
                phase: 'up-to-date',
                version: '',
                progress: 0,
                error: null,
                lastCheckedAt: Date.now(),
              });
            } else {
              resetUpdate();
            }
            return { status: 'up-to-date' };
          }

          updateRef.current = update;
          publishUpdate({
            phase: 'downloading',
            version: update.version,
            progress: 0,
            error: null,
          });
          console.log(`Update available: ${update.version}`);

          let downloaded = 0;
          let totalSize: number | null = null;

          // SILENT BACKGROUND DOWNLOAD ONLY
          // Does NOT execute or launch any installer while the user is actively working.
          await update.download((event) => {
            switch (event.event) {
              case 'Started':
                totalSize = event.data.contentLength ?? null;
                console.log(`Started downloading update package (${totalSize} bytes)`);
                break;
              case 'Progress':
                downloaded += event.data.chunkLength;
                if (totalSize && totalSize > 0) {
                  publishUpdate({
                    progress: Math.min(99, Math.round((downloaded / totalSize) * 100)),
                  });
                }
                break;
              case 'Finished':
                readyRef.current = true;
                publishUpdate({ phase: 'ready', progress: 100, lastCheckedAt: Date.now() });
                break;
            }
          });

          // Ensure state flags are set when download completes
          readyRef.current = true;
          publishUpdate({
            phase: 'ready',
            version: update.version,
            progress: 100,
            error: null,
            lastCheckedAt: Date.now(),
          });
          return { status: 'ready', version: update.version };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error('Failed to check or download updates:', error);
          if (manual) {
            publishUpdate({
              phase: 'error',
              progress: 0,
              error: message,
              lastCheckedAt: Date.now(),
            });
          } else {
            resetUpdate();
          }
          return { status: 'error', error: message };
        } finally {
          inFlightRef.current = null;
        }
      })();

      inFlightRef.current = task;
      return task;
    };

    onRestartRequested(handleRestart);
    onCheckRequested(runUpdateCheck);

    void detectStoreInstall().then(() => runUpdateCheck({ manual: false }));
    const interval = setInterval(() => {
      void runUpdateCheck({ manual: false });
    }, 3600000); // Check every hour

    return () => {
      clearInterval(interval);
      onRestartRequested(null);
      onCheckRequested(null);
    };
  }, []);

  return null;
}
