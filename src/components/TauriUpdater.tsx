'use client';

import { useEffect, useRef } from 'react';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { onRestartRequested, publishUpdate, resetUpdate } from '@/lib/update-status';
import { prepareForRestart } from '@/lib/sqlite-sync';

/**
 * Headless updater: downloads sideloaded desktop updates in the background and
 * publishes progress to the shared update store. DesktopTitleBar renders it as a
 * compact chip so no floating banner covers the window chrome.
 */
export function TauriUpdater() {
  const updateRef = useRef<any>(null);
  const readyRef = useRef(false);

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

    onRestartRequested(handleRestart);

    const checkForUpdates = async () => {
      // If running inside Microsoft Store package container (WindowsApps),
      // skip external EXE auto-updater to prevent installing a duplicate standalone app.
      // Microsoft Store manages updates for Store installations through the Store app.
      try {
        const { resourceDir } = await import('@tauri-apps/api/path');
        const res = await resourceDir();
        if (res && /windowsapps/i.test(res)) {
          console.log('Running inside Microsoft Store package (WindowsApps). Delegating update management to Store.');
          return;
        }
      } catch {}

      // Already downloaded and waiting on the user; don't pull the same package again.
      if (readyRef.current) return;

      try {
        const update = await check();
        if (!update) {
          resetUpdate();
          return;
        }

        updateRef.current = update;
        publishUpdate({ phase: 'downloading', version: update.version, progress: 0 });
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
              publishUpdate({ phase: 'ready', progress: 100 });
              break;
          }
        });

        // Ensure state flags are set when download completes
        readyRef.current = true;
        publishUpdate({ phase: 'ready', progress: 100 });
      } catch (error) {
        console.error('Failed to check or download updates:', error);
        resetUpdate();
      }
    };

    checkForUpdates();
    const interval = setInterval(checkForUpdates, 3600000); // Check every hour
    return () => {
      clearInterval(interval);
      onRestartRequested(null);
    };
  }, []);

  return null;
}
