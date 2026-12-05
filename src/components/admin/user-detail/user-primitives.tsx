'use client';

/**
 * Shared per-user presentation helpers for the admin surface.
 *
 * These four lived as module-private copies inside the 5,000-line
 * `admin-imamshaffy/page.tsx`, which meant the standalone /users pages could not
 * reuse them. Moved here verbatim so the dashboard and the user directory render
 * a user identically — a second copy is how the two drift apart.
 */

import * as React from 'react';
import { formatDistanceToNow } from 'date-fns';
import { resolveLocale, getLocaleDefinition } from '@/lib/i18n/config';

/**
 * Firestore Timestamp | Date | ISO string | epoch ms -> Date, or null.
 *
 * The tolerant one: prefer this over calling `.toDate()` directly, because the
 * admin surface reads documents written by several generations of the app and
 * not all of them carry real Timestamps.
 */
export function toDate(value: any): Date | null {
    if (!value) return null;
    try {
        let d: Date;
        if (value instanceof Date) {
            d = value;
        } else if (typeof value.toDate === 'function') {
            d = value.toDate();
        } else if (typeof value === 'object' && typeof value.seconds === 'number') {
            d = new Date(value.seconds * 1000);
        } else if (typeof value === 'object' && typeof value._seconds === 'number') {
            d = new Date(value._seconds * 1000);
        } else if (typeof value === 'number' || typeof value === 'string') {
            d = new Date(value);
        } else {
            return null;
        }
        return isNaN(d.getTime()) ? null : d;
    } catch {
        return null;
    }
}

export function formatDuration(seconds: number): string {
    if (!seconds || seconds < 1) return '0s';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

/**
 * The app language a user reads Zeneva in. Coerced through the same tolerant
 * resolver the runtime uses, so a legacy `'English'` value written by onboarding
 * renders as English instead of as an unrecognised code. Null means the user has
 * not checked in since language tracking shipped — shown as Unknown, never
 * silently counted as English.
 */
export function userLanguage(raw: unknown) {
    const code = resolveLocale(raw);
    return code ? getLocaleDefinition(code) : null;
}

/**
 * Online dot + relative last-seen.
 * - Green dot (< 5 mins & active): Online
 * - Yellow/amber dot (< 20 mins or idle/away/minimized): Away / Idle
 * - Gray dot (> 20 mins or never): Offline
 */
export const UserPresence = ({ lastSeen, status }: { lastSeen: any, status?: string }) => {
    const lastSeenDate = toDate(lastSeen);
    if (!lastSeenDate) {
        return (
            <div className="flex items-center gap-1.5" title="Offline (Never seen)">
                <span className="relative flex h-2.5 w-2.5">
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-muted-foreground/40"></span>
                </span>
                <span className="text-muted-foreground text-xs">Never</span>
            </div>
        );
    }

    const diffMs = Math.max(0, Date.now() - lastSeenDate.getTime());
    const isMinimizedOrIdle = status === 'minimized' || status === 'idle' || status === 'away';
    const isOnline = diffMs < 5 * 60 * 1000 && !isMinimizedOrIdle;
    const isAway = !isOnline && (diffMs < 20 * 60 * 1000 || isMinimizedOrIdle);

    const tooltipLabel = isOnline
        ? 'Online now'
        : isAway
            ? (status === 'minimized' ? 'App Minimized' : 'Away / Idle')
            : 'Offline';

    return (
        <div className="flex items-center gap-2" title={tooltipLabel}>
            {isOnline ? (
                <span className="relative flex h-2.5 w-2.5 group">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]"></span>
                    <div className="absolute left-full ml-2 hidden group-hover:block whitespace-nowrap bg-black text-white text-[10px] px-1.5 py-0.5 rounded shadow z-50">
                        Online
                    </div>
                </span>
            ) : isAway ? (
                <span className="relative flex h-2.5 w-2.5 group">
                    <span className="animate-pulse absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-60"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500 shadow-[0_0_6px_rgba(245,158,11,0.6)]"></span>
                    <div className="absolute left-full ml-2 hidden group-hover:block whitespace-nowrap bg-black text-white text-[10px] px-1.5 py-0.5 rounded shadow z-50">
                        {status === 'minimized' ? 'App Minimized' : 'Away / Idle'}
                    </div>
                </span>
            ) : (
                <span className="relative flex h-2.5 w-2.5 group" title="Offline">
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-muted-foreground/40"></span>
                </span>
            )}
            <span className="text-xs text-muted-foreground">
                {diffMs < 60 * 1000 ? 'Just now' : formatDistanceToNow(lastSeenDate, { addSuffix: true })}
            </span>
        </div>
    );
};

export type ActivitySource = 'presence' | 'sale' | 'audit' | 'catalog' | 'onboarding' | 'signup';

export interface EffectiveUserActivity {
    at: Date;
    source: ActivitySource;
    label: string;
    /** True when the latest observed action is newer than `user.lastSeen` (e.g. Mobile App or offline sync). */
    fromAppActivity: boolean;
}

function labelForAuditAction(action?: string): string {
    const a = String(action || '').toLowerCase();
    if (a === 'product.create') return 'Added product';
    if (a === 'product.update' || a === 'product.stock_adjustment' || a.startsWith('product.')) return 'Edited product';
    if (a.includes('sale') || a.includes('receipt')) return 'Recorded sale';
    if (a.includes('invoice')) return 'Updated invoice';
    if (a.includes('customer')) return 'Updated customer';
    if (a.includes('expense')) return 'Logged expense';
    return 'Account activity';
}

/**
 * Computes the true latest activity timestamp per user across ALL live signals:
 * `user.lastSeen`, `lastLoginAt`, `onboardingLastActive`, `createdAt`, recorded
 * sales (`receipts`), `auditLogs`, and single-owner catalog updates (`products`).
 *
 * Why: clients without the web heartbeat (such as the native Expo Mobile App, or
 * brief offline sessions whose queued sales/edits synced later) still write real
 * receipts, products, and audit logs to Firestore even when `users/{uid}.lastSeen`
 * is missing or stale. Sorting User Management strictly by `user.lastSeen` buried
 * those active users at the bottom of "Most Recently Active".
 */
export function buildEffectiveUserActivityMap({
    users = [],
    businesses = [],
    receipts = [],
    products = [],
    auditLogs = [],
}: {
    users?: any[];
    businesses?: any[];
    receipts?: any[];
    products?: any[];
    auditLogs?: any[];
}): Map<string, EffectiveUserActivity> {
    const maxAllowedMs = Date.now() + 5 * 60 * 1000;
    const best = new Map<string, { at: Date; source: ActivitySource; label: string }>();

    const record = (uid: string | undefined | null, rawDate: any, source: ActivitySource, label: string) => {
        if (!uid) return;
        const d = toDate(rawDate);
        if (!d) return;
        const ms = d.getTime();
        if (ms <= 0 || ms > maxAllowedMs) return;

        const cur = best.get(uid);
        if (!cur) {
            best.set(uid, { at: d, source, label });
            return;
        }
        const curMs = cur.at.getTime();
        // Keep `presence` when another signal lands within the same minute so
        // normal web/desktop heartbeats are not relabeled unnecessarily.
        if (cur.source === 'presence' && source !== 'presence' && ms <= curMs + 60_000) {
            return;
        }
        if (ms > curMs) {
            best.set(uid, { at: d, source, label });
        }
    };

    const userCountByBiz = new Map<string, number>();
    const userIdByEmail = new Map<string, string>();
    const rawLastSeenMsByUid = new Map<string, number>();

    for (const u of users) {
        if (!u?.id) continue;
        if (u.businessId) {
            userCountByBiz.set(u.businessId, (userCountByBiz.get(u.businessId) || 0) + 1);
        }
        if (u.email) {
            userIdByEmail.set(String(u.email).toLowerCase(), u.id);
        }
        const ls = toDate(u.lastSeen);
        if (ls && ls.getTime() <= maxAllowedMs) {
            rawLastSeenMsByUid.set(u.id, ls.getTime());
            record(u.id, ls, 'presence', 'Active in app');
        }
        if (u.lastLoginAt) record(u.id, u.lastLoginAt, 'presence', 'Signed in');
        if (u.onboardingLastActive) record(u.id, u.onboardingLastActive, 'onboarding', 'Onboarding');
        if (u.createdAt) record(u.id, u.createdAt, 'signup', 'Signed up');
    }

    const ownerByBiz = new Map<string, string>();
    for (const b of businesses) {
        if (b?.id && b?.ownerId) {
            ownerByBiz.set(b.id, b.ownerId);
        }
    }

    // 1. Sales receipts (skip backdated sales whose `createdAt` is a historical date)
    for (const r of receipts) {
        if (!r || r.isBackdated) continue;
        let uid: string | undefined = r.createdBy;
        if (!uid && r.businessId && userCountByBiz.get(r.businessId) === 1) {
            uid = ownerByBiz.get(r.businessId);
        }
        record(uid, r.createdAt, 'sale', 'Recorded sale');
    }

    // 2. Recent audit logs (strictly attributed to the acting `userId`)
    for (const log of auditLogs) {
        if (!log) continue;
        const uid = log.userId || (log.userEmail ? userIdByEmail.get(String(log.userEmail).toLowerCase()) : undefined);
        record(uid, log.createdAt, 'audit', labelForAuditAction(log.action));
    }

    // 3. Product creations / edits (unambiguously attributed for single-user stores or explicit `createdBy`)
    for (const p of products) {
        if (!p) continue;
        if (p.createdBy) {
            record(p.createdBy, p.createdAt, 'catalog', 'Added product');
        }
        if (p.businessId && userCountByBiz.get(p.businessId) === 1) {
            const ownerId = ownerByBiz.get(p.businessId);
            if (p.updatedAt) record(ownerId, p.updatedAt, 'catalog', 'Edited product');
            if (p.createdAt) record(ownerId, p.createdAt, 'catalog', 'Added product');
        }
    }

    const out = new Map<string, EffectiveUserActivity>();
    best.forEach((entry, uid) => {
        const rawLs = rawLastSeenMsByUid.get(uid) ?? 0;
        const fromAppActivity = entry.source !== 'presence' && (rawLs === 0 || entry.at.getTime() > rawLs + 60_000);
        out.set(uid, {
            at: entry.at,
            source: entry.source,
            label: entry.label,
            fromAppActivity,
        });
    });

    return out;
}

