'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { adminAuthFetch } from '@/lib/admin-auth-fetch';
import {
  CheckCircle2,
  Sparkles,
  Bot,
  Send,
  RefreshCw,
  Search,
  Zap,
  Mail,
  Building2,
  MessageSquare,
  Check,
  X,
  ShieldAlert,
  Users,
  Plus,
  ArrowUpRight,
  Download,
  ChevronDown,
  Settings,
  FlaskConical,
  Cpu,
  Trophy,
  Play,
  Pause,
  Radio,
  Code2,
  Eye,
  Swords,
  FileText,
  Briefcase,
  Copy,
  BarChart3,
  Upload,
  Smartphone,
  AlertTriangle,
  Square,
  Pencil,
  Megaphone,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { downloadCsv } from '@/lib/csv';
import { WhatsAppIcon, getCleanWhatsAppDigits } from '@/components/admin/user-detail/whatsapp-intelligence';
import {
  ZenGtmLifecycleViews,
  type LifecycleData,
  type AccountResearchBrief,
} from '@/components/admin/zengtm-lifecycle-views';
import {
  ZenGtmAnalyticsView,
  type ZenGtmAnalyticsData,
} from '@/components/admin/zengtm-analytics-view';
import {
  ZenGtmLookalikeView,
  type LookalikeSearchRecord,
  type LookalikeLead,
} from '@/components/admin/zengtm-lookalike-view';
import {
  ZenGtmSocialMentionsView,
  type SocialChannel,
  type SocialLinkMode,
  type SocialMentionItem,
  type SocialMentionStatus,
  type SocialPlaybookOption,
  type SocialReplyTone,
} from '@/components/admin/zengtm-social-mentions-view';
import { ZenGtmCsvImportModal } from '@/components/admin/zengtm-csv-import-modal';
import { apiBase } from '@/lib/platform';

interface EmailVerification {
  canSend: boolean;
  status: 'verified' | 'unverified' | 'invalid';
  subStatus?: string;
  reason?: string;
  provider?: string;
  mxHost?: string;
}

interface LeadItem {
  id: string;
  company: string;
  domain: string;
  url: string;
  description: string;
  location: string;
  email: string;
  phone?: string | null;
  whatsapp?: string | null;
  campaign?: string;
  campaignId: string;
  authority?: number;
  monthlyTraffic?: string;
  trafficGrowth?: string;
  size?: number;
  contactName?: string;
  contactRole?: string;
  verification?: EmailVerification;
  sentStatus?: 'sent' | 'pending';
  sentAt?: string;
  replied?: boolean;
  repliedAt?: string;
  lastOfferId?: string;
  lastOfferVariant?: string;
  buyingSignals?: string[];
  fitScore?: number;
  fitBand?: string;
  primaryPainPoint?: string;
  source?: string;
  detectedSoftware?: string;
  detectedTechStack?: string[];
  detectedBranchCount?: number | null;
  whatsappSentAt?: string | null;
  whatsappVerified?: boolean;
  whatsappInvalid?: boolean;
  whatsappInvalidReason?: string | null;
  whatsappCheckedAt?: string | null;
  whatsappSentVia?: string | null;
  whatsappPitchDirect?: string | null;
  whatsappPitchTouch1?: string | null;
  whatsappPitchTouch2?: string | null;
  whatsappPitchEvidence?: string[];
  whatsappPitchGap?: string | null;
  whatsappPitchCraftedAt?: string | null;
  whatsappLastSentMessage?: string | null;
  intentClicks?: number;
  lastIntentVisitAt?: string | null;
  bounced?: boolean;
  replySentiment?: string | null;
  switchability?: 'High' | 'Medium' | 'Low';
  hiringRole?: string;
  accountBrief?: AccountResearchBrief;
}

interface CompetitorIntelRecord {
  id: string;
  name: string;
  domain: string;
  positioning: string;
  lastScannedAt: string | null;
  pricingSnapshot: string | null;
  pricingUrl: string | null;
  battlecard?: {
    pricingTrap: string;
    topRealPain: string;
    zenevaEdge: string;
    displacementOpener: string;
  };
  complaintBuckets: Array<{
    category: string;
    count: number;
    sampleQuotes: Array<{ snippet: string; sourceUrl: string }>;
  }>;
  totalComplaintsFound: number;
  discoveredCustomers: Array<{
    company: string;
    domain: string;
    url: string;
    snippet: string;
    competitorName: string;
    detectedIssue: string;
    switchability: 'High' | 'Medium';
    email: string | null;
    phone: string | null;
    whatsapp?: string | null;
    instagram?: string | null;
    proofUrl?: string | null;
    proofLabel?: string | null;
  }>;
}

interface IcpCampaign {
  id: string;
  title: string;
  icon?: string;
  targetAudience: string;
  painPoint: string;
  exaQuery: string;
  targetTitles: string[];
  totalLeads: number;
  verifiedCount: number;
  unverifiedCount?: number;
  deliverableCount: number;
  pitchedCount: number;
  repliedCount: number;
  replyRate: number;
  followUpDueCount?: number;
  progressPct: number;
  lastScannedAt?: string | null;
}

interface ActivityEntry {
  id?: string;
  type: 'discover' | 'crawl' | 'verify' | 'send' | 'followup' | 'reply' | 'moltseats' | 'skip';
  campaignId: string;
  summary: string;
  detail?: string;
  createdAt: string;
}

interface CampaignOffer {
  id: string;
  campaignId: string;
  variant: string;
  name: string;
  angle: string;
  hook: string;
  cta: string;
  active: boolean;
  sentCount: number;
  repliedCount: number;
  replyRate: number;
  isWinner: boolean;
}

interface CampaignApiProviderUsage {
  key: string;
  label: string;
  role: string;
  count: number;
  lastUsed: string | null;
  quotaLabel: string;
  monthlyQuota: number | null;
  costLabel: string;
}

interface EngineState {
  autopilotEnabled: boolean;
  isDaemonActive: boolean;
  sentToday: number;
  dailyCap: number;
  activeSendersCount?: number;
  totalSendersCount?: number;
  pausedSendersSummary?: string | null;
  lastDaemonRunAt?: string | null;
  statusMessage?: string;
}

interface SentOutreachRecord {
  id?: string;
  leadEmail: string;
  companyName: string;
  campaign?: string;
  campaignId?: string | null;
  offerId?: string | null;
  offerVariant?: string | null;
  offerName?: string | null;
  sentAt: string;
  provider?: string;
  status?: string;
  followUpStep?: number;
  senderEmail?: string | null;
  replied?: boolean;
  repliedAt?: string | null;
  replySentiment?: 'hot' | 'objection' | 'ooo' | 'unsubscribe' | 'neutral' | null;
  replySnippet?: string | null;
  bounced?: boolean;
  messageId?: string;
  subject?: string | null;
}

interface SenderInboxItem {
  id: string;
  email: string;
  fromName: string;
  host: string;
  port: number;
  dailyCap: number;
  active: boolean;
  isEnvDefault?: boolean;
  sentToday: number;
  bouncesToday: number;
  bounceRate: number;
  lastSentAt?: string | null;
  pausedReason?: string | null;
  providerLabel: string;
  hasPassword: boolean;
}

interface CompetitorPill {
  name: string;
  domain: string;
}

const DEFAULT_COMPETITORS: CompetitorPill[] = [
  { name: 'daashapp', domain: 'daashapp.com' },
  { name: 'storea.org', domain: 'storea.org' },
  { name: 'reeshops', domain: 'reeshops.com' },
  { name: 'kyrax.ai', domain: 'kyrax.ai' },
  { name: 'stockdes', domain: 'stockdes.com' },
  { name: 'erply.com', domain: 'erply.com' },
  { name: 'analytical', domain: 'analytical.ng' },
  { name: 'scima.app', domain: 'scima.app' },
];

const INITIAL_CANONICAL_CAMPAIGNS: IcpCampaign[] = [
  {
    id: 'pharmacy_chains',
    title: 'Pharmacy Chains',
    icon: '💊',
    targetAudience: 'Multi-branch community pharmacies, chemist superstores, and licensed pharmaceutical retailers',
    painPoint: 'Expensive drug expiration, manual batch tracking, and multi-branch stock transfer headaches across outlets',
    exaQuery: 'leading retail pharmacy chains in Nigeria with multiple branches in Lagos Abuja Ibadan superintendent pharmacist',
    targetTitles: ['Superintendent Pharmacist', 'Managing Director', 'Owner'],
    totalLeads: 0,
    verifiedCount: 0,
    deliverableCount: 0,
    pitchedCount: 0,
    repliedCount: 0,
    replyRate: 0,
    progressPct: 0,
  },
  {
    id: 'supermarkets_grocers',
    title: 'Supermarkets & Grocers',
    icon: '🛒',
    targetAudience: 'High-volume grocery stores, neighborhood provision marts, and multi-lane supermarkets',
    painPoint: 'Rush-hour checkout queues, manual stock counts, and cashier shrinkage during peak customer traffic',
    exaQuery: 'supermarket grocery chains and provision retail marts in Lagos Abuja Port Harcourt Nigeria contact',
    targetTitles: ['Store Manager', 'General Manager', 'Managing Director'],
    totalLeads: 0,
    verifiedCount: 0,
    deliverableCount: 0,
    pitchedCount: 0,
    repliedCount: 0,
    replyRate: 0,
    progressPct: 0,
  },
  {
    id: 'wholesale_distributors',
    title: 'General Wholesalers',
    icon: '📦',
    targetAudience: 'Bulk carton FMCG, electrical, and commercial commodity distributors in major trading hubs',
    painPoint: 'Carton-to-piece inventory mismatches, warehouse apprentice leakage, and unrecorded cash receivables',
    exaQuery: 'wholesale electronics and FMCG distributors Computer Village Alaba Trade Fair Lagos Kano Onitsha',
    targetTitles: ['Wholesale Director', 'Head of Procurement', 'Managing Director'],
    totalLeads: 0,
    verifiedCount: 0,
    deliverableCount: 0,
    pitchedCount: 0,
    repliedCount: 0,
    replyRate: 0,
    progressPct: 0,
  },
  {
    id: 'electronics_gadgets',
    title: 'Electronics & Phones',
    icon: '💻',
    targetAudience: 'Consumer electronics, smartphones, laptops, solar/inverter, and gadget retail showrooms',
    painPoint: 'High-value inventory leakage, serial/IMEI tracking errors, and cashier shift discrepancies',
    exaQuery: 'phone and electronics retail stores showrooms in Computer Village Ikeja and Abuja Nigeria contact',
    targetTitles: ['Managing Director', 'Store Manager', 'Head of Sales'],
    totalLeads: 0,
    verifiedCount: 0,
    deliverableCount: 0,
    pitchedCount: 0,
    repliedCount: 0,
    replyRate: 0,
    progressPct: 0,
  },
  {
    id: 'fashion_boutiques',
    title: 'Fashion & Boutiques',
    icon: '🛍️',
    targetAudience: 'Multi-branch clothing, footwear, cosmetics, skincare, and lifestyle retail boutiques',
    painPoint: 'Stock tracking across color/size SKU variants and manual Instagram/WhatsApp order reconciliation',
    exaQuery: 'fashion boutique clothing and cosmetics retail stores in Lekki Ikeja Abuja Nigeria owner contact',
    targetTitles: ['Founder', 'Creative Director', 'Store Manager'],
    totalLeads: 0,
    verifiedCount: 0,
    deliverableCount: 0,
    pitchedCount: 0,
    repliedCount: 0,
    replyRate: 0,
    progressPct: 0,
  },
  {
    id: 'private_schools_academies',
    title: 'Private Schools & Academies',
    icon: '🎓',
    targetAudience: 'K-12 private schools, international colleges, and educational academies with bookshops & tuck shops',
    painPoint: 'Bursar cash shrinkage, bookshop/uniform inventory leakage, and delayed term-fee reconciliation',
    exaQuery: 'leading private primary secondary schools international colleges Lagos Abuja Port Harcourt Nigeria bursar contact',
    targetTitles: ['Bursar', 'School Administrator', 'Head of Accounts', 'Principal'],
    totalLeads: 0,
    verifiedCount: 0,
    deliverableCount: 0,
    pitchedCount: 0,
    repliedCount: 0,
    replyRate: 0,
    progressPct: 0,
  },
];

function cleanOutreachPlaceholders(
  text: string,
  companyName: string,
  recipientName?: string,
  location?: string
): string {
  if (!text) return '';
  let cleaned = text;

  let firstName = '';
  if (recipientName && recipientName.trim()) {
    const raw = recipientName.trim().replace(/^(mr\.|mrs\.|ms\.|dr\.|chief|alhaji|pastor|engr\.)\s+/i, '');
    firstName = raw.split(' ')[0] || '';
  }

  const fallbackGreeting = firstName ? firstName : `${companyName || 'Store'} Team`;

  cleaned = cleaned.replace(
    /(?:dear|hi|hello|good\s+morning|good\s+afternoon)\s+\[(?:first\s*name|last\s*name|name|recipient(?:'s)?(?:\s*name)?|insert\s*name|contact\s*name|client\s*name|lead\s*name|decision\s*maker)\]/gi,
    firstName ? `Hi ${firstName}` : `Hi ${companyName || 'Store'} Team`
  );
  cleaned = cleaned.replace(/\[(?:first\s*name|recipient(?:'s)?\s*first\s*name)\]/gi, fallbackGreeting);
  cleaned = cleaned.replace(/\[(?:name|recipient(?:'s)?(?:\s*name)?|insert\s*name|contact\s*name|client\s*name|lead\s*name|full\s*name)\]/gi, recipientName || fallbackGreeting);
  cleaned = cleaned.replace(/\[(?:company|company\s*name|business\s*name|store\s*name|client\s*company)\]/gi, companyName || 'your store');
  cleaned = cleaned.replace(/\[(?:city|location|state|country)\]/gi, location || 'Nigeria');
  cleaned = cleaned.replace(/\[(?:title|role|position|job\s*title)\]/gi, 'Store Operations');
  cleaned = cleaned.replace(/\[[a-zA-Z\s_/-]{2,30}\]/g, (match) => {
    if (/website|link|url/i.test(match)) return 'https://zeneva.space';
    return '';
  });

  return cleaned.replace(/ {2,}/g, ' ');
}

const GENERIC_PAGE_TITLES =
  /^(?:home|homepage|front\s*page|index|welcome(?:\s+to)?|official\s+website(?:\s+of)?|about(?:\s+us)?|contact(?:\s+us)?|reach\s+us|get\s+in\s+touch|enquiries|inquiries|support|customer\s+(?:care|service)|shop|store|products?|services?|branches|locations?|faq|careers?|blog|news|buy|online|best|top|official|privacy\s+policy|terms)$/i;

function cleanCompanyName(rawTitle: string, domain?: string): string {
  let name = (rawTitle || '').trim();
  name = name.replace(/^(?:contact\s+us|contact|welcome\s+to|official\s+website\s+of|about\s+us|home\s+of)\s+/i, '').trim();
  const sep = String.raw`\s*[-–—|:•/]\s*`;
  const noisePrefix = new RegExp(
    `^(?:home|homepage|front\\s*page|welcome(?:\\s+to)?|official\\s+website(?:\\s+of)?|about(?:\\s+us)?|contact(?:\\s+us)?|reach\\s+us|get\\s+in\\s+touch|enquiries|support|customer\\s+care|shop|store|products|services|branches|locations)${sep}`,
    'i',
  );
  const noiseSuffix = new RegExp(
    `${sep}(?:home|homepage|front\\s*page|welcome|official\\s+website|about(?:\\s+us)?|contact(?:\\s+us)?|reach\\s+us|get\\s+in\\s+touch|enquiries|support|shop|store|products|services|branches|locations)$`,
    'i',
  );

  for (let i = 0; i < 3; i++) {
    const prev = name;
    name = name.replace(noisePrefix, '').replace(noiseSuffix, '').trim();
    if (name === prev) break;
  }

  const headlineMatch = name.match(/^(.+?)\s+(?:unveils|announces|celebrates|opens new|opens her|opens its|launches)\s+/i);
  if (headlineMatch && headlineMatch[1] && headlineMatch[1].length >= 3) {
    name = headlineMatch[1].trim();
  }

  if (/[-–—|:•]/.test(name)) {
    const parts = name.split(/\s*[-–—|:•]\s*/).map((p) => p.trim()).filter(Boolean);
    const meaningful = parts.filter((p) => p.length >= 2 && !GENERIC_PAGE_TITLES.test(p));
    if (parts[0] && parts[0].length <= 2 && parts[1] && !GENERIC_PAGE_TITLES.test(parts[1])) {
      name = `${parts[0]}-${parts[1]}`;
    } else if (meaningful.length > 0) {
      name = meaningful[0];
    }
  }

  if (!name || name.length <= 2 || GENERIC_PAGE_TITLES.test(name)) {
    const root = (domain || '')
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .replace(/^www\./i, '')
      .replace(/\.(com\.ng|com|ng|org|net|store|biz|site|co)$/i, '');
    if (root) {
      name = root
        .split(/[-_]+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
  }

  return name.trim();
}

function formatCompactCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function CompanyFavicon({
  domain,
  company,
  className = 'w-7 h-7',
}: {
  domain?: string;
  company?: string;
  className?: string;
}) {
  const cleanDomain = domain
    ? domain.replace(/^https?:\/\//i, '').split('/')[0].trim().toLowerCase()
    : '';

  const [imgSrc, setImgSrc] = useState<string>(
    cleanDomain ? `https://www.google.com/s2/favicons?domain=${cleanDomain}&sz=64` : ''
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (cleanDomain) {
      setLoadFailed(false);
      setImgSrc(`https://www.google.com/s2/favicons?domain=${cleanDomain}&sz=64`);
    } else {
      setLoadFailed(true);
    }
  }, [cleanDomain]);

  const handleImgError = () => {
    if (imgSrc.includes('google.com')) {
      setImgSrc(`https://icons.duckduckgo.com/ip3/${cleanDomain}.ico`);
    } else {
      setLoadFailed(true);
    }
  };

  const initial = (company || cleanDomain || 'Z').charAt(0).toUpperCase();

  if (!cleanDomain || loadFailed) {
    return (
      <span
        className={`${className} rounded-lg bg-orange-100 dark:bg-orange-950/70 text-orange-600 font-bold text-xs flex items-center justify-center shrink-0 border border-orange-200/50 dark:border-orange-900/40 select-none shadow-2xs`}
      >
        {initial}
      </span>
    );
  }

  return (
    <div
      className={`${className} rounded-lg bg-white dark:bg-[#111113] border border-slate-200/80 dark:border-zinc-800 p-1 flex items-center justify-center shrink-0 overflow-hidden shadow-2xs`}
    >
      <img
        src={imgSrc}
        alt={company || cleanDomain}
        className="w-full h-full object-contain"
        loading="lazy"
        onError={handleImgError}
      />
    </div>
  );
}

export default function ZenGtmDedicatedPage() {
  const { toast } = useToast();

  // Campaigns & Engine state (100% live from Firestore)
  const [campaigns, setCampaigns] = useState<IcpCampaign[]>(INITIAL_CANONICAL_CAMPAIGNS);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(INITIAL_CANONICAL_CAMPAIGNS[0].id);
  const selectedCampaign = campaigns.find((c) => c.id === selectedCampaignId) || campaigns[0];

  const [engineState, setEngineState] = useState<EngineState>({
    autopilotEnabled: true,
    isDaemonActive: false,
    sentToday: 0,
    dailyCap: 200,
    lastDaemonRunAt: null,
    statusMessage: 'Gaussian daily outreach ready (200/day target)',
  });
  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([]);
  const [runningGaussianPass, setRunningGaussianPass] = useState(false);
  const [runningTurboHarvest, setRunningTurboHarvest] = useState(false);

  // Top-level 5-Stage GTM Engineering Lifecycle switcher
  const [lifecycleStage, setLifecycleStage] = useState<'acquire' | 'activate' | 'convert' | 'retain' | 'expand'>('acquire');
  const [lifecycleData, setLifecycleData] = useState<LifecycleData | null>(null);
  const [loadingLifecycle, setLoadingLifecycle] = useState(false);

  // Main view tabs (inside Stage 01 Acquire)
  const [currentView, setCurrentView] = useState<'companies' | 'people' | 'whatsapp' | 'mentions' | 'competitors' | 'lookalikes' | 'emails' | 'offers' | 'analytics' | 'usage'>('companies');
  const [analyticsData, setAnalyticsData] = useState<ZenGtmAnalyticsData | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // Social Mentions & Community Threads Radar state
  const [socialMentions, setSocialMentions] = useState<SocialMentionItem[]>([]);
  const [socialPlaybooks, setSocialPlaybooks] = useState<SocialPlaybookOption[] | undefined>(undefined);
  const [loadingMentions, setLoadingMentions] = useState(false);
  const [scanningMentions, setScanningMentions] = useState(false);

  // Instagram & Paying-Client Lookalike Finder state
  const [lookalikeRuns, setLookalikeRuns] = useState<LookalikeSearchRecord[]>([]);
  const [activeLookalikeRun, setActiveLookalikeRun] = useState<LookalikeSearchRecord | null>(null);
  const [loadingLookalikes, setLoadingLookalikes] = useState(false);
  const [cloningLookalike, setCloningLookalike] = useState(false);

  // Competitor Intelligence state (#1, #2, #13)
  const [competitorsIntel, setCompetitorsIntel] = useState<CompetitorIntelRecord[]>([]);
  const [loadingCompetitors, setLoadingCompetitors] = useState(false);
  const [scanningCompetitorId, setScanningCompetitorId] = useState<string | null>(null);
  const [customCompetitorInput, setCustomCompetitorInput] = useState('');
  const [pushingCustomerDomain, setPushingCustomerDomain] = useState<string | null>(null);

  // Sender Pool state (Free Gmails + Work SMTP)
  const [senderPool, setSenderPool] = useState<SenderInboxItem[]>([]);
  const [isAddSenderOpen, setIsAddSenderOpen] = useState(false);
  const [newSenderEmail, setNewSenderEmail] = useState('');
  const [newSenderPass, setNewSenderPass] = useState('');
  const [newSenderHost, setNewSenderHost] = useState('smtp.gmail.com');
  const [newSenderPort, setNewSenderPort] = useState('465');
  const [newSenderCap, setNewSenderCap] = useState('80');
  const [savingSender, setSavingSender] = useState(false);

  // Leads state (strictly scoped per campaign)
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [leadStatusFilter, setLeadStatusFilter] = useState<'all' | 'boss_ready' | 'verified' | 'unverified' | 'broken' | 'sent' | 'no_email'>('all');

  // Offers & A/B testing state (per campaign)
  const [offers, setOffers] = useState<CampaignOffer[]>([]);
  const [loadingOffers, setLoadingOffers] = useState(false);
  const [isNewOfferOpen, setIsNewOfferOpen] = useState(false);
  const [newOfferVariant, setNewOfferVariant] = useState('D');
  const [newOfferName, setNewOfferName] = useState('');
  const [newOfferAngle, setNewOfferAngle] = useState('');
  const [newOfferHook, setNewOfferHook] = useState('');
  const [newOfferCta, setNewOfferCta] = useState('');
  const [savingOffer, setSavingOffer] = useState(false);

  // Minimalist Per-Campaign API Usage state
  const [apiUsage, setApiUsage] = useState<CampaignApiProviderUsage[]>([]);
  const [apiUsageMonth, setApiUsageMonth] = useState<string>('');
  const [totalApiCalls, setTotalApiCalls] = useState(0);
  const [loadingUsage, setLoadingUsage] = useState(false);

  // Sent Outreach Inbox History
  const [sentRecords, setSentRecords] = useState<SentOutreachRecord[]>([]);
  const [emailsScope, setEmailsScope] = useState<'campaign' | 'all'>('campaign');
  const [syncingReplies, setSyncingReplies] = useState(false);

  // Discovery Modal State (Core Nigeria/Africa/UAE First + Owner-Gmail Default!)
  const [isDiscoveryOpen, setIsDiscoveryOpen] = useState(false);
  const [discoveryCity, setDiscoveryCity] = useState('Lagos, Nigeria');
  const [discoveryVertical, setDiscoveryVertical] = useState(INITIAL_CANONICAL_CAMPAIGNS[0].title);
  const [discoveryEngine, setDiscoveryEngine] = useState<'owner_social_gmail' | 'keenable_exa' | 'hiring_signals' | 'moltseats'>('owner_social_gmail');
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isCsvImportOpen, setIsCsvImportOpen] = useState(false);
  const [upgradingBossEmails, setUpgradingBossEmails] = useState(false);
  const [waFilter, setWaFilter] = useState<'all' | 'hot' | 'double_tap' | 'broken_rescue' | 'invalid'>('all');

  // USB Android Phone (ADB) WhatsApp Business Bridge + Cerebras/Groq Status
  const [adbPhone, setAdbPhone] = useState<{
    adbFound: boolean;
    connected: boolean;
    unauthorized: boolean;
    serial: string | null;
    model: string | null;
    packages: { business: boolean; personal: boolean };
    preferredPackage: 'com.whatsapp.w4b' | 'com.whatsapp' | null;
    screenAwake: boolean;
    helpMessage: string;
  } | null>(null);
  const [fastLlmStatus, setFastLlmStatus] = useState<{
    cerebrasConfigured: boolean;
    groqConfigured: boolean;
    summary: string;
  } | null>(null);
  const [checkingAdbPhone, setCheckingAdbPhone] = useState(false);
  const [usbWaMode, setUsbWaMode] = useState<'stage_on_phone' | 'auto_send' | 'browser'>('stage_on_phone');
  const [usbPitchStyle, setUsbPitchStyle] = useState<'safeway_direct' | 'two_step_confirm'>('safeway_direct');
  const [usbWaPackage, setUsbWaPackage] = useState<'com.whatsapp.w4b' | 'com.whatsapp'>('com.whatsapp.w4b');
  const [usbBusyLeadId, setUsbBusyLeadId] = useState<string | null>(null);
  const [craftingWaLeadId, setCraftingWaLeadId] = useState<string | null>(null);
  const [bulkCraftingWa, setBulkCraftingWa] = useState(false);
  const [expandedWaLeadId, setExpandedWaLeadId] = useState<string | null>(null);
  const [waDraftEdits, setWaDraftEdits] = useState<Record<string, string>>({});
  const [usbBatchState, setUsbBatchState] = useState<{
    active: boolean;
    current: number;
    total: number;
    sent: number;
    invalid: number;
    currentCompany: string;
    cooldownSec: number;
  } | null>(null);
  const usbBatchAbortRef = useRef(false);

  // Row-Click Lead Intelligence & Cold Email Modal State
  const [selectedLeadForPitch, setSelectedLeadForPitch] = useState<LeadItem | null>(null);
  const [isPitchModalOpen, setIsPitchModalOpen] = useState(false);
  const [pitchChannelTab, setPitchChannelTab] = useState<'email' | 'whatsapp' | 'brief'>('email');
  const [leadBrief, setLeadBrief] = useState<AccountResearchBrief | null>(null);
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [emailPreviewMode, setEmailPreviewMode] = useState<'preview' | 'edit'>('preview');
  const [selectedOfferForLead, setSelectedOfferForLead] = useState<CampaignOffer | null>(null);
  const [craftingPitch, setCraftingPitch] = useState(false);
  const [customSubject, setCustomSubject] = useState('');
  const [customHtml, setCustomHtml] = useState('');
  const [customWhatsAppText, setCustomWhatsAppText] = useState('');
  const [sendingSingle, setSendingSingle] = useState(false);

  // Verification state & Live Progress Card
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyingLeadId, setVerifyingLeadId] = useState<string | null>(null);
  const [verificationProgress, setVerificationProgress] = useState<{
    active: boolean;
    total: number;
    current: number;
    percent: number;
    currentEmail: string;
    verifiedCount: number;
    brokenCount: number;
    blockedCount: number;
  } | null>(null);

  // Fetch live campaign stats & real counts (5-min browser sessionStorage + 2h Upstash gzip Redis -> 0 Firestore reads!)
  const fetchCampaigns = useCallback(async (forceRefresh = false) => {
    const cacheKey = 'zengtm_ui_campaigns_v2';
    if (!forceRefresh && typeof window !== 'undefined') {
      try {
        const raw = sessionStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.exp > Date.now() && Array.isArray(parsed.campaigns) && parsed.campaigns.length > 0) {
            setCampaigns(parsed.campaigns);
            if (parsed.engineState) setEngineState(parsed.engineState);
            if (Array.isArray(parsed.activityLog)) setActivityLog(parsed.activityLog);
            return;
          }
        }
      } catch (_) {}
    }
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_icp_campaigns', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.campaigns) && data.campaigns.length > 0) {
        setCampaigns(data.campaigns);
      }
      if (data.engineState) {
        setEngineState(data.engineState);
      }
      if (Array.isArray(data.activityLog)) {
        setActivityLog(data.activityLog);
      }
      if (data.success && typeof window !== 'undefined') {
        try {
          sessionStorage.setItem(
            cacheKey,
            JSON.stringify({
              exp: Date.now() + 5 * 60 * 1000,
              campaigns: data.campaigns,
              engineState: data.engineState,
              activityLog: data.activityLog,
            }),
          );
        } catch (_) {}
      }
    } catch (err) {
      console.warn('Failed to fetch live campaign stats:', err);
    }
  }, []);

  // Fetch leads strictly for selected campaign (5-min sessionStorage + 6h Upstash gzip Redis -> 0 Firestore reads!)
  const fetchLeads = useCallback(async (campaignId: string, forceRefresh = false) => {
    const cacheKey = `zengtm_ui_leads_v2_${campaignId}`;
    if (!forceRefresh && typeof window !== 'undefined') {
      try {
        const raw = sessionStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.exp > Date.now() && Array.isArray(parsed.leads)) {
            setLeads(parsed.leads);
            return;
          }
        }
      } catch (_) {}
    }
    setLoadingLeads(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_campaign_leads', campaignId, forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.leads)) {
        const formatted = data.leads.map((l: LeadItem) => ({
          ...l,
          company: cleanCompanyName(l.company, l.domain),
        }));
        setLeads(formatted);
        if (typeof window !== 'undefined') {
          try {
            sessionStorage.setItem(cacheKey, JSON.stringify({ exp: Date.now() + 5 * 60 * 1000, leads: formatted }));
          } catch (_) {}
        }
      } else {
        setLeads([]);
      }
    } catch (err) {
      console.warn('Failed to load campaign leads:', err);
      setLeads([]);
    } finally {
      setLoadingLeads(false);
    }
  }, []);

  // Fetch campaign offers & A/B reply stats (lazy-loaded on Offers tab or pitch drawer)
  const fetchOffers = useCallback(async (campaignId: string, forceRefresh = false) => {
    setLoadingOffers(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_campaign_offers', campaignId, forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.offers)) {
        setOffers(data.offers);
      }
    } catch (err) {
      console.warn('Failed to load campaign offers:', err);
    } finally {
      setLoadingOffers(false);
    }
  }, []);

  // Fetch minimalist per-campaign API usage + Sender Pool (lazy-loaded on Senders & API tab)
  const fetchCampaignApiUsage = useCallback(async (campaignId: string, forceRefresh = false) => {
    setLoadingUsage(true);
    try {
      const [usageRes, poolRes] = await Promise.all([
        adminAuthFetch('/api/admin/seo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'get_campaign_api_usage', campaignId }),
        }),
        adminAuthFetch('/api/admin/seo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'get_sender_pool', forceRefresh }),
        }),
      ]);
      const data = await usageRes.json();
      if (data.success && Array.isArray(data.providers)) {
        setApiUsage(data.providers);
        setTotalApiCalls(data.totalCalls || 0);
        if (data.month) setApiUsageMonth(String(data.month));
      }
      const poolData = await poolRes.json();
      if (poolData.success && Array.isArray(poolData.senders)) {
        setSenderPool(poolData.senders);
      }
    } catch (err) {
      console.warn('Failed to load campaign API usage / sender pool:', err);
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  // Fetch sent outreach history (lazy-loaded on Emails tab — cached in Upstash Redis)
  const fetchSentOutreachHistory = useCallback(async (forceRefresh = false) => {
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check_email_history', email: '', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.allSentRecords)) {
        setSentRecords(data.allSentRecords);
      }
    } catch (e) {
      console.warn('Error fetching sent history:', e);
    }
  }, []);

  // Fetch full 5-Stage GTM Lifecycle Snapshot (lazy-loaded ONLY when switching to Stages 02–05; 15-min Redis cache)
  const fetchLifecycleSnapshot = useCallback(async (forceRefresh = false) => {
    setLoadingLifecycle(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_gtm_lifecycle_snapshot', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && data.summary) {
        setLifecycleData(data);
      }
    } catch (err) {
      console.warn('Failed to fetch lifecycle snapshot:', err);
    } finally {
      setLoadingLifecycle(false);
    }
  }, []);

  // Fetch dedicated Outreach Analytics snapshot (lazy-loaded ONLY on Analytics tab; 5-min Redis cache)
  const fetchAnalytics = useCallback(async (forceRefresh = false) => {
    setLoadingAnalytics(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_zengtm_analytics', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && data.totals) {
        setAnalyticsData(data);
      }
    } catch (err) {
      console.warn('Failed to load ZenGTM analytics:', err);
    } finally {
      setLoadingAnalytics(false);
    }
  }, []);

  // Fetch saved Instagram/Client Lookalike runs (lazy-loaded on Lookalikes tab; 15-min Redis cache)
  const fetchLookalikeRuns = useCallback(async (forceRefresh = false) => {
    setLoadingLookalikes(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_lookalike_runs', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.runs)) {
        setLookalikeRuns(data.runs);
        setActiveLookalikeRun((prev) => prev || data.runs[0] || null);
      }
    } catch (err) {
      console.warn('Failed to fetch lookalike runs:', err);
    } finally {
      setLoadingLookalikes(false);
    }
  }, []);

  const handleRunLookalikeClone = async (params: {
    seedInput: string;
    scope: 'local' | 'global' | 'both';
    includeClientName: boolean;
    customHint: string;
  }) => {
    setCloningLookalike(true);
    toast({
      title: `Cloning ${params.seedInput}...`,
      description: 'Profiling buyer DNA via Keenable/Firecrawl/Groq and hunting neural twins via Exa /findSimilar...',
    });
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'find_lookalike_clients', ...params }),
      });
      const data = await res.json();
      if (data.success && data.run) {
        const run: LookalikeSearchRecord = data.run;
        setActiveLookalikeRun(run);
        setLookalikeRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)].slice(0, 8));
        toast({
          title: `Found ${run.lookalikes.length} Lookalikes for ${run.profile.businessName}`,
          description: `Niche: ${run.profile.niche} • Ready for 1-click WA Pitch & Push to Campaign.`,
        });
      } else {
        toast({ title: 'Lookalike Clone Failed', description: data.error || 'Could not profile seed.', variant: 'destructive' });
      }
    } catch (err: any) {
      toast({ title: 'Lookalike Error', description: err.message, variant: 'destructive' });
    } finally {
      setCloningLookalike(false);
    }
  };

  const handlePushLookalikeToCampaign = async (
    lead: LookalikeLead,
    seedBusinessName: string,
    seedNiche: string,
  ) => {
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push_lookalike_to_campaign',
          campaignId: selectedCampaign.id,
          campaignTitle: selectedCampaign.title,
          lookalike: lead,
          seedBusinessName,
          seedNiche,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const verStatus = data.verification?.status ? ` • Email: ${data.verification.status}` : '';
        toast({
          title: `Pushed ${lead.company} → ${selectedCampaign.title}`,
          description: `Added as Grade-A Lookalike Lead${verStatus}.`,
        });
        fetchLeads(selectedCampaign.id, true);
        fetchCampaigns(true);
      } else {
        toast({ title: 'Push Failed', description: data.error || 'Could not push lead.', variant: 'destructive' });
      }
    } catch (err: any) {
      toast({ title: 'Push Error', description: err.message, variant: 'destructive' });
    }
  };

  // Fetch Social Mentions & Community Threads Radar (lazy-loaded ONLY on Mentions tab; 2-hour cache)
  const fetchSocialMentions = useCallback(async (forceRefresh = false) => {
    setLoadingMentions(true);
    try {
      const res = await adminAuthFetch(`${apiBase()}/api/admin/seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_social_mentions', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.items)) {
        setSocialMentions(data.items);
        if (Array.isArray(data.playbooks)) setSocialPlaybooks(data.playbooks);
      }
    } catch (err) {
      console.warn('Failed to fetch social mentions:', err);
    } finally {
      setLoadingMentions(false);
    }
  }, []);

  const handleScanSocialMentions = async (params: {
    playbookId: string;
    customQuery: string;
    channels: SocialChannel[];
    region: 'africa' | 'global' | 'both';
    linkMode: SocialLinkMode;
    tone: SocialReplyTone;
  }) => {
    setScanningMentions(true);
    toast({
      title: 'Scanning Social Channels...',
      description: `Searching ${params.channels.length} channels (X, Reddit, Nairaland, Quora, etc.) via Keenable, Exa & Tavily...`,
    });
    try {
      const res = await adminAuthFetch(`${apiBase()}/api/admin/seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan_social_mentions', ...params }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.items)) {
        setSocialMentions(data.items);
        if (Array.isArray(data.playbooks)) setSocialPlaybooks(data.playbooks);
        toast({
          title: `Found ${data.newlyAddedCount ?? 0} New Mention Opportunities`,
          description: `Scanned ${data.scannedCount ?? 0} live threads via ${(data.enginesUsed || []).join(', ') || 'search APIs'}.`,
        });
      } else {
        toast({
          title: 'Social Scan Failed',
          description: data.error || 'Could not complete social scan.',
          variant: 'destructive',
        });
      }
    } catch (err: any) {
      toast({ title: 'Social Scan Error', description: err.message, variant: 'destructive' });
    } finally {
      setScanningMentions(false);
    }
  };

  const handleDraftSocialReply = async (params: {
    id: string;
    tone: SocialReplyTone;
    linkMode: SocialLinkMode;
  }): Promise<string | null> => {
    try {
      const res = await adminAuthFetch(`${apiBase()}/api/admin/seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'draft_social_reply', ...params }),
      });
      const data = await res.json();
      if (data.success && data.reply) {
        if (data.item) {
          setSocialMentions((prev) => prev.map((it) => (it.id === data.item.id ? data.item : it)));
        }
        toast({
          title: 'AI Reply Ready',
          description: `Crafted via ${data.provider || 'AI'} — ready to copy & post.`,
        });
        return String(data.reply);
      }
      toast({
        title: 'Reply Draft Failed',
        description: data.error || 'Could not generate reply.',
        variant: 'destructive',
      });
      return null;
    } catch (err: any) {
      toast({ title: 'Reply Draft Error', description: err.message, variant: 'destructive' });
      return null;
    }
  };

  const handleUpdateSocialMentionStatus = async (params: {
    id: string;
    status?: SocialMentionStatus;
    suggestedReply?: string;
  }) => {
    try {
      const res = await adminAuthFetch(`${apiBase()}/api/admin/seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_social_mention_status', ...params }),
      });
      const data = await res.json();
      if (data.success && data.item) {
        setSocialMentions((prev) => prev.map((it) => (it.id === data.item.id ? data.item : it)));
        if (params.status === 'replied') {
          toast({
            title: 'Marked as Mentioned',
            description: 'Logged to ZenGTM activity & removed from To Mention queue.',
          });
        }
      }
    } catch (err: any) {
      toast({ title: 'Update Error', description: err.message, variant: 'destructive' });
    }
  };

  // Fetch Competitor Intelligence (lazy-loaded ONLY on Competitors tab; 15-min Redis cache)
  const fetchCompetitorIntel = useCallback(async (forceRefresh = false) => {
    setLoadingCompetitors(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_competitor_intel', forceRefresh }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.competitors)) {
        setCompetitorsIntel(data.competitors);
      }
    } catch (err) {
      console.warn('Failed to fetch competitor intelligence:', err);
    } finally {
      setLoadingCompetitors(false);
    }
  }, []);

  const handleScanCompetitor = async (competitorId: string) => {
    const cleanId = competitorId.trim();
    if (!cleanId) return;
    setScanningCompetitorId(cleanId);
    toast({
      title: `Scanning ${cleanId}...`,
      description: 'Mining public complaints, pricing changes & publicly cited customer stores...',
    });
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan_competitor_intel', competitorId: cleanId }),
      });
      const data = await res.json();
      if (data.success && data.competitor) {
        setCompetitorsIntel((prev) => {
          const exists = prev.some((c) => c.id === data.competitor.id);
          return exists
            ? prev.map((c) => (c.id === data.competitor.id ? data.competitor : c))
            : [data.competitor, ...prev];
        });
        toast({
          title: `${data.competitor.name} Scan Complete`,
          description: `Captured ${data.competitor.totalComplaintsFound} complaints & ${data.competitor.discoveredCustomers.length} switchable accounts.`,
        });
      }
    } catch (e: any) {
      toast({ title: 'Scan Failed', description: e.message, variant: 'destructive' });
    } finally {
      setScanningCompetitorId(null);
    }
  };

  const handlePushCompetitorCustomer = async (
    customer: CompetitorIntelRecord['discoveredCustomers'][number],
  ) => {
    setPushingCustomerDomain(customer.domain);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push_competitor_customer_to_campaign',
          campaignId: selectedCampaign.id,
          campaignTitle: selectedCampaign.title,
          customer,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast({
          title: 'Pushed to Outbound Queue',
          description: `${customer.company} added to ${selectedCampaign.title} with ${customer.competitorName} displacement copy.`,
        });
        fetchLeads(selectedCampaign.id);
        fetchCampaigns();
      }
    } catch (e: any) {
      toast({ title: 'Push Failed', description: e.message, variant: 'destructive' });
    } finally {
      setPushingCustomerDomain(null);
    }
  };

  const handleGenerateLeadBrief = async (lead: LeadItem) => {
    setGeneratingBrief(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_account_brief',
          leadId: lead.id,
          company: lead.company,
          domain: lead.domain,
          location: lead.location,
          campaign: lead.campaign || selectedCampaign.title,
          buyingSignals: lead.buyingSignals,
          detectedTechStack: lead.detectedTechStack,
          description: lead.description,
        }),
      });
      const data = await res.json();
      if (data.success && data.brief) {
        setLeadBrief(data.brief);
        setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, accountBrief: data.brief } : l)));
        setSelectedLeadForPitch((prev) => (prev && prev.id === lead.id ? { ...prev, accountBrief: data.brief } : prev));
      }
    } catch (e: any) {
      toast({ title: 'Brief Generation Failed', description: e.message, variant: 'destructive' });
    } finally {
      setGeneratingBrief(false);
    }
  };

  // On mount, load ONLY lightweight cached campaigns (ZERO 25s polling loop & ZERO eager secondary-tab scans!)
  useEffect(() => {
    fetchCampaigns();
  }, [fetchCampaigns]);

  // On campaign switch, load ONLY leads for the active campaign (Offers / Senders / Emails / Competitors / Lifecycle / Analytics lazy-load on tab click!)
  useEffect(() => {
    fetchLeads(selectedCampaignId);
    const camp = campaigns.find((c) => c.id === selectedCampaignId);
    if (camp) setDiscoveryVertical(camp.title);
    // If user is currently viewing Offers or Senders tab while switching campaigns, keep that tab synced
    if (currentView === 'offers') fetchOffers(selectedCampaignId);
    if (currentView === 'usage') fetchCampaignApiUsage(selectedCampaignId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCampaignId, fetchLeads]);

  // Groq AI Pitch Crafting Engine (Exploits Buying Signals + Campaign Offer A/B Variant)
  const triggerGroqCrafting = async (lead: LeadItem, explicitOffer?: CampaignOffer | null) => {
    setCraftingPitch(true);
    try {
      const offerToUse = explicitOffer || offers.find((o) => o.active) || offers[0] || null;
      if (offerToUse) setSelectedOfferForLead(offerToUse);

      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'craft_groq_email',
          companyName: lead.company,
          domain: lead.domain,
          location: lead.location,
          category: lead.campaign || selectedCampaign.title,
          campaign: selectedCampaign.title,
          campaignId: selectedCampaign.id,
          buyingSignals: lead.buyingSignals,
          snippet: lead.description,
          recipientName: lead.contactName,
          contactRole: lead.contactRole,
          email: lead.email,
          offer: offerToUse,
        }),
      });
      const data = await res.json();
      if (data.success && data.pitch) {
        const cleanSub = cleanOutreachPlaceholders(data.pitch.subject || '', lead.company, lead.contactName, lead.location);
        const cleanHtml = cleanOutreachPlaceholders(data.pitch.html || '', lead.company, lead.contactName, lead.location);
        setCustomSubject(cleanSub);
        setCustomHtml(cleanHtml);
        if (data.offer) setSelectedOfferForLead(data.offer);
        fetchCampaignApiUsage(selectedCampaign.id);
      }
    } catch (_) {
      const salutation = lead.contactName ? `Hi ${lead.contactName.split(' ')[0]}` : `Hi ${lead.company} Team`;
      setCustomSubject(`Seamless POS & Inventory Tracking for ${lead.company}`);
      setCustomHtml(`<p>${salutation},<br><br>I noticed your store operations in ${lead.location}. We built Zeneva to make managing stores, tracking live inventory across branches, and monitoring daily sales &amp; cashier accountability effortless.</p>`);
    } finally {
      setCraftingPitch(false);
    }
  };

  // Open Lead Intelligence & Cold Email Modal (STRICT SAFETY INVARIANT: Never craft unverified email)
  const handleOpenPitchModal = (lead: LeadItem) => {
    setSelectedLeadForPitch(lead);
    setLeadBrief(lead.accountBrief || null);
    setIsPitchModalOpen(true);
    setPitchChannelTab(lead.email ? 'email' : 'whatsapp');
    setEmailPreviewMode('preview');

    const defaultOffer = offers.find((o) => o.active) || offers[0] || null;
    setSelectedOfferForLead(defaultOffer);

    if (lead.email && lead.verification?.status === 'verified' && lead.verification?.canSend) {
      triggerGroqCrafting(lead, defaultOffer);
    } else {
      setCustomSubject('');
      setCustomHtml('');
      setCraftingPitch(false);
    }

    const waName = lead.contactName ? lead.contactName.split(' ')[0] : lead.company;
    const waMessage = `Hello ${waName}, this is Bello from Zeneva. I noticed ${lead.company}'s operations in ${lead.location}. We built Zeneva to make managing store sales, tracking live inventory across branches, and spotting cashier discrepancies effortless from one dashboard. Would you like to see a quick 60-second demo?`;
    setCustomWhatsAppText(waMessage);
  };

  // Dispatch single verified cold email (Offer-attributed)
  const handleSendSinglePitch = async () => {
    if (!selectedLeadForPitch) return;
    if (!selectedLeadForPitch.email) {
      toast({ title: 'No Email Address', description: 'Use the WhatsApp tab instead.', variant: 'destructive' });
      return;
    }
    if (selectedLeadForPitch.verification?.status !== 'verified' || !selectedLeadForPitch.verification?.canSend) {
      toast({
        title: 'Port 25 Verification Required',
        description: 'Mailbox must be verified (250 OK) before dispatching cold email.',
        variant: 'destructive',
      });
      return;
    }

    setSendingSingle(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_lead_email',
          leadEmail: selectedLeadForPitch.email,
          companyName: selectedLeadForPitch.company,
          campaign: selectedCampaign.title,
          campaignId: selectedCampaign.id,
          offerId: selectedOfferForLead?.id || null,
          offerVariant: selectedOfferForLead?.variant || null,
          offerName: selectedOfferForLead?.name || null,
          location: selectedLeadForPitch.location,
          recipientName: selectedLeadForPitch.contactName,
          customSubject,
          customHtml,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast({
          title: 'Cold Email Dispatched',
          description: `Sent Offer ${selectedOfferForLead?.variant || 'A'} via Gmail SMTP to ${selectedLeadForPitch.email}`,
        });
        setLeads((prev) =>
          prev.map((l) =>
            l.id === selectedLeadForPitch.id
              ? {
                  ...l,
                  sentStatus: 'sent',
                  sentAt: new Date().toISOString(),
                  lastOfferId: selectedOfferForLead?.id,
                  lastOfferVariant: selectedOfferForLead?.variant,
                }
              : l
          )
        );
        fetchSentOutreachHistory();
        fetchCampaigns();
        fetchOffers(selectedCampaign.id);
        fetchCampaignApiUsage(selectedCampaign.id);
        setIsPitchModalOpen(false);
      } else {
        toast({ title: 'Dispatch Blocked', description: data.error || 'Failed to send', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' });
    } finally {
      setSendingSingle(false);
    }
  };

  // Verify single lead via Port 25 Direct SMTP Socket
  const handleVerifySingle = async (lead: LeadItem, autoTriggerCraft = false) => {
    setVerifyingLeadId(lead.id);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify_lead_email',
          email: lead.email,
          leadId: lead.id,
          campaignId: selectedCampaign.id,
        }),
      });
      const data = await res.json();
      if (data.success && data.verification) {
        const updatedLead: LeadItem = { ...lead, verification: data.verification };
        setLeads((prev) => prev.map((l) => (l.id === lead.id ? updatedLead : l)));
        if (selectedLeadForPitch?.id === lead.id) {
          setSelectedLeadForPitch(updatedLead);
        }
        fetchCampaigns();
        fetchCampaignApiUsage(selectedCampaign.id);

        toast({
          title: data.verification.canSend ? 'Mailbox Confirmed 250 OK' : 'Mailbox Blocked / Invalid',
          description: data.verification.reason || `Status: ${data.verification.status}`,
          variant: data.verification.canSend ? 'default' : 'destructive',
        });

        if (autoTriggerCraft && data.verification.canSend && data.verification.status === 'verified') {
          triggerGroqCrafting(updatedLead, selectedOfferForLead);
        }
      }
    } catch (err: any) {
      toast({ title: 'Socket Probe Error', description: err.message, variant: 'destructive' });
    } finally {
      setVerifyingLeadId(null);
    }
  };

  // Batch verify with Real-Time Progress Visualizer (skips already-verified & already-broken emails)
  const handleVerifyAll = async () => {
    const unverified = leads.filter(
      (l) =>
        Boolean(l.email) &&
        !l.bounced &&
        l.sentStatus !== 'sent' &&
        l.verification?.status !== 'verified' &&
        l.verification?.status !== 'invalid',
    );
    if (unverified.length === 0) {
      toast({
        title: 'All Unchecked Mailboxes Processed',
        description: 'Every unchecked email in this campaign is already sorted into Verified Ready or Broken Email.',
      });
      return;
    }

    setVerifyingAll(true);
    let verifiedCount = 0;
    let brokenCount = 0;
    let blockedCount = 0;
    let port25BlockedCount = 0;
    const total = unverified.length;

    setVerificationProgress({
      active: true,
      total,
      current: 0,
      percent: 0,
      currentEmail: unverified[0].email,
      verifiedCount: 0,
      brokenCount: 0,
      blockedCount: 0,
    });

    for (let i = 0; i < unverified.length; i++) {
      const lead = unverified[i];
      const current = i + 1;
      const percent = Math.round((current / total) * 100);

      setVerificationProgress((prev) =>
        prev ? { ...prev, current, percent, currentEmail: lead.email, verifiedCount, brokenCount, blockedCount } : null
      );

      try {
        const res = await adminAuthFetch('/api/admin/seo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'verify_lead_email',
            email: lead.email,
            leadId: lead.id,
            campaignId: selectedCampaign.id,
          }),
        });
        const data = await res.json();
        if (data.success && data.verification) {
          if (data.verification.canSend && data.verification.status === 'verified') {
            verifiedCount++;
          } else if (data.verification.status === 'invalid') {
            brokenCount++;
          } else {
            blockedCount++;
            if (data.verification.subStatus === 'port25_blocked') port25BlockedCount++;
          }
          setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, verification: data.verification } : l)));
        }
      } catch (_) {}
    }

    setVerificationProgress((prev) =>
      prev ? { ...prev, active: false, percent: 100, verifiedCount, brokenCount, blockedCount } : null
    );
    setVerifyingAll(false);
    fetchCampaigns();
    fetchCampaignApiUsage(selectedCampaign.id);

    toast({
      title: 'Verification Pass Complete',
      description:
        port25BlockedCount > 0 && verifiedCount === 0
          ? `${brokenCount} broken emails quarantined • ${port25BlockedCount} need an HTTPS verifier (add free QEV_API_KEY 100/day or REOON_API_KEY in .env.local).`
          : `Confirmed ${verifiedCount} Verified Ready • Moved ${brokenCount} to Broken Email • ${blockedCount} unconfirmed.`,
    });
  };

  // Toggle Autonomous Daily Gaussian Outreach
  const handleToggleGaussianAutopilot = async () => {
    const nextState = !engineState.autopilotEnabled;
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_zengtm_autopilot', enabled: nextState }),
      });
      const data = await res.json();
      if (data.success) {
        setEngineState((prev) => ({ ...prev, autopilotEnabled: nextState }));
        toast({
          title: nextState ? 'Daily Gaussian Outreach Active' : 'Gaussian Sending Paused',
          description: nextState
            ? 'ZenGTM will automatically discover, verify on Port 25, and send daily with Gaussian jitter.'
            : 'Sending paused. Continuous daily lead discovery & Port 25 verification remain active.',
        });
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' });
    }
  };

  // Turbo Harvest + Verify across ALL 6 campaigns in 2 fast parallel waves (never hits serverless timeouts & updates vault live!)
  const handleTurboHarvestAll = async () => {
    setRunningTurboHarvest(true);
    toast({
      title: '⚡ Turbo Harvesting All 6 Campaigns...',
      description: 'Scanning 12 global hubs in parallel, crawling live emails & running 9-layer HTTPS verification...',
    });
    try {
      const campIds = campaigns.map((c) => c.id);
      let totalDiscovered = 0;
      let totalChecked = 0;
      let totalVerifiedReady = 0;

      for (let i = 0; i < campIds.length; i += 2) {
        const wave = campIds.slice(i, i + 2);
        const waveResults = await Promise.all(
          wave.map(async (cId) => {
            try {
              const r = await adminAuthFetch('/api/admin/seo', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'run_zengtm_auto_worker',
                  campaignId: cId,
                  harvestOnly: true,
                  forceHarvest: true,
                  maxDispatchesPerRun: 0,
                }),
              });
              const d = await r.json();
              return {
                discovered: Number(d.newlyDiscoveredCount || 0),
                checked: Number(d.autoVerifiedCount || 0),
                verified: Number(d.confirmedDeliverableInPass || 0),
              };
            } catch {
              return { discovered: 0, checked: 0, verified: 0 };
            }
          }),
        );
        for (const wr of waveResults) {
          totalDiscovered += wr.discovered;
          totalChecked += wr.checked;
          totalVerifiedReady += wr.verified;
        }
        fetchCampaigns(true);
      }

      toast({
        title: `⚡ Vault Filled: +${totalDiscovered} Stores • +${totalVerifiedReady} Verified Ready`,
        description: `Checked ${totalChecked} backlog emails across all ${campIds.length} global campaigns.`,
      });
      fetchLeads(selectedCampaign.id, true);
    } catch (e: any) {
      toast({ title: 'Harvest Error', description: e.message, variant: 'destructive' });
    } finally {
      setRunningTurboHarvest(false);
    }
  };

  // Run an immediate Gaussian pass on the selected campaign
  const handleRunGaussianPassNow = async () => {
    setRunningGaussianPass(true);
    toast({
      title: `Running Gaussian Pass • ${selectedCampaign.title}`,
      description: 'Discovering fresh leads, verifying on Port 25, and dispatching to verified inboxes with human timing...',
    });
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'run_zengtm_auto_worker',
          campaignId: selectedCampaign.id,
          maxDispatchesPerRun: 2,
          forceSend: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast({
          title: 'Gaussian Pass Complete',
          description: `${data.newlyDiscoveredCount || 0} discovered • ${data.autoVerifiedCount || 0} verified • ${data.dispatchedCount || 0} sent (${data.sentToday || 0}/${data.dailyCap || 45} today).`,
        });
        fetchLeads(selectedCampaign.id);
        fetchCampaigns();
        fetchSentOutreachHistory();
        fetchOffers(selectedCampaign.id);
        fetchCampaignApiUsage(selectedCampaign.id);
      }
    } catch (e: any) {
      toast({ title: 'Pass Error', description: e.message, variant: 'destructive' });
    } finally {
      setRunningGaussianPass(false);
    }
  };

  // Toggle Offer active in A/B rotation
  const handleToggleOffer = async (offer: CampaignOffer) => {
    const next = !offer.active;
    setOffers((prev) => prev.map((o) => (o.id === offer.id ? { ...o, active: next } : o)));
    try {
      await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_campaign_offer', offerId: offer.id, active: next }),
      });
      toast({
        title: next ? `Offer ${offer.variant} Activated` : `Offer ${offer.variant} Paused`,
        description: next ? 'Included in Gaussian A/B rotation.' : 'Removed from active rotation.',
      });
    } catch (_) {}
  };

  // Save new custom Offer Variant
  const handleSaveNewOffer = async () => {
    if (!newOfferName.trim() || !newOfferHook.trim()) {
      toast({ title: 'Missing Fields', description: 'Offer name and core hook are required.', variant: 'destructive' });
      return;
    }
    setSavingOffer(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_campaign_offer',
          campaignId: selectedCampaign.id,
          variant: newOfferVariant || 'D',
          name: newOfferName,
          angle: newOfferAngle,
          hook: newOfferHook,
          cta: newOfferCta,
          active: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast({ title: `Offer ${newOfferVariant.toUpperCase()} Added`, description: 'Now active in A/B rotation.' });
        setNewOfferName('');
        setNewOfferAngle('');
        setNewOfferHook('');
        setNewOfferCta('');
        setIsNewOfferOpen(false);
        fetchOffers(selectedCampaign.id);
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' });
    } finally {
      setSavingOffer(false);
    }
  };

  // Mark an outreach email replied / not replied (updates real offer reply rates)
  const handleToggleReplied = async (record: SentOutreachRecord) => {
    if (!record.id) return;
    const nextReplied = !record.replied;
    setSentRecords((prev) => prev.map((r) => (r.id === record.id ? { ...r, replied: nextReplied } : r)));
    try {
      await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_outreach_replied', recordId: record.id, replied: nextReplied }),
      });
      fetchOffers(selectedCampaign.id);
      fetchCampaigns();
      toast({
        title: nextReplied ? 'Reply Logged & Attributed' : 'Reply Cleared',
        description: nextReplied
          ? `Attributed reply to ${record.offerVariant ? `Offer ${record.offerVariant}` : selectedCampaign.title}.`
          : 'Updated offer reply rate.',
      });
    } catch (_) {}
  };

  // Sync Gmail Replies
  const handleSyncReplies = async () => {
    setSyncingReplies(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_zengtm_replies' }),
      });
      const data = await res.json();
      toast({
        title: 'Reply Sync Complete',
        description: data.matched > 0
          ? `Matched ${data.matched} new replies from Gmail.`
          : data.reason || `Checked ${data.checked || 0} recent threads — no new replies.`,
      });
      fetchSentOutreachHistory();
      fetchOffers(selectedCampaign.id);
      fetchCampaigns();
    } catch (e: any) {
      toast({ title: 'Sync Error', description: e.message, variant: 'destructive' });
    } finally {
      setSyncingReplies(false);
    }
  };

  const handleSaveSenderInbox = async () => {
    if (!newSenderEmail.trim() || !newSenderPass.trim()) {
      toast({ title: 'Missing Credentials', description: 'Email and App Password / SMTP Password are required.', variant: 'destructive' });
      return;
    }
    setSavingSender(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_sender_inbox',
          email: newSenderEmail.trim(),
          pass: newSenderPass.trim(),
          host: newSenderHost.trim() || 'smtp.gmail.com',
          port: Number(newSenderPort) || 465,
          dailyCap: Number(newSenderCap) || 80,
          active: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast({ title: 'Sender Added to Rotation Pool', description: `${newSenderEmail.trim()} is now live in Gaussian rotation.` });
        setNewSenderEmail('');
        setNewSenderPass('');
        setIsAddSenderOpen(false);
        fetchCampaignApiUsage(selectedCampaign.id);
      } else {
        toast({ title: 'Failed', description: data.error || 'Could not save inbox', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' });
    } finally {
      setSavingSender(false);
    }
  };

  const handleToggleSenderInbox = async (sender: SenderInboxItem) => {
    const next = !sender.active;
    setSenderPool((prev) =>
      prev.map((s) =>
        s.id === sender.id ? { ...s, active: next, pausedReason: next ? null : 'Paused by operator' } : s,
      ),
    );
    await adminAuthFetch('/api/admin/seo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_sender_inbox', senderId: sender.id, active: next }),
    }).catch(() => {});
    fetchCampaigns(true);
  };

  const handleDeleteSenderInbox = async (sender: SenderInboxItem) => {
    if (sender.isEnvDefault) return;
    setSenderPool((prev) => prev.filter((s) => s.id !== sender.id));
    await adminAuthFetch('/api/admin/seo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_sender_inbox', senderId: sender.id }),
    }).catch(() => {});
  };

  const handleUpgradeBossEmails = async () => {
    setUpgradingBossEmails(true);
    toast({
      title: `👑 Finding Direct Boss Emails ($0) • ${selectedCampaign.title}`,
      description: 'Looking up LinkedIn Founders/MDs & verifying firstname@domain over M365 HTTPS at $0...',
    });
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upgrade_m365_founders', campaignId: selectedCampaign.id }),
      });
      const data = await res.json();
      if (data.success) {
        toast({
          title: `👑 Upgraded ${data.upgradedCount || 0}/${data.checked || 0} Stores to Boss Emails`,
          description:
            data.upgradedCount > 0
              ? `Direct executive inboxes verified at $0: ${(data.upgraded || []).slice(0, 2).map((u: any) => `${u.bossName} (${u.newEmail})`).join(', ')}`
              : 'Checked top generic M365 stores — no new public LinkedIn founder matches in this batch.',
        });
        if (data.upgradedCount > 0) {
          fetchLeads(selectedCampaign.id, true);
          fetchCampaigns(true);
        }
      }
    } catch (e: any) {
      toast({ title: 'Upgrade Error', description: e.message, variant: 'destructive' });
    } finally {
      setUpgradingBossEmails(false);
    }
  };

  // Safeway-Formula Zero-Link WhatsApp Message Resolver (Uses live-scraped AI pitch if crafted, else grounded vertical fallback)
  const buildZeroLinkWhatsAppMessage = (
    lead: LeadItem,
    styleOverride?: 'safeway_direct' | 'two_step_confirm' | 'touch2_after_confirm',
  ): string => {
    const style = styleOverride || usbPitchStyle;
    const editKey = `${lead.id}:${style}`;
    if (waDraftEdits[editKey] !== undefined) return waDraftEdits[editKey];

    if (style === 'two_step_confirm' && lead.whatsappPitchTouch1) {
      return lead.whatsappPitchTouch1;
    }
    if (style === 'touch2_after_confirm' && lead.whatsappPitchTouch2) {
      return lead.whatsappPitchTouch2;
    }
    if (style === 'safeway_direct' && lead.whatsappPitchDirect) {
      return lead.whatsappPitchDirect;
    }

    const watHour = (new Date().getUTCHours() + 1) % 24;
    const greeting = watHour < 12 ? 'Good morning' : watHour < 17 ? 'Good afternoon' : 'Good evening';
    const firstName = lead.contactName ? lead.contactName.split(' ')[0] : '';
    const salutation = firstName ? `${greeting} ${firstName}` : greeting;
    const city = (lead.location || 'Nigeria').split(',')[0].trim();

    if (style === 'two_step_confirm') {
      return `${salutation}, is this the official WhatsApp line for ${lead.company}${city && city !== 'Global' && city !== 'Nigeria' ? ` in ${city}` : ''}?`;
    }

    const painHint = lead.primaryPainPoint || selectedCampaign.painPoint;
    const stackNote = lead.detectedSoftware
      ? ` — noticed you're currently on ${lead.detectedSoftware}`
      : city && city !== 'Global'
        ? ` in ${city}`
        : '';

    const core = `I looked at ${lead.company}${stackNote} and saw how much moves through your store daily, yet ${painHint.toLowerCase()}. I build Zeneva specifically for retail businesses like yours — fast checkout, live multi-branch inventory & expiry tracking, WhatsApp/thermal receipts, and cashier audit alerts you can check from your phone. I have a short 60-second demo video showing how a store like yours runs on it — would you like to see it?`;

    if (style === 'touch2_after_confirm') {
      return `${greeting}, thank you for confirming. ${core}`;
    }
    return `${salutation}, Bello here. ${core}`;
  };

  // Live-research a lead's actual website & craft a Safeway-style hyper-compelling WhatsApp pitch
  const handleCraftCompellingWaPitch = async (lead: LeadItem, silent = false) => {
    setCraftingWaLeadId(lead.id);
    try {
      const res = await adminAuthFetch(`${apiBase()}/api/admin/seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'craft_whatsapp_pitch',
          leadId: lead.id,
          campaignId: selectedCampaign.id,
          campaignTitle: selectedCampaign.title,
          companyName: lead.company,
          domain: lead.domain,
          url: lead.url,
          recipientName: lead.contactName,
          location: lead.location,
          description: lead.description,
          detectedSoftware: lead.detectedSoftware,
          detectedTechStack: lead.detectedTechStack,
          buyingSignals: lead.buyingSignals,
          primaryPainPoint: lead.primaryPainPoint,
        }),
      });
      const data = await res.json();
      if (data.success && data.pitch) {
        const nowIso = new Date().toISOString();
        setLeads((prev) =>
          prev.map((l) =>
            l.id === lead.id
              ? {
                  ...l,
                  whatsappPitchDirect: data.pitch.directPitch || data.pitch.text,
                  whatsappPitchTouch1: data.pitch.touch1Confirm,
                  whatsappPitchTouch2: data.pitch.touch2AfterConfirm,
                  whatsappPitchEvidence: data.pitch.evidenceSummary || [],
                  whatsappPitchGap: data.pitch.observedGap || null,
                  whatsappPitchCraftedAt: nowIso,
                }
              : l,
          ),
        );
        // Clear stale inline draft edits for this lead so fresh AI pitch appears immediately
        setWaDraftEdits((prev) => {
          const next = { ...prev };
          delete next[`${lead.id}:safeway_direct`];
          delete next[`${lead.id}:two_step_confirm`];
          delete next[`${lead.id}:touch2_after_confirm`];
          return next;
        });
        if (!silent) {
          setExpandedWaLeadId(lead.id);
          toast({
            title: `✨ Crafted Safeway Pitch for ${lead.company}`,
            description: data.pitch.scrapedSite
              ? `Live site inspected (${(data.pitch.evidenceSummary || []).slice(0, 2).join(' • ')})`
              : `Grounded from lead profile via ${data.pitch.provider || 'AI'}`,
          });
        }
        return data.pitch;
      }
      if (!silent) {
        toast({ title: 'Craft Failed', description: data.error || 'Could not craft pitch.', variant: 'destructive' });
      }
      return null;
    } catch (e: any) {
      if (!silent) toast({ title: 'Craft Error', description: e.message, variant: 'destructive' });
      return null;
    } finally {
      setCraftingWaLeadId(null);
    }
  };

  // Pre-research & craft Safeway pitches for the top 5 unsent clean WhatsApp leads
  const handleCraftTop5WaPitches = async (queueLeads: LeadItem[]) => {
    const targets = queueLeads
      .filter((l) => !l.whatsappSentAt && !l.whatsappInvalid && !l.whatsappPitchCraftedAt)
      .slice(0, 5);
    if (targets.length === 0) {
      toast({
        title: 'Top 5 Already Researched',
        description: 'Every upcoming unsent lead already has a live-researched Safeway pitch ready!',
      });
      return;
    }
    setBulkCraftingWa(true);
    let crafted = 0;
    try {
      for (const lead of targets) {
        const res = await handleCraftCompellingWaPitch(lead, true);
        if (res) crafted++;
      }
      toast({
        title: `✨ Researched & Crafted ${crafted}/${targets.length} Safeway Pitches`,
        description: 'Click any row to preview/tweak its live-scraped message before running your USB queue.',
      });
    } finally {
      setBulkCraftingWa(false);
    }
  };

  // Detect USB-connected Android Phone (USB Debugging) & WhatsApp Business package
  const fetchAdbPhoneStatus = useCallback(async (showToast = false) => {
    setCheckingAdbPhone(true);
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_adb_phone_status' }),
      });
      const data = await res.json();
      if (data.success && data.phone) {
        setAdbPhone(data.phone);
        if (data.phone.preferredPackage) {
          setUsbWaPackage(data.phone.preferredPackage);
        }
        if (data.llmStatus) setFastLlmStatus(data.llmStatus);
        if (showToast) {
          toast({
            title: data.phone.connected
              ? `📱 USB Phone Ready: ${data.phone.model || data.phone.serial}`
              : data.phone.unauthorized
                ? 'Tap "Allow USB Debugging" on Your Phone'
                : 'No USB Phone Detected',
            description: data.phone.helpMessage,
            variant: data.phone.connected ? 'default' : 'destructive',
          });
        }
      }
    } catch (e: any) {
      if (showToast) toast({ title: 'USB Check Failed', description: e.message, variant: 'destructive' });
    } finally {
      setCheckingAdbPhone(false);
    }
  }, [toast]);

  // Auto-detect USB phone lazily the moment operator enters WhatsApp Hub
  useEffect(() => {
    if (currentView === 'whatsapp' && !adbPhone && !checkingAdbPhone) {
      fetchAdbPhoneStatus(false);
    }
  }, [currentView, adbPhone, checkingAdbPhone, fetchAdbPhoneStatus]);

  // Send / Open / Verify a single lead via USB-connected Android WhatsApp Business!
  const handleSendUsbWhatsApp = async (
    lead: LeadItem,
    explicitMode?: 'check_only' | 'stage_on_phone' | 'auto_send',
    explicitStyle?: 'safeway_direct' | 'two_step_confirm' | 'touch2_after_confirm',
  ) => {
    const rawPhone = lead.whatsapp || lead.phone || '';
    if (!rawPhone) return null;
    const modeToUse = explicitMode || (usbWaMode === 'browser' ? 'stage_on_phone' : usbWaMode);
    const styleToUse = explicitStyle || usbPitchStyle;
    const hasCustomOrCrafted =
      waDraftEdits[`${lead.id}:${styleToUse}`] !== undefined ||
      Boolean(lead.whatsappPitchCraftedAt) ||
      styleToUse === 'touch2_after_confirm';
    const msg = buildZeroLinkWhatsAppMessage(lead, styleToUse);

    setUsbBusyLeadId(lead.id);
    try {
      const res = await adminAuthFetch(`${apiBase()}/api/admin/seo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_usb_whatsapp',
          leadId: lead.id,
          campaignId: selectedCampaign.id,
          campaignTitle: selectedCampaign.title,
          companyName: lead.company,
          domain: lead.domain,
          url: lead.url,
          description: lead.description,
          recipientName: lead.contactName,
          buyingSignals: lead.buyingSignals,
          detectedSoftware: lead.detectedSoftware,
          detectedTechStack: lead.detectedTechStack,
          primaryPainPoint: lead.primaryPainPoint,
          phone: rawPhone,
          message: msg,
          location: lead.location,
          mode: modeToUse,
          pitchStyle: styleToUse === 'two_step_confirm' ? 'two_step_confirm' : 'safeway_direct',
          autoCraft: modeToUse !== 'check_only' && !hasCustomOrCrafted,
          packageName: usbWaPackage,
        }),
      });
      const data = await res.json();
      const nowIso = new Date().toISOString();
      const pitchPatch = data.pitch
        ? {
            whatsappPitchDirect: data.pitch.directPitch,
            whatsappPitchTouch1: data.pitch.touch1Confirm,
            whatsappPitchTouch2: data.pitch.touch2AfterConfirm,
            whatsappPitchEvidence: data.pitch.evidenceSummary || [],
            whatsappPitchGap: data.pitch.observedGap || null,
            whatsappPitchCraftedAt: nowIso,
          }
        : {};

      if (data.status === 'not_on_whatsapp' || data.status === 'invalid_format') {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === lead.id
              ? {
                  ...l,
                  ...pitchPatch,
                  whatsapp: data.normalizedPhone || l.whatsapp,
                  whatsappInvalid: true,
                  whatsappVerified: false,
                  whatsappInvalidReason: data.reason,
                  whatsappCheckedAt: nowIso,
                }
              : l,
          ),
        );
        toast({
          title: `❌ Wrong / Non-WhatsApp Number: ${lead.company}`,
          description: data.reason,
          variant: 'destructive',
        });
      } else if (data.status === 'sent') {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === lead.id
              ? {
                  ...l,
                  ...pitchPatch,
                  whatsapp: data.normalizedPhone || l.whatsapp,
                  whatsappInvalid: false,
                  whatsappVerified: true,
                  whatsappSentAt: nowIso,
                  whatsappSentVia: data.sentVia || usbWaPackage,
                  whatsappLastSentMessage: data.dispatchedMessage || msg,
                }
              : l,
          ),
        );
        toast({
          title: `📱 Sent via WhatsApp Business → ${lead.company}`,
          description: data.pitch?.scrapedSite
            ? `Auto-researched live site & sent Safeway pitch! ${data.reason}`
            : data.reason,
        });
      } else if (data.status === 'staged_on_phone' || data.status === 'valid_on_whatsapp') {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === lead.id
              ? {
                  ...l,
                  ...pitchPatch,
                  whatsapp: data.normalizedPhone || l.whatsapp,
                  whatsappInvalid: false,
                  whatsappVerified: true,
                  whatsappInvalidReason: null,
                  whatsappCheckedAt: nowIso,
                }
              : l,
          ),
        );
        toast({
          title:
            data.status === 'valid_on_whatsapp'
              ? `✅ Valid WhatsApp: ${lead.company}`
              : `📱 Opened Safeway Pitch on Phone: ${lead.company}`,
          description: data.reason,
        });
      } else {
        toast({
          title: data.emergencyStop ? '🛑 Emergency Safety Stop' : 'USB Phone Action Paused',
          description: data.reason || data.error || 'Ensure phone is plugged in and unlocked.',
          variant: 'destructive',
        });
      }
      return data;
    } catch (e: any) {
      toast({ title: 'USB Bridge Error', description: e.message, variant: 'destructive' });
      return null;
    } finally {
      setUsbBusyLeadId(null);
    }
  };

  // Safe Human-Paced USB Auto-Queue (runs up to 5 leads with 35–55s anti-ban delay & instant auto-skip on wrong numbers!)
  const handleRunUsbBatchQueue = async (queueLeads: LeadItem[], maxCount = 5, remainingDailyQuota = 20) => {
    if (!adbPhone?.connected) {
      toast({
        title: 'Plug In Your Android Phone First',
        description: 'Connect your phone via USB cable with USB Debugging ON, then click Detect Phone.',
        variant: 'destructive',
      });
      return;
    }
    const candidates = queueLeads
      .filter((l) => !l.whatsappSentAt && !l.whatsappInvalid && Boolean(l.whatsapp || l.phone))
      .slice(0, Math.min(maxCount, remainingDailyQuota));

    if (candidates.length === 0) {
      toast({
        title: remainingDailyQuota <= 0 ? 'Daily 20/Day Anti-Ban Cap Reached' : 'No Unsent Clean Numbers Left',
        description:
          remainingDailyQuota <= 0
            ? 'You already hit 20 WhatsApp sends today — wait until tomorrow to keep your SIM safe.'
            : 'Mine more owners via Live Scour → Owner Gmails + WhatsApp!',
      });
      return;
    }

    usbBatchAbortRef.current = false;
    let sent = 0;
    let invalid = 0;

    setUsbBatchState({
      active: true,
      current: 0,
      total: candidates.length,
      sent: 0,
      invalid: 0,
      currentCompany: candidates[0].company,
      cooldownSec: 0,
    });

    for (let i = 0; i < candidates.length; i++) {
      if (usbBatchAbortRef.current) break;
      const lead = candidates[i];
      setUsbBatchState((prev) =>
        prev ? { ...prev, current: i + 1, currentCompany: lead.company, cooldownSec: 0 } : prev,
      );

      const res = await handleSendUsbWhatsApp(lead, usbWaMode === 'auto_send' ? 'auto_send' : 'stage_on_phone');
      if (!res) break;
      if (res.emergencyStop || res.status === 'no_phone' || res.status === 'phone_unauthorized' || res.status === 'daily_cap_reached') {
        break;
      }

      if (res.status === 'not_on_whatsapp' || res.status === 'invalid_format') {
        invalid++;
        setUsbBatchState((prev) => (prev ? { ...prev, invalid } : prev));
        // Wrong number was auto-dismissed on phone — move on quickly (3s) without wasting a 45s delay!
        if (i < candidates.length - 1 && !usbBatchAbortRef.current) {
          await new Promise((r) => setTimeout(r, 3000));
        }
        continue;
      }

      if (res.status === 'sent' || res.status === 'staged_on_phone') {
        sent++;
        setUsbBatchState((prev) => (prev ? { ...prev, sent } : prev));
        if (i < candidates.length - 1 && !usbBatchAbortRef.current) {
          // Random 35–55s organic human cooldown between real WhatsApp sends!
          const delaySec = usbWaMode === 'auto_send' ? Math.floor(35 + Math.random() * 21) : 12;
          for (let sec = delaySec; sec > 0; sec--) {
            if (usbBatchAbortRef.current) break;
            setUsbBatchState((prev) => (prev ? { ...prev, cooldownSec: sec } : prev));
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }
    }

    setUsbBatchState(null);
    toast({
      title: usbBatchAbortRef.current ? 'USB WhatsApp Queue Stopped' : '📱 USB WhatsApp Batch Complete',
      description: `Sent/Opened: ${sent} • Auto-flagged Invalid/Not-on-WA: ${invalid}`,
    });
  };

  // Fix a wrong WhatsApp number inline & clear the invalid flag
  const handleFixLeadWhatsApp = async (lead: LeadItem) => {
    const edited = window.prompt(
      `Enter corrected international WhatsApp number for ${lead.company} (e.g. +2348012345678):`,
      lead.whatsapp || lead.phone || '+234',
    );
    if (!edited || !edited.trim()) return;
    try {
      const res = await adminAuthFetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_lead_whatsapp',
          leadId: lead.id,
          campaignId: selectedCampaign.id,
          phone: edited.trim(),
          location: lead.location,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === lead.id
              ? {
                  ...l,
                  whatsapp: data.normalizedPhone || edited.trim(),
                  phone: edited.trim(),
                  whatsappInvalid: false,
                  whatsappInvalidReason: null,
                }
              : l,
          ),
        );
        toast({
          title: `Updated WhatsApp for ${lead.company}`,
          description: data.formatValid
            ? `Saved +${data.normalizedPhone} — ready to verify or send via USB.`
            : data.reason || 'Number saved.',
        });
      }
    } catch (e: any) {
      toast({ title: 'Update Failed', description: e.message, variant: 'destructive' });
    }
  };

  // Anti-Ban Zero-Link Message #1 WhatsApp Launcher (routes to USB Phone if connected & USB mode active, or Browser wa.me!)
  const handleLaunchWhatsAppQueueItem = async (lead: LeadItem) => {
    if (adbPhone?.connected && usbWaMode !== 'browser') {
      await handleSendUsbWhatsApp(lead);
      return;
    }
    const digits = getCleanWhatsAppDigits(lead.whatsapp || lead.phone || '');
    if (!digits) return;
    const msg = buildZeroLinkWhatsAppMessage(lead);
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');

    const nowIso = new Date().toISOString();
    setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, whatsappSentAt: nowIso } : l)));
    await adminAuthFetch('/api/admin/seo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'mark_whatsapp_sent',
        leadId: lead.id,
        campaignId: selectedCampaign.id,
        companyName: lead.company,
      }),
    }).catch(() => {});
  };

  const handleCopyWhatsAppStep2Link = (lead: LeadItem) => {
    const auditLink = `https://zeneva.space/for/${encodeURIComponent(lead.id)}?company=${encodeURIComponent(lead.company)}&sector=${encodeURIComponent(selectedCampaign.title)}`;
    const step2 = `Awesome — here's the quick 60-second walkthrough tailored for ${lead.company}: ${auditLink} — let me know if you want me to load a sample of your catalog into a free test workspace!`;
    navigator.clipboard?.writeText(step2);
    toast({
      title: `Copied Step-2 Demo Reply for ${lead.company}`,
      description: 'Paste into WhatsApp AFTER they reply to your zero-link opener.',
    });
  };

  // Export CSV
  const handleExportLeads = () => {
    const rows = [
      ['Company', 'Domain', 'Description', 'Location', 'Email', 'Verification', 'Buying Signals', 'Fit Score', 'Sent Status', 'Offer Variant'],
      ...filteredLeads.map((l) => [
        l.company,
        l.domain,
        l.description,
        l.location,
        l.email || '',
        l.verification?.status || 'unverified',
        (l.buyingSignals || []).join(' | '),
        l.fitScore || 0,
        l.sentStatus || 'pending',
        l.lastOfferVariant || '',
      ]),
    ];
    downloadCsv(`zengtm-${selectedCampaign.id}.csv`, rows);
    toast({ title: 'Export Complete', description: `${filteredLeads.length} leads exported to CSV.` });
  };

  const GENERIC_ROLE_UI_RE =
    /^(?:info|infos|sales|hello|hi|enquiries|enquiry|inquiries|inquiry|office|admin|care|contact|support|customercare|customerservice|customerservices|customersupport|clientcare|clientservice|reception|orders|store|pharmacy|help|general|mail|finance|accounts|hr|careers|reservations|admissions|governance|complaints|marketing|legal|team|service|services|branch)@|\.(?:branch|store|office|support)@/i;
  const isBossOrOwnerEmail = (l: LeadItem) => {
    const em = String(l.email || '').trim().toLowerCase();
    return Boolean(em) && !GENERIC_ROLE_UI_RE.test(em);
  };

  const brokenLeadsCount = leads.filter(
    (l) => l.bounced === true || l.verification?.status === 'invalid'
  ).length;
  const bossReadyLeadsCount = leads.filter(
    (l) =>
      !l.bounced &&
      l.verification?.status === 'verified' &&
      l.verification?.canSend &&
      l.sentStatus !== 'sent' &&
      isBossOrOwnerEmail(l)
  ).length;
  const verifiedLeadsCount = leads.filter(
    (l) =>
      !l.bounced &&
      l.verification?.status === 'verified' &&
      l.verification?.canSend &&
      l.sentStatus !== 'sent'
  ).length;
  const unverifiedLeadsCount = leads.filter(
    (l) =>
      Boolean(l.email) &&
      !l.bounced &&
      l.verification?.status !== 'verified' &&
      l.verification?.status !== 'invalid' &&
      l.sentStatus !== 'sent'
  ).length;
  const sentLeadsCount = leads.filter((l) => l.sentStatus === 'sent' && !l.bounced).length;
  const noEmailLeadsCount = leads.filter((l) => !l.email).length;

  const filteredLeads = leads.filter((lead) => {
    const isBroken = lead.bounced === true || lead.verification?.status === 'invalid';
    if (leadStatusFilter === 'boss_ready') {
      if (isBroken || !(lead.verification?.status === 'verified' && lead.verification?.canSend && lead.sentStatus !== 'sent' && isBossOrOwnerEmail(lead))) return false;
    } else if (leadStatusFilter === 'verified') {
      if (isBroken || !(lead.verification?.status === 'verified' && lead.verification?.canSend && lead.sentStatus !== 'sent')) return false;
    } else if (leadStatusFilter === 'unverified') {
      if (isBroken || !(Boolean(lead.email) && lead.verification?.status !== 'verified' && lead.sentStatus !== 'sent')) return false;
    } else if (leadStatusFilter === 'broken') {
      if (!isBroken) return false;
    } else if (leadStatusFilter === 'sent') {
      if (lead.sentStatus !== 'sent' || lead.bounced) return false;
    } else if (leadStatusFilter === 'no_email') {
      if (Boolean(lead.email)) return false;
    }

    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      lead.company.toLowerCase().includes(q) ||
      lead.domain.toLowerCase().includes(q) ||
      lead.location.toLowerCase().includes(q) ||
      (lead.description && lead.description.toLowerCase().includes(q)) ||
      (lead.email && lead.email.toLowerCase().includes(q)) ||
      (lead.contactName && lead.contactName.toLowerCase().includes(q))
    );
  });

  const visibleSentRecords =
    emailsScope === 'campaign'
      ? sentRecords.filter(
          (r) =>
            r.campaignId === selectedCampaign.id ||
            (r.campaign && r.campaign.toLowerCase() === selectedCampaign.title.toLowerCase())
        )
      : sentRecords;

  const verifiedReadyCount = leads.filter(
    (l) => l.verification?.status === 'verified' && l.verification?.canSend && l.sentStatus !== 'sent'
  ).length;

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#FAFAFA] dark:bg-[#09090b] text-slate-800 dark:text-zinc-200 font-zengtm zengtm-type tracking-[-0.015em] antialiased">
      {/* ========================================================= */}
      {/* LEFT SIDEBAR: LIVE CAMPAIGNS + REAL-TIME DAEMON FEED      */}
      {/* ========================================================= */}
      <aside className="w-64 sm:w-72 border-r border-slate-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] flex flex-col justify-between shrink-0 h-full overflow-hidden select-none">
        <div className="p-4 sm:p-5 space-y-5 overflow-y-auto flex-1">
          {/* 1. ZenGTM Logo Header */}
          <div className="flex items-center justify-between pt-1 pb-1">
            <div className="flex items-center gap-2.5">
              <div className="w-6 h-6 rounded-lg bg-orange-600 flex items-center justify-center text-white font-extrabold text-xs shadow-xs">
                Z
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-lg text-slate-900 dark:text-white tracking-tight">
                  Zen<span className="text-[#F47125]">GTM</span>
                </span>
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-orange-100 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 border border-orange-200 dark:border-orange-900/40">
                  v4.1
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => fetchCampaigns()}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 transition-colors p-1"
              title="Refresh live counts & daemon feed"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 2. Live Campaigns (6 Canonical Pipelines — 100% Real Storefront Counts) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10px] text-slate-400 font-bold uppercase tracking-wider px-1">
              <span>Live Campaigns ({campaigns.length})</span>
              <span className="font-mono text-emerald-600 dark:text-emerald-400">✓ Ready / Total</span>
            </div>

            <div className="space-y-1">
              {campaigns.map((camp) => {
                const isSelected = selectedCampaign.id === camp.id;
                return (
                  <button
                    key={camp.id}
                    type="button"
                    onClick={() => setSelectedCampaignId(camp.id)}
                    className={`w-full px-3 py-2 rounded-xl text-left text-xs transition-all flex items-center justify-between gap-2 border ${
                      isSelected
                        ? 'bg-white dark:bg-[#111113] border-slate-900 dark:border-white text-slate-900 dark:text-white font-bold shadow-xs'
                        : 'bg-transparent border-transparent text-slate-600 dark:text-zinc-400 hover:bg-slate-100/70 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className="text-sm shrink-0">{camp.icon || '🛍️'}</span>
                      <span className="truncate">{camp.title}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {camp.verifiedCount > 0 && (
                        <span
                          title={`${camp.verifiedCount} Port-25 verified ready to send`}
                          className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400"
                        >
                          {camp.verifiedCount}✓
                        </span>
                      )}
                      <span
                        title={`${camp.totalLeads} clean storefront leads in Firestore`}
                        className={`text-[11px] font-mono font-bold ${
                          isSelected ? 'text-slate-900 dark:text-white' : 'text-slate-400'
                        }`}
                      >
                        {formatCompactCount(camp.totalLeads || 0)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Real-Time Daemon Activity Feed */}
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800/80">
            <div className="flex items-center justify-between text-[10px] text-slate-400 font-bold uppercase tracking-wider px-1">
              <span className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${engineState.autopilotEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                Live Daemon Feed
              </span>
              <span className="font-mono text-[9px] text-slate-400">Auto-sync</span>
            </div>

            {activityLog.length === 0 ? (
              <p className="text-[11px] text-slate-400 px-1 py-2 leading-relaxed">
                Waiting for next background pass... Discovery, Port 25 checks, Day-3/7 follow-ups, and Gmail replies appear here live.
              </p>
            ) : (
              <div className="space-y-1.5">
                {activityLog.slice(0, 8).map((ev, idx) => {
                  const dotColor =
                    ev.type === 'reply'
                      ? 'bg-emerald-500'
                      : ev.type === 'send' || ev.type === 'followup'
                        ? 'bg-blue-500'
                        : ev.type === 'verify'
                          ? 'bg-teal-500'
                          : ev.type === 'moltseats'
                            ? 'bg-purple-500'
                            : 'bg-orange-400';
                  return (
                    <div
                      key={ev.id || idx}
                      className="px-2.5 py-2 rounded-lg bg-slate-50/70 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800/70 space-y-0.5"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex items-start gap-1.5 min-w-0">
                          <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${dotColor}`} />
                          <p className="text-[11px] font-semibold text-slate-700 dark:text-zinc-200 leading-snug">
                            {ev.summary}
                          </p>
                        </div>
                        <span className="text-[9px] font-mono text-slate-400 shrink-0 pt-0.5">
                          {formatRelativeTime(ev.createdAt)}
                        </span>
                      </div>
                      {ev.detail && (
                        <p className="text-[10px] font-mono text-slate-400 truncate pl-3">
                          {ev.detail}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Daily Daemon Heartbeat Footer */}
        <div className="p-4 border-t border-slate-100 dark:border-zinc-800/80 space-y-1.5 bg-slate-50/50 dark:bg-[#09090b] shrink-0">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
              <Radio className={`w-3.5 h-3.5 ${engineState.autopilotEnabled ? 'text-emerald-500 animate-pulse' : 'text-amber-500'}`} />
              Gaussian Daily Quota
            </span>
            <span className="font-mono font-bold text-[11px] text-slate-900 dark:text-white">
              {engineState.sentToday}/{engineState.dailyCap || 200}
            </span>
          </div>
          <p className="text-[10px] text-slate-400 leading-snug line-clamp-2">
            Sender &amp; Replies: <span className="font-mono text-slate-500">zenevapos@gmail.com</span> (IMAP auto-sync + Day-3/7 follow-ups)
          </p>
        </div>
      </aside>

      {/* ========================================================= */}
      {/* RIGHT MAIN AREA: FULL WIDTH, 5-STAGE GTM LIFECYCLE OS     */}
      {/* ========================================================= */}
      <main className="flex-1 flex flex-col h-full overflow-hidden bg-white dark:bg-[#09090b]">
        {/* TOP 5-STAGE GTM LIFECYCLE SWITCHER BAR */}
        <nav className="px-6 py-2 border-b border-slate-200/80 dark:border-zinc-800/80 bg-[#FBFBFA] dark:bg-[#09090b] flex items-center justify-between gap-3 shrink-0 overflow-x-auto select-none">
          <div className="flex items-center gap-1.5">
            {[
              {
                id: 'acquire' as const,
                num: '01',
                label: 'Acquire',
                badge: formatCompactCount(campaigns.reduce((acc, c) => acc + (c.totalLeads || 0), 0)),
                alert: false,
              },
              {
                id: 'activate' as const,
                num: '02',
                label: 'Activate',
                badge: lifecycleData ? `${lifecycleData.summary.stalledActivation} stalled` : '...',
                alert: (lifecycleData?.summary.stalledActivation || 0) > 0,
              },
              {
                id: 'convert' as const,
                num: '03',
                label: 'Convert',
                badge: lifecycleData
                  ? `${(lifecycleData.summary.failedPaymentsPending || 0) + lifecycleData.summary.hotReplies + lifecycleData.summary.hotIntent + lifecycleData.summary.pqlTrials} hot`
                  : '...',
                alert:
                  (lifecycleData?.summary.failedPaymentsPending || 0) +
                    (lifecycleData?.summary.hotReplies || 0) +
                    (lifecycleData?.summary.hotIntent || 0) >
                  0,
              },
              {
                id: 'retain' as const,
                num: '04',
                label: 'Retain',
                badge: lifecycleData
                  ? `${lifecycleData.summary.criticalChurn + lifecycleData.summary.slippingChurn} risk`
                  : '...',
                alert: (lifecycleData?.summary.criticalChurn || 0) > 0,
              },
              {
                id: 'expand' as const,
                num: '05',
                label: 'Expand',
                badge: lifecycleData
                  ? `${lifecycleData.summary.upsellReady + lifecycleData.summary.referralChampions} ready`
                  : '...',
                alert: false,
              },
            ].map((st) => {
              const active = lifecycleStage === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setLifecycleStage(st.id);
                    if (st.id !== 'acquire' && !lifecycleData) fetchLifecycleSnapshot();
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap border ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-zinc-900 dark:border-white shadow-2xs'
                      : 'bg-white dark:bg-[#111113] text-slate-600 dark:text-zinc-400 border-slate-200/80 dark:border-zinc-800 hover:border-slate-400'
                  }`}
                >
                  <span className={`font-mono text-[10px] ${active ? 'text-orange-400 dark:text-orange-600' : 'text-slate-400'}`}>
                    {st.num}
                  </span>
                  <span>{st.label}</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                      active
                        ? 'bg-white/15 text-white dark:bg-zinc-900/15 dark:text-zinc-900'
                        : st.alert
                          ? 'bg-orange-100 text-orange-700 dark:bg-orange-950/70 dark:text-orange-300'
                          : 'bg-slate-100 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400'
                    }`}
                  >
                    {st.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {lifecycleData?.funnelMetrics ? (
            <div className="hidden xl:flex items-center gap-3 text-[10px] font-mono text-slate-500 shrink-0">
              <span>
                Act: <strong className="text-slate-900 dark:text-white">{lifecycleData.funnelMetrics.signupToActivatedPct}%</strong>
              </span>
              <span className="text-slate-300">&bull;</span>
              <span>
                Paid: <strong className="text-emerald-600">{lifecycleData.funnelMetrics.paidMerchants}</strong> ({lifecycleData.funnelMetrics.activatedToPaidPct}%)
              </span>
              <span className="text-slate-300">&bull;</span>
              <span>
                1st Sale: <strong className="text-slate-900 dark:text-white">{lifecycleData.funnelMetrics.medianTimeToFirstSaleHrs !== null ? `${lifecycleData.funnelMetrics.medianTimeToFirstSaleHrs}h` : '—'}</strong>
              </span>
              {lifecycleData.funnelMetrics.failedPaymentsPending > 0 && (
                <>
                  <span className="text-slate-300">&bull;</span>
                  <button
                    type="button"
                    onClick={() => setLifecycleStage('convert')}
                    className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold"
                  >
                    💳 {lifecycleData.funnelMetrics.failedPaymentsPending} failed pay
                  </button>
                </>
              )}
            </div>
          ) : (
            <span className="hidden 2xl:inline text-[10px] font-mono text-slate-400 shrink-0">
              Full-Funnel GTM Operating System &bull; Live Firestore Sync
            </span>
          )}
        </nav>

        {lifecycleStage !== 'acquire' ? (
          <ZenGtmLifecycleViews
            stage={lifecycleStage}
            data={lifecycleData}
            loading={loadingLifecycle}
            onRefresh={() => fetchLifecycleSnapshot(true)}
          />
        ) : (
          <>
        {/* TOP LIVE CLICKABLE PIPELINE STAGES & GAUSSIAN HEADER BAR */}
        <header className="px-6 py-3.5 border-b border-slate-200/80 dark:border-zinc-800/80 flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#09090b]">
          {/* Interactive Live Pipeline Stages for Selected Campaign */}
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 text-xs">
            <button
              type="button"
              onClick={() => { setCurrentView('companies'); setLeadStatusFilter('all'); }}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#111113] hover:border-slate-400 transition-colors flex items-center gap-1.5 shrink-0"
            >
              <span className="text-[10px] font-bold uppercase text-slate-400">Storefronts</span>
              <span className="font-mono font-extrabold text-slate-900 dark:text-white">{leads.length}</span>
            </button>
            <span className="text-slate-300">&rarr;</span>
            <button
              type="button"
              onClick={() => { setCurrentView('companies'); setLeadStatusFilter('verified'); }}
              className="px-2.5 py-1 rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 hover:border-emerald-400 transition-colors flex items-center gap-1.5 shrink-0"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${verifiedReadyCount > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
              <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Verified Ready</span>
              <span className="font-mono font-extrabold text-emerald-700 dark:text-emerald-300">{verifiedReadyCount}</span>
            </button>
            <span className="text-slate-300">&rarr;</span>
            <button
              type="button"
              onClick={() => setCurrentView('emails')}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] hover:border-slate-400 transition-colors flex items-center gap-1.5 shrink-0"
            >
              <span className="text-[10px] font-bold uppercase text-slate-400">Sent</span>
              <span className="font-mono font-extrabold text-blue-600 dark:text-blue-400">{selectedCampaign.pitchedCount || sentLeadsCount}</span>
            </button>
            <span className="text-slate-300">&rarr;</span>
            <button
              type="button"
              onClick={() => setCurrentView('offers')}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] hover:border-slate-400 transition-colors flex items-center gap-1.5 shrink-0"
            >
              <span className="text-[10px] font-bold uppercase text-slate-400">Replies</span>
              <span className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                {selectedCampaign.repliedCount || 0} ({(selectedCampaign.replyRate || 0).toFixed(1)}%)
              </span>
            </button>
          </div>

          {/* Live Daily Quota (200/day) + Gaussian Autopilot Toggle + Run Pass */}
          <div className="flex items-center gap-2 self-end xl:self-center shrink-0">
            <div className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#111113] text-xs font-mono text-slate-600 dark:text-zinc-400 flex items-center gap-2 shadow-2xs" title="Amplemarket Precision Mode: Autopilot ONLY sends to verified named Bosses & Direct Owner emails in Nigeria, Africa & UAE (zero info@/sales@ waste!)">
              <span className={`w-2 h-2 rounded-full ${engineState.autopilotEnabled ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>{engineState.sentToday}/{engineState.dailyCap || 200} today &bull; 🎯 Boss-Only NG/AF/UAE</span>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleTurboHarvestAll}
              disabled={runningTurboHarvest}
              className="h-8 text-xs font-bold gap-1.5 border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300"
              title="Aggressively discover & verify leads across all 6 campaigns in parallel (fills Verified Ready vault without sending)"
            >
              <Sparkles className={`w-3.5 h-3.5 text-emerald-600 ${runningTurboHarvest ? 'animate-spin' : ''}`} />
              <span>{runningTurboHarvest ? 'Harvesting 6...' : 'Harvest All 6'}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleRunGaussianPassNow}
              disabled={runningGaussianPass}
              className="h-8 text-xs font-bold gap-1.5 border-slate-200 dark:border-zinc-800"
              title="Immediately scour new leads, verify Port 25, and send 1–2 Gaussian-paced emails for this campaign"
            >
              <Zap className={`w-3.5 h-3.5 text-orange-500 ${runningGaussianPass ? 'animate-spin' : ''}`} />
              <span>{runningGaussianPass ? 'Running...' : 'Run Pass Now'}</span>
            </Button>

            <Button
              onClick={handleToggleGaussianAutopilot}
              className={`font-bold text-xs px-4 py-2 h-8 rounded-lg shadow-sm transition-all gap-1.5 ${
                engineState.autopilotEnabled
                  ? 'bg-[#059669] hover:bg-[#047857] text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900'
              }`}
            >
              {engineState.autopilotEnabled ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Gaussian Daily: ON</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Start Daily Outreach</span>
                </>
              )}
            </Button>
          </div>
        </header>

        {/* ZERO ACTIVE SENDERS ALERT BANNER */}
        {typeof engineState.totalSendersCount === 'number' &&
          engineState.totalSendersCount > 0 &&
          engineState.activeSendersCount === 0 && (
            <div className="px-6 py-2.5 bg-rose-50 dark:bg-rose-950/30 border-b border-rose-200/80 dark:border-rose-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
              <div className="flex items-start sm:items-center gap-2 text-xs text-rose-800 dark:text-rose-200 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <span className="font-bold">Sending Halted &mdash; 0 of {engineState.totalSendersCount} Sender Inboxes Active.</span>{' '}
                  <span className="text-rose-700/90 dark:text-rose-300/90">
                    {engineState.pausedSendersSummary || 'All sender accounts are paused or at daily cap.'}
                  </span>
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setCurrentView('usage');
                  fetchCampaignApiUsage(selectedCampaignId, true);
                }}
                className="h-7 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white shrink-0"
              >
                Open Senders &amp; Resume
              </Button>
            </div>
          )}

        {/* SUBNAV PILLS & FILTER BAR */}
        <div className="px-6 py-3 border-b border-slate-100 dark:border-zinc-800/80 flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 shrink-0 bg-[#FCFCFC] dark:bg-[#09090b]">
          {/* View Switcher Pills: Companies | People | Emails | Offers & A/B | API Usage */}
          <div className="flex items-center gap-1 bg-slate-100/80 dark:bg-[#111113] p-1 rounded-xl w-fit overflow-x-auto">
            <button
              type="button"
              onClick={() => setCurrentView('companies')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'companies'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Companies</span>
              <span className="text-[10px] opacity-70 font-mono">({leads.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentView('people')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'people'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>People</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentView('whatsapp')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'whatsapp'
                  ? 'bg-[#059669] text-white shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <WhatsAppIcon className="w-3.5 h-3.5" />
              <span>WhatsApp</span>
              <span className="text-[10px] opacity-80 font-mono">
                ({leads.filter((l) => Boolean(l.whatsapp || l.phone)).length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('mentions');
                if (socialMentions.length === 0) fetchSocialMentions();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'mentions'
                  ? 'bg-[#F47125] text-white shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Megaphone className="w-3.5 h-3.5" />
              <span>Mentions</span>
              {socialMentions.filter((m) => m.status === 'new').length > 0 && (
                <span className="text-[10px] opacity-85 font-mono">
                  ({socialMentions.filter((m) => m.status === 'new').length})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('competitors');
                if (competitorsIntel.length === 0) fetchCompetitorIntel();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'competitors'
                  ? 'bg-orange-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Swords className="w-3.5 h-3.5" />
              <span>Competitors</span>
              <span className="text-[10px] opacity-80 font-mono">({competitorsIntel.length || 7})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('lookalikes');
                if (lookalikeRuns.length === 0) fetchLookalikeRuns();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'lookalikes'
                  ? 'bg-orange-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-pink-500" />
              <span>Lookalikes</span>
              {activeLookalikeRun && (
                <span className="text-[10px] opacity-80 font-mono">({activeLookalikeRun.lookalikes.length})</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('emails');
                if (sentRecords.length === 0) fetchSentOutreachHistory();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'emails'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Emails</span>
              <span className="text-[10px] opacity-70 font-mono">({visibleSentRecords.length || selectedCampaign.pitchedCount || 0})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('offers');
                fetchOffers(selectedCampaignId);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'offers'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Offers &amp; A/B</span>
              <span className="text-[10px] opacity-70 font-mono">({offers.filter((o) => o.active).length || 3})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('analytics');
                if (!analyticsData) fetchAnalytics();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'analytics'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 text-orange-500" />
              <span>Analytics</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentView('usage');
                fetchCampaignApiUsage(selectedCampaignId);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                currentView === 'usage'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Senders &amp; API</span>
              <span className="text-[10px] opacity-70 font-mono">({senderPool.filter((s) => s.active).length || 2})</span>
            </button>
          </div>

          {/* Search & Actions Bar */}
          <div className="flex items-center gap-2 flex-1 max-w-xl justify-end">
            <div className="relative w-full max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Filter ${selectedCampaign.title}...`}
                className="pl-8 h-8 text-xs bg-white dark:bg-[#111113] border-slate-200 dark:border-zinc-800 rounded-lg"
              />
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleUpgradeBossEmails}
              disabled={upgradingBossEmails || leads.length === 0}
              className="h-8 text-xs font-semibold gap-1.5 bg-white dark:bg-[#111113] text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 shadow-2xs whitespace-nowrap"
              title="Find LinkedIn Founders/MDs & upgrade generic info@ M365 stores to direct Boss emails at $0"
            >
              <Trophy className={`w-3 h-3 text-amber-500 ${upgradingBossEmails ? 'animate-spin' : ''}`} />
              <span>{upgradingBossEmails ? 'Upgrading...' : 'Boss Emails ($0)'}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleVerifyAll}
              disabled={verifyingAll || leads.length === 0}
              className="h-8 text-xs font-semibold gap-1.5 bg-white dark:bg-[#111113] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 shadow-2xs"
            >
              <Zap className={`w-3 h-3 text-emerald-500 ${verifyingAll ? 'animate-spin' : ''}`} />
              <span>{verifyingAll ? 'Verifying...' : 'Verify All'}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsCsvImportOpen(true)}
              className="h-8 text-xs font-semibold gap-1.5 bg-white dark:bg-[#111113] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 shadow-2xs whitespace-nowrap"
              title="Import Outscraper Google Maps, Apollo, Clay or Excel CSV leads"
            >
              <Upload className="w-3 h-3 text-blue-500" />
              <span>Import CSV</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsDiscoveryOpen(true)}
              className="h-8 text-xs font-semibold gap-1.5 bg-white dark:bg-[#111113] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 shadow-2xs whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3 text-orange-500" />
              <span>Live Scour</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={handleExportLeads}
              className="h-8 text-xs font-semibold gap-1 text-slate-600 dark:text-zinc-400"
              title="Export current campaign leads to CSV"
            >
              <Download className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {/* LIVE REAL-TIME VERIFICATION PROGRESS BANNER */}
        {verificationProgress && (
          <div className="px-6 py-3 bg-[#F4FBF7] dark:bg-zinc-900/80 border-b border-emerald-200/80 dark:border-emerald-900/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <span className={`w-2.5 h-2.5 rounded-full ${verificationProgress.active ? 'bg-emerald-500 animate-ping' : 'bg-emerald-600'}`} />
              <div className="space-y-0.5">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Port 25 Direct Socket Verification:</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400 font-extrabold">{verificationProgress.percent}%</span>
                  <span className="text-[11px] text-slate-400 font-mono">({verificationProgress.current}/{verificationProgress.total})</span>
                </p>
                {verificationProgress.active ? (
                  <p className="text-[11px] text-slate-600 dark:text-zinc-400 font-mono flex items-center gap-1.5 truncate max-w-lg">
                    <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Probing:</span>
                    <strong className="text-slate-900 dark:text-zinc-100 truncate">{verificationProgress.currentEmail}</strong>
                  </p>
                ) : (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                    Batch check finished &bull; Deliverable inboxes unlocked for cold outreach
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
              <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/50">
                {verificationProgress.verifiedCount} Verified Ready
              </span>
              <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-900/50">
                {verificationProgress.brokenCount} Broken
              </span>
              <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-900/50">
                {verificationProgress.blockedCount} Unconfirmed
              </span>
              {!verificationProgress.active && (
                <button
                  type="button"
                  onClick={() => setVerificationProgress(null)}
                  className="text-slate-400 hover:text-slate-600 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* MAIN CONTENT AREA (FULL WIDTH, CLEAN DIVIDERS)            */}
        {/* ========================================================= */}
        <div className="flex-1 overflow-y-auto">
          {/* VERIFIED / UNVERIFIED / BROKEN / SENT / NEEDS CRAWL FILTER BAR */}
          {(currentView === 'companies' || currentView === 'people') && (
            <div className="px-6 py-2.5 border-b border-slate-100 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                {[
                  { id: 'all' as const, label: 'All Leads', count: leads.length, dot: 'bg-slate-400' },
                  { id: 'boss_ready' as const, label: '👑 Boss / Owner Ready', count: bossReadyLeadsCount, dot: 'bg-amber-500' },
                  { id: 'verified' as const, label: 'All Verified', count: verifiedLeadsCount, dot: 'bg-emerald-500' },
                  { id: 'unverified' as const, label: 'Unverified Email', count: unverifiedLeadsCount, dot: 'bg-amber-400' },
                  { id: 'broken' as const, label: 'Broken Email', count: brokenLeadsCount, dot: 'bg-rose-500' },
                  { id: 'sent' as const, label: 'Sent', count: sentLeadsCount, dot: 'bg-blue-500' },
                  { id: 'no_email' as const, label: 'Needs Crawl', count: noEmailLeadsCount, dot: 'bg-slate-300' },
                ].map((pill) => {
                  const active = leadStatusFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setLeadStatusFilter(pill.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all flex items-center gap-1.5 border ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-zinc-900 dark:border-white'
                          : 'bg-white dark:bg-[#111113] text-slate-600 dark:text-zinc-400 border-slate-200 dark:border-zinc-800 hover:border-slate-400'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${pill.dot}`} />
                      <span>{pill.label}</span>
                      <span className="font-mono text-[10px] opacity-80">{pill.count}</span>
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] text-slate-400">
                Real emails crawled from live websites &amp; Keenable &bull; Zero <span className="font-mono">contact@</span> guesses
              </span>
            </div>
          )}

          {/* 1. COMPANIES TAB */}
          {currentView === 'companies' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-[#FBFBFA] dark:bg-zinc-900/60 text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                  <th className="py-3 px-6 font-bold">Company</th>
                  <th className="py-3 px-6 font-bold">Buying Signal &amp; Context</th>
                  <th className="py-3 px-6 font-bold whitespace-nowrap">Email Status</th>
                  <th className="py-3 px-6 font-bold whitespace-nowrap">Location</th>
                  <th className="py-3 px-6 font-bold text-center whitespace-nowrap">Fit</th>
                  <th className="py-3 px-6 font-bold text-center w-12">+</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                {loadingLeads ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-slate-400">
                      Loading live leads for <strong>{selectedCampaign.title}</strong>...
                    </td>
                  </tr>
                ) : filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center space-y-3">
                      <p className="text-sm font-bold text-slate-700 dark:text-zinc-300">
                        No leads discovered yet for {selectedCampaign.title}
                      </p>
                      <p className="text-xs text-slate-400 max-w-md mx-auto">
                        Each campaign maintains its own isolated lead pipeline. Click below to scour live {selectedCampaign.title.toLowerCase()} right now, or let the daily daemon populate it automatically.
                      </p>
                      <Button
                        size="sm"
                        onClick={() => setIsDiscoveryOpen(true)}
                        className="bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Scour {selectedCampaign.title} Now</span>
                      </Button>
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => {
                    const isVerified = lead.verification?.status === 'verified' && lead.verification?.canSend;
                    const isInvalid = lead.verification?.status === 'invalid';
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => handleOpenPitchModal(lead)}
                        className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/40 transition-colors cursor-pointer group"
                      >
                        {/* Company & Domain */}
                        <td className="py-3.5 px-6">
                          <div className="flex items-center gap-3">
                            <CompanyFavicon domain={lead.domain} company={lead.company} className="w-8 h-8 p-1" />
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white leading-snug">
                                {lead.company}
                              </p>
                              <p className="text-[11px] text-slate-400 font-mono">
                                {lead.domain}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* Buying Signal & Description */}
                        <td className="py-3.5 px-6 max-w-md">
                          {lead.buyingSignals && lead.buyingSignals.length > 0 && (
                            <p className="text-[11px] font-semibold text-orange-700 dark:text-orange-400 truncate mb-0.5">
                              {lead.buyingSignals[0]}
                            </p>
                          )}
                          <p className="text-slate-500 dark:text-zinc-400 text-xs leading-relaxed line-clamp-1">
                            {lead.description}
                          </p>
                        </td>

                        {/* Email Verification Status + Real Extracted Email */}
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <div className="space-y-1">
                            {lead.bounced || isInvalid ? (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200/70 dark:border-rose-900">
                                  {lead.bounced ? 'Bounced (Broken)' : 'Broken Email'}
                                </span>
                                {(lead.whatsapp || lead.phone) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleLaunchWhatsAppQueueItem(lead);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#25D366] text-white hover:bg-[#1EBE5D]"
                                  >
                                    <WhatsAppIcon className="w-2.5 h-2.5" />
                                    Retarget WA
                                  </button>
                                )}
                              </div>
                            ) : lead.sentStatus === 'sent' ? (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/70 dark:border-blue-900">
                                <Check className="w-3 h-3" />
                                Sent {lead.lastOfferVariant ? `• Offer ${lead.lastOfferVariant}` : ''}
                              </span>
                            ) : isVerified ? (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-900">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Verified Ready
                              </span>
                            ) : lead.email ? (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/70 dark:border-amber-900">
                                Unverified
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">Needs crawl</span>
                            )}
                            {lead.contactName && (
                              <p className="text-[10px] font-bold text-amber-700 dark:text-amber-400 truncate max-w-[220px]">
                                👑 {lead.contactName}{lead.contactRole ? ` • ${lead.contactRole}` : ''}
                              </p>
                            )}
                            {lead.email && (
                              <p className="text-[11px] font-mono text-slate-600 dark:text-zinc-300 truncate max-w-[210px]">
                                {lead.email}
                              </p>
                            )}
                            {isVerified && lead.email && !isBossOrOwnerEmail(lead) && lead.sentStatus !== 'sent' && (
                              <span className="inline-block text-[9px] font-semibold text-amber-600 dark:text-amber-400/90">
                                Held by Boss-Only Guard (role inbox)
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Location */}
                        <td className="py-3.5 px-6 whitespace-nowrap text-slate-500 font-medium text-xs">
                          {lead.location}
                        </td>

                        {/* Fit Score */}
                        <td className="py-3.5 px-6 text-center whitespace-nowrap font-mono font-bold text-slate-800 dark:text-zinc-200">
                          {lead.fitScore || 85}%
                        </td>

                        {/* Action + */}
                        <td className="py-3.5 px-6 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenPitchModal(lead);
                            }}
                            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-900 hover:text-white dark:bg-zinc-800 dark:hover:bg-white dark:hover:text-zinc-900 text-slate-600 font-bold flex items-center justify-center transition-all shadow-2xs"
                            title="Inspect Buying Signal, Verification & Target Cold Email"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {/* 2. PEOPLE TAB */}
          {currentView === 'people' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-[#FBFBFA] dark:bg-zinc-900/60 text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                  <th className="py-3 px-6 font-bold">Decision Maker</th>
                  <th className="py-3 px-6 font-bold">Company</th>
                  <th className="py-3 px-6 font-bold">Direct Channels</th>
                  <th className="py-3 px-6 font-bold">Mailbox Status</th>
                  <th className="py-3 px-6 font-bold text-center">Fit Score</th>
                  <th className="py-3 px-6 font-bold text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                {filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-slate-400">
                      No decision-makers discovered in {selectedCampaign.title} yet.
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => (
                    <tr
                      key={lead.id}
                      onClick={() => handleOpenPitchModal(lead)}
                      className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-2.5">
                          <span className="w-7 h-7 rounded-full bg-slate-900 text-white font-bold text-xs flex items-center justify-center">
                            {(lead.contactName || lead.company).charAt(0)}
                          </span>
                          <div>
                            <p className="font-bold text-slate-900 dark:text-white">
                              {lead.contactName || 'Operations Lead'}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {lead.contactRole || 'Key Decision Maker'}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-2">
                          <CompanyFavicon domain={lead.domain} company={lead.company} className="w-5 h-5 p-0.5 rounded-xs" />
                          <div>
                            <p className="font-semibold text-slate-800 dark:text-zinc-200">{lead.company}</p>
                            <p className="text-[11px] text-slate-400 font-mono">{lead.domain}</p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-6">
                        <div className="space-y-0.5">
                          <p className="font-mono text-slate-600 dark:text-zinc-300 text-[11px]">{lead.email || '—'}</p>
                          {(lead.whatsapp || lead.phone) && (
                            <p className="text-emerald-600 font-mono text-[11px] flex items-center gap-1">
                              <WhatsAppIcon className="w-3 h-3" />
                              {lead.whatsapp || lead.phone}
                            </p>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-6">
                        {lead.verification?.status === 'verified' && lead.verification?.canSend ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            250 OK Verified
                          </span>
                        ) : lead.email ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleVerifySingle(lead);
                            }}
                            className="text-[11px] text-orange-600 font-semibold hover:underline flex items-center gap-1"
                          >
                            <Zap className="w-3 h-3" /> Verify Socket
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">No email</span>
                        )}
                      </td>

                      <td className="py-3.5 px-6 text-center font-mono font-bold text-slate-900 dark:text-white">
                        {lead.fitScore || 85}%
                      </td>

                      <td className="py-3.5 px-6 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenPitchModal(lead);
                          }}
                          className="h-7 text-[11px] font-bold text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-800"
                        >
                          Signal &amp; Email
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {/* 2.5 ANTI-BAN WHATSAPP CAMPAIGN HUB + USB ANDROID WHATSAPP BUSINESS BRIDGE (ADB) */}
          {currentView === 'whatsapp' && (() => {
            const todayIsoPrefix = new Date().toISOString().split('T')[0];
            const waWithNumber = leads.filter((l) => Boolean(l.whatsapp || l.phone));
            const waInvalid = waWithNumber.filter((l) => l.whatsappInvalid === true);
            const waAll = waWithNumber.filter((l) => l.whatsappInvalid !== true);
            const waSentToday = waWithNumber.filter((l) => String(l.whatsappSentAt || '').startsWith(todayIsoPrefix)).length;
            const remainingDailyQuota = Math.max(0, 20 - waSentToday);
            const waHot = waAll.filter((l) =>
              ['owner_ig_gmail', 'owner_fb_gmail', 'owner_storefront', 'competitor_intel', 'lookalike_clone'].includes(String(l.source || '')) ||
              (l.intentClicks || 0) > 0,
            );
            const waDoubleTap = waAll.filter((l) => l.sentStatus === 'sent' && !l.bounced);
            const waBrokenRescue = waAll.filter((l) => l.bounced === true || l.verification?.status === 'invalid' || !l.email);

            const visibleWaLeads = (
              waFilter === 'invalid'
                ? waInvalid
                : waFilter === 'hot'
                  ? waHot
                  : waFilter === 'double_tap'
                    ? waDoubleTap
                    : waFilter === 'broken_rescue'
                      ? waBrokenRescue
                      : waAll
            ).sort((a, b) => (b.intentClicks || 0) - (a.intentClicks || 0) || (b.fitScore || 0) - (a.fitScore || 0));

            return (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                <div className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#F4FBF7] dark:bg-zinc-900/80">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                      <WhatsAppIcon className="w-4 h-4 text-[#25D366]" />
                      <span>{selectedCampaign.title} &mdash; Anti-Ban WhatsApp Business Hub</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                        waSentToday >= 20
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}>
                        {waSentToday} / 20 safe daily pace
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white dark:bg-[#111113] text-slate-600 border border-slate-200 dark:border-zinc-800">
                        Zero-Link Msg #1 • Auto Invalid-Number Guard
                      </span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Plug your Android phone into your laptop via USB (USB Debugging ON) to open &amp; dispatch straight through <strong>WhatsApp Business</strong> — wrong / non-WhatsApp numbers are auto-detected, dismissed &amp; flagged!
                    </p>
                  </div>

                  {/* Quick WhatsApp Segment Filter Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: `Clean (${waAll.length})` },
                        { id: 'hot', label: `🔥 Hot Owners (${waHot.length})` },
                        { id: 'double_tap', label: `⚡ Double-Tap (${waDoubleTap.length})` },
                        { id: 'broken_rescue', label: `💔 Rescue (${waBrokenRescue.length})` },
                        { id: 'invalid', label: `❌ Wrong # (${waInvalid.length})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setWaFilter(f.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          waFilter === f.id
                            ? f.id === 'invalid'
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white dark:bg-[#111113] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:border-emerald-300'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* USB ANDROID PHONE (ADB) WHATSAPP BUSINESS BRIDGE BAR */}
                <div className="px-6 py-3 bg-white dark:bg-[#09090b] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                        adbPhone?.connected
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                          : adbPhone?.unauthorized
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-[#111113] dark:text-zinc-300 dark:border-zinc-800'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      {adbPhone?.connected
                        ? `USB Ready: ${adbPhone.model || adbPhone.serial} (${adbPhone.packages.business ? 'WhatsApp Business' : 'WhatsApp'})`
                        : adbPhone?.unauthorized
                          ? 'Phone Unauthorized — Tap Allow on Screen'
                          : 'USB Phone Not Plugged In'}
                    </span>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => fetchAdbPhoneStatus(true)}
                      disabled={checkingAdbPhone}
                      className="h-7 text-[11px] font-semibold gap-1.5"
                    >
                      <RefreshCw className={`w-3 h-3 ${checkingAdbPhone ? 'animate-spin' : ''}`} />
                      <span>{checkingAdbPhone ? 'Scanning USB...' : 'Detect USB Phone'}</span>
                    </Button>

                    {fastLlmStatus && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold border ${
                          fastLlmStatus.cerebrasConfigured
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-slate-50 text-slate-500 border-slate-200'
                        }`}
                        title={fastLlmStatus.summary}
                      >
                        <Cpu className="w-3 h-3" />
                        <span>{fastLlmStatus.cerebrasConfigured ? 'AI: Cerebras + Groq Dual-Turbo' : 'AI: Groq (Add CEREBRAS_API_KEY)'}</span>
                      </span>
                    )}
                  </div>

                  {/* Mode Selector + Safeway Pitch Style + Safe Batch Runner */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <div
                      className="inline-flex rounded-lg border border-orange-200 dark:border-orange-900/50 p-0.5 bg-orange-50/70 dark:bg-orange-950/30 text-[11px]"
                      title="Safeway Direct sends the full live-researched proof + gap + 60s demo video question in 1 message. 2-Step Confirm asks 'Is this the official WhatsApp?' first, then you send the 'Thank you for confirming...' pitch once they reply!"
                    >
                      {(
                        [
                          { id: 'safeway_direct', label: '🎯 Safeway Direct' },
                          { id: 'two_step_confirm', label: '💬 2-Step Confirm' },
                        ] as const
                      ).map((ps) => (
                        <button
                          key={ps.id}
                          type="button"
                          onClick={() => setUsbPitchStyle(ps.id)}
                          className={`px-2 py-1 rounded-md font-bold transition-colors ${
                            usbPitchStyle === ps.id
                              ? 'bg-[#F47125] text-white shadow-2xs'
                              : 'text-orange-800 dark:text-orange-300 hover:bg-orange-100/70'
                          }`}
                        >
                          {ps.label}
                        </button>
                      ))}
                    </div>

                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 p-0.5 bg-slate-50 dark:bg-[#111113] text-[11px]">
                      {(
                        [
                          { id: 'stage_on_phone', label: '👁️ Open on Phone' },
                          { id: 'auto_send', label: '⚡ USB Auto-Send' },
                          { id: 'browser', label: '🌐 Browser wa.me' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setUsbWaMode(m.id)}
                          className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                            usbWaMode === m.id
                              ? m.id === 'auto_send'
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {adbPhone?.connected && adbPhone.packages.business && adbPhone.packages.personal && (
                      <select
                        value={usbWaPackage}
                        onChange={(e) => setUsbWaPackage(e.target.value as 'com.whatsapp.w4b' | 'com.whatsapp')}
                        className="h-7 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111113] px-2 text-[11px] font-semibold text-slate-700 dark:text-zinc-300"
                      >
                        <option value="com.whatsapp.w4b">WhatsApp Business</option>
                        <option value="com.whatsapp">Personal WhatsApp</option>
                      </select>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      disabled={bulkCraftingWa || Boolean(usbBatchState?.active) || waFilter === 'invalid'}
                      onClick={() => handleCraftTop5WaPitches(visibleWaLeads)}
                      className="h-7 text-[11px] font-bold gap-1.5 border-orange-200 text-orange-700 hover:bg-orange-50 dark:border-orange-900/60 dark:text-orange-300"
                      title="Live-inspects the next 5 unsent businesses' websites & crafts Safeway-style pitches with real products/prices/gaps before you hit Send!"
                    >
                      {bulkCraftingWa ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>{bulkCraftingWa ? 'Researching 5 Sites...' : 'Craft Top 5'}</span>
                    </Button>

                    {usbBatchState?.active ? (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          usbBatchAbortRef.current = true;
                        }}
                        className="h-7 text-[11px] font-bold gap-1.5"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>
                          Stop ({usbBatchState.current}/{usbBatchState.total}
                          {usbBatchState.cooldownSec > 0 ? ` • ${usbBatchState.cooldownSec}s` : ''})
                        </span>
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        disabled={!adbPhone?.connected || usbWaMode === 'browser' || remainingDailyQuota <= 0 || waFilter === 'invalid'}
                        onClick={() => handleRunUsbBatchQueue(visibleWaLeads, 5, remainingDailyQuota)}
                        className="h-7 text-[11px] font-bold gap-1.5 bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900"
                        title="Auto-researches each store's site & steps through 5 unsent stores on USB WhatsApp Business with 35–55s anti-ban pacing & auto-skips wrong numbers!"
                      >
                        <Play className="w-3 h-3" />
                        <span>Run Safe USB Queue (5)</span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Live Batch Runner Progress Strip */}
                {usbBatchState?.active && (
                  <div className="px-6 py-2.5 bg-emerald-50/70 dark:bg-emerald-950/30 border-b border-emerald-200/70 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                      <span>
                        {usbBatchState.cooldownSec > 0
                          ? `Anti-Ban Human Cooldown: waiting ${usbBatchState.cooldownSec}s before next WhatsApp message...`
                          : `Researching & Dispatching (${usbBatchState.current}/${usbBatchState.total}): ${usbBatchState.currentCompany}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px]">
                      <span className="text-emerald-700 font-bold">✅ Sent: {usbBatchState.sent}</span>
                      <span className="text-rose-600 font-bold">❌ Wrong #: {usbBatchState.invalid}</span>
                    </div>
                  </div>
                )}

                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                      <th className="py-3 px-6 font-bold">Storefront</th>
                      <th className="py-3 px-6 font-bold">WhatsApp / Phone</th>
                      <th className="py-3 px-6 font-bold">Safeway Pitch &amp; Observed Proof</th>
                      <th className="py-3 px-6 font-bold text-center">Fit</th>
                      <th className="py-3 px-6 font-bold text-right">USB / Anti-Ban Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                    {visibleWaLeads.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-16 text-center text-slate-400">
                          {waFilter === 'invalid'
                            ? 'Zero invalid WhatsApp numbers flagged in this campaign yet!'
                            : <>No WhatsApp leads in this filter yet. Try switching filters or click <strong>Live Scour → Owner Gmails + WhatsApp</strong>.</>}
                        </td>
                      </tr>
                    ) : (
                      visibleWaLeads.map((lead) => {
                        const isBusy = usbBusyLeadId === lead.id;
                        const isCrafting = craftingWaLeadId === lead.id;
                        const isExpanded = expandedWaLeadId === lead.id;
                        const activePreviewMsg = buildZeroLinkWhatsAppMessage(lead, usbPitchStyle);
                        const touch2Msg = buildZeroLinkWhatsAppMessage(lead, 'touch2_after_confirm');
                        return (
                          <React.Fragment key={lead.id}>
                          <tr className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/30 transition-colors">
                            <td className="py-3.5 px-6">
                              <div className="flex items-center gap-2.5">
                                <CompanyFavicon domain={lead.domain} company={lead.company} className="w-7 h-7 p-0.5" />
                                <div>
                                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                    <span>{lead.company}</span>
                                    {lead.whatsappPitchCraftedAt && (
                                      <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200 text-[9px] font-bold">
                                        ✨ Researched
                                      </span>
                                    )}
                                    {lead.sentStatus === 'sent' && (
                                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[9px] font-bold">
                                        ⚡ Double-Tap
                                      </span>
                                    )}
                                    {(lead.intentClicks || 0) > 0 && (
                                      <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 text-[9px] font-bold">
                                        🔥 {lead.intentClicks} click{lead.intentClicks === 1 ? '' : 's'}
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-400">{lead.location}</p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-6">
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <span className={`font-mono font-semibold ${lead.whatsappInvalid ? 'text-rose-600 line-through' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                    {lead.whatsapp || lead.phone}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleFixLeadWhatsApp(lead)}
                                    className="text-slate-400 hover:text-slate-700 p-0.5"
                                    title="Edit / fix WhatsApp number"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                </div>
                                {lead.whatsappInvalid ? (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold"
                                    title={lead.whatsappInvalidReason || 'Not registered on WhatsApp'}
                                  >
                                    <AlertTriangle className="w-2.5 h-2.5" />
                                    Not on WhatsApp
                                  </span>
                                ) : lead.whatsappVerified ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">
                                    <Check className="w-2.5 h-2.5" />
                                    Confirmed WA
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="py-3.5 px-6 max-w-md">
                              <button
                                type="button"
                                onClick={() => setExpandedWaLeadId(isExpanded ? null : lead.id)}
                                className="text-left w-full group space-y-1"
                                title="Click to preview & edit the exact WhatsApp message before sending"
                              >
                                <p className="text-[11px] text-slate-700 dark:text-zinc-200 line-clamp-2 group-hover:text-orange-700 dark:group-hover:text-orange-400 transition-colors leading-snug">
                                  {lead.whatsappInvalid && lead.whatsappInvalidReason
                                    ? lead.whatsappInvalidReason
                                    : activePreviewMsg}
                                </p>
                                <div className="flex items-center gap-1 flex-wrap">
                                  {(lead.whatsappPitchEvidence || []).slice(0, 3).map((ev) => (
                                    <span
                                      key={ev}
                                      className="px-1.5 py-0.5 rounded bg-orange-50/80 dark:bg-orange-950/30 border border-orange-200/70 dark:border-orange-900/40 text-[9px] font-semibold text-orange-800 dark:text-orange-300"
                                    >
                                      {ev}
                                    </span>
                                  ))}
                                  {lead.detectedTechStack && lead.detectedTechStack.length > 0 && lead.detectedTechStack.slice(0, 2).map((t) => (
                                    <span key={t} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[9px] font-mono font-bold text-slate-600 dark:text-zinc-300">
                                      {t}
                                    </span>
                                  ))}
                                  <span className="text-[9px] font-bold text-slate-400 group-hover:text-orange-600">
                                    {isExpanded ? '▲ Hide pitch editor' : '▼ Preview / Edit pitch'}
                                  </span>
                                </div>
                              </button>
                            </td>
                            <td className="py-3.5 px-6 text-center font-mono font-bold text-slate-900 dark:text-white">
                              {lead.fitScore || 85}%
                            </td>
                            <td className="py-3.5 px-6 text-right">
                              <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isCrafting || isBusy || Boolean(usbBatchState?.active)}
                                  onClick={() => handleCraftCompellingWaPitch(lead)}
                                  className="h-7 px-2 text-[11px] font-bold border-orange-200 text-orange-700 hover:bg-orange-50 dark:border-orange-900/50 dark:text-orange-300 gap-1"
                                  title="Scrape their live website & craft a Safeway-style pitch naming their real products/prices/gap"
                                >
                                  {isCrafting ? (
                                    <RefreshCw className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Sparkles className="w-3 h-3" />
                                  )}
                                  <span>{lead.whatsappPitchCraftedAt ? 'Recraft' : 'Craft'}</span>
                                </Button>

                                {adbPhone?.connected && !lead.whatsappSentAt && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={isBusy || Boolean(usbBatchState?.active)}
                                    onClick={() => handleSendUsbWhatsApp(lead, 'check_only')}
                                    className="h-7 px-2 text-[11px] font-semibold border-slate-200 text-slate-600 hover:text-emerald-700"
                                    title="Check via USB WhatsApp Business if this number is real (does NOT send a message)"
                                  >
                                    {isBusy ? <RefreshCw className="w-3 h-3 animate-spin" /> : '✓ Check'}
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  disabled={isBusy || isCrafting || Boolean(usbBatchState?.active)}
                                  onClick={() => handleLaunchWhatsAppQueueItem(lead)}
                                  className={`h-7 text-[11px] font-bold gap-1.5 ${
                                    lead.whatsappSentAt
                                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300'
                                      : adbPhone?.connected && usbWaMode === 'auto_send'
                                        ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                                        : 'bg-[#25D366] hover:bg-[#1EBE5D] text-white'
                                  }`}
                                >
                                  {adbPhone?.connected && usbWaMode !== 'browser' ? (
                                    <Smartphone className="w-3.5 h-3.5" />
                                  ) : (
                                    <WhatsAppIcon className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {isBusy
                                      ? 'Researching & Sending...'
                                      : lead.whatsappSentAt
                                        ? `Sent ${formatRelativeTime(lead.whatsappSentAt)}`
                                        : adbPhone?.connected && usbWaMode === 'auto_send'
                                          ? usbPitchStyle === 'two_step_confirm'
                                            ? 'Auto-Send Touch #1'
                                            : 'USB Auto-Send'
                                          : adbPhone?.connected && usbWaMode === 'stage_on_phone'
                                            ? 'Open on Phone'
                                            : 'Open in WhatsApp'}
                                  </span>
                                </Button>
                                {lead.whatsappSentAt && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isBusy}
                                      onClick={() => {
                                        if (adbPhone?.connected && usbWaMode !== 'browser') {
                                          void handleSendUsbWhatsApp(lead, usbWaMode === 'auto_send' ? 'auto_send' : 'stage_on_phone', 'touch2_after_confirm');
                                        } else {
                                          navigator.clipboard?.writeText(touch2Msg);
                                          toast({
                                            title: `Copied "Thank you for confirming" Pitch for ${lead.company}`,
                                            description: 'Paste in WhatsApp right after they confirm!',
                                          });
                                        }
                                      }}
                                      className="h-7 text-[11px] font-bold gap-1 border-orange-200 text-orange-700 hover:bg-orange-50"
                                      title="Send or copy the Safeway 'Thank you for confirming. I looked at...' pitch after they reply Yes"
                                    >
                                      <Send className="w-3 h-3" />
                                      <span>Touch #2 Pitch</span>
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleCopyWhatsAppStep2Link(lead)}
                                      className="h-7 text-[11px] font-semibold gap-1 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                      title="Copy Demo Video Link (only send AFTER they say Yes to seeing the video!)"
                                    >
                                      <Copy className="w-3 h-3" />
                                      <span>Demo Link</span>
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* INLINE EXPANDABLE SAFEWAY PITCH EDITOR */}
                          {isExpanded && (
                            <tr className="bg-[#FFFBF7] dark:bg-zinc-900/60">
                              <td colSpan={5} className="px-6 py-4 border-t border-orange-100 dark:border-zinc-800">
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                  {/* Left: Direct 1-Msg Safeway Pitch (or Touch 1 Confirm) */}
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                      <span className="text-[11px] font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                        <Sparkles className="w-3.5 h-3.5 text-orange-600" />
                                        {usbPitchStyle === 'two_step_confirm'
                                          ? 'Touch #1 — Warm Confirmation Check (Zero Ban Risk)'
                                          : 'Safeway Direct Pitch (Observed Proof → Gap → 60s Video Ask)'}
                                      </span>
                                      <span className="text-[10px] font-mono text-slate-400">
                                        Zero links • Editable before send
                                      </span>
                                    </div>
                                    <Textarea
                                      value={activePreviewMsg}
                                      onChange={(e) =>
                                        setWaDraftEdits((prev) => ({
                                          ...prev,
                                          [`${lead.id}:${usbPitchStyle}`]: e.target.value,
                                        }))
                                      }
                                      rows={4}
                                      className="text-xs bg-white dark:bg-zinc-950 border-orange-200/80 dark:border-zinc-800 rounded-xl leading-relaxed"
                                    />
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <Button
                                        size="sm"
                                        disabled={isBusy}
                                        onClick={() => handleLaunchWhatsAppQueueItem(lead)}
                                        className="h-7 text-[11px] font-bold bg-[#F47125] hover:bg-[#e06016] text-white gap-1.5"
                                      >
                                        <Send className="w-3 h-3" />
                                        <span>
                                          {adbPhone?.connected && usbWaMode === 'auto_send'
                                            ? 'Send This via USB Now'
                                            : adbPhone?.connected && usbWaMode === 'stage_on_phone'
                                              ? 'Open This on Phone'
                                              : 'Open in WhatsApp'}
                                        </span>
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                          navigator.clipboard?.writeText(activePreviewMsg);
                                          toast({ title: 'Copied pitch to clipboard' });
                                        }}
                                        className="h-7 text-[11px] font-semibold gap-1"
                                      >
                                        <Copy className="w-3 h-3" />
                                        <span>Copy</span>
                                      </Button>
                                    </div>
                                  </div>

                                  {/* Right: Touch #2 ("Thank you for confirming. I looked at...") */}
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                      <span className="text-[11px] font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                        <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                                        Touch #2 — After They Confirm (&ldquo;Thank you for confirming...&rdquo;)
                                      </span>
                                      {lead.whatsappPitchGap && (
                                        <span className="text-[10px] font-semibold text-orange-700 truncate max-w-[220px]" title={lead.whatsappPitchGap}>
                                          Gap: {lead.whatsappPitchGap}
                                        </span>
                                      )}
                                    </div>
                                    <Textarea
                                      value={touch2Msg}
                                      onChange={(e) =>
                                        setWaDraftEdits((prev) => ({
                                          ...prev,
                                          [`${lead.id}:touch2_after_confirm`]: e.target.value,
                                        }))
                                      }
                                      rows={4}
                                      className="text-xs bg-white dark:bg-zinc-950 border-emerald-200/80 dark:border-zinc-800 rounded-xl leading-relaxed"
                                    />
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <Button
                                        size="sm"
                                        disabled={isBusy}
                                        onClick={() => {
                                          if (adbPhone?.connected && usbWaMode !== 'browser') {
                                            void handleSendUsbWhatsApp(
                                              lead,
                                              usbWaMode === 'auto_send' ? 'auto_send' : 'stage_on_phone',
                                              'touch2_after_confirm',
                                            );
                                          } else {
                                            const digits = getCleanWhatsAppDigits(lead.whatsapp || lead.phone || '');
                                            if (digits) {
                                              window.open(`https://wa.me/${digits}?text=${encodeURIComponent(touch2Msg)}`, '_blank', 'noopener,noreferrer');
                                            }
                                          }
                                        }}
                                        className="h-7 text-[11px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5"
                                      >
                                        <Smartphone className="w-3 h-3" />
                                        <span>Send Touch #2 via USB</span>
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                          navigator.clipboard?.writeText(touch2Msg);
                                          toast({ title: 'Copied Touch #2 Safeway Pitch' });
                                        }}
                                        className="h-7 text-[11px] font-semibold gap-1"
                                      >
                                        <Copy className="w-3 h-3" />
                                        <span>Copy Touch #2</span>
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => handleCopyWhatsAppStep2Link(lead)}
                                        className="h-7 text-[11px] font-semibold text-emerald-700 gap-1"
                                      >
                                        <Copy className="w-3 h-3" />
                                        <span>Copy Step-3 Demo Link</span>
                                      </Button>
                                    </div>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            );
          })()}

          {/* 2.6 COMPETITOR CUSTOMER, NEGATIVE-REVIEW & PRICING INTELLIGENCE ENGINE (#1, #2, #13) */}
          {currentView === 'competitors' && (
            <div className="divide-y divide-slate-200/80 dark:divide-zinc-800/80">
              <div className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#FFFBF7] dark:bg-zinc-900/80">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <Swords className="w-4 h-4 text-orange-600" />
                    <span>Competitor Customer, Negative-Review &amp; Pricing Intelligence</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Mine public POS/inventory complaints (Trustpilot, Reddit, G2, web), monitor competitor pricing changes, and push publicly cited customers directly into <strong>{selectedCampaign.title}</strong> with displacement copy.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Input
                    value={customCompetitorInput}
                    onChange={(e) => setCustomCompetitorInput(e.target.value)}
                    placeholder="Scan any competitor (e.g. Vend, Kudi)..."
                    className="h-8 w-56 text-xs bg-white dark:bg-[#111113]"
                  />
                  <Button
                    size="sm"
                    disabled={!customCompetitorInput.trim() || Boolean(scanningCompetitorId)}
                    onClick={() => {
                      const val = customCompetitorInput.trim();
                      setCustomCompetitorInput('');
                      handleScanCompetitor(val);
                    }}
                    className="h-8 text-xs font-bold bg-orange-600 hover:bg-orange-700 text-white"
                  >
                    Scan Custom
                  </Button>
                </div>
              </div>

              {loadingCompetitors && competitorsIntel.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-400">
                  Loading tracked competitors...
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-zinc-800/80">
                  {competitorsIntel.map((comp) => {
                    const isScanning = scanningCompetitorId === comp.id || scanningCompetitorId === comp.name;
                    return (
                      <div key={comp.id} className="p-6 space-y-4 bg-white dark:bg-[#09090b]">
                        {/* Header Row */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <CompanyFavicon domain={comp.domain} company={comp.name} className="w-9 h-9 p-1" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">{comp.name}</h3>
                                <span className="text-[11px] font-mono text-slate-400">{comp.domain}</span>
                                {comp.lastScannedAt && (
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-500">
                                    Scanned {formatRelativeTime(comp.lastScannedAt)}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 mt-0.5">{comp.positioning}</p>
                            </div>
                          </div>

                          <Button
                            size="sm"
                            onClick={() => handleScanCompetitor(comp.id)}
                            disabled={Boolean(scanningCompetitorId)}
                            className="h-8 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900 gap-1.5 shrink-0"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                            <span>{isScanning ? 'Mining Live Web...' : comp.lastScannedAt ? 'Re-Scan Intel' : 'Scan Complaints & Customers'}</span>
                          </Button>
                        </div>

                        {/* 3-SECOND FOUNDER BATTLECARD (CLEAN, SCANNABLE, ZERO RAW MARKDOWN NOISE) */}
                        {comp.battlecard && (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                              <div className="p-3 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                                  💸 Their Pricing Trap
                                </span>
                                <p className="text-slate-800 dark:text-zinc-200 font-medium leading-snug">
                                  {comp.battlecard.pricingTrap}
                                </p>
                              </div>
                              <div className="p-3 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900/40 space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                                  🔥 #1 Customer Complaint
                                </span>
                                <p className="text-slate-800 dark:text-zinc-200 font-medium leading-snug">
                                  {comp.battlecard.topRealPain}
                                </p>
                              </div>
                              <div className="p-3 rounded-xl bg-emerald-50/50 dark:bg-zinc-900/80 border border-emerald-200/70 dark:border-emerald-900/40 space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                                  ⚡ Why Zeneva Wins
                                </span>
                                <p className="text-slate-800 dark:text-zinc-200 font-medium leading-snug">
                                  {comp.battlecard.zenevaEdge}
                                </p>
                              </div>
                            </div>

                            <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200/80 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-orange-600 block">
                                  Ready-to-Send WhatsApp / Email Poach Line
                                </span>
                                <p className="text-slate-800 dark:text-zinc-200 italic mt-0.5 leading-snug">
                                  &ldquo;{comp.battlecard.displacementOpener}&rdquo;
                                </p>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  navigator.clipboard?.writeText(comp.battlecard!.displacementOpener);
                                  toast({ title: 'Poach Line Copied', description: `Paste into WhatsApp or email to pitch ${comp.name} users.` });
                                }}
                                className="h-7 text-[11px] font-bold gap-1 shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                                <span>Copy Pitch</span>
                              </Button>
                            </div>
                          </div>
                        )}

                        {/* COMPACT COMPLAINT TAGS + REAL SWITCHABLE STORES */}
                        {(comp.complaintBuckets.length > 0 || comp.discoveredCustomers.length > 0) && (
                          <div className="space-y-3">
                            {comp.complaintBuckets.length > 0 && (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                                  Pain Signals ({comp.totalComplaintsFound}):
                                </span>
                                {comp.complaintBuckets.map((b) => (
                                  <a
                                    key={b.category}
                                    href={b.sampleQuotes[0]?.sourceUrl || '#'}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={b.sampleQuotes[0]?.snippet || b.category}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/70 hover:border-rose-400 transition-colors"
                                  >
                                    <span>{b.category}</span>
                                    <span className="font-mono text-[10px] opacity-80">{b.count}×</span>
                                  </a>
                                ))}
                                {comp.pricingUrl && (
                                  <a
                                    href={comp.pricingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:text-orange-600"
                                  >
                                    Pricing Page <ArrowUpRight className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            )}

                            {comp.discoveredCustomers.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                                  Verified {comp.name} Customers Found via Testimonials &amp; Storefronts ({comp.discoveredCustomers.length})
                                </p>
                                <div className="border border-slate-200/80 dark:border-zinc-800 rounded-xl overflow-hidden divide-y divide-slate-100 dark:divide-zinc-800/70">
                                  {comp.discoveredCustomers.map((cust) => {
                                    const waDigits = getCleanWhatsAppDigits(cust.whatsapp || cust.phone || '');
                                    const waPitch = comp.battlecard?.displacementOpener
                                      ? comp.battlecard.displacementOpener.replace(/\[Store Name\]/gi, cust.company)
                                      : `Hi ${cust.company} team, Bello from Zeneva Retail OS here! Saw your story on ${comp.name} — would love to show how multi-branch stores switch to Zeneva in 3 minutes for blind shift control & real-time stock tracking.`;
                                    return (
                                      <div
                                        key={`${cust.company}_${cust.domain}`}
                                        className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/70 dark:hover:bg-zinc-900/30 text-xs"
                                      >
                                        <div className="min-w-0 space-y-0.5">
                                          <div className="flex items-center gap-2 flex-wrap">
                                            <span className="font-semibold text-slate-900 dark:text-white truncate">{cust.company}</span>
                                            <a
                                              href={cust.url}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="font-mono text-[10px] text-slate-400 hover:text-orange-600 hover:underline"
                                            >
                                              {cust.domain}
                                            </a>
                                            {cust.proofUrl && (
                                              <a
                                                href={cust.proofUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-orange-50 text-orange-700 text-[9px] font-medium hover:underline"
                                              >
                                                {cust.proofLabel || 'Testimonial Proof'} <ArrowUpRight className="w-2.5 h-2.5" />
                                              </a>
                                            )}
                                          </div>
                                          <p className="text-[11px] text-slate-500 line-clamp-1">{cust.snippet}</p>
                                          <div className="flex items-center gap-2.5 flex-wrap text-[10px] font-mono pt-0.5">
                                            {cust.email ? (
                                              <span className="text-blue-600 dark:text-blue-400">✉ {cust.email}</span>
                                            ) : (
                                              <span className="text-slate-400">No email on site</span>
                                            )}
                                            {(cust.whatsapp || cust.phone) && (
                                              <span className="text-emerald-600 dark:text-emerald-400">📞 {cust.whatsapp || cust.phone}</span>
                                            )}
                                            {cust.instagram && (
                                              <a
                                                href={`https://instagram.com/${cust.instagram.replace(/^@/, '')}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-pink-600 hover:underline"
                                              >
                                                IG: {cust.instagram}
                                              </a>
                                            )}
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                          {waDigits && (
                                            <a
                                              href={`https://wa.me/${waDigits}?text=${encodeURIComponent(waPitch)}`}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#25D366] hover:bg-[#1EBE5D] text-white text-[11px] font-medium"
                                            >
                                              <WhatsAppIcon className="w-3 h-3" />
                                              <span>WA Poach</span>
                                            </a>
                                          )}
                                          <Button
                                            size="sm"
                                            disabled={pushingCustomerDomain === cust.domain}
                                            onClick={() => handlePushCompetitorCustomer(cust)}
                                            className="h-7 text-[11px] font-medium bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900 shrink-0 gap-1"
                                          >
                                            <Plus className="w-3 h-3" />
                                            <span>
                                              {pushingCustomerDomain === cust.domain
                                                ? 'Pushing...'
                                                : `Push to ${selectedCampaign.title.split(' ')[0]}`}
                                            </span>
                                          </Button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 3. EMAILS TAB (WITH OFFER ATTRIBUTION, REPLY SENTIMENT & BOUNCE HEALTH) */}
          {currentView === 'emails' && (
            <div>
              <div className="px-6 py-3 border-b border-slate-100 dark:border-zinc-800/80 flex items-center justify-between gap-3 bg-white dark:bg-[#09090b]">
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setEmailsScope('campaign')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                      emailsScope === 'campaign'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {selectedCampaign.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmailsScope('all')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                      emailsScope === 'all'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-zinc-900'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    All Campaigns ({sentRecords.length})
                  </button>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleSyncReplies}
                  disabled={syncingReplies}
                  className="h-7 text-[11px] font-semibold gap-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingReplies ? 'animate-spin' : ''}`} />
                  <span>{syncingReplies ? 'Syncing Replies...' : 'Sync Gmail Replies'}</span>
                </Button>
              </div>

              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-[#FBFBFA] dark:bg-zinc-900/60 text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                    <th className="py-3 px-6 font-bold">Recipient</th>
                    <th className="py-3 px-6 font-bold">Company</th>
                    <th className="py-3 px-6 font-bold">Offer Tested</th>
                    <th className="py-3 px-6 font-bold">Subject</th>
                    <th className="py-3 px-6 font-bold text-center">Reply</th>
                    <th className="py-3 px-6 font-bold text-right">Sent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                  {visibleSentRecords.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-16 text-center text-slate-400">
                        No emails dispatched in this view yet.
                      </td>
                    </tr>
                  ) : (
                    visibleSentRecords.map((r, idx) => (
                      <tr key={r.id || idx} className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/40 transition-colors">
                        <td className="py-3.5 px-6 font-mono text-slate-900 dark:text-white font-medium">
                          {r.leadEmail}
                        </td>
                        <td className="py-3.5 px-6 font-semibold text-slate-700 dark:text-zinc-300">
                          {r.companyName}
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {r.followUpStep && r.followUpStep > 0 ? (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200/70">
                                FU #{r.followUpStep}
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
                                Day 0
                              </span>
                            )}
                            {r.offerVariant ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 border border-orange-200/70 dark:border-orange-900">
                                Offer {r.offerVariant}
                                {r.offerName ? ` • ${r.offerName.slice(0, 18)}` : ''}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">Standard</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-6 text-slate-500 truncate max-w-xs">
                          {r.subject || r.campaign || 'Zeneva POS Outreach'}
                        </td>
                        <td className="py-3.5 px-6 text-center">
                          <div className="flex flex-col items-center gap-1">
                            {r.bounced ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200">
                                ⚠️ Bounced
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleToggleReplied(r)}
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border transition-colors ${
                                  r.replied
                                    ? r.replySentiment === 'hot'
                                      ? 'bg-orange-100 text-orange-800 border-orange-300'
                                      : r.replySentiment === 'unsubscribe'
                                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                                        : 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-white dark:bg-[#111113] text-slate-500 border-slate-200 dark:border-zinc-800 hover:border-emerald-400 hover:text-emerald-700'
                                }`}
                              >
                                {r.replied
                                  ? r.replySentiment === 'hot'
                                    ? '🔥 Hot Reply'
                                    : r.replySentiment === 'objection'
                                      ? '💬 Question'
                                      : r.replySentiment === 'ooo'
                                        ? '⏳ OOO'
                                        : r.replySentiment === 'unsubscribe'
                                          ? '🛑 Unsub'
                                          : 'Replied ✓'
                                  : 'Mark Replied'}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono text-slate-400 text-[11px] whitespace-nowrap">
                          {formatRelativeTime(r.sentAt)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 4. OFFERS & A/B REPLY-RATE TESTING TAB */}
          {currentView === 'offers' && (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
              {/* Minimalist Offer Test Header Strip */}
              <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FBFBFA] dark:bg-zinc-900/40">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                    <span>{selectedCampaign.icon}</span>
                    <span>{selectedCampaign.title} &mdash; Offer A/B Testing</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                      {offers.filter((o) => o.active).every((o) => o.sentCount >= 20) && offers.some((o) => o.isWinner && o.repliedCount > 0)
                        ? 'Auto-Winner Bandit (70% Winner / 30% Test)'
                        : 'Exploring Phase (Equal Split until 20 sends/offer)'}
                    </span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Auto-shifts 70% of sends to the winning Offer once every active variant reaches 20 sends and gets replies.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleSyncReplies}
                    disabled={syncingReplies}
                    className="h-8 text-xs font-semibold gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingReplies ? 'animate-spin' : ''}`} />
                    <span>Sync Replies</span>
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      const nextChar = String.fromCharCode(65 + offers.length);
                      setNewOfferVariant(nextChar);
                      setIsNewOfferOpen(true);
                    }}
                    className="h-8 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900 gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Offer</span>
                  </Button>
                </div>
              </div>

              {/* Clean Flat Offers Table */}
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                    <th className="py-3 px-6 font-bold w-24">Variant</th>
                    <th className="py-3 px-6 font-bold">Offer Angle &amp; CTA</th>
                    <th className="py-3 px-6 font-bold text-right">Sent</th>
                    <th className="py-3 px-6 font-bold text-right">Replies</th>
                    <th className="py-3 px-6 font-bold text-right">Reply Rate</th>
                    <th className="py-3 px-6 font-bold text-right">Rotation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                  {loadingOffers ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        Loading offers...
                      </td>
                    </tr>
                  ) : (
                    offers.map((offer) => (
                      <tr key={offer.id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/30 transition-colors">
                        <td className="py-4 px-6 align-top">
                          <div className="flex flex-col gap-1">
                            <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-zinc-900 font-mono font-extrabold text-xs">
                              {offer.variant}
                            </span>
                            {offer.isWinner && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                <Trophy className="w-3 h-3" /> Winner
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-6 max-w-xl space-y-1">
                          <p className="font-bold text-slate-900 dark:text-white text-xs">{offer.name}</p>
                          <p className="text-slate-600 dark:text-zinc-300 text-xs">{offer.angle}</p>
                          <p className="text-slate-400 text-[11px] leading-relaxed">{offer.hook}</p>
                          <p className="text-[11px] font-medium text-orange-600 dark:text-orange-400 pt-0.5">
                            CTA: &ldquo;{offer.cta}&rdquo;
                          </p>
                        </td>
                        <td className="py-4 px-6 text-right font-mono font-bold text-slate-800 dark:text-zinc-200 align-top">
                          {offer.sentCount}
                        </td>
                        <td className="py-4 px-6 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400 align-top">
                          {offer.repliedCount}
                        </td>
                        <td className="py-4 px-6 text-right font-mono font-extrabold align-top">
                          <span className={offer.replyRate > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                            {offer.replyRate.toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-4 px-6 text-right align-top">
                          <button
                            type="button"
                            onClick={() => handleToggleOffer(offer)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                              offer.active
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900'
                                : 'bg-slate-50 text-slate-400 border-slate-200 dark:bg-[#111113] dark:border-zinc-800'
                            }`}
                          >
                            {offer.active ? 'Active' : 'Paused'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 4.4 SOCIAL MENTIONS & COMMUNITY THREADS RADAR TAB */}
          {currentView === 'mentions' && (
            <div className="p-4 sm:p-5">
              <ZenGtmSocialMentionsView
                items={socialMentions}
                playbooks={socialPlaybooks}
                loading={loadingMentions}
                scanning={scanningMentions}
                searchQuery={searchQuery}
                onScan={handleScanSocialMentions}
                onDraftReply={handleDraftSocialReply}
                onUpdateStatus={handleUpdateSocialMentionStatus}
                onRefresh={() => fetchSocialMentions(true)}
              />
            </div>
          )}

          {/* 4.4 INSTAGRAM & PAYING-CLIENT LOOKALIKE CLONER TAB */}
          {currentView === 'lookalikes' && (
            <div className="p-4 sm:p-5">
              <ZenGtmLookalikeView
                runs={lookalikeRuns}
                activeRun={activeLookalikeRun}
                loading={loadingLookalikes}
                scanning={cloningLookalike}
                activeCampaignId={selectedCampaign.id}
                activeCampaignTitle={selectedCampaign.title}
                onSelectRun={setActiveLookalikeRun}
                onRunClone={handleRunLookalikeClone}
                onPushLookalike={handlePushLookalikeToCampaign}
                onRefresh={() => fetchLookalikeRuns(true)}
              />
            </div>
          )}

          {/* 4.5 DEDICATED OUTREACH ANALYTICS TAB (14-DAY PROOF, REPLY RATE, BOUNCE HEALTH, VERIFIER STACK) */}
          {currentView === 'analytics' && (
            <ZenGtmAnalyticsView
              data={analyticsData}
              loading={loadingAnalytics}
              onRefresh={() => fetchAnalytics(true)}
            />
          )}

          {/* 5. MINIMALIST SENDERS POOL (FREE GMAILS + WORK SMTP) & PER-CAMPAIGN API USAGE TAB */}
          {currentView === 'usage' && (
            <div className="divide-y divide-slate-200/80 dark:divide-zinc-800/80">
              {/* SECTION A: $0 MULTI-INBOX SENDER POOL */}
              <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FBFBFA] dark:bg-zinc-900/40">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Mail className="w-4 h-4 text-emerald-600" />
                      <span>Multi-Inbox Sender Pool ($0 Rotation)</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Rotate free Gmail accounts + your existing Work Email automatically. Auto-pauses any inbox if bounce rate exceeds 3%.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setIsAddSenderOpen(true)}
                    className="h-8 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900 gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Free Gmail / Work Inbox</span>
                  </Button>
                </div>

                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                      <th className="py-3 px-6 font-bold">Sender Inbox</th>
                      <th className="py-3 px-6 font-bold">Provider / SMTP</th>
                      <th className="py-3 px-6 font-bold text-right">Today / Cap</th>
                      <th className="py-3 px-6 font-bold text-right">Bounce Guard</th>
                      <th className="py-3 px-6 font-bold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                    {senderPool.map((sender) => (
                      <tr key={sender.id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/30">
                        <td className="py-3.5 px-6">
                          <p className="font-mono font-bold text-slate-900 dark:text-white">{sender.email}</p>
                          {sender.pausedReason && (
                            <p className="text-[10px] text-rose-600 font-semibold mt-0.5">{sender.pausedReason}</p>
                          )}
                        </td>
                        <td className="py-3.5 px-6 text-slate-500 font-mono text-[11px]">
                          {sender.providerLabel} &bull; {sender.host}:{sender.port}
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono font-bold text-slate-900 dark:text-white">
                          {sender.sentToday} / {sender.dailyCap}
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono text-[11px]">
                          <span className={sender.bounceRate > 3 ? 'text-rose-600 font-bold' : 'text-emerald-600 font-semibold'}>
                            {sender.bounceRate.toFixed(1)}% ({sender.bouncesToday})
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleSenderInbox(sender)}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                                sender.active
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-50 text-slate-400 border-slate-200'
                              }`}
                            >
                              {sender.active ? 'Active' : 'Paused'}
                            </button>
                            {!sender.isEnvDefault && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSenderInbox(sender)}
                                className="text-slate-400 hover:text-rose-600 p-1"
                                title="Remove sender"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* SECTION B: PER-CAMPAIGN API USAGE */}
              <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                <div className="px-6 py-4 flex items-center justify-between bg-[#FBFBFA] dark:bg-zinc-900/40">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <span>{selectedCampaign.icon}</span>
                      <span>{selectedCampaign.title} &mdash; API Usage</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Monthly metered calls ({apiUsageMonth || new Date().toISOString().slice(0, 7)}, auto-resets each month) &bull; <span className="font-mono font-semibold text-slate-700 dark:text-zinc-300">{totalApiCalls} total calls</span>
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => fetchCampaignApiUsage(selectedCampaign.id, true)}
                    disabled={loadingUsage}
                    className="h-8 text-xs font-semibold gap-1.5 text-slate-500"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingUsage ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </Button>
                </div>

                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] text-[11px] font-bold uppercase tracking-wider text-slate-400 select-none">
                      <th className="py-3 px-6 font-bold">API Engine</th>
                      <th className="py-3 px-6 font-bold">Pipeline Role</th>
                      <th className="py-3 px-6 font-bold text-right">Campaign Calls</th>
                      <th className="py-3 px-6 font-bold text-right">Quota / Cost</th>
                      <th className="py-3 px-6 font-bold text-right">Last Called</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                    {apiUsage.map((item) => (
                      <tr key={item.key} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/30 transition-colors">
                        <td className="py-3.5 px-6 font-bold text-slate-900 dark:text-white">
                          {item.label}
                        </td>
                        <td className="py-3.5 px-6 text-slate-500">
                          {item.role}
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono font-bold text-slate-900 dark:text-white">
                          {item.count.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono text-[11px] text-slate-500">
                          {item.quotaLabel} &bull; <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{item.costLabel}</span>
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono text-[11px] text-slate-400">
                          {formatRelativeTime(item.lastUsed)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
          </>
        )}
      </main>

      {/* ========================================================= */}
      {/* ROW-CLICK MODAL: BUYING SIGNAL + VERIFICATION + COLD EMAIL*/}
      {/* ========================================================= */}
      <Dialog open={isPitchModalOpen} onOpenChange={setIsPitchModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#09090b] font-zengtm zengtm-type tracking-[-0.015em]">
          <DialogHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <CompanyFavicon domain={selectedLeadForPitch?.domain} company={selectedLeadForPitch?.company} className="w-8 h-8 p-1" />
                <div className="min-w-0">
                  <DialogTitle className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                    {selectedLeadForPitch?.company}
                  </DialogTitle>
                  <DialogDescription className="text-xs flex items-center gap-2 truncate">
                    <span className="font-mono">{selectedLeadForPitch?.domain}</span>
                    <span>&bull;</span>
                    <span>{selectedLeadForPitch?.location}</span>
                    {selectedLeadForPitch?.fitScore && (
                      <>
                        <span>&bull;</span>
                        <span className="font-mono font-bold text-emerald-600">{selectedLeadForPitch.fitScore}% Fit</span>
                      </>
                    )}
                  </DialogDescription>
                </div>
              </div>

              <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-[#111113] text-xs font-semibold shrink-0">
                <button
                  type="button"
                  onClick={() => setPitchChannelTab('email')}
                  className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 ${
                    pitchChannelTab === 'email' ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs font-bold' : 'text-slate-500'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5 text-blue-500" />
                  <span>Cold Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPitchChannelTab('whatsapp')}
                  className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 ${
                    pitchChannelTab === 'whatsapp' ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs font-bold' : 'text-slate-500'
                  }`}
                >
                  <WhatsAppIcon className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPitchChannelTab('brief');
                    if (selectedLeadForPitch && !leadBrief && !generatingBrief) {
                      handleGenerateLeadBrief(selectedLeadForPitch);
                    }
                  }}
                  className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 ${
                    pitchChannelTab === 'brief' ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs font-bold' : 'text-slate-500'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-orange-500" />
                  <span>Account Brief</span>
                </button>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 py-1 text-xs">
            {/* 1. BUYING SIGNAL INTELLIGENCE */}
            <div className="p-3.5 rounded-xl bg-[#FFFBF7] dark:bg-zinc-900/80 border border-orange-200/70 dark:border-orange-900/40 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                  Detected Buying Signals
                </span>
                {selectedLeadForPitch?.source && (
                  <span className="text-[10px] font-mono text-slate-400">
                    Source: {selectedLeadForPitch.source}
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {selectedLeadForPitch?.buyingSignals && selectedLeadForPitch.buyingSignals.length > 0 ? (
                  selectedLeadForPitch.buyingSignals.map((sig, idx) => (
                    <div key={idx} className="text-xs font-medium text-slate-800 dark:text-zinc-200 leading-snug">
                      {sig}
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-600 dark:text-zinc-300">
                    {selectedLeadForPitch?.primaryPainPoint || selectedCampaign.painPoint}
                  </p>
                )}
              </div>

              {selectedLeadForPitch?.detectedTechStack && selectedLeadForPitch.detectedTechStack.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Live Stack:</span>
                  {selectedLeadForPitch.detectedTechStack.map((t) => (
                    <span key={t} className="px-1.5 py-0.5 rounded bg-white dark:bg-[#111113] border border-orange-200/70 text-[10px] font-mono font-bold text-slate-700 dark:text-zinc-300">
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {selectedLeadForPitch && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-orange-200/50 dark:border-orange-900/40">
                  <span className="text-[11px] text-slate-500 truncate">
                    Audit Link: <span className="font-mono text-slate-700 dark:text-zinc-300">/for/{selectedLeadForPitch.id}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const url = `https://zeneva.space/for/${encodeURIComponent(selectedLeadForPitch.id)}?company=${encodeURIComponent(selectedLeadForPitch.company)}&sector=${encodeURIComponent(selectedCampaign.title)}`;
                      navigator.clipboard?.writeText(url);
                      toast({ title: 'Personalized Audit Link Copied', description: 'Tracks intent clicks back into your Live Daemon Feed.' });
                    }}
                    className="text-[11px] font-bold text-orange-600 hover:underline shrink-0"
                  >
                    Copy Audit Link
                  </button>
                </div>
              )}

              {selectedLeadForPitch?.description && (
                <p className="text-[11px] text-slate-500 border-t border-orange-200/50 dark:border-orange-900/40 pt-2 leading-relaxed">
                  {selectedLeadForPitch.description}
                </p>
              )}
            </div>

            {/* 2. EMAIL VERIFICATION STATUS (PORT 25 DIRECT SOCKET) */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200/80 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-0.5 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Port 25 Email Verification
                </span>
                <p className="font-mono text-xs font-bold text-slate-900 dark:text-white truncate">
                  {selectedLeadForPitch?.email || 'No email found on domain'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {selectedLeadForPitch?.verification?.reason ||
                    (selectedLeadForPitch?.verification?.status === 'verified'
                      ? '250 OK Live Mailbox Confirmed'
                      : 'Unverified — Port 25 handshake required before crafting or sending')}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {selectedLeadForPitch?.verification?.status === 'verified' && selectedLeadForPitch?.verification?.canSend ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Verified 250 OK
                  </span>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => selectedLeadForPitch && handleVerifySingle(selectedLeadForPitch, true)}
                    disabled={verifyingLeadId === selectedLeadForPitch?.id || !selectedLeadForPitch?.email}
                    className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5"
                  >
                    <Zap className={`w-3.5 h-3.5 ${verifyingLeadId === selectedLeadForPitch?.id ? 'animate-spin' : ''}`} />
                    <span>{verifyingLeadId === selectedLeadForPitch?.id ? 'Probing...' : 'Verify Port 25 Now'}</span>
                  </Button>
                )}
              </div>
            </div>

            {/* 3. TARGET COLD EMAIL (OR WHATSAPP) */}
            {pitchChannelTab === 'email' ? (
              selectedLeadForPitch?.verification?.status !== 'verified' || !selectedLeadForPitch?.verification?.canSend ? (
                <div className="py-6 px-4 text-center rounded-xl border border-dashed border-amber-300 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/10 space-y-2">
                  <ShieldAlert className="w-6 h-6 text-amber-600 mx-auto" />
                  <p className="font-bold text-xs text-slate-900 dark:text-white">
                    Cold Email Locked Until Mailbox Is Verified
                  </p>
                  <p className="text-[11px] text-slate-500 max-w-md mx-auto leading-relaxed">
                    Strict safety rule: Groq AI will not craft or send a cold email until Port 25 confirms this inbox is live (250 OK). Click &ldquo;Verify Port 25 Now&rdquo; above to unlock and auto-craft the pitch.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Offer Variant Selector + Preview/Edit Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Offer Angle:</span>
                      {offers.map((offer) => (
                        <button
                          key={offer.id}
                          type="button"
                          onClick={() => {
                            setSelectedOfferForLead(offer);
                            if (selectedLeadForPitch) triggerGroqCrafting(selectedLeadForPitch, offer);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold border transition-colors ${
                            selectedOfferForLead?.id === offer.id
                              ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-zinc-900'
                              : 'bg-white dark:bg-[#111113] text-slate-600 dark:text-zinc-400 border-slate-200 dark:border-zinc-800 hover:border-slate-400'
                          }`}
                        >
                          {offer.variant}: {offer.name.slice(0, 20)}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEmailPreviewMode(emailPreviewMode === 'preview' ? 'edit' : 'preview')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        {emailPreviewMode === 'preview' ? <Code2 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{emailPreviewMode === 'preview' ? 'Edit HTML' : 'Preview'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => selectedLeadForPitch && triggerGroqCrafting(selectedLeadForPitch, selectedOfferForLead)}
                        disabled={craftingPitch}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 hover:text-orange-700"
                      >
                        <RefreshCw className={`w-3 h-3 ${craftingPitch ? 'animate-spin' : ''}`} />
                        <span>Regenerate</span>
                      </button>
                    </div>
                  </div>

                  {craftingPitch ? (
                    <div className="py-10 text-center text-slate-400 text-xs rounded-xl border border-slate-200 dark:border-zinc-800">
                      <Bot className="w-6 h-6 animate-spin mx-auto mb-2 text-orange-500" />
                      Crafting cold email from buying signals + Offer {selectedOfferForLead?.variant || 'A'}...
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-500">Target Subject Line</label>
                        <Input
                          value={customSubject}
                          onChange={(e) => setCustomSubject(e.target.value)}
                          className="font-semibold text-xs bg-slate-50 dark:bg-[#111113]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-500">Target Cold Email</label>
                        {emailPreviewMode === 'preview' ? (
                          <div
                            className="p-4 rounded-xl bg-white dark:bg-[#111113] border border-slate-200 dark:border-zinc-800 text-xs text-slate-800 dark:text-zinc-200 leading-relaxed prose prose-xs max-w-none [&_p]:mb-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-2.5"
                            dangerouslySetInnerHTML={{ __html: customHtml || '<p>Click Regenerate to craft email.</p>' }}
                          />
                        ) : (
                          <Textarea
                            value={customHtml}
                            onChange={(e) => setCustomHtml(e.target.value)}
                            rows={9}
                            className="font-mono text-xs bg-slate-50 dark:bg-[#111113] leading-relaxed"
                          />
                        )}
                      </div>

                      <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#111113] border border-slate-200/80 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-300 flex items-center justify-between gap-2">
                        <span>
                          <strong className="text-slate-900 dark:text-white">Auto Follow-Up Sequence Armed:</strong> Day-3 human bump + Day-7 alternate-offer pivot.
                        </span>
                        <span className="font-mono text-[10px] text-emerald-600 shrink-0">Stops on reply/bounce</span>
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : pitchChannelTab === 'whatsapp' ? (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 dark:text-zinc-300 flex items-center justify-between">
                    <span>WhatsApp Outreach Text</span>
                    <span className="text-[10px] text-slate-400">Conversational &bull; Anti-ban Safe</span>
                  </label>
                  <Textarea
                    value={customWhatsAppText}
                    onChange={(e) => setCustomWhatsAppText(e.target.value)}
                    rows={6}
                    className="font-zengtm zengtm-type text-xs bg-slate-50 dark:bg-[#111113] leading-relaxed"
                  />
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/40 text-emerald-900 dark:text-emerald-200">
                  <p className="font-bold flex items-center gap-1.5 text-xs">
                    <WhatsAppIcon className="w-3.5 h-3.5" />
                    Target: {selectedLeadForPitch?.whatsapp || selectedLeadForPitch?.phone || 'No phone recorded'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    1-Page AI Pre-Call Account Research Brief
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={generatingBrief || !selectedLeadForPitch}
                    onClick={() => selectedLeadForPitch && handleGenerateLeadBrief(selectedLeadForPitch)}
                    className="h-7 text-[11px] font-bold gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${generatingBrief ? 'animate-spin' : ''}`} />
                    <span>{generatingBrief ? 'Researching...' : leadBrief ? 'Refresh Brief' : 'Generate Brief'}</span>
                  </Button>
                </div>

                {generatingBrief && !leadBrief ? (
                  <div className="py-10 text-center text-slate-400 text-xs rounded-xl border border-slate-200 dark:border-zinc-800">
                    <Bot className="w-6 h-6 animate-spin mx-auto mb-2 text-orange-500" />
                    Crawling {selectedLeadForPitch?.domain}, recent news &amp; hiring signals to build pre-call dossier...
                  </div>
                ) : leadBrief ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200/70 dark:border-zinc-800 space-y-1">
                        <p className="text-[10px] font-bold uppercase text-slate-400">Business Model</p>
                        <p className="text-slate-800 dark:text-zinc-200 leading-relaxed">{leadBrief.businessModel}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#111113] border border-slate-200/70 dark:border-zinc-800 space-y-1">
                        <p className="text-[10px] font-bold uppercase text-slate-400">Branch Footprint &amp; Stack</p>
                        <p className="text-slate-800 dark:text-zinc-200 leading-relaxed">{leadBrief.branchFootprint}</p>
                      </div>
                    </div>

                    {leadBrief.recentDevelopments.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[10px] font-bold uppercase text-slate-400">Recent Developments &amp; Hiring</p>
                        <ul className="list-disc pl-5 space-y-0.5 text-slate-700 dark:text-zinc-300">
                          {leadBrief.recentDevelopments.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="space-y-1">
                      <p className="text-[10px] font-bold uppercase text-orange-600">Likely Objections &amp; Counters</p>
                      {leadBrief.likelyObjections.map((obj, i) => (
                        <div key={i} className="p-2.5 rounded-lg border border-slate-200/80 dark:border-zinc-800 space-y-0.5">
                          <p className="font-bold text-rose-700 dark:text-rose-400">&ldquo;{obj.objection}&rdquo;</p>
                          <p className="text-emerald-700 dark:text-emerald-400">{obj.counter}</p>
                        </div>
                      ))}
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-zinc-900/80 border border-emerald-200/80 space-y-1">
                      <p className="text-[10px] font-bold uppercase text-emerald-700">3-Minute Zeneva Demo Script</p>
                      <ol className="list-decimal pl-5 space-y-0.5 text-slate-800 dark:text-zinc-200">
                        {leadBrief.demoScript3Min.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>

                    <div className="p-3 rounded-xl bg-orange-50/70 dark:bg-zinc-900/80 border border-orange-200/70 space-y-1">
                      <div className="flex items-center justify-between">
                        <p className="text-[10px] font-bold uppercase text-orange-700">Recommended Opening Line</p>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(leadBrief.recommendedOpeningLine);
                            toast({ title: 'Opening Line Copied' });
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-orange-700 hover:underline"
                        >
                          <Copy className="w-3 h-3" /> Copy
                        </button>
                      </div>
                      <p className="font-semibold italic text-slate-900 dark:text-white">&ldquo;{leadBrief.recommendedOpeningLine}&rdquo;</p>
                    </div>
                  </div>
                ) : (
                  <div className="py-8 text-center text-slate-400 text-xs rounded-xl border border-dashed border-slate-200 dark:border-zinc-800">
                    Click &ldquo;Generate Brief&rdquo; to crawl {selectedLeadForPitch?.domain} and assemble a tailored pre-call dossier.
                  </div>
                )}
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button variant="outline" size="sm" onClick={() => setIsPitchModalOpen(false)}>
              Close
            </Button>
            {pitchChannelTab === 'email' ? (
              selectedLeadForPitch?.verification?.status === 'verified' && selectedLeadForPitch?.verification?.canSend ? (
                <Button
                  onClick={handleSendSinglePitch}
                  disabled={sendingSingle || craftingPitch || !selectedLeadForPitch?.email}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5"
                >
                  <Send className={`w-3.5 h-3.5 ${sendingSingle ? 'animate-spin' : ''}`} />
                  {sendingSingle ? 'Sending...' : `Send Offer ${selectedOfferForLead?.variant || 'A'} Now`}
                </Button>
              ) : (
                <Button
                  onClick={() => selectedLeadForPitch && handleVerifySingle(selectedLeadForPitch, true)}
                  disabled={verifyingLeadId === selectedLeadForPitch?.id || !selectedLeadForPitch?.email}
                  className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-1.5"
                >
                  <Zap className={`w-3.5 h-3.5 ${verifyingLeadId === selectedLeadForPitch?.id ? 'animate-spin' : ''}`} />
                  <span>Verify Port 25 First</span>
                </Button>
              )
            ) : pitchChannelTab === 'whatsapp' ? (
              <a
                href={`https://wa.me/${selectedLeadForPitch?.whatsapp ? getCleanWhatsAppDigits(selectedLeadForPitch.whatsapp) : (selectedLeadForPitch?.phone ? getCleanWhatsAppDigits(selectedLeadForPitch.phone) : '')}?text=${encodeURIComponent(customWhatsAppText)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setIsPitchModalOpen(false)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#25D366] hover:bg-[#1EBE5D] text-white text-xs font-bold shadow-xs transition-all"
              >
                <WhatsAppIcon className="w-4 h-4" />
                <span>Open WhatsApp</span>
              </a>
            ) : (
              <Button
                size="sm"
                onClick={() => selectedLeadForPitch && handleGenerateLeadBrief(selectedLeadForPitch)}
                disabled={generatingBrief || !selectedLeadForPitch}
                className="bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-zinc-900 font-bold text-xs gap-1.5"
              >
                <FileText className={`w-3.5 h-3.5 ${generatingBrief ? 'animate-spin' : ''}`} />
                <span>{generatingBrief ? 'Building Dossier...' : 'Refresh Account Brief'}</span>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ========================================================= */}
      {/* ADD SENDER INBOX MODAL ($0 FREE GMAIL OR WORK SMTP)       */}
      {/* ========================================================= */}
      <Dialog open={isAddSenderOpen} onOpenChange={setIsAddSenderOpen}>
        <DialogContent className="max-w-md bg-white dark:bg-[#09090b] font-zengtm zengtm-type tracking-[-0.015em]">
          <DialogHeader>
            <DialogTitle className="text-sm font-extrabold">Add Sender Inbox to Rotation Pool</DialogTitle>
            <DialogDescription className="text-xs">
              Connect an extra free Gmail (via 16-char App Password) or your existing Work Email (`info@zeneva.space`). Replies land in each sender&apos;s own inbox and auto-sync via IMAP.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs py-1">
            <div className="space-y-1">
              <label className="font-semibold text-slate-600">Sender Email Address</label>
              <Input
                value={newSenderEmail}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewSenderEmail(val);
                  if (val.toLowerCase().includes('@gmail.com')) {
                    setNewSenderHost('smtp.gmail.com');
                    setNewSenderPort('465');
                    setNewSenderCap('70');
                  } else if (val.includes('@')) {
                    setNewSenderCap('35');
                  }
                }}
                placeholder="e.g. zeneva.growth@gmail.com or info@zeneva.space"
                className="text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-600">App Password / SMTP Password</label>
              <Input
                type="password"
                value={newSenderPass}
                onChange={(e) => setNewSenderPass(e.target.value)}
                placeholder="16-character Google App Password or SMTP password"
                className="text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2 space-y-1">
                <label className="font-semibold text-slate-600">SMTP Host</label>
                <Input value={newSenderHost} onChange={(e) => setNewSenderHost(e.target.value)} placeholder="smtp.gmail.com" className="text-xs font-mono" />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-600">Port</label>
                <Input value={newSenderPort} onChange={(e) => setNewSenderPort(e.target.value)} placeholder="465" className="text-xs font-mono" />
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-600">Daily Cap for This Inbox</label>
              <Input value={newSenderCap} onChange={(e) => setNewSenderCap(e.target.value)} placeholder="70" className="text-xs font-mono" />
              <p className="text-[10px] text-slate-400">
                Tip: 3 free Gmail accounts × 65/day + work email × 25/day = 220/day safely at $0/mo.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setIsAddSenderOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={handleSaveSenderInbox} disabled={savingSender} className="bg-slate-900 text-white dark:bg-white dark:text-zinc-900 font-bold text-xs">
              {savingSender ? 'Saving...' : 'Add to Rotation Pool'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ========================================================= */}
      {/* NEW OFFER VARIANT MODAL                                   */}
      {/* ========================================================= */}
      <Dialog open={isNewOfferOpen} onOpenChange={setIsNewOfferOpen}>
        <DialogContent className="max-w-md bg-white dark:bg-[#09090b] font-zengtm zengtm-type tracking-[-0.015em]">
          <DialogHeader>
            <DialogTitle className="text-sm font-extrabold">Add Offer Variant &bull; {selectedCampaign.title}</DialogTitle>
            <DialogDescription className="text-xs">
              Test a new angle in Gaussian A/B rotation and track its exact reply rate.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs py-1">
            <div className="grid grid-cols-4 gap-2">
              <div className="space-y-1">
                <label className="font-semibold text-slate-600">Variant</label>
                <Input value={newOfferVariant} onChange={(e) => setNewOfferVariant(e.target.value)} placeholder="D" className="text-xs font-mono" />
              </div>
              <div className="col-span-3 space-y-1">
                <label className="font-semibold text-slate-600">Offer Name</label>
                <Input value={newOfferName} onChange={(e) => setNewOfferName(e.target.value)} placeholder="e.g. Free 14-Day Multi-Branch Migration" className="text-xs" />
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-600">Core Angle (Problem Solved)</label>
              <Input value={newOfferAngle} onChange={(e) => setNewOfferAngle(e.target.value)} placeholder="e.g. Eliminate end-of-day cash reconciliation gaps" className="text-xs" />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-600">Value Hook</label>
              <Textarea value={newOfferHook} onChange={(e) => setNewOfferHook(e.target.value)} rows={3} placeholder="Explain the concrete mechanism Zeneva delivers..." className="text-xs" />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-600">Measurable CTA</label>
              <Input value={newOfferCta} onChange={(e) => setNewOfferCta(e.target.value)} placeholder='e.g. Reply "DEMO" for a 2-minute walkthrough' className="text-xs" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setIsNewOfferOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={handleSaveNewOffer} disabled={savingOffer} className="bg-slate-900 text-white dark:bg-white dark:text-zinc-900 font-bold text-xs">
              {savingOffer ? 'Saving...' : 'Save & Activate Offer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ========================================================= */}
      {/* BULK CSV IMPORTER MODAL (GOOGLE MAPS / APOLLO / CLAY)     */}
      {/* ========================================================= */}
      <ZenGtmCsvImportModal
        open={isCsvImportOpen}
        onOpenChange={setIsCsvImportOpen}
        campaignId={selectedCampaign.id}
        campaignTitle={selectedCampaign.title}
        onImported={({ imported, verifiedNow, skippedJunk }) => {
          toast({
            title: `📥 Imported ${imported} Leads into ${selectedCampaign.title}`,
            description: `${verifiedNow} Verified Ready immediately${skippedJunk > 0 ? ` • ${skippedJunk} junk rows auto-skipped` : ''}.`,
          });
          fetchLeads(selectedCampaign.id, true);
          fetchCampaigns(true);
        }}
      />

      {/* ========================================================= */}
      {/* LIVE DISCOVERY MODAL                                      */}
      {/* ========================================================= */}
      <Dialog open={isDiscoveryOpen} onOpenChange={setIsDiscoveryOpen}>
        <DialogContent className="max-w-md bg-white dark:bg-[#09090b] font-zengtm zengtm-type tracking-[-0.015em]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm font-extrabold">
              <Sparkles className="w-4 h-4 text-orange-500" />
              <span>Scour Live Leads &bull; {selectedCampaign.title}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Fresh leads are saved strictly to <strong>{selectedCampaign.title}</strong> and metered in this campaign&apos;s API Usage tab.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 text-xs py-2">
            <div className="space-y-1.5">
              <label className="font-semibold text-slate-700 dark:text-zinc-300">Discovery Engine</label>
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setDiscoveryEngine('owner_social_gmail')}
                  className={`w-full p-2.5 rounded-lg border text-left text-xs transition-all flex items-start gap-2.5 ${
                    discoveryEngine === 'owner_social_gmail'
                      ? 'border-pink-500 bg-pink-50/70 dark:bg-pink-950/30 text-slate-900 dark:text-white font-bold'
                      : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  <Trophy className="w-4 h-4 text-pink-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">👑 Owner Gmails + WhatsApp (IG Bio, FB Pages &amp; Storefronts)</p>
                    <p className="text-[11px] font-normal text-slate-500 leading-tight">
                      Highest reply rate — pulls direct store-owner @gmail.com &amp; WhatsApp straight from Instagram/Facebook business pages (zero receptionists!).
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setDiscoveryEngine('keenable_exa')}
                  className={`w-full p-2.5 rounded-lg border text-left text-xs transition-all flex items-start gap-2.5 ${
                    discoveryEngine === 'keenable_exa'
                      ? 'border-orange-500 bg-orange-50/60 dark:bg-orange-950/30 text-slate-900 dark:text-white font-bold'
                      : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  <Sparkles className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Keenable (100k/mo) + Exa AI</p>
                    <p className="text-[11px] font-normal text-slate-500 leading-tight">
                      Dual web scouring for physical retail domains, emails &amp; buying signals.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setDiscoveryEngine('hiring_signals')}
                  className={`w-full p-2.5 rounded-lg border text-left text-xs transition-all flex items-start gap-2.5 ${
                    discoveryEngine === 'hiring_signals'
                      ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/30 text-slate-900 dark:text-white font-bold'
                      : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  <Briefcase className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">💼 Hiring Signals Hunter (Job Boards &rarr; Employer)</p>
                    <p className="text-[11px] font-normal text-slate-500 leading-tight">
                      Hunts stores hiring Inventory Managers, Pharmacists &amp; Bursars — resolves the real employer domain (never job boards).
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setDiscoveryEngine('moltseats')}
                  className={`w-full p-2.5 rounded-lg border text-left text-xs transition-all flex items-start gap-2.5 ${
                    discoveryEngine === 'moltseats'
                      ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30 text-slate-900 dark:text-white font-bold'
                      : 'border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  <Users className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Moltseats B2B Directory</p>
                    <p className="text-[11px] font-normal text-slate-500 leading-tight">
                      Targeted decision-makers (Directors, Pharmacists, Store Owners).
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-slate-700 dark:text-zinc-300">Target Global Market / City</label>
              <Input
                value={discoveryCity}
                onChange={(e) => setDiscoveryCity(e.target.value)}
                placeholder="e.g. Global, Dubai UAE, London UK, New York USA, Accra, Lagos..."
                className="text-xs"
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {['Global', 'Dubai, UAE', 'London, UK', 'New York, USA', 'Toronto, Canada', 'Accra, Ghana', 'Nairobi, Kenya', 'Johannesburg, ZA', 'Lagos, Nigeria', 'Singapore'].map((hub) => (
                  <button
                    key={hub}
                    type="button"
                    onClick={() => setDiscoveryCity(hub)}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors ${
                      discoveryCity === hub
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-zinc-900'
                        : 'bg-slate-50 dark:bg-[#111113] text-slate-600 dark:text-zinc-400 border-slate-200 dark:border-zinc-800 hover:border-slate-400'
                    }`}
                  >
                    {hub}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-zinc-300">Vertical Query</label>
              <Input
                value={discoveryVertical}
                onChange={(e) => setDiscoveryVertical(e.target.value)}
                placeholder={selectedCampaign.title}
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setIsDiscoveryOpen(false)}>
              Close
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                setIsDiscovering(true);
                try {
                  const isGlobal = !discoveryCity.trim() || /^global$/i.test(discoveryCity.trim());
                  const res = await adminAuthFetch('/api/admin/seo', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'discover_leads',
                      campaignQuery: isGlobal
                        ? `${discoveryVertical} multi-branch retail chains official website contact email phone`
                        : `${discoveryVertical} storefronts in ${discoveryCity} contact email phone`,
                      campaignTitle: selectedCampaign.title,
                      campaignId: selectedCampaign.id,
                      engine: discoveryEngine,
                      city: discoveryCity,
                    }),
                  });
                  const data = await res.json();
                  if (data.success && Array.isArray(data.leads)) {
                    await fetchLeads(selectedCampaign.id);
                    await fetchCampaigns();
                    await fetchCampaignApiUsage(selectedCampaign.id);
                    toast({
                      title: 'Discovery Complete',
                      description: `Added ${data.leads.length} prospects to ${selectedCampaign.title}.`,
                    });
                    setIsDiscoveryOpen(false);
                  }
                } catch (e: any) {
                  toast({ title: 'Discovery Error', description: e.message, variant: 'destructive' });
                } finally {
                  setIsDiscovering(false);
                }
              }}
              disabled={isDiscovering}
              className="bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs"
            >
              {isDiscovering ? 'Scouring...' : 'Run Discovery'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
