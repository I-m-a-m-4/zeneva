'use client';

import React, { useState } from 'react';
import {
  RefreshCw,
  Mail,
  CheckCircle2,
  AlertTriangle,
  Flame,
  TrendingUp,
  Gift,
  Sparkles,
  UserCheck,
  ShieldAlert,
  FileText,
  Copy,
  CreditCard,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { WhatsAppIcon, getCleanWhatsAppDigits } from '@/components/admin/user-detail/whatsapp-intelligence';

export interface AccountResearchBrief {
  company: string;
  domain: string;
  generatedAt: string;
  businessModel: string;
  branchFootprint: string;
  techStack: string[];
  recentDevelopments: string[];
  topPainPoints: string[];
  likelyObjections: Array<{ objection: string; counter: string }>;
  demoScript3Min: string[];
  recommendedOpeningLine: string;
}

export interface LifecycleData {
  generatedAt: string;
  summary: {
    stalledActivation: number;
    activatedRecent: number;
    failedPaymentsPending: number;
    hotReplies: number;
    hotIntent: number;
    pqlTrials: number;
    criticalChurn: number;
    slippingChurn: number;
    healthyActive: number;
    upsellReady: number;
    referralChampions: number;
  };
  funnelMetrics?: {
    signups30d: number;
    activated30d: number;
    signupToActivatedPct: number;
    paidMerchants: number;
    totalBusinesses: number;
    activatedToPaidPct: number;
    medianTimeToFirstSaleHrs: number | null;
    attributedSignups: number;
    attributedPaid: number;
    failedPaymentsPending: number;
    recoveredPaymentsCount: number;
  };
  activation: Array<{
    businessId: string;
    businessName: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string | null;
    createdAt: string;
    hoursSinceSignup: number;
    productsCount: number;
    salesCount: number;
    stage: 'signed_up' | 'catalog_added' | 'first_sale' | 'activated';
    stalled: boolean;
    stallReason: string | null;
    attributionSource: string | null;
    lastNudgedAt: string | null;
  }>;
  conversion: Array<{
    id: string;
    kind: 'failed_payment' | 'hot_reply' | 'hot_intent' | 'pql_trial';
    name: string;
    contactName: string | null;
    email: string;
    phone: string | null;
    plan: string;
    score: number;
    signalLabel: string;
    detail: string;
    receipts7d?: number;
    revenue7d?: number;
    productsCount?: number;
    staffCount?: number;
    currencySymbol?: string;
    amount?: number;
    currency?: string;
    gateway?: string;
    recoveryId?: string;
    domain?: string;
    location?: string;
    timestamp: string;
    receivedInbox?: string | null;
    businessId?: string;
    leadId?: string;
  }>;
  retention: Array<{
    businessId: string;
    businessName: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string | null;
    plan: string;
    currencySymbol: string;
    receiptsLast3d: number;
    receiptsPrior14d: number;
    dailyRateLast3d: number;
    dailyRateBaseline: number;
    velocityDeltaPct: number;
    hoursSinceLastSale: number | null;
    riskLevel: 'critical' | 'slipping' | 'healthy';
    riskReason: string;
    lastRescuedAt: string | null;
  }>;
  expansion: Array<{
    businessId: string;
    businessName: string;
    ownerName: string;
    ownerEmail: string;
    ownerPhone: string | null;
    plan: string;
    currencySymbol: string;
    opportunityType: 'upsell' | 'referral' | 'both';
    productsCount: number;
    staffCount: number;
    receipts14d: number;
    revenue14d: number;
    referralCode: string | null;
    reason: string;
    lastPitchedAt: string | null;
  }>;
}

function formatAge(iso?: string | null): string {
  if (!iso) return '—';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function ZenGtmLifecycleViews({
  stage,
  data,
  loading,
  onRefresh,
}: {
  stage: 'activate' | 'convert' | 'retain' | 'expand';
  data: LifecycleData | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const { toast } = useToast();
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [retentionFilter, setRetentionFilter] = useState<'at_risk' | 'all'>('at_risk');
  const [activationFilter, setActivationFilter] = useState<'stalled' | 'all'>('stalled');
  const [briefDialogOpen, setBriefDialogOpen] = useState(false);
  const [loadingBriefFor, setLoadingBriefFor] = useState<string | null>(null);
  const [activeBrief, setActiveBrief] = useState<AccountResearchBrief | null>(null);

  const openAccountBrief = async (row: LifecycleData['conversion'][number]) => {
    setLoadingBriefFor(row.id);
    setActiveBrief(null);
    setBriefDialogOpen(true);
    try {
      const domainGuess =
        row.domain ||
        (row.email && !/gmail|yahoo|outlook|hotmail|icloud/i.test(row.email) ? row.email.split('@')[1] : undefined);
      const res = await fetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_account_brief',
          leadId: row.leadId,
          company: row.name,
          domain: domainGuess,
          location: row.location || 'Nigeria',
          campaign: row.plan,
          buyingSignals: [row.signalLabel, row.detail],
          description: row.detail,
        }),
      });
      const json = await res.json();
      if (json.success && json.brief) {
        setActiveBrief(json.brief);
      } else {
        toast({ title: 'Brief Failed', description: json.error || 'Could not generate brief', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' });
    } finally {
      setLoadingBriefFor(null);
    }
  };

  const dispatchLifecycleEmail = async (
    rowKey: string,
    payload: {
      stage: 'activate' | 'convert' | 'payment_recovery' | 'retain' | 'expand_upsell' | 'expand_referral';
      businessId?: string;
      email: string;
      businessName: string;
      ownerName?: string;
      statsSummary?: string;
      referralCode?: string | null;
    },
  ) => {
    if (!payload.email) {
      toast({ title: 'No Email Found', description: 'Use WhatsApp instead.', variant: 'destructive' });
      return;
    }
    setSendingId(rowKey);
    try {
      const res = await fetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_lifecycle_action_email', ...payload }),
      });
      const json = await res.json();
      if (json.success) {
        toast({
          title: 'Lifecycle Email Sent',
          description: `Sent to ${payload.businessName} (${payload.email})`,
        });
        onRefresh();
      } else {
        toast({ title: 'Send Failed', description: json.error || 'Could not send email', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' });
    } finally {
      setSendingId(null);
    }
  };

  const launchWhatsApp = (phone: string | null, text: string) => {
    const digits = getCleanWhatsAppDigits(phone || '');
    if (!digits) {
      toast({ title: 'No Phone on File', description: 'Send via Email instead.', variant: 'destructive' });
      return;
    }
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  if (loading && !data) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
        <RefreshCw className="w-4 h-4 animate-spin mr-2 text-orange-500" />
        Computing real-time Firestore lifecycle metrics...
      </div>
    );
  }

  const fm = data?.funnelMetrics;
  const funnelStrip = fm ? (
    <div className="px-6 py-2 border-b border-slate-200/70 dark:border-slate-800/80 bg-white dark:bg-slate-950 flex items-center gap-4 overflow-x-auto text-[11px] shrink-0">
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-slate-400 font-semibold uppercase text-[10px]">Signup &rarr; Activated (30d):</span>
        <span className="font-mono font-extrabold text-slate-900 dark:text-white">
          {fm.signupToActivatedPct}%
        </span>
        <span className="text-slate-400 font-mono">({fm.activated30d}/{fm.signups30d})</span>
      </div>
      <span className="text-slate-200 dark:text-slate-800">|</span>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-slate-400 font-semibold uppercase text-[10px]">Activated &rarr; Paid:</span>
        <span className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
          {fm.activatedToPaidPct}%
        </span>
        <span className="text-slate-400 font-mono">({fm.paidMerchants} paid / {fm.totalBusinesses} stores)</span>
      </div>
      <span className="text-slate-200 dark:text-slate-800">|</span>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-slate-400 font-semibold uppercase text-[10px]">Median 1st Sale:</span>
        <span className="font-mono font-extrabold text-slate-900 dark:text-white">
          {fm.medianTimeToFirstSaleHrs !== null ? `${fm.medianTimeToFirstSaleHrs}h` : '—'}
        </span>
      </div>
      <span className="text-slate-200 dark:text-slate-800">|</span>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-slate-400 font-semibold uppercase text-[10px]">GTM Attributed:</span>
        <span className="font-mono font-bold text-orange-600 dark:text-orange-400">
          {fm.attributedSignups} signups &bull; {fm.attributedPaid} paid
        </span>
      </div>
      <span className="text-slate-200 dark:text-slate-800">|</span>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-slate-400 font-semibold uppercase text-[10px]">Payment Recovery:</span>
        <span className={`font-mono font-bold ${fm.failedPaymentsPending > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
          {fm.failedPaymentsPending} pending &bull; {fm.recoveredPaymentsCount} recovered
        </span>
      </div>
    </div>
  ) : null;

  // ───────────────────────────────────────────────────────────────────────────
  // STAGE 02: ACTIVATION (NEW SIGNUPS & STALLED ONBOARDING CONCIERGE)
  // ───────────────────────────────────────────────────────────────────────────
  if (stage === 'activate') {
    const rows = (data?.activation || []).filter((r) => (activationFilter === 'stalled' ? r.stalled : true));
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-slate-950">
        {funnelStrip}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FBFBFA] dark:bg-slate-900/40 shrink-0">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-orange-500" />
              <span>02 Activate &mdash; New Signups &amp; Concierge Onboarding</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Signups from the last 30 days &bull; <strong className="text-amber-600">{data?.summary.stalledActivation || 0} stalled</strong> needing 3-min Excel import concierge &bull; <strong className="text-emerald-600">{data?.summary.activatedRecent || 0} activated (5+ sales)</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setActivationFilter('stalled')}
                className={`px-2.5 py-1 rounded-md font-bold ${activationFilter === 'stalled' ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500'}`}
              >
                Stalled ({data?.summary.stalledActivation || 0})
              </button>
              <button
                type="button"
                onClick={() => setActivationFilter('all')}
                className={`px-2.5 py-1 rounded-md font-bold ${activationFilter === 'all' ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500'}`}
              >
                All 30d ({data?.activation.length || 0})
              </button>
            </div>
            <Button size="sm" variant="outline" onClick={onRefresh} disabled={loading} className="h-8 text-xs gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <th className="py-3 px-6">Store &amp; Owner</th>
                <th className="py-3 px-6">Milestone</th>
                <th className="py-3 px-6">Progress (SKUs / Sales)</th>
                <th className="py-3 px-6">Diagnostic / Attribution</th>
                <th className="py-3 px-6 text-right">Concierge Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-xs">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-16 text-center text-slate-400">
                    No {activationFilter === 'stalled' ? 'stalled ' : ''}signups found in the last 30 days.
                  </td>
                </tr>
              ) : (
                rows.map((m) => (
                  <tr key={m.businessId} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/30">
                    <td className="py-3.5 px-6">
                      <p className="font-bold text-slate-900 dark:text-white">{m.businessName}</p>
                      <p className="text-[11px] text-slate-500">{m.ownerName} &bull; <span className="font-mono">{m.ownerEmail || 'No email'}</span></p>
                      <p className="text-[10px] font-mono text-slate-400">Signed up {formatAge(m.createdAt)}</p>
                    </td>
                    <td className="py-3.5 px-6 whitespace-nowrap">
                      {m.stage === 'activated' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          <CheckCircle2 className="w-3 h-3" /> Activated
                        </span>
                      ) : m.stalled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                          <AlertTriangle className="w-3 h-3" /> Stalled ({m.stage.replace('_', ' ')})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700">
                          {m.stage.replace('_', ' ')}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-6 font-mono text-xs text-slate-700 dark:text-slate-300">
                      <strong>{m.productsCount}</strong> SKUs &bull; <strong>{m.salesCount}</strong> sales
                    </td>
                    <td className="py-3.5 px-6 max-w-sm">
                      <p className="text-xs text-slate-600 dark:text-slate-300">{m.stallReason || 'Onboarding smoothly'}</p>
                      {m.attributionSource && (
                        <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 text-[10px] font-mono font-bold">
                          Source: {m.attributionSource}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={sendingId === m.businessId || !m.ownerEmail}
                          onClick={() =>
                            dispatchLifecycleEmail(m.businessId, {
                              stage: 'activate',
                              businessId: m.businessId,
                              email: m.ownerEmail,
                              businessName: m.businessName,
                              ownerName: m.ownerName,
                            })
                          }
                          className="h-7 text-[11px] font-bold gap-1"
                        >
                          <Mail className="w-3 h-3 text-blue-500" />
                          <span>{sendingId === m.businessId ? 'Sending...' : m.lastNudgedAt ? 'Nudged ✓' : 'Email Concierge'}</span>
                        </Button>
                        {m.ownerPhone && (
                          <Button
                            size="sm"
                            onClick={() =>
                              launchWhatsApp(
                                m.ownerPhone,
                                `Hi ${m.ownerName.split(' ')[0]}, Bello from Zeneva here! Saw you just set up ${m.businessName}. Send me your Excel stock sheet or a photo of a supplier invoice right here and I'll import all your products for you in 3 minutes!`,
                              )
                            }
                            className="h-7 text-[11px] font-bold bg-[#25D366] hover:bg-[#1EBE5D] text-white gap-1"
                          >
                            <WhatsAppIcon className="w-3 h-3" />
                            <span>WA</span>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // ───────────────────────────────────────────────────────────────────────────
  // STAGE 03: CONVERSION (FAILED PAYMENTS + HOT REPLIES + AUDIT CLICKERS + PQL TRIALS)
  // ───────────────────────────────────────────────────────────────────────────
  if (stage === 'convert') {
    const rows = data?.conversion || [];
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-slate-950">
        {funnelStrip}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FFFBF7] dark:bg-orange-950/20 shrink-0">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Flame className="w-4 h-4 text-orange-600" />
              <span>03 Convert &mdash; Failed Payment Recovery, Hot Replies &amp; PQL Trials</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              <strong className="text-rose-600">{data?.summary.failedPaymentsPending || 0} failed payments</strong> &bull; <strong>{data?.summary.hotReplies || 0} hot replies</strong> &bull; <strong>{data?.summary.hotIntent || 0} audit clickers</strong> &bull; <strong>{data?.summary.pqlTrials || 0} active PQL trials</strong>.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={onRefresh} disabled={loading} className="h-8 text-xs gap-1.5 shrink-0">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Queue</span>
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <th className="py-3 px-6">Store / Prospect</th>
                <th className="py-3 px-6">Conversion Signal</th>
                <th className="py-3 px-6">Real Usage / Context</th>
                <th className="py-3 px-6 text-center">Score</th>
                <th className="py-3 px-6 text-right">Close Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-xs">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-16 text-center text-slate-400">
                    No failed payments, hot replies, audit clickers, or high-PQL trials in queue yet.
                  </td>
                </tr>
              ) : (
                rows.map((c) => {
                  const isFailedPay = c.kind === 'failed_payment';
                  return (
                    <tr
                      key={c.id}
                      className={`hover:bg-slate-50/70 dark:hover:bg-slate-900/30 ${isFailedPay ? 'bg-rose-50/30 dark:bg-rose-950/10' : ''}`}
                    >
                      <td className="py-3.5 px-6">
                        <p className="font-bold text-slate-900 dark:text-white">{c.name}</p>
                        <p className="text-[11px] font-mono text-slate-500">{c.email || 'No email'}</p>
                        <p className="text-[10px] text-slate-400">
                          {c.plan} &bull; {formatAge(c.timestamp)}
                        </p>
                        {c.receivedInbox && (
                          <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                            <Mail className="w-2.5 h-2.5 text-orange-500" />
                            Inbox: {c.receivedInbox}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isFailedPay
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : c.kind === 'hot_reply' || c.kind === 'hot_intent' || c.score >= 70
                                ? 'bg-orange-100 text-orange-800 border border-orange-200'
                                : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {c.signalLabel}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 max-w-md text-slate-600 dark:text-slate-300">
                        {c.detail}
                      </td>
                      <td className="py-3.5 px-6 text-center font-mono font-extrabold text-slate-900 dark:text-white">
                        {c.score}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openAccountBrief(c)}
                            className="h-7 text-[11px] font-bold gap-1 border-slate-200 dark:border-slate-800"
                            title="Generate 1-page AI Pre-Call Account Research Brief"
                          >
                            <FileText className="w-3 h-3 text-orange-500" />
                            <span>Brief</span>
                          </Button>
                          <Button
                            size="sm"
                            disabled={sendingId === c.id || !c.email}
                            onClick={() =>
                              dispatchLifecycleEmail(c.id, {
                                stage: isFailedPay ? 'payment_recovery' : 'convert',
                                businessId: c.businessId,
                                email: c.email,
                                businessName: c.name,
                                ownerName: c.contactName || undefined,
                                statsSummary: c.detail,
                              })
                            }
                            className={`h-7 text-[11px] font-bold gap-1 ${
                              isFailedPay
                                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900'
                            }`}
                          >
                            {isFailedPay ? <CreditCard className="w-3 h-3" /> : <Mail className="w-3 h-3" />}
                            <span>
                              {sendingId === c.id ? 'Sending...' : isFailedPay ? 'Send Recovery' : 'Send Pro Pitch'}
                            </span>
                          </Button>
                          {c.phone && (
                            <Button
                              size="sm"
                              onClick={() =>
                                launchWhatsApp(
                                  c.phone,
                                  isFailedPay
                                    ? `Hi ${(c.contactName || c.name).split(' ')[0]}, Bello from Zeneva here! Saw your ${c.plan} upgrade checkout for ${c.name} hit a quick card/bank hiccup. Want me to send our direct transfer details so we activate your account in 2 minutes?`
                                    : `Hi ${(c.contactName || c.name).split(' ')[0]}, Bello from Zeneva here! Awesome seeing ${c.name} (${c.detail}). Ready to turn on full Pro Loss Prevention & Blind Shift Balancing for your store?`,
                                )
                              }
                              className="h-7 text-[11px] font-bold bg-[#25D366] hover:bg-[#1EBE5D] text-white gap-1"
                            >
                              <WhatsAppIcon className="w-3 h-3" />
                              <span>{isFailedPay ? 'WA Retry' : 'WA'}</span>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 1-PAGE PRE-CALL ACCOUNT RESEARCH BRIEF DIALOG */}
        <Dialog open={briefDialogOpen} onOpenChange={setBriefDialogOpen}>
          <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto bg-white dark:bg-slate-950 font-zengtm zengtm-type tracking-[-0.015em]">
            <DialogHeader>
              <DialogTitle className="text-sm font-extrabold flex items-center gap-2">
                <FileText className="w-4 h-4 text-orange-500" />
                <span>AI Pre-Call Account Research Brief{activeBrief ? ` — ${activeBrief.company}` : ''}</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Live website crawl + company signals + tailored objections &amp; 3-minute Zeneva demo script.
              </DialogDescription>
            </DialogHeader>

            {loadingBriefFor && !activeBrief ? (
              <div className="py-12 text-center text-xs text-slate-400">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-orange-500" />
                Crawling live website, recent developments &amp; hiring signals...
              </div>
            ) : activeBrief ? (
              <div className="space-y-4 text-xs py-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 space-y-1">
                    <p className="text-[10px] font-bold uppercase text-slate-400">Business Model</p>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{activeBrief.businessModel}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 space-y-1">
                    <p className="text-[10px] font-bold uppercase text-slate-400">Branch Footprint &amp; Stack</p>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{activeBrief.branchFootprint}</p>
                    {activeBrief.techStack.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {activeBrief.techStack.map((t) => (
                          <span key={t} className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border text-[10px] font-mono font-bold">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {activeBrief.recentDevelopments.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-bold uppercase text-slate-400">Recent Developments &amp; Hiring Signals</p>
                    <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                      {activeBrief.recentDevelopments.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase text-orange-600">Top Operational Pain Points</p>
                  <ul className="list-disc pl-5 space-y-1 text-slate-800 dark:text-slate-200 font-medium">
                    {activeBrief.topPainPoints.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-bold uppercase text-slate-400">Likely Objections &amp; Founder Counters</p>
                  {activeBrief.likelyObjections.map((obj, i) => (
                    <div key={i} className="p-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 space-y-1">
                      <p className="font-bold text-rose-700 dark:text-rose-400">Objection: &ldquo;{obj.objection}&rdquo;</p>
                      <p className="text-emerald-700 dark:text-emerald-400">Counter: {obj.counter}</p>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/50 space-y-1.5">
                  <p className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Tailored 3-Minute Zeneva Demo Script</p>
                  <ol className="list-decimal pl-5 space-y-1 text-slate-800 dark:text-slate-200">
                    {activeBrief.demoScript3Min.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>

                <div className="p-3 rounded-xl bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200/70 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-bold uppercase text-orange-700">Recommended Call / WhatsApp Opening Line</p>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(activeBrief.recommendedOpeningLine);
                        toast({ title: 'Opening Line Copied' });
                      }}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-orange-700 hover:underline"
                    >
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                  <p className="text-slate-900 dark:text-white font-semibold italic">&ldquo;{activeBrief.recommendedOpeningLine}&rdquo;</p>
                </div>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  // ───────────────────────────────────────────────────────────────────────────
  // STAGE 04: RETENTION (48-72H RECEIPT-VELOCITY CHURN RADAR)
  // ───────────────────────────────────────────────────────────────────────────
  if (stage === 'retain') {
    const rows = (data?.retention || []).filter((r) =>
      retentionFilter === 'at_risk' ? r.riskLevel === 'critical' || r.riskLevel === 'slipping' : true,
    );
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-slate-950">
        {funnelStrip}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FFF8F8] dark:bg-rose-950/20 shrink-0">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-600" />
              <span>04 Retain &mdash; 48–72h Receipt-Velocity Churn Radar</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              <strong className="text-rose-600">{data?.summary.criticalChurn || 0} critical (0 sales 72h+)</strong> &bull; <strong className="text-amber-600">{data?.summary.slippingChurn || 0} slipping (&gt;60% drop)</strong> &bull; <strong className="text-emerald-600">{data?.summary.healthyActive || 0} healthy active</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setRetentionFilter('at_risk')}
                className={`px-2.5 py-1 rounded-md font-bold ${retentionFilter === 'at_risk' ? 'bg-rose-600 text-white' : 'text-slate-500'}`}
              >
                At-Risk ({(data?.summary.criticalChurn || 0) + (data?.summary.slippingChurn || 0)})
              </button>
              <button
                type="button"
                onClick={() => setRetentionFilter('all')}
                className={`px-2.5 py-1 rounded-md font-bold ${retentionFilter === 'all' ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500'}`}
              >
                All Active ({data?.retention.length || 0})
              </button>
            </div>
            <Button size="sm" variant="outline" onClick={onRefresh} disabled={loading} className="h-8 text-xs gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <th className="py-3 px-6">Merchant</th>
                <th className="py-3 px-6">Health Risk</th>
                <th className="py-3 px-6 text-right">3d Rate vs 14d Base</th>
                <th className="py-3 px-6">Diagnosis</th>
                <th className="py-3 px-6 text-right">Rescue Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-xs">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-16 text-center text-slate-400">
                    No {retentionFilter === 'at_risk' ? 'at-risk ' : ''}merchants detected right now.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.businessId} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/30">
                    <td className="py-3.5 px-6">
                      <p className="font-bold text-slate-900 dark:text-white">{r.businessName}</p>
                      <p className="text-[11px] text-slate-500">{r.ownerName} &bull; <span className="font-mono">{r.plan}</span></p>
                      <p className="text-[10px] font-mono text-slate-400">{r.ownerEmail || 'No email'}</p>
                    </td>
                    <td className="py-3.5 px-6 whitespace-nowrap">
                      {r.riskLevel === 'critical' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                          🔴 Critical Churn Risk
                        </span>
                      ) : r.riskLevel === 'slipping' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                          🟡 Slipping ({r.velocityDeltaPct}%)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          🟢 Healthy
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right font-mono whitespace-nowrap">
                      <strong className={r.dailyRateLast3d === 0 ? 'text-rose-600' : 'text-slate-900 dark:text-white'}>
                        {r.dailyRateLast3d}/d
                      </strong>
                      <span className="text-slate-400"> vs {r.dailyRateBaseline}/d</span>
                    </td>
                    <td className="py-3.5 px-6 max-w-sm text-slate-600 dark:text-slate-300">
                      {r.riskReason}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={sendingId === r.businessId || !r.ownerEmail}
                          onClick={() =>
                            dispatchLifecycleEmail(r.businessId, {
                              stage: 'retain',
                              businessId: r.businessId,
                              email: r.ownerEmail,
                              businessName: r.businessName,
                              ownerName: r.ownerName,
                            })
                          }
                          className="h-7 text-[11px] font-bold gap-1"
                        >
                          <Mail className="w-3 h-3 text-rose-500" />
                          <span>{sendingId === r.businessId ? 'Sending...' : r.lastRescuedAt ? 'Checked-In ✓' : 'Email Rescue'}</span>
                        </Button>
                        {r.ownerPhone && (
                          <Button
                            size="sm"
                            onClick={() =>
                              launchWhatsApp(
                                r.ownerPhone,
                                `Hi ${r.ownerName.split(' ')[0]}, Bello from Zeneva checking in! Noticed no new receipts synced from ${r.businessName} over the past couple of days — did a printer, barcode scanner, or staff issue come up? Happy to fix it right away!`,
                              )
                            }
                            className="h-7 text-[11px] font-bold bg-[#25D366] hover:bg-[#1EBE5D] text-white gap-1"
                          >
                            <WhatsAppIcon className="w-3 h-3" />
                            <span>WA Rescue</span>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // ───────────────────────────────────────────────────────────────────────────
  // STAGE 05: EXPANSION (USAGE-TRIGGERED UPSELLS + PEAK-DELIGHT REFERRALS)
  // ───────────────────────────────────────────────────────────────────────────
  const rows = data?.expansion || [];
  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-slate-950">
      {funnelStrip}
      <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F4FBF7] dark:bg-emerald-950/20 shrink-0">
        <div>
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            <span>05 Expand &mdash; Usage-Triggered Upsells &amp; Peak-Delight Referrals</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            <strong className="text-emerald-700">{data?.summary.upsellReady || 0} upsell candidates</strong> &bull; <strong className="text-orange-600">{data?.summary.referralChampions || 0} referral champions</strong> ready to share their <span className="font-mono">ZEN-XXXXXX</span> 30-day code.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={onRefresh} disabled={loading} className="h-8 text-xs gap-1.5 shrink-0">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <th className="py-3 px-6">Champion Store</th>
              <th className="py-3 px-6">Opportunity</th>
              <th className="py-3 px-6 text-right">14d Volume &amp; Scale</th>
              <th className="py-3 px-6">Trigger Reason</th>
              <th className="py-3 px-6 text-right">Expansion Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-xs">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-16 text-center text-slate-400">
                  No expansion or referral champions detected yet.
                </td>
              </tr>
            ) : (
              rows.map((e) => {
                const statsSummary = `${e.receipts14d} receipts (${e.currencySymbol}${Math.round(e.revenue14d).toLocaleString()}) in 14d`;
                return (
                  <tr key={e.businessId} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/30">
                    <td className="py-3.5 px-6">
                      <p className="font-bold text-slate-900 dark:text-white">{e.businessName}</p>
                      <p className="text-[11px] text-slate-500">{e.ownerName} &bull; <span className="font-mono">{e.plan}</span></p>
                      {e.referralCode && (
                        <span className="inline-block mt-0.5 text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                          Code: {e.referralCode}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-6 whitespace-nowrap">
                      <div className="flex flex-col gap-1">
                        {(e.opportunityType === 'upsell' || e.opportunityType === 'both') && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 w-fit">
                            <UserCheck className="w-3 h-3" /> Upsell Ready
                          </span>
                        )}
                        {(e.opportunityType === 'referral' || e.opportunityType === 'both') && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-50 text-orange-700 w-fit">
                            <Gift className="w-3 h-3" /> Referral Champion
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-6 text-right font-mono whitespace-nowrap">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {e.currencySymbol}{Math.round(e.revenue14d).toLocaleString()}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {e.receipts14d} sales &bull; {e.productsCount} SKUs &bull; {e.staffCount} staff
                      </p>
                    </td>
                    <td className="py-3.5 px-6 max-w-sm text-slate-600 dark:text-slate-300">
                      {e.reason}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {(e.opportunityType === 'upsell' || e.opportunityType === 'both') && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={sendingId === `${e.businessId}_up` || !e.ownerEmail}
                            onClick={() =>
                              dispatchLifecycleEmail(`${e.businessId}_up`, {
                                stage: 'expand_upsell',
                                businessId: e.businessId,
                                email: e.ownerEmail,
                                businessName: e.businessName,
                                ownerName: e.ownerName,
                                statsSummary,
                              })
                            }
                            className="h-7 text-[11px] font-bold"
                          >
                            {sendingId === `${e.businessId}_up` ? '...' : 'Pitch Upgrade'}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          disabled={sendingId === `${e.businessId}_ref` || !e.ownerEmail}
                          onClick={() =>
                            dispatchLifecycleEmail(`${e.businessId}_ref`, {
                              stage: 'expand_referral',
                              businessId: e.businessId,
                              email: e.ownerEmail,
                              businessName: e.businessName,
                              ownerName: e.ownerName,
                              statsSummary,
                              referralCode: e.referralCode,
                            })
                          }
                          className="h-7 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                        >
                          <Gift className="w-3 h-3" />
                          <span>{sendingId === `${e.businessId}_ref` ? '...' : 'Ask Referral'}</span>
                        </Button>
                        {e.ownerPhone && (
                          <Button
                            size="sm"
                            onClick={() =>
                              launchWhatsApp(
                                e.ownerPhone,
                                `Hi ${e.ownerName.split(' ')[0]}, huge congrats on ${e.businessName}'s growth on Zeneva (${statsSummary})! Share your referral code ${e.referralCode || 'ZEN'} (https://zeneva.space/signup?ref=${e.referralCode || ''}) with 1 fellow store owner — you both get 30 free days automatically!`,
                              )
                            }
                            className="h-7 text-[11px] font-bold bg-[#25D366] hover:bg-[#1EBE5D] text-white"
                          >
                            <WhatsAppIcon className="w-3 h-3" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

