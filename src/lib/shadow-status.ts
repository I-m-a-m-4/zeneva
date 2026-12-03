'use client';

import { useSyncExternalStore } from 'react';
import type { DesktopWindow } from '@/lib/import/desktop-capture';

export type ShadowStatusPhase = 'idle' | 'active' | 'paused' | 'completed';

export interface ShadowSessionSnapshot {
  status: ShadowStatusPhase;
  businessId: string;
  targetProcess: string;
  targetAppName: string;
  targetIcon: string | null;
  targetTitleFilter: string | null;
  startedAt: number;
  expiresAt: number;
  pagesCaptured: number;
  lastCaptureAt: number | null;
  stagedProducts: number;
  stagedCustomers: number;
  stagedSales: number;
  /** Actionable runtime diagnostic surfaced from the native daemon (e.g. UAC Administrator or OCR pack warning). */
  diagnostic: string | null;
  inboxOpen: boolean;
}

const IDLE: ShadowSessionSnapshot = {
  status: 'idle',
  businessId: '',
  targetProcess: '',
  targetAppName: '',
  targetIcon: null,
  targetTitleFilter: null,
  startedAt: 0,
  expiresAt: 0,
  pagesCaptured: 0,
  lastCaptureAt: null,
  stagedProducts: 0,
  stagedCustomers: 0,
  stagedSales: 0,
  diagnostic: null,
  inboxOpen: false,
};

export type ShadowControllerActions = {
  start: (target: DesktopWindow, durationHours?: number, titleFilter?: string | null) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  refreshCounts: () => Promise<void>;
};

let snapshot: ShadowSessionSnapshot = IDLE;
const listeners = new Set<() => void>();
let actions: ShadowControllerActions | null = null;

function emit() {
  listeners.forEach((l) => l());
}

export function publishShadowStatus(patch: Partial<ShadowSessionSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function resetShadowStatus() {
  snapshot = { ...IDLE };
  emit();
}

export function openShadowInbox() {
  publishShadowStatus({ inboxOpen: true });
}

export function closeShadowInbox() {
  publishShadowStatus({ inboxOpen: false });
}

export function registerShadowActions(next: ShadowControllerActions | null) {
  actions = next;
}

export function getShadowActions(): ShadowControllerActions | null {
  return actions;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useShadowStatus(): ShadowSessionSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => IDLE);
}
