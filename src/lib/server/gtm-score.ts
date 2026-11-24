import { isDirectoryDomain } from './lead-discovery-config';

/**
 * Account-fit score, 0–100.
 *
 * This is deliberately separate from `computeLeadScore`, which measures how
 * reachable a shop is. Fit answers a different question: is this the kind of
 * business Zeneva is built for? Every point has to come from text we actually
 * retrieved, so the score can be explained to an operator and never invents a
 * buying signal that was not in the source page.
 */

export interface FitLeadLike {
  title?: string;
  summary?: string;
  highlights?: string[];
  category?: string;
  location?: string;
  email?: string;
  phone?: string;
  decisionMaker?: string;
  domain?: string;
}

export interface FitPersonaLike {
  id?: string;
  category?: string;
  location?: string;
  keywords?: string[];
  exclusions?: string[];
}

export type FitBand = 'A' | 'B' | 'C' | 'D';

export interface FitResult {
  score: number;
  band: FitBand;
  reasons: string[];
}

const RETAIL_SIGNALS = [
  'wholesale',
  'distributor',
  'distributors',
  'supplier',
  'suppliers',
  'dealership',
  'branches',
  'branch',
  'chain',
  'supermarket',
  'superstores',
  'minimart',
  'showroom',
  'showrooms',
  'retail',
  'storefront',
  'outlet',
  'outlets',
  'variants',
  'inventory',
  'stock',
  'appliances',
  'electronics',
  'cosmetics',
  'skincare',
  'pharmacy',
  'chemist',
  'boutique',
  'fashion',
  'hardware',
  'building materials',
  'provisions',
  'grocery',
  'groceries',
];

const ONLINE_ONLY = [
  'online only',
  'e-commerce only',
  'dropshipping',
  'dropshipper',
  'marketplace seller',
  'amazon fba',
  'shopify store',
  'instagram vendor',
];

const NOT_A_STOREFRONT = [
  'job',
  'jobs',
  'vacancy',
  'vacancies',
  'career',
  'careers',
  'hiring',
  'blog',
  'news',
  'article',
  'directory',
  'list of',
  'top 10',
  'top 20',
  'listicle',
  'wiki',
  'wikipedia',
];

function norm(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(value: string): string[] {
  return Array.from(
    new Set(
      norm(value)
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length > 2),
    ),
  );
}

function overlap(a: string[], b: string[]): string[] {
  const right = new Set(b);
  return a.filter((token) => right.has(token));
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function fitBandFor(score: number): FitBand {
  if (score >= 80) return 'A';
  if (score >= 60) return 'B';
  if (score >= 40) return 'C';
  return 'D';
}

export function computeFitScore(
  lead: FitLeadLike,
  persona: FitPersonaLike = {},
): FitResult {
  const reasons: string[] = [];
  let score = 0;

  const evidenceText = norm(
    [lead.title, lead.summary, ...(lead.highlights || [])].join(' '),
  );
  const leadCategory = norm(lead.category);
  const personaCategory = norm(persona.category || lead.category);
  const leadLocation = norm(lead.location);
  const personaLocation = norm(persona.location);

  if (personaCategory && leadCategory) {
    if (leadCategory === personaCategory) {
      score += 20;
      reasons.push('category matches ICP');
    } else {
      const shared = overlap(tokens(leadCategory), tokens(personaCategory));
      if (shared.length) {
        score += 10;
        reasons.push(`category overlaps on ${shared.slice(0, 2).join(', ')}`);
      } else {
        reasons.push(`category "${lead.category || 'unknown'}" is outside ICP`);
      }
    }
  } else {
    score += 8;
    reasons.push('category unclassified');
  }

  if (personaLocation && leadLocation) {
    const shared = overlap(tokens(leadLocation), tokens(personaLocation));
    if (leadLocation === personaLocation) {
      score += 15;
      reasons.push('location matches ICP');
    } else if (shared.length) {
      score += 10;
      reasons.push(`location overlaps on ${shared.slice(0, 2).join(', ')}`);
    } else if (
      leadLocation.includes('nigeria') &&
      personaLocation.includes('nigeria')
    ) {
      score += 8;
      reasons.push('same national market');
    } else {
      score -= 5;
      reasons.push('location is outside ICP');
    }
  } else {
    score += 4;
    reasons.push('location unverified');
  }

  const matchedSignals = RETAIL_SIGNALS.filter((signal) =>
    evidenceText.includes(signal),
  );
  if (matchedSignals.length) {
    score += Math.min(matchedSignals.length, 5) * 6;
    reasons.push(`retail evidence: ${matchedSignals.slice(0, 3).join(', ')}`);
  } else {
    reasons.push('no retail evidence in the source text');
  }

  const personaKeywords = (persona.keywords || [])
    .map(norm)
    .filter((keyword) => keyword.length > 2);
  const matchedKeywords = personaKeywords.filter((keyword) =>
    evidenceText.includes(keyword),
  );
  if (matchedKeywords.length) {
    score += Math.min(matchedKeywords.length, 3) * 5;
    reasons.push(`ICP keywords: ${matchedKeywords.slice(0, 3).join(', ')}`);
  }

  if (lead.email) {
    score += 8;
    reasons.push('email available');
  }
  if (lead.phone) {
    score += 4;
    reasons.push('phone available');
  }
  if (lead.decisionMaker) {
    score += 4;
    reasons.push('decision maker identified');
  }
  if (lead.domain && !isDirectoryDomain(lead.domain)) {
    score += 4;
  }

  const onlineOnly = ONLINE_ONLY.filter((signal) =>
    evidenceText.includes(signal),
  );
  if (onlineOnly.length) {
    score -= 15;
    reasons.push(`online-only signal: ${onlineOnly[0]}`);
  }

  const notStorefront = NOT_A_STOREFRONT.filter((signal) =>
    new RegExp(`\\b${signal.replace(/\s+/g, '\\s+')}\\b`).test(evidenceText),
  );
  if (notStorefront.length) {
    score -= 20;
    reasons.push(`not a storefront: ${notStorefront.slice(0, 2).join(', ')}`);
  }

  const exclusions = (persona.exclusions || [])
    .map(norm)
    .filter((keyword) => keyword.length > 2)
    .filter((keyword) => evidenceText.includes(keyword));
  if (exclusions.length) {
    score -= Math.min(exclusions.length, 2) * 10;
    reasons.push(`ICP exclusion: ${exclusions.slice(0, 2).join(', ')}`);
  }

  if (lead.domain && isDirectoryDomain(lead.domain)) {
    score -= 40;
    reasons.push('directory host');
  }

  const finalScore = clamp(score);
  return {
    score: finalScore,
    band: fitBandFor(finalScore),
    reasons: reasons.slice(0, 8),
  };
}
