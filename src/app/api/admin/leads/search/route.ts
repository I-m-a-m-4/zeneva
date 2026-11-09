import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import { searchLeadsWithExa, DiscoveredLead } from '@/lib/server/exa-client';
import { searchLeadsWithTavily } from '@/lib/server/tavily-client';
import { enrichLeadWithProspeo } from '@/lib/server/prospeo-client';
import { isDirectoryDomain } from '@/lib/server/lead-discovery-config';
import { fetchWebsiteContact, mapWithConcurrency } from '@/lib/server/contact-enrichment';
import { readSearchCache, searchCacheKey, writeSearchCache } from '@/lib/server/lead-search-cache';
import { upsertDiscoveredLead } from '@/lib/server/leads-store';
import { computeLeadScore } from '@/lib/server/lead-score';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

function extractToken(req: NextRequest): string | undefined {
  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const tokenParam = req.nextUrl.searchParams.get('token');
  if (tokenParam) return tokenParam.trim();
  return undefined;
}

type EngineId = 'tavily' | 'exa';

interface EngineHealth {
  id: EngineId;
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
}

async function runEngine(
  id: EngineId,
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

function mergeLeads(groups: DiscoveredLead[][]): DiscoveredLead[] {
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
      if (lead.highlights?.length) {
        existing.highlights = Array.from(new Set([...(existing.highlights || []), ...lead.highlights])).slice(0, 10);
      }
      if (typeof lead.relevance === 'number') {
        existing.relevance = Math.max(existing.relevance || 0, lead.relevance);
      }
    }
  }

  return Array.from(merged.values());
}

function rescore(leads: DiscoveredLead[]): DiscoveredLead[] {
  for (const lead of leads) {
    lead.score = computeLeadScore(lead);
  }
  return leads.sort((a, b) => b.score - a.score);
}

async function buildPayload(
  leads: DiscoveredLead[],
  options: { numResults: number; autoWaterfall: boolean; category: string },
) {
  let working = rescore(mergeLeads([leads]));

  // Second pass: the shop's own contact page usually has the email that the
  // search snippet omitted. Bounded to ten sites and four parallel fetches.
  const missingContact = working.filter((lead) => !lead.email).slice(0, 10);
  if (missingContact.length) {
    const found = await mapWithConcurrency(missingContact, 4, async (lead) =>
      fetchWebsiteContact(lead.domain),
    );
    missingContact.forEach((lead, index) => {
      const contact = found[index];
      if (contact?.email) lead.email = contact.email;
      if (!lead.phone && contact?.phone) lead.phone = contact.phone;
      if (contact?.sourceUrl) (lead as any).contactSource = contact.sourceUrl;
    });
    working = rescore(working);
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
          (lead as any).emailStatus = enriched.emailStatus;
          (lead as any).decisionMaker = enriched.fullName;
          (lead as any).jobTitle = enriched.jobTitle;
          if (!lead.phone && enriched.phone) lead.phone = enriched.phone;
        } catch {
          // A failed enrichment must not fail the discovery request.
        }
      }),
    );
    working = rescore(working);
  }

  const capped = working.slice(0, Math.min(Math.max(options.numResults, 3), 40));

  // Persist as `discovered` so the CRM has history and the queue can act on the
  // same rows. Existing status is preserved by the upsert.
  await Promise.all(
    capped.map(async (lead) => {
      try {
        const { status } = await upsertDiscoveredLead({ ...lead, category: options.category });
        lead.crmStatus = status;
      } catch {
        // Persistence is best-effort; the response is still useful without it.
      }
    }),
  );

  return capped;
}

export async function POST(req: NextRequest) {
  try {
    const token = extractToken(req);
    try {
      await requireSuperAdmin(token);
    } catch (authErr: any) {
      return NextResponse.json(
        { ok: false, error: authErr.message || 'Unauthorized access. Super admin required.' },
        { status: 401, headers: corsHeaders },
      );
    }

    const body = await req.json().catch(() => ({}));
    const {
      query,
      category = 'General Retail',
      location = 'Nigeria',
      numResults = 10,
      persona,
      provider = 'hybrid',
      autoWaterfall = false,
      refresh = false,
    } = body;

    if (!query || typeof query !== 'string' || !query.trim()) {
      return NextResponse.json(
        { ok: false, error: 'A search query is required.' },
        { status: 400, headers: corsHeaders },
      );
    }

    const searchOptions = {
      query: query.trim(),
      category,
      location,
      numResults: Math.min(Math.max(Number(numResults) || 10, 3), 25),
      persona,
    };

    const cacheKey = searchCacheKey({
      q: searchOptions.query,
      category,
      location,
      numResults: searchOptions.numResults,
      provider,
      autoWaterfall: Boolean(autoWaterfall),
      persona: persona || '',
    });

    if (!refresh) {
      const cached = await readSearchCache(cacheKey);
      if (cached) {
        return NextResponse.json({ ...cached, cached: true }, { status: 200, headers: corsHeaders });
      }
    }

    const engines: EngineHealth[] = [];
    let groups: DiscoveredLead[][] = [];
    let activeProvider = provider;

    if (provider === 'tavily') {
      const { health, leads } = await runEngine('tavily', () => searchLeadsWithTavily(searchOptions));
      engines.push(health);
      groups = [leads];
    } else if (provider === 'exa') {
      const { health, leads } = await runEngine('exa', () => searchLeadsWithExa(searchOptions));
      engines.push(health);
      if (health.ok) {
        groups = [leads];
      } else {
        const fallback = await runEngine('tavily', () => searchLeadsWithTavily(searchOptions));
        engines.push(fallback.health);
        groups = [fallback.leads];
        activeProvider = 'tavily (fallback)';
      }
    } else {
      const [tavily, exa] = await Promise.all([
        runEngine('tavily', () => searchLeadsWithTavily(searchOptions)),
        runEngine('exa', () => searchLeadsWithExa(searchOptions)),
      ]);
      engines.push(tavily.health, exa.health);
      groups = [tavily.leads, exa.leads];
      activeProvider = 'hybrid (Tavily + Exa)';
    }

    if (engines.length > 0 && engines.every((engine) => !engine.ok)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Every discovery engine failed. Check the provider keys and quota, then retry.',
          engines,
        },
        { status: 502, headers: corsHeaders },
      );
    }

    const leads = await buildPayload(groups.flat(), {
      numResults: searchOptions.numResults,
      autoWaterfall: Boolean(autoWaterfall),
      category,
    });

    const payload = {
      ok: true,
      leads,
      count: leads.length,
      provider: activeProvider,
      engines,
      cached: false,
      timestamp: new Date().toISOString(),
    };

    await writeSearchCache(cacheKey, payload);

    return NextResponse.json(payload, { status: 200, headers: corsHeaders });
  } catch (error: any) {
    console.error('[api/admin/leads/search] Error:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'Failed to search leads.' },
      { status: 500, headers: corsHeaders },
    );
  }
}
