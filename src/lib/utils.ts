import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { resolvePricingRegion } from "@/lib/geo-pricing"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function safeToDate(timestamp: any): Date {
  if (!timestamp) return new Date(0);
  
  let date: Date;
  if (timestamp instanceof Date) {
    date = timestamp;
  } else if (timestamp && typeof timestamp.toDate === 'function') {
    date = timestamp.toDate();
  } else if (timestamp && typeof timestamp === 'object' && timestamp.seconds !== undefined) {
    date = new Date(timestamp.seconds * 1000);
  } else if (typeof timestamp === 'number' || typeof timestamp === 'string') {
    date = new Date(timestamp);
  } else {
    date = new Date(timestamp);
  }

  return isNaN(date.getTime()) ? new Date(0) : date;
}

export async function getCountryFromIP(): Promise<string> {
  const region = await resolvePricingRegion();
  return region.country;
}

/**
 * Smart search matching that ignores hyphens, spaces, punctuation, case, and token order.
 * E.g., searching "coca cola" matches "Coca-Cola Zero", "CocaCola", "coca_cola", etc.
 */
export function smartSearchMatch(target: string | undefined | null, query: string): boolean {
  if (!target || !query) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  
  const rawTarget = String(target).toLowerCase();
  
  // 1. Direct sub-string match
  if (rawTarget.includes(q)) return true;

  // 2. Normalized match (replace hyphens, underscores, slashes, dots with spaces)
  const normTarget = rawTarget.replace(/[-_/\s.]+/g, ' ');
  const normQuery = q.replace(/[-_/\s.]+/g, ' ');
  if (normTarget.includes(normQuery)) return true;

  // 3. Compact stripped match (remove all non-alphanumeric chars)
  const stripTarget = rawTarget.replace(/[^a-z0-9]/g, '');
  const stripQuery = q.replace(/[^a-z0-9]/g, '');
  if (stripQuery.length > 0 && stripTarget.includes(stripQuery)) return true;

  // 4. Tokenized word-boundary matching (all query terms must exist in target)
  const queryTokens = normQuery.split(' ').filter(Boolean);
  const targetTokens = normTarget.split(' ').filter(Boolean);

  return queryTokens.every(qToken => {
    const qStrip = qToken.replace(/[^a-z0-9]/g, '');
    return targetTokens.some(tToken => tToken.includes(qToken)) || (qStrip.length > 0 && stripTarget.includes(qStrip));
  });
}
