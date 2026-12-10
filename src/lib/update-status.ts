'use client';

import { useSyncExternalStore } from 'react';

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'up-to-date' | 'error';

export type UpdateSnapshot = {
  phase: UpdatePhase;
  version: string;
  progress: number;
  restarting: boolean;
  isStoreInstall: boolean;
  error: string | null;
  lastCheckedAt: number | null;
};

export type UpdateCheckOptions = {
  manual?: boolean;
};

export type UpdateCheckResult = {
  status: 'ready' | 'up-to-date' | 'error' | 'unavailable';
  version?: string;
  error?: string;
};

const IDLE: UpdateSnapshot = {
  phase: 'idle',
  version: '',
  progress: 0,
  restarting: false,
  isStoreInstall: false,
  error: null,
  lastCheckedAt: null,
};

let snapshot: UpdateSnapshot = IDLE;
const listeners = new Set<() => void>();
let restartHandler: (() => Promise<void>) | null = null;
let checkHandler: ((options?: UpdateCheckOptions) => Promise<UpdateCheckResult>) | null = null;

function emit() {
  listeners.forEach((listener) => listener());
}

export function getUpdateSnapshot(): UpdateSnapshot {
  return snapshot;
}

export function publishUpdate(patch: Partial<UpdateSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function resetUpdate() {
  snapshot = {
    ...IDLE,
    isStoreInstall: snapshot.isStoreInstall,
    lastCheckedAt: snapshot.lastCheckedAt,
  };
  emit();
}

/** The updater registers the action the title-bar and settings restart buttons trigger. */
export function onRestartRequested(handler: (() => Promise<void>) | null) {
  restartHandler = handler;
}

export function requestUpdateRestart() {
  if (restartHandler) void restartHandler();
}

/** The updater registers the manual check action triggered from Settings. */
export function onCheckRequested(
  handler: ((options?: UpdateCheckOptions) => Promise<UpdateCheckResult>) | null,
) {
  checkHandler = handler;
}

export async function requestUpdateCheck(
  options?: UpdateCheckOptions,
): Promise<UpdateCheckResult> {
  if (!checkHandler) {
    return { status: 'unavailable' };
  }
  return checkHandler(options);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUpdateStatus(): UpdateSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => IDLE);
}
