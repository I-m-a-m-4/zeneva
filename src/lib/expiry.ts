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
  /** Present when this row represents an individual batch/lot from `product.batches`. */
  batchId?: string;
  batchNumber?: string;
  isBatchEntry?: boolean;
  /** Product-level context when a product carries multiple active batches. */
  productTotalStock?: number;
  otherBatchesCount?: number;
  otherBatchesStock?: number;
  nextLaterBatchExpiryDate?: Date | null;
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
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    // Parse bare ISO calendar dates (`YYYY-MM-DD`) in local time so negative UTC
    // offsets (e.g. America/Los_Angeles) never shift the expiry date back by 1 day.
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const localDate = new Date(year, month - 1, day);
        if (!Number.isNaN(localDate.getTime())) return localDate;
      }
    }
  }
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

  const recordEntry = (entry: ExpiryEntry) => {
    if (entry.bucket === 'expired') {
      expiredCount++;
      urgentRetailValue += entry.retailValue;
      urgentCostValue += entry.costValue;
    } else if (entry.bucket === 'critical_30') {
      critical30Count++;
      urgentRetailValue += entry.retailValue;
      urgentCostValue += entry.costValue;
    } else if (entry.bucket === 'warning_90') {
      warning90Count++;
    } else if (entry.bucket === 'safe') {
      safeCount++;
    } else {
      noDateCount++;
    }
    entries.push(entry);
  };

  for (const product of products) {
    if (!product || product.parentId || product.isArchived || isServiceProduct(product)) {
      continue;
    }

    const retailPrice = Number(product.price) || 0;
    const defaultCostPrice = Number(product.costPrice) || 0;
    const activeBatches = Array.isArray(product.batches)
      ? product.batches.filter((b) => b && Number(b.quantity) > 0)
      : [];

    if (activeBatches.length > 0) {
      const totalBatchStock = activeBatches.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);
      const productTotalStock = Math.max(0, Number(product.stock) || totalBatchStock);
      const parsedBatches = activeBatches.map((b) => ({
        batch: b,
        qty: Math.max(0, Number(b.quantity) || 0),
        expDate: parseExpiryDate(b.expiryDate),
      }));

      for (let i = 0; i < parsedBatches.length; i++) {
        const current = parsedBatches[i];
        const daysLeft = current.expDate ? daysUntilExpiry(current.expDate, now) : null;
        const bucket = classifyExpiryBucket(daysLeft);
        const batchCost =
          current.batch.costPrice !== undefined && Number.isFinite(Number(current.batch.costPrice))
            ? Number(current.batch.costPrice)
            : defaultCostPrice;

        // Find the soonest sibling batch expiring strictly after this one (for UI helper pill)
        let nextLater: Date | null = null;
        for (let j = 0; j < parsedBatches.length; j++) {
          if (i === j) continue;
          const sibDate = parsedBatches[j].expDate;
          if (!sibDate) continue;
          if (!current.expDate || sibDate.getTime() > current.expDate.getTime()) {
            if (!nextLater || sibDate.getTime() < nextLater.getTime()) {
              nextLater = sibDate;
            }
          }
        }

        recordEntry({
          product,
          expiryDate: current.expDate,
          daysLeft,
          bucket,
          stock: current.qty,
          retailValue: current.qty * retailPrice,
          costValue: current.qty * batchCost,
          batchId: current.batch.id,
          batchNumber: current.batch.batchNumber,
          isBatchEntry: true,
          productTotalStock,
          otherBatchesCount: activeBatches.length - 1,
          otherBatchesStock: Math.max(0, Math.round((totalBatchStock - current.qty) * 10000) / 10000),
          nextLaterBatchExpiryDate: nextLater,
        });
      }
      continue;
    }

    const expiryDate = parseExpiryDate(product.expiryDate);
    const daysLeft = expiryDate ? daysUntilExpiry(expiryDate, now) : null;
    const bucket = classifyExpiryBucket(daysLeft);
    const stock = Math.max(0, Number(product.stock) || 0);
    const retailValue = stock * retailPrice;
    const costValue = stock * defaultCostPrice;

    recordEntry({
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
