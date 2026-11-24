import { DiscoveredLead, ExaSearchOptions } from './exa-client';
import { extractContact, getDomain } from './contact-extract';
import { EXCLUDED_SEARCH_DOMAINS, isDirectoryDomain } from './lead-discovery-config';
import { fetchWithTimeout } from './fetch-timeout';
import { generatePitchPlaybook } from './outreach-copy';
import { computeLeadScore } from './lead-score';

export async function searchLeadsWithTavily(options: ExaSearchOptions): Promise<DiscoveredLead[]> {
  // Env only. A key committed to source is a key every reader of the repository
  // owns, and rotating it means a code change rather than a dashboard change.
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    throw new Error('TAVILY_API_KEY is not configured on the server.');
  }

  const { query, category = 'General Retail', location = 'Nigeria', numResults = 10 } = options;
  const targetedQuery = `${query} retail store shop contact phone email address in ${location}`;

  const response = await fetchWithTimeout(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query: targetedQuery,
        search_depth: 'advanced',
        include_answer: false,
        max_results: Math.min(Math.max(numResults, 3), 25),
        exclude_domains: EXCLUDED_SEARCH_DOMAINS,
      }),
    },
    15000,
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error('[Tavily API Error]:', response.status, errorText);
    throw new Error(`Tavily Search failed with status ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const rawResults: any[] = data.results || [];

  return rawResults
    .filter((item) => item?.url)
    .map((item, idx) => {
      const domain = getDomain(item.url);
      if (isDirectoryDomain(domain)) return null;

      // Per-result text only. The response-level `answer` used to be appended to
      // every result, which meant one phone number found in the answer was
      // attached to every shop in the list.
      const combinedContent = `${item.title || ''} ${item.content || ''}`;
      const contacts = extractContact(combinedContent);
      const summary = item.content || 'Retail store discovered via Tavily deep search.';
      const highlights = [summary.slice(0, 140)];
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
        source: 'tavily',
        relevance,
      };

      return {
        id: `tavily-${idx}-${domain}`,
        ...base,
        pitchAngle: playbook.pitchAngle,
        whatsappMessage: playbook.whatsappMessage,
        emailDraft: playbook.emailDraft,
        score: computeLeadScore(base),
      } as DiscoveredLead;
    })
    .filter(Boolean) as DiscoveredLead[];
}
