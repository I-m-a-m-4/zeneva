export interface ProspeoEnrichResult {
  email?: string;
  emailStatus?: 'VERIFIED' | 'ACCEPT_ALL' | 'EXTRACTED' | 'NOT_FOUND';
  fullName?: string;
  jobTitle?: string;
  linkedinUrl?: string;
  phone?: string;
  companyName?: string;
  freeEnrichment?: boolean;
  quotaExhausted?: boolean;
  error?: string;
}

const DECISION_MAKER_TITLE_RE =
  /\b(founder|co-?founder|owner|ceo|chief\s+executive|managing\s+director|director|superintendent\s+pharmacist|pharmacist|general\s+manager|store\s+manager|operations\s+manager|head\s+of|principal|bursar|proprietor|president|vp|vice\s+president)\b/i;

function pickBestProspeoCandidate(results: any[]): any | null {
  if (!Array.isArray(results) || results.length === 0) return null;
  const normalized = results
    .map((entry) => {
      const person = entry?.person || entry;
      const personId = person?.person_id || entry?.person_id;
      const title = String(person?.current_job_title || person?.job_title || person?.headline || '');
      const hasEmailHint = person?.email?.status !== 'UNAVAILABLE';
      const rank =
        (DECISION_MAKER_TITLE_RE.test(title) ? 100 : 0) +
        (hasEmailHint ? 20 : 0) +
        (person?.linkedin_url ? 5 : 0);
      return { person, personId, rank };
    })
    .filter((item) => Boolean(item.personId));

  if (normalized.length === 0) return null;
  normalized.sort((a, b) => b.rank - a.rank);
  return normalized[0];
}

function isQuotaError(payload: any, status: number): boolean {
  const code = String(payload?.error_code || payload?.message || '').toUpperCase();
  return status === 402 || status === 429 || code.includes('NOT_ENOUGH_CREDITS') || code.includes('QUOTA') || code.includes('LIMIT');
}

/**
 * Executes a Prospeo v2 API query to find and verify decision maker email addresses
 * for a domain or retail brand using Prospeo's official `/search-person` + `/enrich-person` schemas.
 */
export async function enrichLeadWithProspeo(params: {
  domain?: string;
  companyName?: string;
  contactName?: string;
}): Promise<ProspeoEnrichResult> {
  const apiKey = (process.env.PROSPEO_API_KEY || '').trim();
  if (!apiKey) {
    return {
      emailStatus: 'NOT_FOUND',
      error: 'PROSPEO_API_KEY is not configured.',
    };
  }

  const { domain, companyName, contactName } = params;
  const cleanDomain = domain
    ? domain.replace(/^(?:https?:\/\/)?(?:www\.)?/i, '').split('/')[0].trim().toLowerCase()
    : '';

  if (!cleanDomain && !companyName) {
    return { error: 'Domain or company name required for enrichment.' };
  }

  try {
    // 1. Official Prospeo v2 `/search-person` using `filters.company.websites.include` (or `names.include`)
    const companyFilter: Record<string, any> = {};
    if (cleanDomain) {
      companyFilter.websites = { include: [cleanDomain] };
    } else if (companyName) {
      companyFilter.names = { include: [companyName.trim()] };
    }

    const searchRes = await fetch('https://api.prospeo.io/search-person', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KEY': apiKey,
      },
      body: JSON.stringify({
        page: 1,
        filters: {
          company: companyFilter,
        },
      }),
      signal: AbortSignal.timeout(9000),
    });

    const searchData = await searchRes.json().catch(() => ({}));
    if (isQuotaError(searchData, searchRes.status)) {
      return {
        emailStatus: 'NOT_FOUND',
        quotaExhausted: true,
        error: String(searchData?.error_code || 'NOT_ENOUGH_CREDITS'),
      };
    }

    if (searchRes.ok && !searchData?.error) {
      const results = searchData.results || searchData.response?.results || [];
      const best = pickBestProspeoCandidate(results);
      if (best?.personId) {
        // Enrich the highest-ranking decision maker using Prospeo v2 `{ only_verified_email, data: { person_id } }`
        const enrichRes = await fetch('https://api.prospeo.io/enrich-person', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-KEY': apiKey,
          },
          body: JSON.stringify({
            only_verified_email: true,
            data: {
              person_id: best.personId,
            },
          }),
          signal: AbortSignal.timeout(9000),
        });

        const enrichData = await enrichRes.json().catch(() => ({}));
        if (isQuotaError(enrichData, enrichRes.status)) {
          return {
            emailStatus: 'NOT_FOUND',
            quotaExhausted: true,
            error: String(enrichData?.error_code || 'NOT_ENOUGH_CREDITS'),
          };
        }

        if (enrichRes.ok && !enrichData?.error) {
          const pData = enrichData.person || enrichData.response?.person;
          const emailObj = pData?.email;
          if (emailObj?.email) {
            return {
              email: String(emailObj.email).trim().toLowerCase(),
              emailStatus:
                String(emailObj.status || '').toUpperCase() === 'VERIFIED' ? 'VERIFIED' : 'ACCEPT_ALL',
              fullName:
                pData?.full_name ||
                `${pData?.first_name || ''} ${pData?.last_name || ''}`.trim() ||
                undefined,
              jobTitle: pData?.current_job_title || pData?.job_title || pData?.headline || undefined,
              linkedinUrl: pData?.linkedin_url || undefined,
              phone: pData?.mobile?.number || pData?.phone_numbers?.[0] || undefined,
              companyName: enrichData?.company?.name || companyName || undefined,
              freeEnrichment: Boolean(enrichData?.free_enrichment),
            };
          }
        }
      }
    }

    // 2. Direct `/enrich-person` ONLY when we have a named person + domain (Prospeo requires person datapoints)
    if (contactName && contactName.trim() && cleanDomain) {
      const directRes = await fetch('https://api.prospeo.io/enrich-person', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-KEY': apiKey,
        },
        body: JSON.stringify({
          only_verified_email: true,
          data: {
            full_name: contactName.trim(),
            company_website: cleanDomain,
          },
        }),
        signal: AbortSignal.timeout(9000),
      });

      const directData = await directRes.json().catch(() => ({}));
      if (isQuotaError(directData, directRes.status)) {
        return {
          emailStatus: 'NOT_FOUND',
          quotaExhausted: true,
          error: String(directData?.error_code || 'NOT_ENOUGH_CREDITS'),
        };
      }

      if (directRes.ok && !directData?.error) {
        const pData = directData.person || directData.response?.person;
        const emailObj = pData?.email;
        if (emailObj?.email) {
          return {
            email: String(emailObj.email).trim().toLowerCase(),
            emailStatus:
              String(emailObj.status || '').toUpperCase() === 'VERIFIED' ? 'VERIFIED' : 'ACCEPT_ALL',
            fullName:
              pData?.full_name ||
              `${pData?.first_name || ''} ${pData?.last_name || ''}`.trim() ||
              contactName.trim(),
            jobTitle: pData?.current_job_title || pData?.job_title || undefined,
            linkedinUrl: pData?.linkedin_url || undefined,
            phone: pData?.mobile?.number || pData?.phone_numbers?.[0] || undefined,
            freeEnrichment: Boolean(directData?.free_enrichment),
          };
        }
      }
    }

    return {
      emailStatus: 'NOT_FOUND',
    };
  } catch (err: any) {
    console.error('[Prospeo API Error]:', err?.message || err);
    return {
      error: err?.message || 'Prospeo enrichment request failed',
      emailStatus: 'NOT_FOUND',
    };
  }
}

