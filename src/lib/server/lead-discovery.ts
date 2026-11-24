import { searchLeadsWithExa, type DiscoveredLead } from './exa-client';
import { searchLeadsWithTavily } from './tavily-client';
import { enrichLeadWithProspeo } from './prospeo-client';
import { isDirectoryDomain } from './lead-discovery-config';
import { fetchWebsiteContact, mapWithConcurrency } from './contact-enrichment';
import { readSearchCache, searchCacheKey, writeSearchCache } from './lead-search-cache';
import { upsertDiscoveredLead } from './leads-store';
import { computeLeadScore } from './lead-score';
import { computeFitScore, type FitPersonaLike } from './gtm-score';

/**
 * The single discovery pipeline.
 *
 * The manual studio and the autonomous GTM cycle both come through here. They
 * used to have separate copies of merge, enrichment and persistence, which is
 * how one path can gain a filter the other never sees.
 */

export type SearchProvider = 'hybrid' | 'tavily' | 'exa';

export interface EngineHealth {
  id: 'tavily' | 'exa';
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
}

export interface DiscoveryOptions {
  query: string;
  category?: string;
  location?: string;
  numResults?: number;
  /** Persona id, persisted on the lead for attribution. */
  persona?: string;
  /** Fit rules used to score each lead. Omit for completeness-only ranking. */
  personaProfile?: FitPersonaLike;
  provider?: SearchProvider;
  autoWaterfall?: boolean;
  refresh?: boolean;
  /** Defaults to true. The engine uses true so queued rows exist immediately. */
  persist?: boolean;
  /** How many contact pages to fetch in the second pass. Defaults to 10. */
  maxContactLookups?: number;
  /** Per-page timeout. The autonomous cycle uses a shorter one to fit the cron budget. */
  contactTimeoutMs?: number;
}

export interface DiscoveryResult {
  ok: boolean;
  leads: DiscoveredLead[];
  count: number;
  provider: string;
  engines: EngineHealth[];
  cached: boolean;
  status?: number;
  error?: string;
}

async function runEngine(
  id: 'tavily' | 'exa',
  task: () => Promise<DiscoveredLead[]>,
): Promise<{ health: EngineHealth; leads: DiscoveredLead[] }> {
  const started = Date.now();
  try {
    const leads = await task();
    return {
      health: { id, ok: true, count: leads.length, ms: Date.now() - started },
      leads,
    };
  } catch (error: any) {
    return {
      health: {
        id,
        ok: false,
        count: 0,
        ms: Date.now() - started,
        error: error?.message || 'Search engine failed.',
      },
      leads: [],
    };
  }
}

export function mergeLeads(groups: DiscoveredLead[][]): DiscoveredLead[] {
  const merged = new Map<string, DiscoveredLead>();

  for (const group of groups) {
    for (const lead of group) {
      const domain = (lead.domain || '').toLowerCase().trim();
      if (!domain || isDirectoryDomain(domain)) continue;

      const existing = merged.get(domain);
      if (!existing) {
        merged.set(domain, { ...lead, domain });
        continue;
      }
      if (!existing.phone && lead.phone) existing.phone = lead.phone;
      if (!existing.email && lead.email) existing.email = lead.email;
      if (!existing.summary && lead.summary) existing.summary = lead.summary;
      if (!existing.sourceUrl && lead.sourceUrl) existing.sourceUrl = lead.sourceUrl;
      if (lead.highlights?.length) {
        existing.highlights = Array.from(
          new Set([...(existing.highlights || []), ...lead.highlights]),
        ).slice(0, 10);
      }
      if (typeof lead.relevance === 'number') {
        existing.relevance = Math.max(existing.relevance || 0, lead.relevance);
      }
    }
  }

  return Array.from(merged.values());
}

function rescore(leads: DiscoveredLead[], personaProfile?: FitPersonaLike): DiscoveredLead[] {
  for (const lead of leads) {
    lead.score = computeLeadScore(lead);
    if (personaProfile) {
      const fit = computeFitScore(lead, personaProfile);
      lead.fitScore = fit.score;
      lead.fitBand = fit.band;
      lead.fitReasons = fit.reasons;
    }
  }

  return leads.sort((a, b) => {
    if (typeof a.fitScore === 'number' || typeof b.fitScore === 'number') {
      return (b.fitScore || 0) - (a.fitScore || 0);
    }
    return b.score - a.score;
  });
}

function evidenceFor(lead: DiscoveredLead): string | undefined {
  const snippet = lead.highlights?.find((line) => line.trim().length > 20) || lead.summary;
  return snippet ? String(snippet).replace(/\s+/g, ' ').trim().slice(0, 300) : undefined;
}

async function buildPayload(
  leads: DiscoveredLead[],
  options: {
    numResults: number;
    autoWaterfall: boolean;
    category: string;
    persona?: string;
    personaProfile?: FitPersonaLike;
    persist: boolean;
    maxContactLookups: number;
    contactTimeoutMs: number;
  },
): Promise<DiscoveredLead[]> {
  let working = rescore(mergeLeads([leads]), options.personaProfile);

  // Second pass: the shop's own contact page usually has the email that the
  // search snippet omitted. Bounded to ten sites and four parallel fetches.
  const missingContact = working
    .filter((lead) => !lead.email)
    .slice(0, Math.max(1, options.maxContactLookups));
  if (missingContact.length) {
    const found = await mapWithConcurrency(missingContact, 4, async (lead) =>
      fetchWebsiteContact(lead.domain, options.contactTimeoutMs),
    );
    missingContact.forEach((lead, index) => {
      const contact = found[index];
      if (contact?.email) lead.email = contact.email;
      if (!lead.phone && contact?.phone) lead.phone = contact.phone;
      if (contact?.sourceUrl) lead.contactSourceUrl = contact.sourceUrl;
    });
    working = rescore(working, options.personaProfile);
  }

  // Enrich the highest-scoring leads, not the first five in response order.
  if (options.autoWaterfall) {
    const targets = working.filter((lead) => !lead.email).slice(0, 5);
    await Promise.all(
      targets.map(async (lead) => {
        if (!lead.domain) return;
        try {
          const enriched = await enrichLeadWithProspeo({
            domain: lead.domain,
            companyName: lead.title,
          });
          if (!enriched.email) return;
          lead.email = enriched.email;
          lead.emailStatus = enriched.emailStatus;
          lead.decisionMaker = enriched.fullName;
          lead.jobTitle = enriched.jobTitle;
          if (!lead.phone && enriched.phone) lead.phone = enriched.phone;
        } catch {
          // A failed enrichment must not fail the discovery request.
        }
      }),
    );
    working = rescore(working, options.personaProfile);
  }

  for (const lead of working) {
    lead.sourceUrl = lead.url;
    lead.evidence = evidenceFor(lead);
  }

  const capped = working.slice(0, Math.min(Math.max(options.numResults, 3), 40));

  if (options.persist) {
    await Promise.all(
      capped.map(async (lead) => {
        try {
          const { id, status } = await upsertDiscoveredLead({
            ...lead,
            category: options.category,
            persona: options.persona,
          });
          lead.crmId = id;
          lead.crmStatus = status;
        } catch {
          // Persistence is best-effort; the response is still useful without it.
        }
      }),
    );
  }

  return capped;
}

export async function discoverLeads(options: DiscoveryOptions): Promise<DiscoveryResult> {
  const query = String(options.query || '').trim();
  if (!query) {
    return {
      ok: false,
      leads: [],
      count: 0,
      provider: 'none',
      engines: [],
      cached: false,
      status: 400,
      error: 'A search query is required.',
    };
  }

  const category = options.category || 'General Retail';
  const location = options.location || 'Nigeria';
  const numResults = Math.min(Math.max(Number(options.numResults) || 10, 3), 25);
  const provider: SearchProvider = options.provider || 'hybrid';
  const autoWaterfall = Boolean(options.autoWaterfall);
  const persist = options.persist !== false;
  const maxContactLookups = Math.min(Math.max(Number(options.maxContactLookups) || 10, 1), 25);
  const contactTimeoutMs = Math.min(Math.max(Number(options.contactTimeoutMs) || 8000, 1500), 15000);

  const cacheKey = searchCacheKey({
    q: query,
    category,
    location,
    numResults,
    provider,
    autoWaterfall,
    persona: options.persona || '',
    maxContactLookups,
    contactTimeoutMs,
  });

  if (!options.refresh) {
    const cached = await readSearchCache(cacheKey);
    if (cached) {
      return { ...cached, cached: true, ok: true };
    }
  }

  const engines: EngineHealth[] = [];
  let groups: DiscoveredLead[][] = [];
  let activeProvider = provider as string;

  if (provider === 'tavily') {
    const { health, leads } = await runEngine('tavily', () =>
      searchLeadsWithTavily({ query, category, location, numResults }),
    );
    engines.push(health);
    groups = [leads];
  } else if (provider === 'exa') {
    const { health, leads } = await runEngine('exa', () =>
      searchLeadsWithExa({ query, category, location, numResults }),
    );
    engines.push(health);
    if (health.ok) {
      groups = [leads];
    } else {
      const fallback = await runEngine('tavily', () =>
        searchLeadsWithTavily({ query, category, location, numResults }),
      );
      engines.push(fallback.health);
      groups = [fallback.leads];
      activeProvider = 'tavily (fallback)';
    }
  } else {
    const [tavily, exa] = await Promise.all([
      runEngine('tavily', () =>
        searchLeadsWithTavily({ query, category, location, numResults }),
      ),
      runEngine('exa', () =>
        searchLeadsWithExa({ query, category, location, numResults }),
      ),
    ]);
    engines.push(tavily.health, exa.health);
    groups = [tavily.leads, exa.leads];
    activeProvider = 'hybrid (Tavily + Exa)';
  }

  if (engines.length > 0 && engines.every((engine) => !engine.ok)) {
    return {
      ok: false,
      leads: [],
      count: 0,
      provider: activeProvider,
      engines,
      cached: false,
      status: 502,
      error: 'Every discovery engine failed. Check the provider keys and quota, then retry.',
    };
  }

  const leads = await buildPayload(groups.flat(), {
    numResults,
    autoWaterfall,
    category,
    persona: options.persona,
    personaProfile: options.personaProfile,
    persist,
    maxContactLookups,
    contactTimeoutMs,
  });

  const payload = {
    ok: true,
    leads,
    count: leads.length,
    provider: activeProvider,
    engines,
    cached: false,
  };

  await writeSearchCache(cacheKey, payload);
  return payload;
}
