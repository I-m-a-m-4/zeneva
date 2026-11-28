'use client';

import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  Sparkles,
  Search,
  Loader2,
  ExternalLink,
  Phone,
  Mail,
  MessageSquare,
  Copy,
  Check,
  BookmarkPlus,
  BookmarkCheck,
  MapPin,
  TrendingUp,
  Store,
  Zap,
  Target,
  RefreshCw,
  Building2,
  Users,
  Send,
  Droplets,
  ShieldCheck,
  Clock,
  Calendar,
  Globe,
  Flame,
  Power,
  Activity,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { idToken } from '@/lib/id-token';

/** Client-safe mirror of DiscoveredLead so Tauri builds stripping `src/lib/server` stay clean. */
interface DiscoveredLead {
  id: string;
  title: string;
  url: string;
  domain: string;
  phone?: string;
  email?: string;
  emailStatus?: string;
  decisionMaker?: string;
  jobTitle?: string;
  linkedinUrl?: string;
  address?: string;
  summary: string;
  highlights: string[];
  category: string;
  location: string;
  pitchAngle: string;
  whatsappMessage: string;
  emailDraft: {
    subject: string;
    body: string;
  };
  score: number;
  source?: 'tavily' | 'exa';
  relevance?: number;
  sourceUrl?: string;
  contactSourceUrl?: string;
  evidence?: string;
  fitScore?: number;
  fitBand?: string;
  fitReasons?: string[];
  crmId?: string;
  crmStatus?: string;
}

interface PersonaPreset {
  id: string;
  name: string;
  badge: string;
  description: string;
  category: string;
  defaultLocation: string;
  defaultQuery: string;
  icon: React.ElementType;
}

const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: 'top-electronics',
    name: 'Top Merchant Lookalike: Electrical & Electronics',
    badge: 'Modeled after Uv Electric',
    description: 'High-volume electrical supplies, appliance showrooms, inverter/solar parts, and gadget wholesalers with multi-item receipts.',
    category: 'Electrical & Electronics',
    defaultLocation: 'Lagos & Abuja, Nigeria',
    defaultQuery: 'wholesale electrical supplies electronics gadgets lighting and appliance distributors showroom with phone',
    icon: Zap,
  },
  {
    id: 'top-cosmetics',
    name: 'Top Merchant Lookalike: Skincare & Cosmetics',
    badge: 'Modeled after Safeway Skincare',
    description: 'High-margin beauty boutiques, skincare specialists, cosmetics wholesalers, and luxury fragrance distributors.',
    category: 'Skincare & Cosmetics',
    defaultLocation: 'Lagos, Nigeria',
    defaultQuery: 'premium beauty supply cosmetics skincare shops wholesale beauty distributors with contact details and address',
    icon: Store,
  },
  {
    id: 'fast-supermarkets',
    name: 'High-Velocity Supermarkets & Minimarts',
    badge: 'High Cashier Volume',
    description: 'Retailers with 1,000+ SKUs needing offline-first cashier lanes that never freeze during network dips and thermal barcode printers.',
    category: 'Supermarkets & Groceries',
    defaultLocation: 'Nigeria',
    defaultQuery: 'supermarket retail branches minimarts grocery stores showroom branches with phone contact and address',
    icon: Building2,
  },
  {
    id: 'pharmacies',
    name: 'Pharmacies & Healthcare Retailers',
    badge: 'High Compliance & Debts',
    description: 'Chemist shops and pharmacy chains requiring batch expiry alerts, prescription tracking, and customer debt ledger.',
    category: 'Pharmacies & Health',
    defaultLocation: 'Abuja & Lagos, Nigeria',
    defaultQuery: 'pharmacy chemist retail branches healthcare drug stores with phone number and location',
    icon: Target,
  },
  {
    id: 'churn-revival',
    name: 'Churned Merchant Lookalikes (Low Tech Barrier)',
    badge: 'Zero-Setup Pitch',
    description: 'Retailers who dropped off complex cloud ERP systems because of complexity or internet instability, primed for Zeneva offline simplicity.',
    category: 'General Retail',
    defaultLocation: 'Nigeria',
    defaultQuery: 'commercial hub retail shops hardware boutique stores with telephone and storefront in Nigeria',
    icon: Users,
  },
];

/** Only http(s) links from scraped pages are rendered as anchors. */
function httpUrl(value: unknown): string | undefined {
  const text = String(value || '').trim();
  return /^https?:\/\//i.test(text) ? text : undefined;
}

export function LeadGenerationStudio() {
  const { toast } = useToast();

  const [activeSubTab, setActiveSubTab] = useState<'discover' | 'saved'>('discover');
  const [selectedPersona, setSelectedPersona] = useState<PersonaPreset>(PERSONA_PRESETS[0]);
  const [searchQuery, setSearchQuery] = useState(PERSONA_PRESETS[0].defaultQuery);
  const [location, setLocation] = useState(PERSONA_PRESETS[0].defaultLocation);
  const [category, setCategory] = useState(PERSONA_PRESETS[0].category);
  const [numResults, setNumResults] = useState(10);
  const [searchProvider, setSearchProvider] = useState<'hybrid' | 'tavily' | 'exa'>('hybrid');
  const [autoWaterfall, setAutoWaterfall] = useState(true);

  const [loading, setLoading] = useState(false);
  const [leads, setLeads] = useState<any[]>([]);
  const [engineHealth, setEngineHealth] = useState<any[]>([]);
  const [searchCached, setSearchCached] = useState(false);
  const [searchProviderLabel, setSearchProviderLabel] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedPlaybookId, setExpandedPlaybookId] = useState<string | null>(null);

  // Enrichment state (Prospeo Waterfall)
  const [enrichingId, setEnrichingId] = useState<string | null>(null);

  // Outreach email modal state
  const [outreachModalLead, setOutreachModalLead] = useState<any | null>(null);
  const [outreachSubject, setOutreachSubject] = useState('');
  const [outreachBody, setOutreachBody] = useState('');
  const [outreachWriter, setOutreachWriter] = useState<'groq' | 'gemini' | 'template' | 'custom' | null>(null);
  const [isSendingOutreach, setIsSendingOutreach] = useState(false);
  const [isDrafting, setIsDrafting] = useState(false);

  // Daily Batch Dispatch state
  const [isDispatchingBatch, setIsDispatchingBatch] = useState(false);
  const [batchLimit, setBatchLimit] = useState(5);
  const [isQueueingSaved, setIsQueueingSaved] = useState(false);

  // Saved leads CRM state
  const [savedLeads, setSavedLeads] = useState<any[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [loadingSaved, setLoadingSaved] = useState(false);

  // Persisted GTM engine state (config, personas, runs, reply sync)
  const [gtm, setGtm] = useState<any | null>(null);
  const [gtmBusy, setGtmBusy] = useState(false);
  const [gtmDraft, setGtmDraft] = useState({
    minFitScore: 55,
    perPersonaLimit: 10,
    maxPersonasPerRun: 1,
    sequenceEnabled: true,
    delays: '3,7',
  });

  useEffect(() => {
    if (!gtm?.config) return;
    const delays = Array.isArray(gtm.config.sequence?.delaysDays)
      ? gtm.config.sequence.delaysDays.join(',')
      : '3,7';
    setGtmDraft({
      minFitScore: Number(gtm.config.minFitScore ?? 55),
      perPersonaLimit: Number(gtm.config.perPersonaLimit ?? 10),
      maxPersonasPerRun: Number(gtm.config.maxPersonasPerRun ?? 1),
      sequenceEnabled: gtm.config.sequence?.enabled !== false,
      delays,
    });
  }, [
    gtm?.config?.minFitScore,
    gtm?.config?.perPersonaLimit,
    gtm?.config?.maxPersonasPerRun,
    gtm?.config?.sequence?.enabled,
    gtm?.config?.sequence?.delaysDays,
  ]);

  useEffect(() => {
    fetchSavedLeads();
    fetchGtmStatus();
  }, []);

  const fetchGtmStatus = async () => {
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/gtm', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) setGtm(data);
    } catch (err) {
      console.warn('Failed to load GTM engine status:', err);
    }
  };

  const handleToggleAutopilot = async () => {
    if (!gtm) return;
    const next = !gtm.config?.autopilot;
    setGtmBusy(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/gtm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'set_autopilot', autopilot: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not change autopilot.');
      setGtm((prev: any) => (prev ? { ...prev, config: data.config } : prev));
      toast({
        title: next ? 'Autopilot Enabled' : 'Autopilot Paused',
        description: next
          ? 'The daily cycle will discover and queue new ICP fits automatically.'
          : 'Discovery stops. Reply sync and queued sends continue.',
      });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Update Failed', description: err.message });
    } finally {
      setGtmBusy(false);
    }
  };

  const handleRunGtmCycle = async () => {
    setGtmBusy(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/gtm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'run_now' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || data.reason || 'GTM cycle failed.');

      if (!data.ran) {
        toast({ title: 'Cycle Skipped', description: data.reason || 'Nothing to do.' });
      } else {
        toast({
          variant: 'success',
          title: `GTM Cycle Complete (${data.queued} queued)`,
          description: `${data.discovered} discovered · ${data.qualified} above fit floor · ${data.durationMs}ms`,
        });
      }
      await Promise.all([fetchGtmStatus(), fetchSavedLeads()]);
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'GTM Cycle Failed', description: err.message });
    } finally {
      setGtmBusy(false);
    }
  };

  const handleSelectPersona = (preset: PersonaPreset) => {
    setSelectedPersona(preset);
    setSearchQuery(preset.defaultQuery);
    setLocation(preset.defaultLocation);
    setCategory(preset.category);
  };

  const handleSearch = async (e?: React.FormEvent, forceRefresh = false) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) {
      toast({ variant: 'destructive', title: 'Query Required', description: 'Please enter a search query.' });
      return;
    }

    setLoading(true);
    setLeads([]);
    setEngineHealth([]);
    setSearchCached(false);

    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          query: searchQuery.trim(),
          category,
          location,
          numResults,
          persona: selectedPersona.id,
          provider: searchProvider,
          autoWaterfall,
          refresh: forceRefresh,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        setEngineHealth(Array.isArray(data.engines) ? data.engines : []);
        throw new Error(data.error || 'Failed to search leads.');
      }

      setLeads(data.leads || []);
      setEngineHealth(data.engines || []);
      setSearchCached(Boolean(data.cached));
      setSearchProviderLabel(data.provider || searchProvider);
      toast({
        variant: 'success',
        title: data.cached ? 'Showing Cached Prospects' : 'Prospects Discovered!',
        description: `Found ${data.leads?.length || 0} targeted retail stores via ${data.provider || searchProvider}.`,
      });
    } catch (err: any) {
      console.error('Lead search error:', err);
      toast({
        variant: 'destructive',
        title: 'Search Failed',
        description: err.message || 'Could not fetch leads.',
      });
    } finally {
      setLoading(false);
    }
  };

  const fetchSavedLeads = async () => {
    setLoadingSaved(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/manage', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.leads)) {
        setSavedLeads(data.leads);
        setSavedIds(
          new Set(
            data.leads.flatMap((l: any) =>
              [l.id, l.domain, l.url, l.title].filter(Boolean).map((v: string) => String(v).toLowerCase()),
            ),
          ),
        );
      }
    } catch (err) {
      console.warn('Failed to load saved leads:', err);
    } finally {
      setLoadingSaved(false);
    }
  };

  const handleSaveLead = async (lead: any) => {
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/manage', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          ...lead,
          persona: selectedPersona.id,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to save lead');

      setSavedIds(
        prev =>
          new Set([
            ...Array.from(prev),
            ...[data.id, lead.domain, lead.url, lead.title]
              .filter(Boolean)
              .map((v: string) => String(v).toLowerCase()),
          ]),
      );
      toast({
        variant: 'success',
        title: 'Lead Bookmarked!',
        description: `${lead.title} saved to CRM pipeline as ${data.status || 'saved'}.`,
      });
      fetchSavedLeads();
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Save Failed', description: err.message });
    }
  };

  const handleUpdateLeadStatus = async (id: string, newStatus: string) => {
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/manage', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ id, status: newStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to update lead status.');

      const applied = data.status || newStatus;
      setSavedLeads(prev => prev.map(l => (l.id === id ? { ...l, status: applied } : l)));
      toast({ title: 'Status Updated', description: `Lead moved to ${applied}.` });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Update Failed', description: err.message });
    }
  };

  // Run Prospeo Waterfall Email Enrichment for a specific lead
  const handleEnrichLead = async (lead: any) => {
    setEnrichingId(lead.id);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/enrich', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          // Firestore ids are domain-keyed; the engine's `id` is only a display
          // handle and would point enrichment at a document that does not exist.
          leadId: lead.domain || lead.id,
          domain: lead.domain,
          companyName: lead.title,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Waterfall enrichment failed');

      const enrichment = data.enrichment;
      if (enrichment?.email) {
        // Update local state in leads and savedLeads
        const updater = (prevList: any[]) =>
          prevList.map(item =>
            item.id === lead.id
              ? {
                  ...item,
                  email: enrichment.email,
                  emailStatus: enrichment.emailStatus,
                  decisionMaker: enrichment.fullName,
                  jobTitle: enrichment.jobTitle,
                  phone: item.phone || enrichment.phone,
                }
              : item
          );

        setLeads(updater);
        setSavedLeads(updater);

        toast({
          variant: 'success',
          title: 'Waterfall Enrichment Success!',
          description: `Discovered verified email: ${enrichment.email} ${enrichment.fullName ? `(${enrichment.fullName})` : ''}`,
        });
      } else {
        toast({
          title: 'No Work Email Discovered',
          description: 'Prospeo waterfall found no public verified corporate mail for this domain.',
        });
      }
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Enrichment Failed',
        description: err.message || 'Could not reach Prospeo API.',
      });
    } finally {
      setEnrichingId(null);
    }
  };

  // Open the outreach email modal
  const openOutreachModal = (lead: any) => {
    setOutreachModalLead(lead);
    setOutreachSubject(lead.emailDraft?.subject || `Quick question regarding checkout & inventory speed at ${lead.title}`);
    setOutreachBody(lead.emailDraft?.body || '');
    setOutreachWriter(null);
  };

  // Ask the configured model (Groq by default) for the same draft the batch
  // would send. Falls back to the template server-side when it is unavailable.
  const handleDraftWithAi = async () => {
    const lead = outreachModalLead;
    if (!lead?.email) return;

    setIsDrafting(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/outreach', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          mode: 'preview',
          leadId: lead.domain || lead.id,
          email: lead.email,
          businessName: lead.title,
          category: lead.category,
          recipientName: lead.decisionMaker,
          location: lead.location,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not draft the message.');

      setOutreachSubject(data.subject || '');
      setOutreachBody(data.body || data.text || '');
      setOutreachWriter(data.writer || null);

      toast({
        title:
          data.writer === 'template'
            ? 'Template Draft Loaded'
            : data.writer === 'gemini'
              ? 'Drafted with Gemini'
              : 'Drafted with Groq',
        description:
          data.writer === 'template'
            ? 'The AI writer is off or unavailable, so the deterministic template was used.'
            : 'Review and edit it before sending.',
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Draft Failed',
        description: err.message || 'Could not generate a draft.',
      });
    } finally {
      setIsDrafting(false);
    }
  };

  // Send single outreach email
  const handleSendSingleOutreach = async () => {
    if (!outreachModalLead?.email) {
      toast({ variant: 'destructive', title: 'Missing Email', description: 'Lead must have a valid email.' });
      return;
    }

    setIsSendingOutreach(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/outreach', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          mode: 'single',
          leadId: outreachModalLead.domain || outreachModalLead.id,
          email: outreachModalLead.email,
          businessName: outreachModalLead.title,
          category: outreachModalLead.category,
          recipientName: outreachModalLead.decisionMaker,
          location: outreachModalLead.location,
          customSubject: outreachSubject,
          customBody: outreachBody.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to dispatch email');

      toast({
        variant: 'success',
        title: 'Outreach Email Dispatched!',
        description: `Delivered via ${data.transport === 'resend' ? 'Resend' : 'Gmail'} to ${outreachModalLead.email} with open-tracking.${
          data.nextTouchAt
            ? ` Follow-up scheduled for ${new Date(data.nextTouchAt).toLocaleDateString()}.`
            : ''
        }`,
      });

      // Update local status
      setSavedLeads(prev =>
        prev.map(l => (l.id === outreachModalLead.id ? { ...l, status: 'contacted' } : l))
      );

      setOutreachModalLead(null);
      fetchGtmStatus();
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Dispatch Failed',
        description: err.message || 'Error sending outreach email.',
      });
    } finally {
      setIsSendingOutreach(false);
    }
  };

  // Run daily automated batch dispatch
  const handleRunDailyBatch = async () => {
    setIsDispatchingBatch(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/leads/outreach', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          mode: 'daily_batch',
          batchLimit,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Batch dispatch failed');

      if (data.sentCount > 0) {
        toast({
          variant: 'success',
          title: `Daily Batch Complete! (${data.sentCount} Sent)`,
          description: `Sent ${data.sentCount} message(s) via ${data.transport === 'resend' ? 'Resend' : 'Gmail'} (${data.freshSentCount ?? data.sentCount} first touch, ${data.followUpSentCount ?? 0} follow-up).`,
        });
        fetchSavedLeads();
        fetchGtmStatus();
      } else {
        toast({
          title: 'No Pending Leads Ready',
          description: data.message || 'No saved leads with emails are waiting for outreach.',
        });
        fetchGtmStatus();
      }
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Batch Dispatch Failed',
        description: err.message || 'Error running daily dispatch.',
      });
    } finally {
      setIsDispatchingBatch(false);
    }
  };

  // Promote every saved prospect into the dispatch queue in one action
  const handleQueueAllSaved = async () => {
    setIsQueueingSaved(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/gtm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'queue_saved' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not queue saved leads.');

      const skipped: any[] = Array.isArray(data.skipped) ? data.skipped : [];
      const reasons = Array.from(new Set(skipped.map((entry: any) => entry.reason))).join(', ');
      if (Number(data.queued) > 0) {
        toast({
          variant: 'success',
          title: `Queued ${data.queued} lead${Number(data.queued) === 1 ? '' : 's'} for dispatch`,
          description: skipped.length
            ? `${data.scanned} saved scanned · held back: ${reasons}. Run today's batch next.`
            : `${data.scanned} saved scanned · all eligible. Run today's batch next.`,
        });
      } else {
        toast({
          title: 'Nothing queued',
          description: skipped.length
            ? `All ${data.scanned} saved leads were held back: ${reasons}.`
            : 'No saved leads with an email address are waiting.',
        });
        if (skipped.length) console.warn('[gtm] queue_saved skipped', skipped);
      }
      await Promise.all([fetchSavedLeads(), fetchGtmStatus()]);
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Queue Failed', description: err.message });
    } finally {
      setIsQueueingSaved(false);
    }
  };

  const handleSaveGtmRules = async () => {
    setGtmBusy(true);
    try {
      const delaysDays = gtmDraft.delays
        .split(',')
        .map((entry) => Number.parseInt(entry.trim(), 10))
        .filter((entry) => Number.isFinite(entry) && entry > 0)
        .slice(0, 4);

      const token = await idToken();
      const res = await fetch('/api/admin/gtm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          action: 'update_config',
          minFitScore: gtmDraft.minFitScore,
          perPersonaLimit: gtmDraft.perPersonaLimit,
          maxPersonasPerRun: gtmDraft.maxPersonasPerRun,
          sequence: {
            enabled: gtmDraft.sequenceEnabled,
            delaysDays: delaysDays.length ? delaysDays : [3, 7],
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save GTM rules.');
      setGtm((prev: any) => (prev ? { ...prev, config: data.config } : prev));
      toast({ variant: 'success', title: 'GTM Rules Saved', description: 'The server applies them on the next cycle.' });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Save Failed', description: err.message });
    } finally {
      setGtmBusy(false);
    }
  };

  const handleTogglePersona = async (persona: any) => {
    setGtmBusy(true);
    try {
      const token = await idToken();
      const res = await fetch('/api/admin/gtm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          action: 'update_persona',
          personaId: persona.id,
          patch: { enabled: !persona.enabled },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not update persona.');
      setGtm((prev: any) =>
        prev
          ? {
              ...prev,
              personas: (prev.personas || []).map((item: any) =>
                item.id === persona.id ? data.persona : item,
              ),
            }
          : prev,
      );
      toast({
        title: persona.enabled ? 'Persona Paused' : 'Persona Enabled',
        description: `${persona.name} will ${persona.enabled ? 'be skipped' : 'be included'} in the rotation.`,
      });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Update Failed', description: err.message });
    } finally {
      setGtmBusy(false);
    }
  };

  const copyToClipboard = (text: string, id: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast({ title: 'Copied to Clipboard!', description: `${label} ready to paste.` });
    setTimeout(() => setCopiedId(null), 2500);
  };

  const queuedReadyCount = savedLeads.filter(l => l.email && l.status === 'queued').length;
  const savedEligibleCount = savedLeads.filter(l => l.email && l.status === 'saved').length;

  // The server is the source of truth for persona definitions. These presets
  // used to be hardcoded here while the autonomous cycle read Firestore, so an
  // operator editing a persona changed the daily run but not this panel.
  const personaOptions: PersonaPreset[] = Array.isArray(gtm?.personas) && gtm.personas.length
    ? gtm.personas.map((persona: any) => {
        const preset = PERSONA_PRESETS.find((candidate) => candidate.id === persona.id);
        return {
          id: persona.id,
          name: persona.name || preset?.name || persona.id,
          badge: persona.enabled === false ? 'Paused' : preset?.badge || 'Custom ICP',
          description: preset?.description || persona.query,
          category: persona.category || preset?.category || 'General Retail',
          defaultLocation: persona.location || preset?.defaultLocation || 'Nigeria',
          defaultQuery: persona.query || preset?.defaultQuery || '',
          icon: preset?.icon || Target,
        };
      })
    : PERSONA_PRESETS;

  const statusBadgeClass = (status: string) => {
    switch (status) {
      case 'converted':
        return 'bg-emerald-600 text-white';
      case 'demo':
        return 'bg-purple-600 text-white';
      case 'replied':
        return 'bg-indigo-600 text-white';
      case 'contacted':
        return 'bg-blue-600 text-white';
      case 'queued':
        return 'bg-amber-500 text-white';
      case 'lost':
        return 'bg-rose-600 text-white';
      case 'invalid':
        return 'bg-slate-500 text-white';
      default:
        return 'bg-slate-200 text-slate-800';
    }
  };

  const leadLockedForSending = (lead: any) =>
    ['converted', 'lost', 'invalid'].includes(String(lead?.status || ''));

  return (
    <div className="space-y-6">
      {/* Top Banner with Tavily & Prospeo Intelligence Status */}
      <div className="relative overflow-hidden rounded-2xl border-2 border-orange-200/90 dark:border-orange-950/60 bg-gradient-to-br from-white via-orange-50/40 to-amber-50/50 dark:from-slate-950 dark:via-slate-900/80 dark:to-orange-950/20 p-6 sm:p-7 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative z-10">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="h-9 w-9 rounded-xl bg-orange-600 text-white flex items-center justify-center shadow-md">
                <Sparkles className="h-5 w-5" />
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                ZenGTM Client Discovery &amp; Outbound Engine
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                Live &amp; Ready
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              Finds new storefronts across Nigeria with Tavily + Exa, scores how well each one fits Zeneva ICPs using live page evidence, enriches verified WhatsApp &amp; decision-maker emails, and runs multi-touch outbound sequences.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <a
              href="/admin-imamshaffy/seo?tab=zengtm"
              className="inline-flex items-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold bg-gradient-to-r from-orange-600 via-amber-600 to-orange-600 hover:from-orange-700 hover:to-amber-700 text-white shadow-md transition-all border border-orange-500/80"
            >
              <Sparkles className="h-4 w-4" />
              <span>Full ZenGTM Command Deck 🚀</span>
            </a>
            <Badge className="bg-emerald-600 text-white gap-1 py-1 px-2.5 text-xs font-semibold">
              <Globe className="h-3 w-3" /> Tavily AI Live
            </Badge>
            <Badge className="bg-blue-600 text-white gap-1 py-1 px-2.5 text-xs font-semibold">
              <Droplets className="h-3 w-3" /> Prospeo Waterfall
            </Badge>
          </div>
        </div>
      </div>

      {/* Modern Segmented Navigation Bar */}
      <Tabs value={activeSubTab} onValueChange={(v: any) => setActiveSubTab(v)} className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <TabsList className="bg-transparent p-0 h-auto gap-1">
            <TabsTrigger
              value="discover"
              className="px-4 py-2 rounded-xl text-xs font-bold gap-2 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-800 data-[state=active]:text-slate-900 dark:data-[state=active]:text-white data-[state=active]:shadow-sm"
            >
              <Search className="h-4 w-4 text-orange-600" />
              <span>Discover Prospects</span>
            </TabsTrigger>
            <TabsTrigger
              value="saved"
              className="px-4 py-2 rounded-xl text-xs font-bold gap-2 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-800 data-[state=active]:text-slate-900 dark:data-[state=active]:text-white data-[state=active]:shadow-sm"
            >
              <BookmarkCheck className="h-4 w-4 text-emerald-600" />
              <span>Saved Leads CRM ({savedLeads.length})</span>
            </TabsTrigger>
          </TabsList>

          {activeSubTab === 'saved' && (
            <div className="flex items-center gap-2 pr-1">
              <Button
                variant="outline"
                size="sm"
                onClick={fetchSavedLeads}
                disabled={loadingSaved}
                className="gap-1.5 text-xs font-bold h-8"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingSaved ? 'animate-spin' : ''}`} /> Refresh CRM
              </Button>
            </div>
          )}
        </div>

        {/* TAB 1: DISCOVER LEADS */}
        <TabsContent value="discover" className="space-y-6 mt-0">
          {/* Persona Presets Grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                1. Select Merchant Target Profile
              </h3>
              <span className="text-[11px] text-orange-700 font-medium">Modeled after real high-GMV stores</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
              {personaOptions.map((preset) => {
                const isSelected = selectedPersona.id === preset.id;
                const Icon = preset.icon;

                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPersona(preset)}
                    className={`text-left p-3.5 rounded-xl border transition-all duration-200 relative group flex flex-col justify-between ${
                      isSelected
                        ? 'border-orange-500 bg-orange-50/70 shadow-sm ring-1 ring-orange-500/20'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <div
                          className={`h-7 w-7 rounded-lg flex items-center justify-center ${
                            isSelected ? 'bg-orange-600 text-white' : 'bg-slate-100 text-slate-600 group-hover:bg-slate-200'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <span className="text-[10px] font-bold text-orange-800 bg-orange-100/80 px-2 py-0.5 rounded-full">
                          {preset.badge}
                        </span>
                      </div>
                      <div>
                        <div className="font-bold text-xs text-slate-900 leading-tight">{preset.name}</div>
                        <p className="text-[11px] text-slate-500 line-clamp-2 mt-1">{preset.description}</p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Search Query & Engine Configuration */}
          <Card className="border-slate-200 shadow-sm bg-white">
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Search className="h-4 w-4 text-orange-600" />
                    2. Query & Engine Configuration
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Configure search provider, geo-location, and automated email waterfall enrichment.
                  </CardDescription>
                </div>

                {/* Engine Selector Segmented Control */}
                <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setSearchProvider('hybrid')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
                      searchProvider === 'hybrid'
                        ? 'bg-white text-orange-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    ⚡ Hybrid Engine
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchProvider('tavily')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
                      searchProvider === 'tavily'
                        ? 'bg-white text-emerald-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🌐 Tavily Search
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchProvider('exa')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
                      searchProvider === 'exa'
                        ? 'bg-white text-blue-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🧠 Exa Neural
                  </button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSearch} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">Semantic Search Prompt</label>
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="e.g. wholesale electronics and phone accessories showroom with contact in Lagos"
                    className="text-xs h-10 font-medium"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-semibold text-slate-700">Target Category</label>
                    <Input
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      placeholder="e.g. Electrical & Electronics"
                      className="text-xs h-9"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">Location / Region</label>
                    <Input
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="e.g. Lagos, Nigeria"
                      className="text-xs h-9"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">Max Results</label>
                    <select
                      value={numResults}
                      onChange={(e) => setNumResults(Number(e.target.value))}
                      className="w-full h-9 rounded-md border border-input bg-slate-50/50 px-2 py-1 text-xs font-medium focus:bg-white"
                    >
                      <option value={5}>5 Leads</option>
                      <option value={10}>10 Leads</option>
                      <option value={15}>15 Leads</option>
                      <option value={20}>20 Leads</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pt-2 border-t">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={autoWaterfall}
                      onChange={(e) => setAutoWaterfall(e.target.checked)}
                      className="rounded border-slate-300 text-orange-600 focus:ring-orange-500 h-4 w-4"
                    />
                    <span>Auto-run Prospeo Waterfall Email Enrichment on top leads</span>
                  </label>

                  <Button
                    type="submit"
                    disabled={loading || !searchQuery.trim()}
                    className="bg-orange-600 hover:bg-orange-700 text-white gap-2 text-xs h-9 w-full sm:w-auto"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Scanning Web & Registries...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        Run GTM Discovery ({searchProvider})
                      </>
                    )}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Results Deck */}
          {loading && (
            <div className="py-16 text-center space-y-3">
              <Loader2 className="h-9 w-9 animate-spin text-orange-600 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-800">Searching web & registries via {searchProvider}...</p>
                <p className="text-xs text-slate-500">
                  Parsing storefronts, extracting phone numbers, and discovering verified decision maker emails...
                </p>
              </div>
            </div>
          )}

          {!loading && leads.length > 0 && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-900">
                    Discovered Store Leads ({leads.length})
                  </h3>
                  <Badge variant="outline" className="border-orange-200 text-orange-700 bg-orange-50">
                    {category} · {location}
                  </Badge>
                  {searchProviderLabel && (
                    <Badge variant="outline" className="text-[10px] border-slate-200 text-slate-600">
                      {searchProviderLabel}
                    </Badge>
                  )}
                  {searchCached && (
                    <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]">
                      Cached · 24h
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {engineHealth.map(engine => (
                    <Badge
                      key={engine.id}
                      title={engine.error || ''}
                      className={`text-[10px] ${
                        engine.ok
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-rose-50 text-rose-800 border-rose-200'
                      }`}
                    >
                      {engine.id}: {engine.ok ? `${engine.count} · ${engine.ms}ms` : 'failed'}
                    </Badge>
                  ))}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleSearch(undefined, true)}
                    disabled={loading}
                    className="h-7 text-[11px] gap-1"
                  >
                    <RefreshCw className="h-3 w-3" /> Fresh search
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4">
                {leads.map((lead) => {
                  const isSaved =
                    savedIds.has(String(lead.id || '').toLowerCase()) ||
                    savedIds.has(String(lead.domain || '').toLowerCase()) ||
                    (!!lead.crmStatus && lead.crmStatus !== 'discovered');
                  const isPlaybookOpen = expandedPlaybookId === lead.id;
                  const isEnriching = enrichingId === lead.id;

                  return (
                    <Card
                      key={lead.id}
                      className="border-slate-200 hover:border-orange-200 transition-all duration-200 bg-white shadow-sm"
                    >
                      <CardContent className="p-5 space-y-4">
                        {/* Header: Title, URL, Actions */}
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-base font-bold text-slate-900">{lead.title}</h4>
                              <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100 border-none text-[10px]">
                                {lead.domain}
                              </Badge>
                              {lead.phone && (
                                <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] gap-1">
                                  <Phone className="h-3 w-3" /> Phone Detected
                                </Badge>
                              )}
                              {lead.email ? (
                                <Badge className="bg-blue-50 text-blue-700 border-blue-200 text-[10px] gap-1">
                                  <ShieldCheck className="h-3 w-3" /> {lead.emailStatus || 'Email Found'}
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-amber-700 border-amber-300 bg-amber-50 text-[10px] gap-1">
                                  Email Missing
                                </Badge>
                              )}
                              {typeof lead.score === 'number' && (
                                <Badge
                                  variant="outline"
                                  title="Contact-completeness score, not a fit prediction"
                                  className="text-[10px] border-slate-300 text-slate-700 bg-white"
                                >
                                  Score {lead.score}
                                </Badge>
                              )}
                              {typeof lead.fitScore === 'number' && (
                                <Badge
                                  title={
                                    Array.isArray(lead.fitReasons) && lead.fitReasons.length
                                      ? lead.fitReasons.join(' · ')
                                      : 'Account fit based on the source page'
                                  }
                                  className={`text-[10px] ${
                                    lead.fitBand === 'A'
                                      ? 'bg-emerald-600 text-white'
                                      : lead.fitBand === 'B'
                                        ? 'bg-blue-600 text-white'
                                        : lead.fitBand === 'C'
                                          ? 'bg-amber-500 text-white'
                                          : 'bg-slate-500 text-white'
                                  }`}
                                >
                                  Fit {lead.fitScore} · {lead.fitBand || '?'}
                                </Badge>
                              )}
                              {lead.crmStatus && lead.crmStatus !== 'discovered' && (
                                <Badge className={`text-[10px] ${statusBadgeClass(lead.crmStatus)}`}>
                                  IN CRM · {String(lead.crmStatus).toUpperCase()}
                                </Badge>
                              )}
                            </div>
                            <div className="flex items-center gap-3 text-xs text-slate-500">
                              <span className="flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5 text-slate-400" /> {lead.location}
                              </span>
                              <span>·</span>
                              <span className="font-medium text-slate-700">{lead.category}</span>
                              {lead.decisionMaker && (
                                <>
                                  <span>·</span>
                                  <span className="font-semibold text-blue-800">
                                    Contact: {lead.decisionMaker} {lead.jobTitle ? `(${lead.jobTitle})` : ''}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            {httpUrl(lead.url) && (
                              <Button
                                variant="outline"
                                size="sm"
                                asChild
                                className="h-8 text-xs gap-1 text-slate-600 hover:text-slate-900"
                              >
                                <a href={httpUrl(lead.url)} target="_blank" rel="noopener noreferrer">
                                  Visit Store <ExternalLink className="h-3 w-3" />
                                </a>
                              </Button>
                            )}

                            {/* Prospeo Waterfall Email Finder */}
                            {!lead.email && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleEnrichLead(lead)}
                                disabled={isEnriching}
                                className="h-8 text-xs gap-1.5 border-blue-300 text-blue-700 bg-blue-50 hover:bg-blue-100"
                                title="Run Prospeo Waterfall to uncover corporate decision maker work email"
                              >
                                {isEnriching ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waterfalling...
                                  </>
                                ) : (
                                  <>
                                    <Droplets className="h-3.5 w-3.5 text-blue-600" /> Enrich Email (Prospeo)
                                  </>
                                )}
                              </Button>
                            )}

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleSaveLead(lead)}
                              disabled={isSaved}
                              className={`h-8 text-xs gap-1.5 ${
                                isSaved
                                  ? 'text-emerald-700 border-emerald-300 bg-emerald-50'
                                  : 'text-orange-700 border-orange-300 hover:bg-orange-50'
                              }`}
                            >
                              {isSaved ? (
                                <>
                                  <BookmarkCheck className="h-3.5 w-3.5" /> Saved
                                </>
                              ) : (
                                <>
                                  <BookmarkPlus className="h-3.5 w-3.5" /> Save Lead
                                </>
                              )}
                            </Button>
                          </div>
                        </div>

                        {/* Summary */}
                        <div className="p-3 rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-700 leading-relaxed space-y-2">
                          <p className="font-semibold text-slate-900">Store Intelligence & Products:</p>
                          <p>{lead.summary}</p>
                          {(lead.sourceUrl || lead.evidence) && (
                            <div className="pt-2 border-t border-slate-200/70 space-y-1">
                              {httpUrl(lead.sourceUrl) && (
                                <a
                                  href={httpUrl(lead.sourceUrl)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-orange-700 hover:underline"
                                >
                                  <Globe className="h-3 w-3" /> Exact source: {lead.domain || lead.sourceUrl}
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              )}
                              {lead.evidence && (
                                <p className="text-[11px] italic text-slate-600">
                                  &ldquo;{lead.evidence}&rdquo;
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Direct Contact & Outreach Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            {lead.phone ? (
                              <div className="flex items-center gap-1.5 font-mono text-emerald-800 bg-emerald-50 px-2 py-1 rounded-md border border-emerald-100">
                                <Phone className="h-3.5 w-3.5 text-emerald-600" />
                                <span>+{lead.phone}</span>
                              </div>
                            ) : null}

                            {lead.email ? (
                              <div className="flex items-center gap-1.5 font-mono text-blue-800 bg-blue-50 px-2 py-1 rounded-md border border-blue-100">
                                <Mail className="h-3.5 w-3.5 text-blue-600" />
                                <span>{lead.email}</span>
                              </div>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {lead.phone && (
                              <Button
                                size="sm"
                                asChild
                                className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shadow-sm"
                              >
                                <a
                                  href={`https://wa.me/${lead.phone}?text=${encodeURIComponent(lead.whatsappMessage)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <MessageSquare className="h-3.5 w-3.5" /> WhatsApp Pitch
                                </a>
                              </Button>
                            )}

                            {lead.email && (
                              <Button
                                size="sm"
                                onClick={() => openOutreachModal(lead)}
                                className="h-8 text-xs bg-orange-600 hover:bg-orange-700 text-white gap-1.5 shadow-sm"
                              >
                                <Send className="h-3.5 w-3.5" /> Send Email
                              </Button>
                            )}

                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setExpandedPlaybookId(isPlaybookOpen ? null : lead.id)}
                              className="h-8 text-xs text-orange-700 hover:bg-orange-50 gap-1"
                            >
                              {isPlaybookOpen ? 'Hide Pitch' : 'View Pitch'}
                            </Button>
                          </div>
                        </div>

                        {/* Expandable Outreach Playbook */}
                        {isPlaybookOpen && (
                          <div className="p-4 rounded-xl border border-orange-200 bg-orange-50/30 space-y-3 text-xs animate-in fade-in duration-200">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-1.5 font-bold text-orange-950">
                                <Sparkles className="h-4 w-4 text-orange-600" />
                                <span>Personalized Zeneva Pitch Angle</span>
                              </div>
                              <Badge variant="outline" className="text-[10px] bg-white border-orange-200">
                                {lead.pitchAngle}
                              </Badge>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                              {/* WhatsApp Copy Box */}
                              <div className="space-y-1.5 bg-white p-3 rounded-lg border border-slate-200">
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-emerald-800 flex items-center gap-1">
                                    <MessageSquare className="h-3.5 w-3.5 text-emerald-600" /> WhatsApp Message
                                  </span>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => copyToClipboard(lead.whatsappMessage, `${lead.id}-wa`, 'WhatsApp message')}
                                    className="h-7 text-[11px] gap-1 px-2"
                                  >
                                    {copiedId === `${lead.id}-wa` ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-600" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" /> Copy
                                      </>
                                    )}
                                  </Button>
                                </div>
                                <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-700 bg-slate-50 p-2.5 rounded border border-slate-100 max-h-48 overflow-y-auto">
                                  {lead.whatsappMessage}
                                </pre>
                              </div>

                              {/* Cold Email Copy Box */}
                              <div className="space-y-1.5 bg-white p-3 rounded-lg border border-slate-200">
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-blue-800 flex items-center gap-1">
                                    <Mail className="h-3.5 w-3.5 text-blue-600" /> Cold Email Proposal
                                  </span>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      copyToClipboard(
                                        `Subject: ${lead.emailDraft?.subject}\n\n${lead.emailDraft?.body}`,
                                        `${lead.id}-email`,
                                        'Email proposal'
                                      )
                                    }
                                    className="h-7 text-[11px] gap-1 px-2"
                                  >
                                    {copiedId === `${lead.id}-email` ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-600" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" /> Copy
                                      </>
                                    )}
                                  </Button>
                                </div>
                                <div className="space-y-1">
                                  <p className="text-[10px] font-semibold text-slate-500">
                                    Subject: <span className="text-slate-800">{lead.emailDraft?.subject}</span>
                                  </p>
                                  <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-700 bg-slate-50 p-2.5 rounded border border-slate-100 max-h-44 overflow-y-auto">
                                    {lead.emailDraft?.body}
                                  </pre>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {!loading && leads.length === 0 && (
            <div className="py-12 border-2 border-dashed border-slate-200 rounded-xl text-center space-y-2 bg-slate-50/50">
              <Store className="h-10 w-10 text-slate-400 mx-auto" />
              <h4 className="text-sm font-bold text-slate-700">No leads retrieved yet</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Select one of the merchant personas above or write a custom semantic search prompt, then click &quot;Run GTM Discovery&quot;.
              </p>
            </div>
          )}
        </TabsContent>

        {/* TAB 2: SAVED LEADS CRM & DAILY DISPATCH QUEUE */}
        <TabsContent value="saved" className="space-y-4 mt-0">
          {/* GTM Autopilot Control Card */}
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Activity className="h-4 w-4 text-orange-600" />
                    <h4 className="text-sm font-bold text-slate-900">GTM Autopilot</h4>
                    <Badge
                      className={
                        gtm?.config?.autopilot
                          ? 'bg-emerald-600 text-white text-[10px]'
                          : 'bg-slate-200 text-slate-700 text-[10px]'
                      }
                    >
                      {gtm?.config?.autopilot ? 'AUTOPILOT ON' : 'PAUSED'}
                    </Badge>
                    {gtm?.transport && (
                      <Badge variant="outline" className="text-[10px] border-slate-200 text-slate-600">
                        Sending via {gtm.transport === 'gmail' ? 'Gmail' : 'Resend'}
                      </Badge>
                    )}
                    {gtm?.replySyncEnabled && (
                      <Badge variant="outline" className="text-[10px] border-emerald-200 text-emerald-700 bg-emerald-50">
                        Reply sync on
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 max-w-2xl">
                    Runs daily on the server, independent of this page. It discovers the next ICP in rotation, gates
                    every lead on fit score, queues the ones with a reachable address, and stops a sequence the moment
                    a reply arrives.
                    {gtm?.config && (
                      <>
                        {' '}Fit floor <strong className="text-slate-900">{gtm.config.minFitScore}</strong> ·
                        {' '}sequence {gtm.config.sequence?.enabled ? 'on' : 'off'}
                        {Array.isArray(gtm.config.sequence?.delaysDays) && gtm.config.sequence.delaysDays.length
                          ? ` (${gtm.config.sequence.delaysDays.join('d, ')}d)`
                          : ''}
                        {' '}· {gtm.config.maxPersonasPerRun} persona(s) per run.
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleToggleAutopilot}
                    disabled={gtmBusy || !gtm}
                    className={`h-8 text-xs gap-1.5 ${
                      gtm?.config?.autopilot
                        ? 'border-rose-300 text-rose-700 hover:bg-rose-50'
                        : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                    {gtm?.config?.autopilot ? 'Pause Autopilot' : 'Enable Autopilot'}
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleRunGtmCycle}
                    disabled={gtmBusy}
                    className="h-8 text-xs gap-1.5 bg-slate-900 hover:bg-slate-800 text-white"
                  >
                    {gtmBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Running...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-3.5 w-3.5" /> Run Cycle Now
                      </>
                    )}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                {[
                  { label: 'Queued', value: gtm?.stats?.queueSize ?? queuedReadyCount },
                  { label: 'Follow-ups due', value: gtm?.stats?.dueFollowUps ?? 0 },
                  { label: 'Reply rate', value: `${gtm?.stats?.replyRate ?? 0}%` },
                  { label: 'Touched', value: gtm?.stats?.touched ?? 0 },
                ].map((stat) => (
                  <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      {stat.label}
                    </div>
                    <div className="text-sm font-bold text-slate-900">{stat.value}</div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-end gap-2 pt-3 border-t border-slate-100">
                <label className="text-[10px] font-semibold text-slate-600 space-y-1">
                  <span className="block uppercase tracking-wide">Fit floor</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={gtmDraft.minFitScore}
                    onChange={(e) => setGtmDraft((prev) => ({ ...prev, minFitScore: Number(e.target.value) }))}
                    className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 text-xs"
                  />
                </label>
                <label className="text-[10px] font-semibold text-slate-600 space-y-1">
                  <span className="block uppercase tracking-wide">Per persona</span>
                  <input
                    type="number"
                    min={3}
                    max={25}
                    value={gtmDraft.perPersonaLimit}
                    onChange={(e) =>
                      setGtmDraft((prev) => ({ ...prev, perPersonaLimit: Number(e.target.value) }))
                    }
                    className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 text-xs"
                  />
                </label>
                <label className="text-[10px] font-semibold text-slate-600 space-y-1">
                  <span className="block uppercase tracking-wide">Personas / run</span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={gtmDraft.maxPersonasPerRun}
                    onChange={(e) =>
                      setGtmDraft((prev) => ({ ...prev, maxPersonasPerRun: Number(e.target.value) }))
                    }
                    className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 text-xs"
                  />
                </label>
                <label className="text-[10px] font-semibold text-slate-600 space-y-1">
                  <span className="block uppercase tracking-wide">Delays (days)</span>
                  <input
                    value={gtmDraft.delays}
                    onChange={(e) => setGtmDraft((prev) => ({ ...prev, delays: e.target.value }))}
                    placeholder="3,7"
                    className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 text-xs"
                  />
                </label>
                <label className="flex items-center gap-1.5 h-8 text-[11px] font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={gtmDraft.sequenceEnabled}
                    onChange={(e) =>
                      setGtmDraft((prev) => ({ ...prev, sequenceEnabled: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-orange-600"
                  />
                  Follow-up sequence
                </label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSaveGtmRules}
                  disabled={gtmBusy}
                  className="h-8 text-xs gap-1.5 border-slate-300"
                >
                  <Check className="h-3.5 w-3.5" /> Save rules
                </Button>
              </div>

              {Array.isArray(gtm?.personas) && gtm.personas.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    ICP rotation
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {gtm.personas.map((persona: any) => (
                      <button
                        key={persona.id}
                        type="button"
                        onClick={() => handleTogglePersona(persona)}
                        disabled={gtmBusy}
                        title={persona.query}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors ${
                          persona.enabled
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        {persona.enabled ? <Check className="h-3 w-3" /> : null}
                        {persona.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(gtm?.runs) && gtm.runs.length > 0 && (
                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <Clock className="h-3 w-3" />
                  Last run: {gtm.runs[0].status}
                  {typeof gtm.runs[0].discovered === 'number' ? ` · ${gtm.runs[0].discovered} discovered` : ''}
                  {typeof gtm.runs[0].queued === 'number' ? ` · ${gtm.runs[0].queued} queued` : ''}
                  {gtm.runs[0].reason ? ` · ${gtm.runs[0].reason}` : ''}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Daily Automated Dispatch Control Card */}
          <Card className="border-orange-200 bg-gradient-to-r from-orange-50/60 to-amber-50/40">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Flame className="h-4 w-4 text-orange-600" />
                  <h4 className="text-sm font-bold text-slate-900">
                    Daily Automated Outreach Dispatch
                  </h4>
                </div>
                <p className="text-xs text-slate-600">
                  Sends the first touch to queued prospects and the next scheduled touch to contacted ones, with 1x1
                  open-tracking. Currently
                  <strong className="text-orange-950 font-bold mx-1">{queuedReadyCount} leads</strong> queued
                  {savedEligibleCount > 0 && (
                    <>
                      , and <strong className="text-amber-900 font-bold">{savedEligibleCount} saved</strong> lead
                      {savedEligibleCount === 1 ? '' : 's'} still waiting to be queued
                    </>
                  )}
                  . Daily cap, ZeroBounce verification, and suppression are enforced server-side; a reply cancels the
                  remaining touches, and the server runs this on its daily schedule whether or not this tab is open.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {savedEligibleCount > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleQueueAllSaved}
                    disabled={isQueueingSaved || isDispatchingBatch}
                    title="Applies the fit floor and suppression checks, then moves every saved lead with an email into the queue"
                    className="h-8 text-xs gap-1.5 border-amber-300 text-amber-900 bg-amber-50 hover:bg-amber-100"
                  >
                    {isQueueingSaved ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <BookmarkCheck className="h-3.5 w-3.5" />
                    )}
                    Queue all saved ({savedEligibleCount})
                  </Button>
                )}
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <span>Batch:</span>
                  <select
                    value={batchLimit}
                    onChange={(e) => setBatchLimit(Number(e.target.value))}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value={3}>3 leads / day</option>
                    <option value={5}>5 leads / day</option>
                    <option value={10}>10 leads / day</option>
                    <option value={15}>15 leads / day</option>
                  </select>
                </div>

                <Button
                  onClick={handleRunDailyBatch}
                  disabled={
                    isDispatchingBatch ||
                    (queuedReadyCount === 0 && !(Number(gtm?.stats?.dueFollowUps || 0) > 0))
                  }
                  className="bg-orange-600 hover:bg-orange-700 text-white gap-2 text-xs h-8 shadow-sm"
                >
                  {isDispatchingBatch ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Dispatching...
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" /> Run Today&apos;s Dispatch Batch
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="flex items-center justify-between pt-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Saved Prospects Pipeline</h3>
              <p className="text-xs text-slate-500">
                Manage communications, track outreach states, and run waterfall enrichment.
              </p>
            </div>
          </div>

          {loadingSaved ? (
            <div className="py-12 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-orange-600 mx-auto" />
              <p className="text-xs text-slate-500 mt-2">Loading saved leads...</p>
            </div>
          ) : savedLeads.length === 0 ? (
            <div className="py-12 border-2 border-dashed border-slate-200 rounded-xl text-center space-y-2 bg-slate-50/50">
              <BookmarkPlus className="h-10 w-10 text-slate-400 mx-auto" />
              <h4 className="text-sm font-bold text-slate-700">No saved leads yet</h4>
              <p className="text-xs text-slate-500">
                Switch to the &quot;Discover Leads&quot; tab, run a search, and click &quot;Save Lead&quot; on any prospect to track them here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {savedLeads.map((item) => {
                const isEnriching = enrichingId === item.id;

                return (
                  <Card key={item.id} className="border-slate-200 bg-white shadow-sm hover:border-slate-300 transition-colors">
                    <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-slate-900 truncate">{item.title}</h4>
                          <Badge variant="outline" className="text-[10px]">
                            {item.category}
                          </Badge>
                          <Badge className={`text-[10px] ${statusBadgeClass(item.status)}`}>
                            {String(item.status || 'saved').toUpperCase()}
                          </Badge>
                          {typeof item.score === 'number' && (
                            <Badge
                              variant="outline"
                              title="Contact-completeness score, not a fit prediction"
                              className="text-[10px] border-slate-300 text-slate-700"
                            >
                              Score {item.score}
                            </Badge>
                          )}
                          {typeof item.fitScore === 'number' && (
                            <Badge
                              title={
                                Array.isArray(item.fitReasons) && item.fitReasons.length
                                  ? item.fitReasons.join(' · ')
                                  : 'Account fit based on the source page'
                              }
                              className={`text-[10px] ${
                                item.fitBand === 'A'
                                  ? 'bg-emerald-600 text-white'
                                  : item.fitBand === 'B'
                                    ? 'bg-blue-600 text-white'
                                    : item.fitBand === 'C'
                                      ? 'bg-amber-500 text-white'
                                      : 'bg-slate-500 text-white'
                              }`}
                            >
                              Fit {item.fitScore} · {item.fitBand || '?'}
                            </Badge>
                          )}
                          {item.nextTouchAt && item.status === 'contacted' && (
                            <span className="text-[10px] text-slate-500 flex items-center gap-1">
                              <Clock className="h-3 w-3" /> Next touch{' '}
                              {new Date(item.nextTouchAt).toLocaleDateString()}
                            </span>
                          )}
                          {item.sequenceStoppedReason === 'reply' && (
                            <Badge className="bg-indigo-600 text-white text-[10px]">Replied · sequence stopped</Badge>
                          )}
                          {item.outreachCount > 0 && (
                            <span className="text-[10px] text-slate-500">{item.outreachCount}× emailed</span>
                          )}
                          {item.decisionMaker && (
                            <Badge className="bg-blue-50 text-blue-800 border-blue-200 text-[10px]">
                              {item.decisionMaker}
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                          {item.phone && (
                            <span className="flex items-center gap-1 font-mono text-emerald-700">
                              <Phone className="h-3 w-3" /> +{item.phone}
                            </span>
                          )}
                          {item.email ? (
                            <span className="flex items-center gap-1 font-mono text-blue-700">
                              <Mail className="h-3 w-3" /> {item.email}
                            </span>
                          ) : (
                            <span className="text-amber-700 italic text-[11px]">No email</span>
                          )}
                          <span>· {item.location}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {/* Waterfall button if email missing */}
                        {!item.email && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleEnrichLead(item)}
                            disabled={isEnriching}
                            className="h-8 text-xs gap-1 border-blue-300 text-blue-700 bg-blue-50 hover:bg-blue-100"
                          >
                            {isEnriching ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Droplets className="h-3 w-3 text-blue-600" />
                            )}
                            Enrich (Prospeo)
                          </Button>
                        )}

                        {item.phone && (
                          <Button
                            size="sm"
                            asChild
                            className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                          >
                            <a
                              href={`https://wa.me/${item.phone}?text=${encodeURIComponent(item.whatsappMessage || '')}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <MessageSquare className="h-3.5 w-3.5" /> WhatsApp
                            </a>
                          </Button>
                        )}

                        {item.email && (
                          <Button
                            size="sm"
                            onClick={() => openOutreachModal(item)}
                            disabled={leadLockedForSending(item)}
                            title={
                              leadLockedForSending(item)
                                ? `Reopen this ${item.status} lead before emailing`
                                : 'Send an outreach email'
                            }
                            className="h-8 text-xs bg-orange-600 hover:bg-orange-700 text-white gap-1 shadow-sm"
                          >
                            <Send className="h-3.5 w-3.5" /> Send Email
                          </Button>
                        )}

                        <select
                          value={item.status || 'saved'}
                          onChange={(e) => handleUpdateLeadStatus(item.id, e.target.value)}
                          className="h-8 rounded-md border border-input bg-white px-2 py-1 text-xs font-medium"
                        >
                          <option value="saved">Saved</option>
                          <option value="queued">Queued for Daily Dispatch</option>
                          <option value="contacted">Contacted</option>
                          <option value="replied">Replied</option>
                          <option value="demo">Demo Scheduled</option>
                          <option value="converted">Converted (Signed Up)</option>
                          <option value="lost">Lost / Not Interested</option>
                          <option value="invalid">Invalid</option>
                        </select>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Outreach Email Dispatch Modal */}
      <Dialog open={!!outreachModalLead} onOpenChange={(open) => !open && setOutreachModalLead(null)}>
        <DialogContent className="max-w-xl w-[95vw] rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Send className="h-4 w-4 text-orange-600" />
              Dispatch Cold Outreach Email
            </DialogTitle>
            <DialogDescription className="text-xs">
              Sending to <strong className="text-slate-800">{outreachModalLead?.email}</strong> ({outreachModalLead?.title})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Subject Line</label>
              <Input
                value={outreachSubject}
                onChange={(e) => setOutreachSubject(e.target.value)}
                className="text-xs h-9 font-medium"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700">Outreach Message Body</label>
                <div className="flex items-center gap-2">
                  {outreachWriter && (
                    <Badge variant="outline" className="text-[10px] border-slate-300 text-slate-700">
                      {outreachWriter === 'template'
                        ? 'Template'
                        : outreachWriter === 'gemini'
                          ? 'Gemini draft'
                          : outreachWriter === 'groq'
                            ? 'Groq draft'
                            : 'Edited'}
                    </Badge>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDraftWithAi}
                    disabled={isDrafting}
                    className="h-7 text-[11px] gap-1 border-orange-300 text-orange-700 bg-orange-50 hover:bg-orange-100"
                  >
                    {isDrafting ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {isDrafting ? 'Drafting...' : 'Draft with AI'}
                  </Button>
                </div>
              </div>
              <Textarea
                rows={10}
                value={outreachBody}
                onChange={(e) => {
                  setOutreachBody(e.target.value);
                  if (outreachWriter) setOutreachWriter('custom');
                }}
                className="text-xs font-mono leading-relaxed"
              />
              <p className="text-[10px] text-slate-500">
                Includes the live demo link, exact source citation, and 1x1 open pixel.
              </p>
            </div>

            <div className="p-3 bg-orange-50/70 rounded-lg border border-orange-200/60 text-xs text-orange-950 space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <ShieldCheck className="h-4 w-4 text-orange-600" />
                <span>Deliverability Protection Enabled</span>
              </div>
              <p className="text-[11px] text-orange-900/80">
                Sent through the configured outreach mailbox
                {gtm?.transport ? ` (${gtm.transport === 'gmail' ? 'Gmail' : 'Resend'})` : ''}, with the suppression
                list, RFC 8058 one-click unsubscribe, open tracking, and a scheduled follow-up that stops as soon as a
                reply is detected.
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOutreachModalLead(null)}
              disabled={isSendingOutreach}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleSendSingleOutreach}
              disabled={isSendingOutreach}
              className="bg-orange-600 hover:bg-orange-700 text-white text-xs gap-1.5"
            >
              {isSendingOutreach ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Dispatching...
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" /> Send Outreach Email
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
