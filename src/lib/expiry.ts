import { safeToDate } from '@/lib/utils';
import type { Product } from '@/types';

export type ExpiryBucket = 'expired' | 'critical_30' | 'warning_90' | 'safe' | 'no_date';

export interface ExpiryEntry {
  product: Product;
  expiryDate: Date | null;
  daysLeft: number | null;
  bucket: ExpiryBucket;
  stock: number;
  retailValue: number;
  costValue: number;
}

export interface ExpirySummary {
  expiredCount: number;
  critical30Count: number;
  warning90Count: number;
  safeCount: number;
  noDateCount: number;
  /** Expired + expiring within 30 days */
  urgentCount: number;
  /** Value at risk across expired + expiring within 30 days */
  urgentRetailValue: number;
  urgentCostValue: number;
  /** Total dated items (excluding undated) */
  datedCount: number;
  entries: ExpiryEntry[];
}

const MS_PER_DAY = 86_400_000;

const isServiceProduct = (p: Product): boolean =>
  p.categoryType === 'service' ||
  p.category?.toLowerCase() === 'service' ||
  p.category?.toLowerCase() === 'services';

/**
 * Parse a product's expiryDate safely. Rejects null/undefined/invalid dates
 * and `new Date(0)` sentinel values produced by `safeToDate`.
 */
export function parseExpiryDate(raw: unknown): Date | null {
  if (!raw) return null;
  const parsed = safeToDate(raw);
  const ms = parsed.getTime();
  if (!Number.isFinite(ms) || ms <= MS_PER_DAY) return null;
  return parsed;
}

/**
 * Signed whole calendar days until `expiryDate` relative to `now`.
 * Returns `0` for today, `1` for tomorrow, `-1` for yesterday.
 */
export function daysUntilExpiry(expiryDate: Date, now: Date = new Date()): number {
  const expMid = Date.UTC(expiryDate.getFullYear(), expiryDate.getMonth(), expiryDate.getDate());
  const nowMid = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((expMid - nowMid) / MS_PER_DAY);
}

export function classifyExpiryBucket(daysLeft: number | null): ExpiryBucket {
  if (daysLeft === null) return 'no_date';
  if (daysLeft <= 0) return 'expired';
  if (daysLeft <= 30) return 'critical_30';
  if (daysLeft <= 90) return 'warning_90';
  return 'safe';
}

export function formatExpiryCountdown(daysLeft: number | null): string {
  if (daysLeft === null) return 'No Date';
  if (daysLeft < 0) return `Expired ${Math.abs(daysLeft)}d ago`;
  if (daysLeft === 0) return 'Expires today';
  if (daysLeft === 1) return '1 day left';
  if (daysLeft <= 90) return `${daysLeft} days left`;
  const months = Math.round(daysLeft / 30);
  return `${months} mo left`;
}

/**
 * Build an urgent-first inventory expiry summary (FEFO ready).
 */
export function summarizeInventoryExpiry(
  products: Product[],
  now: Date = new Date(),
): ExpirySummary {
  let expiredCount = 0;
  let critical30Count = 0;
  let warning90Count = 0;
  let safeCount = 0;
  let noDateCount = 0;
  let urgentRetailValue = 0;
  let urgentCostValue = 0;

  const entries: ExpiryEntry[] = [];

  for (const product of products) {
    if (!product || product.parentId || product.isArchived || isServiceProduct(product)) {
      continue;
    }

    const expiryDate = parseExpiryDate(product.expiryDate);
    const daysLeft = expiryDate ? daysUntilExpiry(expiryDate, now) : null;
    const bucket = classifyExpiryBucket(daysLeft);
    const stock = Math.max(0, Number(product.stock) || 0);
    const retailPrice = Number(product.price) || 0;
    const costPrice = Number(product.costPrice) || 0;
    const retailValue = stock * retailPrice;
    const costValue = stock * costPrice;

    if (bucket === 'expired') {
      expiredCount++;
      urgentRetailValue += retailValue;
      urgentCostValue += costValue;
    } else if (bucket === 'critical_30') {
      critical30Count++;
      urgentRetailValue += retailValue;
      urgentCostValue += costValue;
    } else if (bucket === 'warning_90') {
      warning90Count++;
    } else if (bucket === 'safe') {
      safeCount++;
    } else {
      noDateCount++;
    }

    entries.push({
      product,
      expiryDate,
      daysLeft,
      bucket,
      stock,
      retailValue,
      costValue,
    });
  }

  // Urgent-first FEFO order: soonest/already-expired first, undated at the bottom
  entries.sort((a, b) => {
    if (a.daysLeft === null && b.daysLeft === null) {
      return (a.product.name || '').localeCompare(b.product.name || '');
    }
    if (a.daysLeft === null) return 1;
    if (b.daysLeft === null) return -1;
    if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
    return (a.product.name || '').localeCompare(b.product.name || '');
  });

  return {
    expiredCount,
    critical30Count,
    warning90Count,
    safeCount,
    noDateCount,
    urgentCount: expiredCount + critical30Count,
    urgentRetailValue,
    urgentCostValue,
    datedCount: expiredCount + critical30Count + warning90Count + safeCount,
    entries,
  };
}
