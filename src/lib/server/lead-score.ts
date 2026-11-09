import { isDirectoryDomain } from './lead-discovery-config';

/**
 * Contact-completeness score, 0–100.
 *
 * Deliberately not a “fit” score: there is no model here, and presenting one
 * would make the number look more authoritative than the evidence behind it.
 * It ranks how actionable a lead is — can we reach this shop, and how directly.
 */
export function computeLeadScore(input: {
  email?: string;
  emailStatus?: string;
  phone?: string;
  decisionMaker?: string;
  domain?: string;
  highlights?: string[];
  relevance?: number;
}): number {
  let score = 25;
  if (input.email) score += 25;
  if (input.emailStatus === 'VERIFIED') score += 10;
  if (input.phone) score += 20;
  if (input.decisionMaker) score += 10;
  if (input.domain && !isDirectoryDomain(input.domain)) score += 5;
  if (input.highlights?.length) score += 5;
  if (typeof input.relevance === 'number') {
    score += Math.round(Math.min(Math.max(input.relevance, 0), 1) * 10);
  }
  return Math.max(0, Math.min(100, score));
}
