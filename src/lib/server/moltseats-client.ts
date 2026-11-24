/**
 * 🌌 Moltseats B2B Lead & People Intelligence Client
 *
 * Apollo-style B2B data provider for discovering companies, verified business emails,
 * direct phone numbers, and decision makers (Superintendent Pharmacists, Store Managers, Directors).
 */

const MOLTSEATS_API_KEY = process.env.MOLTSEATS_API_KEY || 'ms_ac477705da13d02a577d76ca4d6d5cf9';
const MOLTSEATS_BASE_URL = process.env.MOLTSEATS_BASE_URL || 'https://api.moltseats.com/v1';

export interface MoltseatsLead {
  id: string;
  name: string;
  title: string;
  companyName: string;
  companyDomain: string;
  email: string | null;
  emailStatus: 'verified' | 'unverified' | 'unavailable';
  phone?: string | null;
  linkedinUrl?: string | null;
  city?: string | null;
  country?: string | null;
  employeeCount?: number | null;
  annualRevenue?: string | null;
  industry?: string | null;
}

export interface MoltseatsSearchParams {
  query?: string;
  titles?: string[];
  locations?: string[];
  industries?: string[];
  limit?: number;
}

export async function searchMoltseatsLeads(params: MoltseatsSearchParams): Promise<MoltseatsLead[]> {
  if (!MOLTSEATS_API_KEY) {
    console.warn('[Moltseats] No MOLTSEATS_API_KEY configured');
    return [];
  }

  try {
    const res = await fetch(`${MOLTSEATS_BASE_URL}/people/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MOLTSEATS_API_KEY}`,
        'x-api-key': MOLTSEATS_API_KEY,
      },
      body: JSON.stringify({
        q_organization_domains: params.query ? [params.query] : undefined,
        person_titles: params.titles && params.titles.length > 0 ? params.titles : undefined,
        person_locations: params.locations && params.locations.length > 0 ? params.locations : ['Nigeria', 'Lagos', 'Abuja'],
        organization_industry_tag_ids: params.industries,
        page: 1,
        per_page: Math.min(params.limit || 15, 50),
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      // If endpoint differs (e.g. /search or /leads), try fallback query format
      const fallbackRes = await fetch(`${MOLTSEATS_BASE_URL}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${MOLTSEATS_API_KEY}`,
        },
        body: JSON.stringify({
          query: params.query || (params.titles ? params.titles.join(' ') : 'Retail Manager'),
          location: params.locations?.[0] || 'Nigeria',
          limit: params.limit || 15,
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (!fallbackRes.ok) {
        console.warn(`[Moltseats] API returned HTTP ${res.status}`);
        return [];
      }

      const fallbackData = await fallbackRes.json();
      return (fallbackData.data || fallbackData.results || []).map(formatMoltseatsRecord);
    }

    const data = await res.json();
    const records = data.people || data.leads || data.data || [];
    return records.map(formatMoltseatsRecord);
  } catch (err: any) {
    console.warn('[Moltseats Search Error]', err.message);
    return [];
  }
}

function formatMoltseatsRecord(item: any): MoltseatsLead {
  return {
    id: String(item.id || item._id || Math.random().toString(36).substring(7)),
    name: item.name || `${item.first_name || ''} ${item.last_name || ''}`.trim() || 'Store Manager',
    title: item.title || item.headline || 'Store Operations Lead',
    companyName: item.organization?.name || item.company_name || item.company || 'Retail Store',
    companyDomain: item.organization?.primary_domain || item.domain || '',
    email: item.email || item.work_email || null,
    emailStatus: item.email_status === 'verified' ? 'verified' : (item.email ? 'unverified' : 'unavailable'),
    phone: item.phone_numbers?.[0]?.raw_number || item.phone || item.mobile || null,
    linkedinUrl: item.linkedin_url || null,
    city: item.city || item.organization?.city || null,
    country: item.country || item.organization?.country || 'Nigeria',
    employeeCount: item.organization?.estimated_num_employees || item.employees || null,
    annualRevenue: item.organization?.annual_revenue_printed || null,
    industry: item.organization?.industry || item.industry || 'Retail',
  };
}
