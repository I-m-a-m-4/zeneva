'use client';

import { useSyncExternalStore } from 'react';

export type UpdatePhase = 'idle' | 'downloading' | 'ready';

export type UpdateSnapshot = {
  phase: UpdatePhase;
  version: string;
  progress: number;
  restarting: boolean;
};

const IDLE: UpdateSnapshot = { phase: 'idle', version: '', progress: 0, restarting: false };

let snapshot: UpdateSnapshot = IDLE;
const listeners = new Set<() => void>();
let restartHandler: (() => Promise<void>) | null = null;

function emit() {
  listeners.forEach((listener) => listener());
}

export function publishUpdate(patch: Partial<UpdateSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function resetUpdate() {
  snapshot = IDLE;
  emit();
}

/** The updater registers the action the title-bar button triggers. */
export function onRestartRequested(handler: (() => Promise<void>) | null) {
  restartHandler = handler;
}

export function requestUpdateRestart() {
  if (restartHandler) void restartHandler();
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
