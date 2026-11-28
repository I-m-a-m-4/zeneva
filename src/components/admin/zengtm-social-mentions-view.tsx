'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Filter,
  Globe,
  Loader2,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Bookmark,
  Trash2,
  Wand2,
  Play,
  Link2,
  ShieldCheck,
  Flame,
  Swords,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export type SocialChannel =
  | 'x'
  | 'reddit'
  | 'nairaland'
  | 'linkedin'
  | 'quora'
  | 'facebook'
  | 'youtube_tiktok'
  | 'reviews_apps';

export type SocialMentionStatus = 'new' | 'saved' | 'replied' | 'dismissed';
export type SocialReplyTone = 'helpful_peer' | 'founder_direct' | 'play_store_cta';
export type SocialLinkMode = 'play_store' | 'website' | 'both' | 'no_link';

export type SocialOpportunityType =
  | 'asking_recommendation'
  | 'competitor_complaint'
  | 'pain_point_vent'
  | 'seo_aeo_thread'
  | 'general_discussion';

export interface SocialMentionItem {
  id: string;
  url: string;
  domain: string;
  channel: SocialChannel;
  title: string;
  snippet: string;
  authorHandle: string | null;
  communityLabel: string | null;
  publishedDate: string | null;
  sourceEngine: 'keenable' | 'exa' | 'tavily';
  playbookId: string;
  queryUsed: string;
  intentScore: number;
  opportunityType: SocialOpportunityType;
  matchedSignals: string[];
  suggestedReply: string;
  replyTone: SocialReplyTone;
  linkMode: SocialLinkMode;
  status: SocialMentionStatus;
  repliedAt: string | null;
  discoveredAt: string;
  updatedAt: string;
}

export interface SocialPlaybookOption {
  id: string;
  label: string;
  description: string;
  defaultQuery: string;
}

const DEFAULT_PLAYBOOKS: SocialPlaybookOption[] = [
  {
    id: 'buying_pos',
    label: 'Asking for POS / Inventory App',
    description: 'Shop & supermarket owners actively asking for POS or stock software recommendations',
    defaultQuery: 'best POS inventory software supermarket pharmacy shop recommend',
  },
  {
    id: 'staff_theft',
    label: 'Staff Theft & Stock Leakage',
    description: 'Retailers venting about cashier fraud, missing stock, or manual book errors',
    defaultQuery: 'staff stealing shop inventory cashier fraud missing stock retail business',
  },
  {
    id: 'offline_pos',
    label: 'Offline POS & Network Downtime',
    description: 'Merchants frustrated when internet goes down and stops checkout or receipts',
    defaultQuery: 'offline POS app works without internet retail shop receipt printer',
  },
  {
    id: 'competitor_switch',
    label: 'Competitor Frustration & Alternatives',
    description: 'People complaining about Bumpa, Loyverse, Kippa, Square, QuickBooks, or Vend',
    defaultQuery: 'Bumpa OR Loyverse OR Kippa OR Square OR QuickBooks alternative frustrated expensive',
  },
  {
    id: 'nigeria_retail',
    label: 'Nigeria & Africa Retail Owners',
    description: 'Nigerian, Ghanaian, Kenyan, and South African shop owners discussing store ops',
    defaultQuery: 'Nigeria Lagos Abuja supermarket pharmacy boutique inventory POS app software',
  },
  {
    id: 'whatsapp_orders',
    label: 'WhatsApp & Storefront Selling',
    description: 'Merchants managing WhatsApp orders, invoices, and customer debt ledgers',
    defaultQuery: 'manage WhatsApp orders invoice inventory app small business retail',
  },
];

const CHANNEL_META: Record<
  SocialChannel,
  { label: string; short: string; badgeCls: string; dotCls: string }
> = {
  x: {
    label: 'X / Twitter',
    short: 'X / Twitter',
    badgeCls:
      'bg-slate-900 text-white border-slate-800 dark:bg-zinc-100 dark:text-zinc-900 dark:border-zinc-200',
    dotCls: 'bg-slate-900 dark:bg-white',
  },
  reddit: {
    label: 'Reddit',
    short: 'Reddit',
    badgeCls:
      'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60',
    dotCls: 'bg-orange-600',
  },
  nairaland: {
    label: 'Nairaland',
    short: 'Nairaland',
    badgeCls:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
    dotCls: 'bg-emerald-600',
  },
  linkedin: {
    label: 'LinkedIn',
    short: 'LinkedIn',
    badgeCls:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60',
    dotCls: 'bg-sky-600',
  },
  quora: {
    label: 'Quora',
    short: 'Quora',
    badgeCls:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
    dotCls: 'bg-rose-600',
  },
  facebook: {
    label: 'Facebook',
    short: 'Facebook',
    badgeCls:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
    dotCls: 'bg-blue-600',
  },
  youtube_tiktok: {
    label: 'YouTube & TikTok',
    short: 'YT / TikTok',
    badgeCls:
      'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-300 dark:border-fuchsia-800/60',
    dotCls: 'bg-fuchsia-600',
  },
  reviews_apps: {
    label: 'App & Review Threads',
    short: 'Reviews / Play',
    badgeCls:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
    dotCls: 'bg-amber-500',
  },
};

const ALL_CHANNELS: SocialChannel[] = [
  'x',
  'reddit',
  'nairaland',
  'linkedin',
  'quora',
  'facebook',
  'youtube_tiktok',
  'reviews_apps',
];

const OPPORTUNITY_META: Record<SocialOpportunityType, { label: string; cls: string }> = {
  asking_recommendation: {
    label: 'Asking for Recommendation',
    cls: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300',
  },
  competitor_complaint: {
    label: 'Competitor Frustration',
    cls: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300',
  },
  pain_point_vent: {
    label: 'Retail Pain Vent',
    cls: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300',
  },
  seo_aeo_thread: {
    label: 'Evergreen SEO / AEO Thread',
    cls: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  general_discussion: {
    label: 'Community Discussion',
    cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300',
  },
};

interface ZenGtmSocialMentionsViewProps {
  items: SocialMentionItem[];
  playbooks?: SocialPlaybookOption[];
  loading: boolean;
  scanning: boolean;
  searchQuery?: string;
  onScan: (params: {
    playbookId: string;
    customQuery: string;
    channels: SocialChannel[];
    region: 'africa' | 'global' | 'both';
    linkMode: SocialLinkMode;
    tone: SocialReplyTone;
  }) => Promise<void>;
  onDraftReply: (params: {
    id: string;
    tone: SocialReplyTone;
    linkMode: SocialLinkMode;
  }) => Promise<string | null>;
  onUpdateStatus: (params: {
    id: string;
    status?: SocialMentionStatus;
    suggestedReply?: string;
  }) => Promise<void>;
  onRefresh: () => void;
}

export function ZenGtmSocialMentionsView({
  items,
  playbooks = DEFAULT_PLAYBOOKS,
  loading,
  scanning,
  searchQuery = '',
  onScan,
  onDraftReply,
  onUpdateStatus,
  onRefresh,
}: ZenGtmSocialMentionsViewProps) {
  const [selectedPlaybookId, setSelectedPlaybookId] = useState<string>('buying_pos');
  const [customQuery, setCustomQuery] = useState<string>('');
  const [selectedScanChannels, setSelectedScanChannels] = useState<SocialChannel[]>([
    'x',
    'reddit',
    'nairaland',
    'quora',
    'linkedin',
    'facebook',
    'youtube_tiktok',
    'reviews_apps',
  ]);
  const [region, setRegion] = useState<'africa' | 'global' | 'both'>('both');
  const [defaultLinkMode, setDefaultLinkMode] = useState<SocialLinkMode>('play_store');
  const [defaultTone, setDefaultTone] = useState<SocialReplyTone>('helpful_peer');

  const [statusFilter, setStatusFilter] = useState<SocialMentionStatus | 'all'>('new');
  const [channelFilter, setChannelFilter] = useState<SocialChannel | 'all'>('all');
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [cardTone, setCardTone] = useState<Record<string, SocialReplyTone>>({});
  const [cardLinkMode, setCardLinkMode] = useState<Record<string, SocialLinkMode>>({});
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const toggleScanChannel = (ch: SocialChannel) => {
    setSelectedScanChannels((prev) =>
      prev.includes(ch)
        ? prev.length > 1
          ? prev.filter((c) => c !== ch)
          : prev
        : [...prev, ch],
    );
  };

  const counts = useMemo(() => {
    const byStatus: Record<SocialMentionStatus, number> = {
      new: 0,
      saved: 0,
      replied: 0,
      dismissed: 0,
    };
    const byChannel: Record<SocialChannel, number> = {
      x: 0,
      reddit: 0,
      nairaland: 0,
      linkedin: 0,
      quora: 0,
      facebook: 0,
      youtube_tiktok: 0,
      reviews_apps: 0,
    };
    for (const item of items) {
      byStatus[item.status] = (byStatus[item.status] || 0) + 1;
      if (statusFilter === 'all' || item.status === statusFilter) {
        byChannel[item.channel] = (byChannel[item.channel] || 0) + 1;
      }
    }
    return { byStatus, byChannel };
  }, [items, statusFilter]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (channelFilter !== 'all' && item.channel !== channelFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.snippet} ${item.url} ${item.communityLabel || ''} ${item.authorHandle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, channelFilter, searchQuery]);

  const handleRunScan = async () => {
    await onScan({
      playbookId: selectedPlaybookId,
      customQuery: customQuery.trim(),
      channels: selectedScanChannels,
      region,
      linkMode: defaultLinkMode,
      tone: defaultTone,
    });
    setStatusFilter('new');
  };

  const handleCopy = async (id: string, text: string, openUrl?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      // Fallback ignored if clipboard permission blocked
    }
    if (openUrl) {
      window.open(openUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleRegenerate = async (item: SocialMentionItem, nextTone?: SocialReplyTone, nextLinkMode?: SocialLinkMode) => {
    const tone = nextTone || cardTone[item.id] || item.replyTone || defaultTone;
    const linkMode = nextLinkMode || cardLinkMode[item.id] || item.linkMode || defaultLinkMode;
    setCardTone((p) => ({ ...p, [item.id]: tone }));
    setCardLinkMode((p) => ({ ...p, [item.id]: linkMode }));
    setDraftingId(item.id);
    try {
      const drafted = await onDraftReply({ id: item.id, tone, linkMode });
      if (drafted) {
        setDraftEdits((p) => ({ ...p, [item.id]: drafted }));
      }
    } finally {
      setDraftingId(null);
    }
  };

  const handleStatusChange = async (item: SocialMentionItem, status: SocialMentionStatus) => {
    setUpdatingId(item.id);
    try {
      await onUpdateStatus({
        id: item.id,
        status,
        suggestedReply: draftEdits[item.id] ?? item.suggestedReply,
      });
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* HERO COMMAND DECK */}
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-orange-100 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400">
                <Megaphone className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Social Mentions &amp; Community Thread Radar</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-800/60 px-2 py-0.5 text-[10px] font-bold text-orange-700 dark:text-orange-300">
                    Keenable + Exa + Tavily + AI Replies
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Discover live X/Twitter threads, Reddit posts, Nairaland topics, Quora questions &amp; comments where merchants need Zeneva — copy an AI-crafted reply &amp; jump straight into the thread.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={loading || scanning}
              className="h-8 text-xs gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Reload Saved</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleRunScan}
              disabled={scanning}
              className="h-8 text-xs font-bold bg-[#F47125] hover:bg-[#e06016] text-white gap-1.5 shadow-2xs"
            >
              {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{scanning ? 'Scanning Social Web...' : 'Scan Live Threads'}</span>
            </Button>
          </div>
        </div>

        {/* PLAYBOOK PRESET CHIPS */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-orange-500" />
            <span>1-Click Intent Playbooks</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {playbooks.map((pb) => {
              const active = selectedPlaybookId === pb.id && !customQuery.trim();
              return (
                <button
                  key={pb.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlaybookId(pb.id);
                    setCustomQuery('');
                  }}
                  className={`text-left rounded-xl border px-3 py-2 transition-all ${
                    active
                      ? 'border-orange-400 bg-orange-50/70 dark:bg-orange-950/30 dark:border-orange-700 shadow-2xs'
                      : 'border-slate-200/80 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 bg-[#FCFCFC] dark:bg-zinc-900/40'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                    <span className="truncate">{pb.label}</span>
                    {active && <span className="h-2 w-2 rounded-full bg-orange-500 shrink-0" />}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 line-clamp-1 mt-0.5">
                    {pb.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* CUSTOM QUERY + REGION + REPLY DEFAULTS */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 pt-1">
          <div className="lg:col-span-5 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={customQuery}
              onChange={(e) => setCustomQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !scanning) void handleRunScan();
              }}
              placeholder="Optional custom topic (e.g. 'supermarket POS Nigeria', 'Bumpa alternative', 'cashier stealing')..."
              className="pl-8 h-9 text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 rounded-xl"
            />
          </div>

          <div className="lg:col-span-3 flex items-center gap-1 bg-slate-100/80 dark:bg-zinc-900 p-1 rounded-xl">
            {(['both', 'africa', 'global'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRegion(r)}
                className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-bold transition-all ${
                  region === r
                    ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
                }`}
              >
                {r === 'africa' ? 'NG & Africa' : r === 'global' ? 'Global' : 'NG + Global'}
              </button>
            ))}
          </div>

          <div className="lg:col-span-4 flex items-center gap-1 bg-slate-100/80 dark:bg-zinc-900 p-1 rounded-xl">
            <span className="px-2 text-[10px] font-bold text-slate-400 uppercase hidden sm:inline">Link:</span>
            {(
              [
                ['play_store', 'Play Store'],
                ['website', 'zeneva.space'],
                ['both', 'Both'],
                ['no_link', 'No Link'],
              ] as Array<[SocialLinkMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setDefaultLinkMode(mode)}
                className={`flex-1 py-1 px-1.5 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap ${
                  defaultLinkMode === mode
                    ? 'bg-orange-600 text-white shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* TARGET CHANNELS TO SCAN */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-zinc-800/80">
          <span className="text-[11px] font-bold text-slate-400 mr-1">Channels to Scan:</span>
          {ALL_CHANNELS.map((ch) => {
            const selected = selectedScanChannels.includes(ch);
            return (
              <button
                key={ch}
                type="button"
                onClick={() => toggleScanChannel(ch)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-all ${
                  selected
                    ? 'border-slate-900 bg-slate-900 text-white dark:bg-white dark:text-zinc-900 dark:border-white'
                    : 'border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400 bg-white dark:bg-zinc-950 hover:border-slate-300'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${selected ? 'bg-orange-400' : CHANNEL_META[ch].dotCls}`} />
                <span>{CHANNEL_META[ch].short}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setSelectedScanChannels(ALL_CHANNELS)}
            className="text-[11px] font-bold text-orange-600 hover:underline ml-1"
          >
            Select All
          </button>
        </div>
      </div>

      {/* STATUS & CHANNEL FILTER BAR */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111113] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ['new', 'To Mention', counts.byStatus.new],
              ['saved', 'Saved', counts.byStatus.saved],
              ['replied', 'Mentioned', counts.byStatus.replied],
              ['dismissed', 'Dismissed', counts.byStatus.dismissed],
              ['all', 'All', items.length],
            ] as Array<[SocialMentionStatus | 'all', string, number]>
          ).map(([st, label, cnt]) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                statusFilter === st
                  ? st === 'replied'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900'
                  : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-900'
              }`}
            >
              <span>{label}</span>
              <span className="text-[10px] font-mono opacity-75">({cnt})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Filter className="w-3.5 h-3.5 text-slate-400 mr-1" />
          <button
            type="button"
            onClick={() => setChannelFilter('all')}
            className={`px-2 py-1 rounded-md text-[11px] font-bold ${
              channelFilter === 'all'
                ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300'
                : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-900'
            }`}
          >
            All Channels
          </button>
          {ALL_CHANNELS.filter((ch) => counts.byChannel[ch] > 0).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannelFilter(channelFilter === ch ? 'all' : ch)}
              className={`px-2 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 ${
                channelFilter === ch
                  ? 'bg-orange-600 text-white'
                  : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-900'
              }`}
            >
              <span>{CHANNEL_META[ch].short}</span>
              <span className="font-mono text-[10px] opacity-75">({counts.byChannel[ch]})</span>
            </button>
          ))}
        </div>
      </div>

      {/* FEED LIST */}
      {loading && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-12 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-orange-500 mx-auto mb-2" />
          <p className="text-xs font-semibold text-slate-500">Loading saved social threads &amp; mention radar...</p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-orange-100 dark:bg-orange-950/50 text-orange-600 flex items-center justify-center mx-auto">
            <Megaphone className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {items.length === 0
                ? 'No social threads scanned yet'
                : 'No threads match this status/channel filter'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {items.length === 0
                ? 'Pick an intent playbook above (or enter any keyword/competitor) and click "Scan Live Threads" to hunt X/Twitter threads, Reddit posts, Nairaland discussions, Quora Q&As, and app reviews using your Keenable, Exa & Tavily APIs.'
                : 'Switch filter tabs above or run a fresh scan to pull new conversations.'}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={handleRunScan}
            disabled={scanning}
            className="bg-[#F47125] hover:bg-[#e06016] text-white text-xs font-bold gap-1.5"
          >
            {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{scanning ? 'Scanning...' : 'Run First Social Scan'}</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filteredItems.map((item) => {
            const chMeta = CHANNEL_META[item.channel] || CHANNEL_META.x;
            const oppMeta = OPPORTUNITY_META[item.opportunityType] || OPPORTUNITY_META.general_discussion;
            const replyText = draftEdits[item.id] ?? item.suggestedReply;
            const activeTone = cardTone[item.id] || item.replyTone || defaultTone;
            const activeLinkMode = cardLinkMode[item.id] || item.linkMode || defaultLinkMode;
            const isDrafting = draftingId === item.id;
            const isUpdating = updatingId === item.id;

            return (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-4 shadow-2xs hover:border-orange-300 dark:hover:border-orange-800/70 transition-all space-y-3"
              >
                {/* TOP META STRIP */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${chMeta.badgeCls}`}
                    >
                      {chMeta.label}
                    </span>

                    {item.communityLabel && (
                      <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                        {item.communityLabel}
                      </span>
                    )}

                    {item.authorHandle && (
                      <span className="inline-flex items-center rounded-md bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-zinc-400">
                        {item.authorHandle}
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${oppMeta.cls}`}
                    >
                      {item.opportunityType === 'competitor_complaint' ? (
                        <Swords className="w-3 h-3" />
                      ) : (
                        <Flame className="w-3 h-3" />
                      )}
                      {oppMeta.label}
                    </span>

                    <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-zinc-900 px-1.5 py-0.5 text-[10px] font-mono uppercase text-slate-500">
                      via {item.sourceEngine}
                    </span>

                    {item.publishedDate && (
                      <span className="text-[11px] text-slate-400 font-mono">
                        {item.publishedDate.slice(0, 10)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold font-mono ${
                        item.intentScore >= 85
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : item.intentScore >= 70
                            ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300'
                      }`}
                    >
                      Intent {item.intentScore}/100
                    </span>

                    {item.status === 'replied' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-bold">
                        <CheckCircle2 className="w-3 h-3" />
                        Mentioned
                      </span>
                    )}
                  </div>
                </div>

                {/* THREAD TITLE & SNIPPET */}
                <div className="space-y-1">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex items-start gap-1.5 text-sm font-bold text-slate-900 dark:text-white hover:text-orange-600 dark:hover:text-orange-400 transition-colors"
                  >
                    <span>{item.title}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
                  </a>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed bg-[#F9F8F6] dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800/80 rounded-xl px-3 py-2">
                    {item.snippet}
                  </p>

                  {item.matchedSignals.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {item.matchedSignals.map((sig) => (
                        <span
                          key={sig}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-zinc-900 border border-slate-200/70 dark:border-zinc-800 rounded-md px-2 py-0.5"
                        >
                          <ShieldCheck className="w-2.5 h-2.5 text-orange-500" />
                          {sig}
                        </span>
                      ))}
                      <span className="text-[10px] font-mono text-slate-400 truncate max-w-md ml-auto">
                        {item.url}
                      </span>
                    </div>
                  )}
                </div>

                {/* EDITABLE AI REPLY STUDIO */}
                <div className="rounded-xl border border-orange-200/70 dark:border-orange-900/40 bg-orange-50/30 dark:bg-orange-950/10 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 flex items-center gap-1">
                        <MessageSquare className="w-3.5 h-3.5 text-orange-600" />
                        <span>Suggested Reply</span>
                      </span>

                      <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg p-0.5">
                        {(
                          [
                            ['helpful_peer', 'Peer'],
                            ['founder_direct', 'Founder'],
                            ['play_store_cta', 'Play Store CTA'],
                          ] as Array<[SocialReplyTone, string]>
                        ).map(([t, lbl]) => (
                          <button
                            key={t}
                            type="button"
                            disabled={isDrafting}
                            onClick={() => handleRegenerate(item, t, activeLinkMode)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-all ${
                              activeTone === t
                                ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900'
                                : 'text-slate-500 hover:text-slate-900 dark:text-zinc-400'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg p-0.5">
                        <Link2 className="w-3 h-3 text-slate-400 ml-1" />
                        {(
                          [
                            ['play_store', 'Play'],
                            ['website', 'Web'],
                            ['no_link', 'No Link'],
                          ] as Array<[SocialLinkMode, string]>
                        ).map(([lm, lbl]) => (
                          <button
                            key={lm}
                            type="button"
                            disabled={isDrafting}
                            onClick={() => handleRegenerate(item, activeTone, lm)}
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-all ${
                              activeLinkMode === lm
                                ? 'bg-orange-600 text-white'
                                : 'text-slate-500 hover:text-slate-900 dark:text-zinc-400'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isDrafting}
                      onClick={() => handleRegenerate(item)}
                      className="h-7 px-2 text-[11px] font-bold text-orange-700 hover:text-orange-800 hover:bg-orange-100/70 gap-1"
                    >
                      {isDrafting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Wand2 className="w-3 h-3" />
                      )}
                      <span>{isDrafting ? 'Crafting with AI...' : 'Rewrite with AI'}</span>
                    </Button>
                  </div>

                  <Textarea
                    value={replyText}
                    onChange={(e) =>
                      setDraftEdits((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    rows={item.channel === 'x' ? 2 : 3}
                    className="text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 rounded-lg resize-none leading-relaxed"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => handleCopy(item.id, replyText, item.url)}
                        className="h-7 text-[11px] font-bold bg-[#F47125] hover:bg-[#e06016] text-white gap-1.5"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <ExternalLink className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedId === item.id ? 'Copied & Opened!' : 'Copy Reply & Open Thread'}</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleCopy(item.id, replyText)}
                        className="h-7 text-[11px] font-semibold gap-1"
                      >
                        {copiedId === item.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        <span>Copy Only</span>
                      </Button>

                      {item.channel === 'x' && (
                        <span
                          className={`text-[10px] font-mono ${
                            replyText.length > 280 ? 'text-rose-600 font-bold' : 'text-slate-400'
                          }`}
                        >
                          {replyText.length}/280 chars
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {item.status !== 'replied' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => handleStatusChange(item, 'replied')}
                          className="h-7 text-[11px] font-bold border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark Mentioned</span>
                        </Button>
                      )}

                      {item.status !== 'saved' && item.status !== 'replied' && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => handleStatusChange(item, 'saved')}
                          className="h-7 px-2 text-[11px] text-slate-600 hover:text-slate-900 gap-1"
                          title="Save for later"
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Save</span>
                        </Button>
                      )}

                      {item.status !== 'dismissed' && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => handleStatusChange(item, 'dismissed')}
                          className="h-7 px-2 text-[11px] text-slate-400 hover:text-rose-600 gap-1"
                          title="Dismiss irrelevant thread"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

