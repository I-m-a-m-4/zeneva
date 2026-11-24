import { extractContact, getDomain } from './contact-extract';
import { EXCLUDED_SEARCH_DOMAINS, isDirectoryDomain } from './lead-discovery-config';
import { fetchWithTimeout } from './fetch-timeout';
import { generatePitchPlaybook } from './outreach-copy';
import { computeLeadScore } from './lead-score';

export interface ExaSearchResult {
  id: string;
  url: string;
  title: string;
  author?: string;
  text?: string;
  highlights?: string[];
  summary?: string;
  score?: number;
}

export interface DiscoveredLead {
  id: string;
  title: string;
  url: string;
  domain: string;
  phone?: string;
  email?: string;
  /** Validation verdict from the enrichment waterfall, when one ran. */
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
  /** Page the business was discovered on, before the contact-page second pass. */
  sourceUrl?: string;
  /** Contact page that produced the email or phone, when one did. */
  contactSourceUrl?: string;
  /** Verbatim snippet used as the evidence line in the first email. */
  evidence?: string;
  fitScore?: number;
  fitBand?: string;
  fitReasons?: string[];
  /** Populated by the discovery pipeline after the lead is upserted. */
  crmId?: string;
  crmStatus?: string;
}

export interface ExaSearchOptions {
  query: string;
  category?: string;
  location?: string;
  numResults?: number;
  persona?: string;
}

export async function searchLeadsWithExa(options: ExaSearchOptions): Promise<DiscoveredLead[]> {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) {
    throw new Error('EXA_API_KEY is not configured on the server. Please check your environment variables.');
  }

  const { query, category = 'General Retail', location = 'Nigeria', numResults = 10 } = options;
  const semanticQuery = `${query} retail shop store showroom wholesale branch location contact phone email address in ${location}`;

  const response = await fetchWithTimeout(
    'https://api.exa.ai/search',
    {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: semanticQuery,
        // `type: 'neural'` and `useAutoprompt` are gone from Exa's current search
        // reference; `auto` lets Exa pick the retrieval mode per query.
        type: 'auto',
        numResults: Math.min(Math.max(numResults, 3), 25),
        excludeDomains: EXCLUDED_SEARCH_DOMAINS,
        contents: {
          text: { maxCharacters: 1200 },
          highlights: true,
          summary: {
            query:
              'retail business name, store locations, products sold, contact telephone numbers, email addresses, and branches',
          },
        },
      }),
    },
    15000,
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error('[Exa API Error]:', response.status, errorText);
    throw new Error(`Exa Search failed with status ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const rawResults: ExaSearchResult[] = data.results || [];

  return rawResults
    .filter((item) => item?.url)
    .map((item, idx) => {
      const domain = getDomain(item.url);
      if (isDirectoryDomain(domain)) return null;

      // Per-result content only — no shared answer text bleeding between shops.
      const combinedContent = `${item.title || ''} ${item.summary || ''} ${item.text || ''} ${(item.highlights || []).join(' ')}`;
      const contacts = extractContact(combinedContent);
      const summary = item.summary || item.text?.slice(0, 300) || 'Retail store discovered via semantic search.';
      const highlights = item.highlights || [];
      const playbook = generatePitchPlaybook(item.title, category, summary);

      const relevance = typeof item.score === 'number' ? item.score : undefined;
      const base = {
        title: item.title || domain,
        url: item.url,
        domain,
        category,
        location,
        phone: contacts.phones[0] || undefined,
        email: contacts.emails[0] || undefined,
        summary,
        highlights,
        source: 'exa' as const,
        relevance,
      };

      return {
        id: item.id || `exa-${idx}-${domain}`,
        ...base,
        pitchAngle: playbook.pitchAngle,
        whatsappMessage: playbook.whatsappMessage,
        emailDraft: playbook.emailDraft,
        score: computeLeadScore(base),
      } as DiscoveredLead;
    })
    .filter(Boolean) as DiscoveredLead[];
}
