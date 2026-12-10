import type { Product, ProductBatch } from '@/types';
import { parseExpiryDate } from '@/lib/expiry';

/**
 * Pure, deterministic Multi-Batch & FEFO (First Expired, First Out) engine.
 *
 * Architectural invariants (AGENTS.md Law 4):
 * - Zero Firestore/UI side effects; runs identically inside Firestore
 *   transactions, optimistic queue overlays, local SQLite mirrors, and tests.
 * - Keeps `product.expiryDate` automatically synchronized with the earliest
 *   active (`quantity > 0`) batch so legacy alerts, dashboards, and Zen AI
 *   always reflect the true next-to-expire stock.
 */

/**
 * Formats any supported expiry date input into canonical `YYYY-MM-DD`, or
 * returns `undefined` when absent/unparseable.
 */
export function toExpiryIsoDate(raw: unknown): string | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  }
  const parsed = parseExpiryDate(raw);
  if (!parsed) return undefined;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createBatchId(seed?: string): string {
  if (seed) {
    const clean = seed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28);
    if (clean) return `batch_${clean}`;
  }
  return `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Cleans and sorts product batches in FEFO order:
 * 1. Dated batches first, soonest `expiryDate` first (`YYYY-MM-DD` lexicographic === chronological).
 * 2. Tie-breaker: earliest `receivedAt` (FIFO within the same expiry date), then `id`.
 * 3. Undated batches last.
 *
 * Drops depleted (`quantity <= 0`) batches by default so documents stay compact.
 */
export function normalizeProductBatches(
  rawBatches: ReadonlyArray<Partial<ProductBatch>> | null | undefined,
  options?: { keepZero?: boolean },
): ProductBatch[] {
  if (!Array.isArray(rawBatches) || rawBatches.length === 0) return [];
  const keepZero = options?.keepZero === true;

  const cleaned: ProductBatch[] = [];
  for (let i = 0; i < rawBatches.length; i++) {
    const b = rawBatches[i];
    if (!b || typeof b !== 'object') continue;
    const rawQty = Number(b.quantity);
    if (!Number.isFinite(rawQty)) continue;
    const qty = Math.round(rawQty * 10000) / 10000;
    if (!keepZero && qty <= 0) continue;
    if (keepZero && qty < 0) continue;

    const expiryDate = toExpiryIsoDate(b.expiryDate);
    const batchNumber = typeof b.batchNumber === 'string' && b.batchNumber.trim()
      ? b.batchNumber.trim()
      : undefined;
    const costPrice =
      b.costPrice !== undefined && b.costPrice !== null && Number.isFinite(Number(b.costPrice)) && Number(b.costPrice) >= 0
        ? Number(b.costPrice)
        : undefined;
    const receivedAt = typeof b.receivedAt === 'string' && b.receivedAt.trim()
      ? b.receivedAt.trim()
      : undefined;
    const id = typeof b.id === 'string' && b.id.trim()
      ? b.id.trim()
      : `batch_${i}_${expiryDate || 'nodate'}`;

    const entry: ProductBatch = { id, quantity: qty };
    if (expiryDate) entry.expiryDate = expiryDate;
    if (batchNumber) entry.batchNumber = batchNumber;
    if (costPrice !== undefined) entry.costPrice = costPrice;
    if (receivedAt) entry.receivedAt = receivedAt;
    cleaned.push(entry);
  }

  cleaned.sort((a, b) => {
    const aDated = !!a.expiryDate;
    const bDated = !!b.expiryDate;
    if (aDated && !bDated) return -1;
    if (!aDated && bDated) return 1;
    if (a.expiryDate && b.expiryDate && a.expiryDate !== b.expiryDate) {
      return a.expiryDate.localeCompare(b.expiryDate);
    }
    const aRec = a.receivedAt || '';
    const bRec = b.receivedAt || '';
    if (aRec !== bRec) return aRec.localeCompare(bRec);
    return a.id.localeCompare(b.id);
  });

  return cleaned;
}

/**
 * Returns the earliest active (`quantity > 0`) batch expiry date (`YYYY-MM-DD`),
 * or `null` when no active batch has an expiry date.
 */
export function earliestBatchExpiryDate(
  batches: ReadonlyArray<ProductBatch> | null | undefined,
): string | null {
  const active = normalizeProductBatches(batches);
  for (const b of active) {
    if (b.expiryDate) return b.expiryDate;
  }
  return null;
}

export function sumBatchQuantities(
  batches: ReadonlyArray<ProductBatch> | null | undefined,
): number {
  if (!Array.isArray(batches)) return 0;
  let total = 0;
  for (const b of batches) {
    const q = Number(b?.quantity);
    if (Number.isFinite(q) && q > 0) total += q;
  }
  return Math.round(total * 10000) / 10000;
}

export function hasActiveBatches(
  product: Pick<Product, 'batches'> | null | undefined,
): boolean {
  return Array.isArray(product?.batches) && product.batches.some((b) => (Number(b?.quantity) || 0) > 0);
}

/**
 * Materializes a product's current active batch list, seeding a legacy batch
 * from `(product.stock, product.expiryDate)` when `product.batches` has not
 * been initialized yet and `liveStock > 0`.
 */
export function materializeExistingBatches(
  product: Pick<Product, 'stock' | 'expiryDate' | 'batches' | 'costPrice' | 'createdAt'>,
  liveStockOverride?: number,
): ProductBatch[] {
  const existing = normalizeProductBatches(product.batches);
  const liveStock = liveStockOverride !== undefined
    ? Number(liveStockOverride) || 0
    : Number(product.stock) || 0;

  if (existing.length > 0) {
    // Reconcile if liveStock drifted slightly below or above batch sum (e.g.
    // an older app client sold units without touching `batches`).
    const batchSum = sumBatchQuantities(existing);
    if (liveStock <= 0) return [];
    if (batchSum > liveStock + 0.0001) {
      let excess = Math.round((batchSum - liveStock) * 10000) / 10000;
      const trimmed: ProductBatch[] = [];
      for (const b of existing) {
        if (excess <= 0) {
          trimmed.push({ ...b });
          continue;
        }
        if (b.quantity <= excess) {
          excess = Math.round((excess - b.quantity) * 10000) / 10000;
        } else {
          trimmed.push({
            ...b,
            quantity: Math.round((b.quantity - excess) * 10000) / 10000,
          });
          excess = 0;
        }
      }
      return normalizeProductBatches(trimmed);
    }
    if (liveStock > batchSum + 0.0001) {
      const untracked = Math.round((liveStock - batchSum) * 10000) / 10000;
      const copy = existing.map((b) => ({ ...b }));
      const undatedIdx = copy.findIndex((b) => !b.expiryDate && !b.batchNumber);
      if (undatedIdx !== -1) {
        copy[undatedIdx] = {
          ...copy[undatedIdx],
          quantity: Math.round((copy[undatedIdx].quantity + untracked) * 10000) / 10000,
        };
      } else {
        copy.push({ id: 'batch_untracked', quantity: untracked });
      }
      return normalizeProductBatches(copy);
    }
    return existing;
  }

  if (liveStock <= 0) return [];

  const legacyExpiry = toExpiryIsoDate(product.expiryDate);
  const legacyBatch: ProductBatch = {
    id: 'batch_legacy',
    quantity: Math.round(liveStock * 10000) / 10000,
  };
  if (legacyExpiry) legacyBatch.expiryDate = legacyExpiry;
  if (product.costPrice !== undefined && Number.isFinite(Number(product.costPrice))) {
    legacyBatch.costPrice = Number(product.costPrice);
  }
  return [legacyBatch];
}

export interface BatchMutationResult {
  nextStock: number;
  nextBatches: ProductBatch[];
  /** Earliest active batch expiry (`YYYY-MM-DD`) or `null` if no active dated batch remains. */
  nextExpiryDate: string | null;
}

/**
 * Adds a restocked lot onto a product while preserving any existing shelf stock
 * and its earlier expiry date as a separate batch.
 *
 * Example (Innolight Global Ltd):
 * - Existing shelf: 10 packs expiring `2027-01-31` (no `batches` array yet).
 * - Restock: +50 packs expiring `2029-12-31`.
 * - Output: `nextStock = 60`, `nextExpiryDate = '2027-01-31'`,
 *   `nextBatches = [{ qty: 10, exp: '2027-01-31' }, { qty: 50, exp: '2029-12-31' }]`.
 */
export function addBatchToProduct(params: {
  product: Pick<Product, 'stock' | 'expiryDate' | 'batches' | 'costPrice' | 'createdAt'>;
  quantity: number;
  expiryDate?: unknown;
  batchNumber?: string;
  costPrice?: number;
  batchId?: string;
  now?: Date;
  liveStockOverride?: number;
}): BatchMutationResult {
  const qtyToAdd = Math.round(Math.max(0, Number(params.quantity) || 0) * 10000) / 10000;
  const liveStock = params.liveStockOverride !== undefined
    ? Number(params.liveStockOverride) || 0
    : Number(params.product.stock) || 0;
  const nextStock = Math.round((liveStock + qtyToAdd) * 10000) / 10000;

  const baseBatches = materializeExistingBatches(params.product, liveStock);
  if (qtyToAdd <= 0) {
    return {
      nextStock: liveStock,
      nextBatches: baseBatches,
      nextExpiryDate: earliestBatchExpiryDate(baseBatches),
    };
  }

  const normalizedExpiry = toExpiryIsoDate(params.expiryDate);
  const normalizedBatchNumber = params.batchNumber?.trim() || undefined;
  const receivedAt = (params.now || new Date()).toISOString();

  // Merge into an existing batch if BOTH expiryDate AND batchNumber match
  // (e.g. restocking the exact same shipment date twice won't create clutter).
  const mergeIdx = baseBatches.findIndex((b) => {
    const sameDate = (b.expiryDate || '') === (normalizedExpiry || '');
    const sameLot = (b.batchNumber || '').toLowerCase() === (normalizedBatchNumber || '').toLowerCase();
    return sameDate && sameLot;
  });

  const next = baseBatches.map((b) => ({ ...b }));
  if (mergeIdx !== -1) {
    next[mergeIdx] = {
      ...next[mergeIdx],
      quantity: Math.round((next[mergeIdx].quantity + qtyToAdd) * 10000) / 10000,
    };
  } else {
    const newBatch: ProductBatch = {
      id: params.batchId || createBatchId(normalizedBatchNumber || normalizedExpiry),
      quantity: qtyToAdd,
      receivedAt,
    };
    if (normalizedExpiry) newBatch.expiryDate = normalizedExpiry;
    if (normalizedBatchNumber) newBatch.batchNumber = normalizedBatchNumber;
    if (
      params.costPrice !== undefined &&
      Number.isFinite(Number(params.costPrice)) &&
      Number(params.costPrice) >= 0
    ) {
      newBatch.costPrice = Number(params.costPrice);
    }
    next.push(newBatch);
  }

  const sorted = normalizeProductBatches(next);
  return {
    nextStock,
    nextBatches: sorted,
    nextExpiryDate: earliestBatchExpiryDate(sorted),
  };
}

/**
 * Deducts sold (or adjusted-out) base units in strict FEFO order:
 * earliest-expiring batch first, dropping depleted batches automatically and
 * advancing `nextExpiryDate` to the next active batch's expiry date!
 */
export function deductBatchesFEFO(params: {
  product: Pick<Product, 'stock' | 'expiryDate' | 'batches' | 'costPrice' | 'createdAt'>;
  quantitySold: number;
  liveStockOverride?: number;
}): BatchMutationResult {
  const qty = Math.round(Math.max(0, Number(params.quantitySold) || 0) * 10000) / 10000;
  const liveStock = params.liveStockOverride !== undefined
    ? Number(params.liveStockOverride) || 0
    : Number(params.product.stock) || 0;
  const nextStock = Math.round((liveStock - qty) * 10000) / 10000;

  const existing = materializeExistingBatches(params.product, liveStock);
  if (existing.length === 0 || qty <= 0) {
    return {
      nextStock,
      nextBatches: existing,
      nextExpiryDate: earliestBatchExpiryDate(existing),
    };
  }

  let remaining = qty;
  const after: ProductBatch[] = [];
  for (const batch of existing) {
    if (remaining <= 0) {
      after.push({ ...batch });
      continue;
    }
    if (batch.quantity <= remaining + 0.00001) {
      remaining = Math.max(0, Math.round((remaining - batch.quantity) * 10000) / 10000);
      // Batch completely depleted — omit from active lots so expiryDate advances cleanly.
    } else {
      after.push({
        ...batch,
        quantity: Math.round((batch.quantity - remaining) * 10000) / 10000,
      });
      remaining = 0;
    }
  }

  const normalized = normalizeProductBatches(after);
  return {
    nextStock,
    nextBatches: normalized,
    nextExpiryDate: earliestBatchExpiryDate(normalized),
  };
}

/**
 * Restores units on a voided sale or refunded restock for a batch-tracked product.
 * Restores into the earliest active batch (the one FEFO most recently drew from),
 * or re-creates a batch stamped with the product's current `expiryDate` if all
 * batches had just been exhausted.
 */
export function restoreBatchesOnReturn(params: {
  product: Pick<Product, 'stock' | 'expiryDate' | 'batches' | 'costPrice' | 'createdAt'>;
  quantityRestored: number;
  liveStockOverride?: number;
  now?: Date;
}): BatchMutationResult {
  const qty = Math.round(Math.max(0, Number(params.quantityRestored) || 0) * 10000) / 10000;
  const liveStock = params.liveStockOverride !== undefined
    ? Number(params.liveStockOverride) || 0
    : Number(params.product.stock) || 0;
  const nextStock = Math.round((liveStock + qty) * 10000) / 10000;

  const existing = normalizeProductBatches(params.product.batches);
  if (qty <= 0) {
    return {
      nextStock: liveStock,
      nextBatches: existing,
      nextExpiryDate: earliestBatchExpiryDate(existing),
    };
  }

  if (existing.length > 0) {
    const next = existing.map((b, idx) =>
      idx === 0
        ? { ...b, quantity: Math.round((b.quantity + qty) * 10000) / 10000 }
        : { ...b },
    );
    const sorted = normalizeProductBatches(next);
    return {
      nextStock,
      nextBatches: sorted,
      nextExpiryDate: earliestBatchExpiryDate(sorted),
    };
  }

  // All previous batches were depleted; restore as a fresh batch with existing expiry if present.
  const fallbackExpiry = toExpiryIsoDate(params.product.expiryDate);
  const restoredBatch: ProductBatch = {
    id: createBatchId('return'),
    quantity: Math.max(0, nextStock),
    receivedAt: (params.now || new Date()).toISOString(),
  };
  if (fallbackExpiry) restoredBatch.expiryDate = fallbackExpiry;
  const sorted = normalizeProductBatches([restoredBatch]);
  return {
    nextStock,
    nextBatches: sorted,
    nextExpiryDate: earliestBatchExpiryDate(sorted),
  };
}

/**
 * Rebuilds `stock`, `batches`, and `expiryDate` cleanly after a manager manually
 * edits, adds, or deletes batches on the Product Details page.
 */
export function buildManualBatchesUpdate(
  rawBatches: ReadonlyArray<Partial<ProductBatch>>,
): BatchMutationResult {
  const normalized = normalizeProductBatches(rawBatches);
  return {
    nextStock: sumBatchQuantities(normalized),
    nextBatches: normalized,
    nextExpiryDate: earliestBatchExpiryDate(normalized),
  };
}
