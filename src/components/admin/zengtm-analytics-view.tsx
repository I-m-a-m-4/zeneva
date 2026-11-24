'use client';

import React from 'react';
import {
  BarChart3,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Send,
  ShieldCheck,
  CalendarDays,
  Mail,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface ZenGtmAnalyticsData {
  generatedAt: string;
  totals: {
    totalDispatched: number;
    uniqueRecipients: number;
    sentToday: number;
    sentLast7d: number;
    sentLast30d: number;
    dailyCap: number;
    day0Total: number;
    followUpsTotal: number;
    followUpsScheduled: number;
    totalReplies: number;
    hotReplies: number;
    objectionReplies: number;
    oooReplies: number;
    unsubReplies: number;
    replyRatePct: number;
    totalBounces: number;
    bounceRatePct: number;
    activeOutreachStreakDays: number;
    daysActiveInLast14: number;
    lastSentAt: string | null;
    outreachedToday: boolean;
  };
  daily14d: Array<{
    date: string;
    label: string;
    totalSent: number;
    day0Sent: number;
    followUpSent: number;
    replies: number;
    bounces: number;
    outreached: boolean;
  }>;
  byCampaign: Array<{
    id: string;
    title: string;
    icon: string;
    totalLeads: number;
    verifiedReady: number;
    unverified: number;
    broken: number;
    sent: number;
    replies: number;
    bounces: number;
    replyRate: number;
    bounceRate: number;
  }>;
  byOffer: Array<{
    variant: string;
    name: string;
    sent: number;
    replies: number;
    replyRate: number;
  }>;
  verifierStatus: {
    m365HttpsActive: boolean;
    qevKeyCount: number;
    qevDailyFreeCap: number;
    reoonConfigured: boolean;
    zerobounceConfigured: boolean;
    remoteProxyConfigured: boolean;
    cacheDocsCount: number;
  };
  senders: Array<{
    email: string;
    active: boolean;
    sentToday: number;
    dailyCap: number;
    bouncesToday: number;
    bounceRate: number;
    pausedReason: string | null;
  }>;
}

function formatAge(iso?: string | null): string {
  if (!iso) return 'Never';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function ZenGtmAnalyticsView({
  data,
  loading,
  onRefresh,
}: {
  data: ZenGtmAnalyticsData | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  if (loading && !data) {
    return (
      <div className="py-20 flex items-center justify-center text-xs text-slate-400">
        <RefreshCw className="w-4 h-4 animate-spin mr-2 text-orange-500" />
        Computing live outreach analytics from Firestore...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="py-20 text-center space-y-2 text-xs text-slate-400">
        <p>Could not load analytics snapshot.</p>
        <Button size="sm" variant="outline" onClick={onRefresh}>Retry</Button>
      </div>
    );
  }

  const { totals, daily14d, byCampaign, byOffer, verifierStatus, senders } = data;
  const maxDaily = Math.max(1, ...daily14d.map((d) => d.totalSent));

  return (
    <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 bg-white dark:bg-slate-950">
      {/* HEADER BAR */}
      <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FBFBFA] dark:bg-slate-900/40">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-orange-500" />
            <span>Outreach Analytics &amp; Daily Execution Proof</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live Firestore telemetry &bull; Last email dispatched{' '}
            <strong className="text-slate-800 dark:text-slate-200">{formatAge(totals.lastSentAt)}</strong>
            {' '}&bull; Active on <strong className="text-slate-800 dark:text-slate-200">{totals.daysActiveInLast14}/14</strong> recent days.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border flex items-center gap-1.5 ${
              totals.outreachedToday
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${totals.outreachedToday ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {totals.outreachedToday ? `Outreached Today (${totals.sentToday})` : '0 Sent Today (Paused / Idle)'}
          </span>
          <Button size="sm" variant="outline" onClick={onRefresh} disabled={loading} className="h-8 text-xs gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {/* TOP 5 EXECUTIVE KPI STRIP */}
      <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800/80">
        <div className="p-5 space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Send className="w-3 h-3 text-blue-500" /> Total Dispatched
          </p>
          <p className="text-2xl font-semibold font-mono text-slate-900 dark:text-white">
            {totals.totalDispatched.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
            {totals.uniqueRecipients} unique &bull; {totals.sentLast7d} in 7d &bull; {totals.sentToday}/{totals.dailyCap} today
          </p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Flame className="w-3 h-3 text-orange-500" /> Reply Rate
          </p>
          <p className="text-2xl font-semibold font-mono text-emerald-600 dark:text-emerald-400">
            {totals.replyRatePct.toFixed(1)}%
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
            {totals.totalReplies} replies ({totals.hotReplies} hot &bull; {totals.objectionReplies} q &bull; {totals.unsubReplies} unsub)
          </p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <AlertTriangle className={`w-3 h-3 ${totals.bounceRatePct > 3 ? 'text-rose-500' : 'text-emerald-500'}`} /> Bounce Health
          </p>
          <p
            className={`text-2xl font-semibold font-mono ${
              totals.bounceRatePct > 3 ? 'text-rose-600' : totals.bounceRatePct > 1.5 ? 'text-amber-600' : 'text-emerald-600'
            }`}
          >
            {totals.bounceRatePct.toFixed(1)}%
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
            {totals.totalBounces} hard bounces &bull; Guard &lt;3%
          </p>
        </div>

        <div className="p-5 space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Mail className="w-3 h-3 text-purple-500" /> Follow-Up Sequence
          </p>
          <p className="text-2xl font-semibold font-mono text-slate-900 dark:text-white">
            {totals.followUpsTotal}
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
            {totals.day0Total} Day-0 &bull; {totals.followUpsScheduled} queued
          </p>
        </div>

        <div className="p-5 space-y-1 col-span-2 lg:col-span-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <CalendarDays className="w-3 h-3 text-emerald-600" /> Daily Outreach Streak
          </p>
          <p className="text-2xl font-semibold font-mono text-slate-900 dark:text-white">
            {totals.activeOutreachStreakDays}d
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
            {totals.daysActiveInLast14} of last 14 days active
          </p>
        </div>
      </div>

      {/* 14-DAY DAILY OUTREACH PROOF CHART & TABLE */}
      <div className="p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              14-Day Daily Outreach Log (Proof of Everyday Execution)
            </h3>
            <p className="text-[11px] text-slate-400">
              Every green bar proves ZenGTM dispatched outreach on that calendar date; grey slots indicate 0 emails sent.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[10px] font-mono text-slate-500">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-slate-900 dark:bg-white" /> Day-0</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-purple-500" /> Follow-Up</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-emerald-500" /> Reply</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-rose-500" /> Bounce</span>
          </div>
        </div>

        {/* Minimalist Bar Chart */}
        <div className="grid grid-cols-14 gap-1.5 items-end h-32 pt-4 pb-1 border-b border-slate-100 dark:border-slate-800/80" style={{ gridTemplateColumns: 'repeat(14, minmax(0, 1fr))' }}>
          {daily14d.map((day) => {
            const pct = day.totalSent > 0 ? Math.max(8, Math.round((day.totalSent / maxDaily) * 100)) : 4;
            const fuPct = day.totalSent > 0 ? Math.round((day.followUpSent / day.totalSent) * 100) : 0;
            return (
              <div key={day.date} className="flex flex-col items-center gap-1.5 h-full justify-end group" title={`${day.label}: ${day.totalSent} sent (${day.day0Sent} Day-0, ${day.followUpSent} FU), ${day.replies} replies, ${day.bounces} bounces`}>
                <span className="text-[10px] font-mono text-slate-500 opacity-80 group-hover:opacity-100">
                  {day.totalSent > 0 ? day.totalSent : ''}
                </span>
                <div className="w-full max-w-[26px] flex flex-col justify-end rounded-t-md overflow-hidden" style={{ height: `${pct}%` }}>
                  {day.totalSent === 0 ? (
                    <div className="w-full h-full bg-slate-100 dark:bg-slate-800/70 rounded-t-sm" />
                  ) : (
                    <>
                      {fuPct > 0 && <div className="w-full bg-purple-500" style={{ height: `${fuPct}%` }} />}
                      <div className="w-full bg-slate-900 dark:bg-slate-100 flex-1" />
                    </>
                  )}
                </div>
                <span className="text-[9px] font-mono text-slate-400 whitespace-nowrap">{day.label.replace(' ', '')}</span>
              </div>
            );
          })}
        </div>

        {/* Compact Recent Days Status Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 text-[11px]">
          {daily14d.slice(-7).reverse().map((day) => (
            <div
              key={day.date}
              className={`p-2.5 rounded-lg border space-y-0.5 ${
                day.outreached
                  ? 'border-emerald-200/80 bg-emerald-50/30 dark:border-emerald-900/50 dark:bg-emerald-950/10'
                  : 'border-slate-200/80 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-700 dark:text-slate-300">{day.label}</span>
                {day.outreached ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                ) : (
                  <span className="text-[9px] text-slate-400">Idle</span>
                )}
              </div>
              <p className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{day.totalSent} sent</p>
              <p className="font-mono text-[10px] text-slate-500">
                {day.replies} rep &bull; <span className={day.bounces > 0 ? 'text-rose-600' : ''}>{day.bounces} bnc</span>
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* HTTPS EMAIL VERIFIER ENGINE STATUS (NO PORT-25 DEPENDENCY!) */}
      <div className="px-6 py-4 bg-[#FBFBFA] dark:bg-slate-900/30 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>HTTPS Verification Engine Stack (Works on MTN &amp; Vercel — Zero Port 25 Required)</span>
          </h3>
          <span className="text-[11px] font-mono text-slate-500">
            Ledger Cache: <strong>{verifierStatus.cacheDocsCount}</strong> verified/broken records cached (30d)
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono">
          <span className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
            ✓ M365 Managed HTTPS (Port 443): Active ($0 ∞)
          </span>
          <span
            className={`px-2.5 py-1 rounded-md border ${
              verifierStatus.qevKeyCount > 0
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}
          >
            {verifierStatus.qevKeyCount > 0
              ? `✓ QEV Keys: ${verifierStatus.qevKeyCount} (${verifierStatus.qevDailyFreeCap}/day free)`
              : '○ QEV_API_KEY / QEV_API_KEYS: Not Set (Add free 100/day keys)'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-md border ${
              verifierStatus.remoteProxyConfigured
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            {verifierStatus.remoteProxyConfigured ? '✓ Private SMTP Proxy (Port 443): Connected' : '○ SMTP_VERIFIER_PROXY_URL: Optional $2 VPS Hook'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-md border ${
              verifierStatus.reoonConfigured
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            {verifierStatus.reoonConfigured ? '✓ Reoon (600/mo): Active' : '○ REOON_API_KEY: Not Set'}
          </span>
        </div>
      </div>

      {/* PER-CAMPAIGN PERFORMANCE TABLE */}
      <div>
        <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800/80">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Campaign Performance Breakdown
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800/80 bg-[#FBFBFA] dark:bg-slate-900/40 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                <th className="py-2.5 px-6">Campaign</th>
                <th className="py-2.5 px-4 text-right">Leads</th>
                <th className="py-2.5 px-4 text-right">Verified</th>
                <th className="py-2.5 px-4 text-right">Broken</th>
                <th className="py-2.5 px-4 text-right">Sent</th>
                <th className="py-2.5 px-4 text-right">Replies</th>
                <th className="py-2.5 px-4 text-right">Reply %</th>
                <th className="py-2.5 px-6 text-right">Bounce %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {byCampaign.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/30">
                  <td className="py-3 px-6 font-medium text-slate-900 dark:text-white flex items-center gap-2">
                    <span>{c.icon}</span>
                    <span>{c.title}</span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-600 dark:text-slate-300">{c.totalLeads}</td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-600">{c.verifiedReady}</td>
                  <td className="py-3 px-4 text-right font-mono text-rose-600">{c.broken}</td>
                  <td className="py-3 px-4 text-right font-mono font-medium text-slate-900 dark:text-white">{c.sent}</td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-600">{c.replies}</td>
                  <td className="py-3 px-4 text-right font-mono font-medium text-emerald-600">{c.replyRate.toFixed(1)}%</td>
                  <td className={`py-3 px-6 text-right font-mono ${c.bounceRate > 3 ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                    {c.bounceRate.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* OFFER LEADERBOARD + SENDER HEALTH SIDE BY SIDE */}
      <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
        <div>
          <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800/80">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Offer Variant Leaderboard
            </h3>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800/80 text-[10px] uppercase text-slate-400">
                <th className="py-2 px-6">Offer</th>
                <th className="py-2 px-4 text-right">Sent</th>
                <th className="py-2 px-4 text-right">Replies</th>
                <th className="py-2 px-6 text-right">Reply %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {byOffer.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-400">No offer dispatches yet.</td>
                </tr>
              ) : (
                byOffer.map((o, i) => (
                  <tr key={i}>
                    <td className="py-2.5 px-6 font-medium text-slate-800 dark:text-slate-200">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 mr-2">{o.variant}</span>
                      {o.name}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono">{o.sent}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-emerald-600">{o.replies}</td>
                    <td className="py-2.5 px-6 text-right font-mono font-semibold text-emerald-600">{o.replyRate.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div>
          <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800/80">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Sender Inbox Deliverability Health
            </h3>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800/80 text-[10px] uppercase text-slate-400">
                <th className="py-2 px-6">Inbox</th>
                <th className="py-2 px-4 text-right">Today</th>
                <th className="py-2 px-4 text-right">Bounce %</th>
                <th className="py-2 px-6 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {senders.map((s) => (
                <tr key={s.email}>
                  <td className="py-2.5 px-6">
                    <p className="font-mono font-medium text-slate-900 dark:text-white">{s.email}</p>
                    {s.pausedReason && <p className="text-[10px] text-rose-600">{s.pausedReason}</p>}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono">{s.sentToday}/{s.dailyCap}</td>
                  <td className={`py-2.5 px-4 text-right font-mono ${s.bounceRate > 3 ? 'text-rose-600 font-semibold' : 'text-emerald-600'}`}>
                    {s.bounceRate.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-6 text-right">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${s.active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                      {s.active ? 'Active' : 'Paused'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

