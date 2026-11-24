'use client';

import React, { useState } from 'react';
import {
  Sparkles,
  Instagram,
  Globe,
  Mail,
  MessageCircle,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  Send,
  RefreshCw,
  Search,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface LookalikeSeedProfile {
  rawInput: string;
  handle: string | null;
  instagramUrl: string | null;
  websiteUrl: string | null;
  businessName: string;
  niche: string;
  priceTier: string;
  location: string;
  products: string[];
  lookalikeKeywords: string[];
  socialProofPitch: string;
}

export interface LookalikeLead {
  company: string;
  domain: string;
  url: string;
  instagram: string | null;
  instagramUrl: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  location: string;
  similarityScore: number;
  matchReason: string;
  sourceEngine: 'exa_similar' | 'exa_neural' | 'keenable_ig' | 'keenable_web';
  snippet: string;
  tailoredOpener: string;
}

export interface LookalikeSearchRecord {
  id: string;
  seedInput: string;
  scope: 'local' | 'global' | 'both';
  includeClientName: boolean;
  createdAt: string;
  profile: LookalikeSeedProfile;
  lookalikes: LookalikeLead[];
}

interface ZenGtmLookalikeViewProps {
  runs: LookalikeSearchRecord[];
  activeRun: LookalikeSearchRecord | null;
  loading: boolean;
  scanning: boolean;
  activeCampaignId: string;
  activeCampaignTitle: string;
  onSelectRun: (run: LookalikeSearchRecord) => void;
  onRunClone: (params: {
    seedInput: string;
    scope: 'local' | 'global' | 'both';
    includeClientName: boolean;
    customHint: string;
  }) => Promise<void>;
  onPushLookalike: (lead: LookalikeLead, seedBusinessName: string, seedNiche: string) => Promise<void>;
  onRefresh: () => void;
}

const ENGINE_META: Record<LookalikeLead['sourceEngine'], { label: string; cls: string }> = {
  exa_similar: {
    label: 'Exa Neural Twin',
    cls: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/30 dark:text-violet-300 dark:border-violet-800/50',
  },
  keenable_ig: {
    label: 'IG Lookalike',
    cls: 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/30 dark:text-pink-300 dark:border-pink-800/50',
  },
  exa_neural: {
    label: 'Exa Niche',
    cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-300 dark:border-blue-800/50',
  },
  keenable_web: {
    label: 'Web Storefront',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800/50',
  },
};

export function ZenGtmLookalikeView({
  runs,
  activeRun,
  loading,
  scanning,
  activeCampaignTitle,
  onSelectRun,
  onRunClone,
  onPushLookalike,
  onRefresh,
}: ZenGtmLookalikeViewProps) {
  const [seedInput, setSeedInput] = useState('');
  const [customHint, setCustomHint] = useState('');
  const [scope, setScope] = useState<'local' | 'global' | 'both'>('both');
  const [includeClientName, setIncludeClientName] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'whatsapp' | 'email' | 'instagram'>('all');
  const [copiedPitch, setCopiedPitch] = useState(false);
  const [pushingDomain, setPushingDomain] = useState<string | null>(null);
  const [pushedSet, setPushedSet] = useState<Set<string>>(new Set());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seedInput.trim() || scanning) return;
    await onRunClone({
      seedInput: seedInput.trim(),
      scope,
      includeClientName,
      customHint: customHint.trim(),
    });
  };

  const handlePush = async (lead: LookalikeLead) => {
    if (!activeRun) return;
    const key = lead.domain || lead.url;
    setPushingDomain(key);
    try {
      await onPushLookalike(lead, activeRun.profile.businessName, activeRun.profile.niche);
      setPushedSet((prev) => new Set(prev).add(key));
    } finally {
      setPushingDomain(null);
    }
  };

  const filteredLookalikes = (activeRun?.lookalikes || []).filter((l) => {
    if (filterMode === 'whatsapp') return Boolean(l.whatsapp);
    if (filterMode === 'email') return Boolean(l.email);
    if (filterMode === 'instagram') return Boolean(l.instagram);
    return true;
  });

  const waCount = (activeRun?.lookalikes || []).filter((l) => Boolean(l.whatsapp)).length;
  const emailCount = (activeRun?.lookalikes || []).filter((l) => Boolean(l.email)).length;
  const igCount = (activeRun?.lookalikes || []).filter((l) => Boolean(l.instagram)).length;

  return (
    <div className="space-y-4">
      {/* Seed Client Input Panel */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400">
                <Sparkles className="w-3.5 h-3.5" />
              </span>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white tracking-tight">
                Instagram &amp; Paying-Client Lookalike Cloner
              </h2>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800/50">
                Exa /findSimilar + Keenable + Firecrawl + Groq • $0 Extra
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Paste any paying client&apos;s Instagram handle, IG link, or website to clone their exact buyer DNA and extract high-converting lookalike storefronts with live WhatsApp &amp; email.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={loading}
            className="h-7 text-[11px] gap-1.5"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh History
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-6 relative">
              <Instagram className="w-3.5 h-3.5 text-pink-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                placeholder="@client_instagram or https://instagram.com/... or clientstore.com"
                className="pl-8 h-9 text-xs bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="md:col-span-4 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={customHint}
                onChange={(e) => setCustomHint(e.target.value)}
                placeholder="Optional hint (e.g. skincare store in Abuja)"
                className="pl-8 h-9 text-xs bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="md:col-span-2">
              <Button
                type="submit"
                disabled={scanning || !seedInput.trim()}
                className="w-full h-9 text-xs font-medium bg-orange-600 hover:bg-orange-700 text-white gap-1.5"
              >
                {scanning ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Cloning...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Find Lookalikes
                  </>
                )}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {/* Scope Toggle */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500 font-medium mr-1">Market Scope:</span>
              {(['local', 'both', 'global'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setScope(opt)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors border ${
                    scope === opt
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900'
                  }`}
                >
                  {opt === 'local' ? 'Same Market' : opt === 'global' ? 'Global' : 'Local + Global'}
                </button>
              ))}
            </div>

            {/* Social-Proof Privacy Toggle */}
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeClientName}
                onChange={(e) => setIncludeClientName(e.target.checked)}
                className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
              />
              <span>Name-drop this client in opener (leave unchecked to anonymize as &quot;a similar store&quot;)</span>
            </label>
          </div>
        </form>

        {/* Saved Clone History Pills */}
        {runs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] text-slate-400 font-medium mr-1">Saved Clones:</span>
            {runs.map((r) => {
              const isSelected = activeRun?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectRun(r)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-orange-50 text-orange-700 border-orange-300 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-700'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300 dark:bg-slate-950 dark:text-slate-400 dark:border-slate-800'
                  }`}
                >
                  <span>{r.profile.businessName}</span>
                  <span className="text-[10px] font-mono opacity-75">({r.lookalikes.length})</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Active Clone DNA & Results */}
      {activeRun ? (
        <div className="space-y-4">
          {/* Extracted Seed DNA Card */}
          <div className="bg-slate-50/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-orange-600 dark:text-orange-400">
                    Cloned Buyer DNA
                  </span>
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {activeRun.profile.businessName}
                  </span>
                  {activeRun.profile.handle && (
                    <a
                      href={activeRun.profile.instagramUrl || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-pink-600 hover:underline inline-flex items-center gap-1"
                    >
                      <Instagram className="w-3 h-3" />
                      {activeRun.profile.handle}
                    </a>
                  )}
                  {activeRun.profile.websiteUrl && (
                    <a
                      href={activeRun.profile.websiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
                    >
                      <Globe className="w-3 h-3" />
                      Website ↗
                    </a>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-medium text-slate-800 dark:text-slate-100">{activeRun.profile.niche}</span>
                  {' • '}
                  {activeRun.profile.priceTier}
                  {' • '}
                  {activeRun.profile.location}
                </p>
                {activeRun.profile.products.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {activeRun.profile.products.map((prod, idx) => (
                      <span
                        key={idx}
                        className="text-[10px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        {prod}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Ready Social-Proof Opener */}
              <div className="flex-1 min-w-[260px] max-w-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    High-Trust Lookalike Opener
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(activeRun.profile.socialProofPitch);
                      setCopiedPitch(true);
                      setTimeout(() => setCopiedPitch(false), 1800);
                    }}
                    className="text-[10px] text-slate-500 hover:text-slate-900 inline-flex items-center gap-1"
                  >
                    {copiedPitch ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedPitch ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {activeRun.profile.socialProofPitch}
                </p>
              </div>
            </div>
          </div>

          {/* Filter Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All Lookalikes (${activeRun.lookalikes.length})` },
                  { id: 'whatsapp', label: `Has WhatsApp (${waCount})` },
                  { id: 'email', label: `Has Email (${emailCount})` },
                  { id: 'instagram', label: `Instagram (${igCount})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilterMode(pill.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                    filterMode === pill.id
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Pushing auto-verifies email over Port 443 and routes into <strong className="text-slate-700 dark:text-slate-200">{activeCampaignTitle}</strong></span>
            </div>
          </div>

          {/* Lookalike Accounts List */}
          {filteredLookalikes.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
              <p className="text-xs text-slate-500">No lookalikes match this filter yet. Try switching to &quot;All Lookalikes&quot; or re-running with a niche hint.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredLookalikes.map((lead, idx) => {
                const key = lead.domain || lead.url;
                const engine = ENGINE_META[lead.sourceEngine] || ENGINE_META.keenable_web;
                const isPushed = pushedSet.has(key);
                const isPushing = pushingDomain === key;
                const waUrl = lead.whatsapp
                  ? `https://wa.me/${lead.whatsapp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(lead.tailoredOpener)}`
                  : null;

                return (
                  <div
                    key={`${key}_${idx}`}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-orange-300 dark:hover:border-orange-700/60 transition-colors"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {lead.company}
                            </h3>
                            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800/50">
                              {lead.similarityScore}% match
                            </span>
                            <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${engine.cls}`}>
                              {engine.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {lead.matchReason} • {lead.location}
                          </p>
                        </div>
                        <a
                          href={lead.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] text-slate-400 hover:text-orange-600 inline-flex items-center gap-0.5 shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {lead.snippet}
                      </p>

                      {/* Extracted Live Contact Chips */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {lead.email && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/30 dark:text-blue-300 dark:border-blue-800/50">
                            <Mail className="w-3 h-3" />
                            {lead.email}
                          </span>
                        )}
                        {lead.whatsapp && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800/50">
                            <MessageCircle className="w-3 h-3" />
                            +{lead.whatsapp}
                          </span>
                        )}
                        {lead.instagram && (
                          <a
                            href={lead.instagramUrl || `https://www.instagram.com/${lead.instagram.replace(/^@/, '')}/`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-pink-50 text-pink-700 border border-pink-200 hover:bg-pink-100 dark:bg-pink-950/30 dark:text-pink-300 dark:border-pink-800/50"
                          >
                            <Instagram className="w-3 h-3" />
                            {lead.instagram}
                          </a>
                        )}
                        {!lead.email && !lead.whatsapp && !lead.instagram && (
                          <span className="text-[11px] text-slate-400 italic">No direct contact published yet — visit storefront link</span>
                        )}
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-[11px] font-mono text-slate-400 truncate max-w-[180px]">
                        {lead.domain}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {waUrl && (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
                          >
                            <MessageCircle className="w-3 h-3" />
                            WA Pitch
                          </a>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant={isPushed ? 'outline' : 'default'}
                          disabled={isPushing || isPushed}
                          onClick={() => handlePush(lead)}
                          className={`h-7 text-[11px] gap-1 ${
                            isPushed
                              ? 'border-emerald-300 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/30'
                              : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900'
                          }`}
                        >
                          {isPushing ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : isPushed ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          {isPushed ? 'Pushed & Verified' : `Push to ${activeCampaignTitle.split(' ')[0]}`}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-orange-600 flex items-center justify-center mx-auto">
            <Instagram className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Clone Your Best Paying Client in 10 Seconds
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            Enter any paying customer&apos;s Instagram handle (e.g. <code className="font-mono text-slate-700 dark:text-slate-300">@fruitylife</code>) or store URL above. ZenGTM will extract their niche DNA, discover neural lookalike stores via Exa + Keenable, pull live WhatsApp &amp; email, and verify them automatically.
          </p>
        </div>
      )}
    </div>
  );
}

