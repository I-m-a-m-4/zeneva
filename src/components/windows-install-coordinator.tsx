'use client';

import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { exit } from '@tauri-apps/plugin-process';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { safeSetLocalStorage } from '@/lib/storage-hygiene';
import { ArrowUpRight, Loader2, ShoppingBag, X } from 'lucide-react';

type StoreAppInfo = {
  packageFullName: string;
  version: string;
};

type StandaloneInstall = {
  path: string;
  version: string;
};

type Notice =
  | { kind: 'remove-store'; storeApp: StoreAppInfo }
  | { kind: 'open-standalone'; install: StandaloneInstall };

type Phase = 'hidden' | 'countdown' | 'busy' | 'failed';

const KEEP_KEY = 'zeneva:store-copy-kept';
const REMOVE_SECONDS = 15;
const HANDOFF_SECONDS = 10;

const meetsVersion = (candidate: string, current: string) => {
  const parse = (value: string) => value.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const offered = parse(candidate);
  const running = parse(current);
  const length = Math.max(offered.length, running.length);
  for (let i = 0; i < length; i += 1) {
    const a = offered[i] ?? 0;
    const b = running[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
};

/**
 * Keeps exactly one usable Zeneva on a Windows machine, in both directions:
 *
 * - Standalone build: the Microsoft Store package is a separate install
 *   identity that only the Store updates, so it is removed (after backing up
 *   its offline data) instead of lingering as a stale second icon.
 * - Store build: if the auto-updating standalone install is present at the same
 *   or a newer version, the Store copy hands the user over to it and exits.
 *   A Store copy can only do this once it ships with this code; older MSIX
 *   builds cannot be changed after the fact.
 */
export function WindowsInstallCoordinator() {
  const { toast } = useToast();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [phase, setPhase] = useState<Phase>('hidden');
  const [seconds, setSeconds] = useState(REMOVE_SECONDS);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__) return;

    let cancelled = false;

    const detect = async () => {
      try {
        const { resourceDir } = await import('@tauri-apps/api/path');
        const res = await resourceDir();
        const insideStorePackage = !!res && /windowsapps/i.test(res);

        if (insideStorePackage) {
          const [install, runningVersion] = await Promise.all([
            invoke<StandaloneInstall | null>('standalone_install_status'),
            getVersion(),
          ]);
          if (cancelled || !install || !meetsVersion(install.version, runningVersion)) return;

          setNotice({ kind: 'open-standalone', install });
          setSeconds(HANDOFF_SECONDS);
          setPhase('countdown');
          return;
        }

        const storeApp = await invoke<StoreAppInfo | null>('store_app_status');
        if (cancelled || !storeApp) return;
        if (localStorage.getItem(KEEP_KEY) === storeApp.packageFullName) return;

        setNotice({ kind: 'remove-store', storeApp });
        setSeconds(REMOVE_SECONDS);
        setPhase('countdown');
      } catch (error) {
        console.warn('Install coordination check failed:', error);
      }
    };

    detect();
    return () => {
      cancelled = true;
    };
  }, []);

  const runAction = useCallback(async () => {
    if (!notice || phase === 'busy') return;
    setPhase('busy');
    setErrorMessage('');
    try {
      if (notice.kind === 'remove-store') {
        await invoke('remove_store_app', { packageFullName: notice.storeApp.packageFullName });
        toast({
          title: 'Old Microsoft Store copy removed',
          description: 'Zeneva now updates itself. Any offline data from the Store copy was backed up.',
          variant: 'success',
        });
        setNotice(null);
        setPhase('hidden');
      } else {
        await invoke('launch_standalone_app', { path: notice.install.path });
        await exit(0);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setPhase('failed');
    }
  }, [notice, phase, toast]);

  useEffect(() => {
    if (phase !== 'countdown') return;
    if (seconds <= 0) {
      void runAction();
      return;
    }
    const timer = setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [phase, seconds, runAction]);

  const handleOptOut = () => {
    if (notice?.kind === 'remove-store') {
      safeSetLocalStorage(KEEP_KEY, notice.storeApp.packageFullName);
    }
    setNotice(null);
    setPhase('hidden');
  };

  if (!notice || phase === 'hidden') return null;

  const isBusy = phase === 'busy';
  const hasFailed = phase === 'failed';
  const isHandoff = notice.kind === 'open-standalone';

  const title = isHandoff ? 'Newer Zeneva installed' : 'Two Zeneva apps installed';
  const body = isHandoff
    ? hasFailed
      ? `Could not open Zeneva v${notice.install.version}. Try again, or launch it from the Start menu.`
      : `Zeneva v${notice.install.version} is installed outside the Store and updates itself automatically. Opening it in ${Math.max(seconds, 0)}s instead of this Store copy.`
    : hasFailed
      ? 'The Microsoft Store copy could not be removed. Close its window and try again — it never updates automatically, so only this app should stay.'
      : `The Microsoft Store copy (v${notice.storeApp.version}) never updates automatically. It will be removed in ${Math.max(seconds, 0)}s so only this app stays on your PC.`;

  const primaryLabel = isBusy
    ? isHandoff
      ? 'Opening...'
      : 'Removing...'
    : hasFailed
      ? 'Try again'
      : isHandoff
        ? 'Open now'
        : 'Remove now';

  return (
    <div className="fixed bottom-4 right-4 z-[95] w-[320px] no-print">
      <div className="rounded-xl border border-amber-200 bg-white p-4 shadow-lg">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
            {isHandoff ? <ArrowUpRight className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
          </div>
          <div className="flex-1">
            <p className="text-sm font-semibold text-slate-900">{title}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">{body}</p>
            {hasFailed && errorMessage && (
              <p className="mt-1 text-[10px] text-slate-400">{errorMessage}</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0 text-slate-400 hover:text-slate-600"
            onClick={handleOptOut}
            aria-label={isHandoff ? 'Stay in this copy' : 'Keep the Microsoft Store copy'}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={handleOptOut} disabled={isBusy}>
            {isHandoff ? 'Stay here' : 'Keep it'}
          </Button>
          <Button
            size="sm"
            className="h-7 bg-orange-600 text-xs font-semibold hover:bg-orange-500"
            onClick={runAction}
            disabled={isBusy}
          >
            {isBusy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
            {primaryLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
