import type { Product, ProductBatch } from '@/types';
import {
  addBatchToProduct,
  deductBatchesFEFO,
  hasActiveBatches,
  normalizeProductBatches,
  toExpiryIsoDate,
} from '@/lib/batches';
import { normalizeMultiplier } from '@/lib/uom';

/**
 * Pure, deterministic Purchase Order restock, price-update, FEFO batch,
 * edit-delta, and reversal engine.
 *
 * Invariants (AGENTS.md Law 4):
 * - Zero Firestore/UI side effects so every calculation can be verified directly
 *   by the Stress Test Lab and reused across Create, Receive, Edit, and Delete.
 * - Receiving a purchase line with a new selling price updates `product.price`
 *   immediately across all stock (matching wholesale pharmacy expectations when
 *   supplier cost rises).
 * - Receiving a purchase line with an `expiryDate` preserves existing shelf stock
 *   with its earlier expiry date via `addBatchToProduct`, feeding directly into FEFO.
 */

export interface PurchaseLineInput {
  productId?: string;
  productName: string;
  sku?: string;
  quantityOrdered: number;
  quantityReceived?: number;
  unitName?: string;
  unitMultiplier?: number;
  unitCost: number;
  previousCostPrice?: number;
  sellingPrice?: number;
  previousSellingPrice?: number;
  wholesalePrice?: number;
  expiryDate?: string;
  batchNumber?: string;
  totalCost: number;
}

export interface PurchaseTotals {
  subtotal: number;
  discount: number;
  tax: number;
  shippingCost: number;
  grandTotal: number;
}

export interface ProductRestockPatch {
  productId: string;
  productName: string;
  /** Net change to base stock (`> 0` restock, `< 0` reversal/reduction). */
  stockDelta: number;
  /** Computed absolute next stock for optimistic/queue updates and SQLite mirror. */
  nextStock: number;
  /** Updated fields to apply to the product document via `update-product` queue action. */
  updates: Partial<Product> & Record<string, any>;
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
const round4 = (n: number): number => Math.round((Number(n) || 0) * 10000) / 10000;

/**
 * Computes bill totals cleanly:
 *   grandTotal = max(0, subtotal - discount + tax + shippingCost)
 */
export function computePurchaseTotals(params: {
  items: ReadonlyArray<Pick<PurchaseLineInput, 'quantityOrdered' | 'unitCost' | 'totalCost'>>;
  discount?: number;
  tax?: number;
  shippingCost?: number;
}): PurchaseTotals {
  const subtotal = round2(
    (params.items || []).reduce((sum, item) => {
      const qty = Math.max(0, Number(item.quantityOrdered) || 0);
      const cost = Math.max(0, Number(item.unitCost) || 0);
      const lineTotal = item.totalCost !== undefined && Number.isFinite(Number(item.totalCost))
        ? Math.max(0, Number(item.totalCost))
        : qty * cost;
      return sum + lineTotal;
    }, 0),
  );
  const discount = round2(Math.max(0, Number(params.discount) || 0));
  const tax = round2(Math.max(0, Number(params.tax) || 0));
  const shippingCost = round2(Math.max(0, Number(params.shippingCost) || 0));
  const grandTotal = round2(Math.max(0, subtotal - discount + tax + shippingCost));
  return { subtotal, discount, tax, shippingCost, grandTotal };
}

/** Converts a purchase line's ordered qty & unit cost into base-unit quantity & base-unit cost. */
export function resolvePurchaseLineBaseUnits(item: Pick<PurchaseLineInput, 'quantityOrdered' | 'quantityReceived' | 'unitMultiplier' | 'unitCost'>) {
  const multiplier = normalizeMultiplier(item.unitMultiplier);
  const rawQty = Math.max(0, Number(item.quantityOrdered) || 0);
  const baseQty = round4(rawQty * multiplier);
  const rawUnitCost = Math.max(0, Number(item.unitCost) || 0);
  const baseUnitCost = multiplier > 1 ? round2(rawUnitCost / multiplier) : round2(rawUnitCost);
  return { multiplier, baseQty, baseUnitCost };
}

/**
 * Builds deterministic product patches when a Purchase Order is marked `received`
 * (either immediately upon creation or later via "Mark as Received & Restock").
 *
 * Multiple lines referencing the same product (e.g. 2 different expiry batches of
 * Diclofenac on the same supplier invoice!) are folded sequentially so BOTH batches
 * are preserved and stock accumulates accurately.
 */
export function buildPurchaseReceivePatches(params: {
  items: ReadonlyArray<PurchaseLineInput>;
  products: ReadonlyArray<Product>;
  poNumber?: string;
  autoRestock?: boolean;
  autoUpdateCost?: boolean;
  autoUpdateSellingPrice?: boolean;
  now?: Date;
}): ProductRestockPatch[] {
  const autoRestock = params.autoRestock !== false;
  const autoUpdateCost = params.autoUpdateCost !== false;
  const autoUpdateSellingPrice = params.autoUpdateSellingPrice !== false;
  const now = params.now || new Date();

  const productById = new Map<string, Product>();
  for (const p of params.products || []) {
    if (p?.id) productById.set(p.id, p);
  }

  // Track rolling virtual product state so two lines for the same product on one
  // invoice (e.g. 20 packs exp 2028 + 30 packs exp 2029) fold cleanly together.
  const rollingState = new Map<string, {
    product: Product;
    stockDelta: number;
    updates: Partial<Product> & Record<string, any>;
  }>();

  for (const item of params.items || []) {
    if (!item?.productId) continue;
    const existingEntry = rollingState.get(item.productId);
    const liveProduct = existingEntry?.product || productById.get(item.productId);
    if (!liveProduct) continue;

    const { baseQty, baseUnitCost } = resolvePurchaseLineBaseUnits(item);
    const normalizedExpiry = toExpiryIsoDate(item.expiryDate);
    const trimmedBatch = item.batchNumber?.trim() || undefined;
    const updates: Partial<Product> & Record<string, any> = existingEntry ? { ...existingEntry.updates } : {};
    let nextProduct: Product = { ...liveProduct };
    let addedDelta = 0;

    if (autoRestock && baseQty > 0) {
      const shouldTrackBatches =
        Boolean(normalizedExpiry) ||
        Boolean(trimmedBatch) ||
        hasActiveBatches(liveProduct) ||
        Boolean(toExpiryIsoDate(liveProduct.expiryDate));

      if (shouldTrackBatches) {
        const batchRes = addBatchToProduct({
          product: liveProduct,
          quantity: baseQty,
          expiryDate: normalizedExpiry,
          batchNumber: trimmedBatch || (normalizedExpiry && params.poNumber ? params.poNumber : undefined),
          costPrice: baseUnitCost > 0 ? baseUnitCost : liveProduct.costPrice,
          now,
        });
        updates.stock = batchRes.nextStock;
        updates.batches = batchRes.nextBatches;
        if (batchRes.nextExpiryDate !== null) {
          updates.expiryDate = batchRes.nextExpiryDate;
        }
        nextProduct = {
          ...nextProduct,
          stock: batchRes.nextStock,
          batches: batchRes.nextBatches,
          ...(batchRes.nextExpiryDate !== null ? { expiryDate: batchRes.nextExpiryDate } : {}),
        };
      } else {
        const nextStock = round4((Number(liveProduct.stock) || 0) + baseQty);
        updates.stock = nextStock;
        nextProduct = { ...nextProduct, stock: nextStock };
      }
      addedDelta = baseQty;
    }

    if (autoUpdateCost && baseUnitCost > 0) {
      updates.costPrice = baseUnitCost;
      nextProduct.costPrice = baseUnitCost;
    }

    if (autoUpdateSellingPrice) {
      const nextSelling = Number(item.sellingPrice);
      if (Number.isFinite(nextSelling) && nextSelling > 0) {
        const rounded = round2(nextSelling);
        updates.price = rounded;
        nextProduct.price = rounded;
      }
      const nextWholesale = Number(item.wholesalePrice);
      if (Number.isFinite(nextWholesale) && nextWholesale > 0) {
        const roundedWholesale = round2(nextWholesale);
        updates.wholesalePrice = roundedWholesale;
        nextProduct.wholesalePrice = roundedWholesale;
      }
    }

    if (Object.keys(updates).length > 0) {
      rollingState.set(item.productId, {
        product: nextProduct,
        stockDelta: round4((existingEntry?.stockDelta || 0) + addedDelta),
        updates,
      });
    }
  }

  return Array.from(rollingState.entries()).map(([productId, entry]) => ({
    productId,
    productName: entry.product.name,
    stockDelta: entry.stockDelta,
    nextStock: Number(entry.product.stock) || 0,
    updates: entry.updates,
  }));
}

/**
 * Computes deterministic product reversals when a `received` Purchase Order is deleted.
 * Removes stock from the matching expiry/batch lot first (when present), falling back
 * to FEFO deduction so `product.batches` and `product.expiryDate` never drift out of sync.
 */
export function buildPurchaseDeleteReversalPatches(params: {
  items: ReadonlyArray<PurchaseLineInput>;
  products: ReadonlyArray<Product>;
  poNumber?: string;
}): ProductRestockPatch[] {
  const productById = new Map<string, Product>();
  for (const p of params.products || []) {
    if (p?.id) productById.set(p.id, p);
  }

  const rollingState = new Map<string, {
    product: Product;
    stockDelta: number;
    updates: Partial<Product> & Record<string, any>;
  }>();

  for (const item of params.items || []) {
    if (!item?.productId) continue;
    const existingEntry = rollingState.get(item.productId);
    const liveProduct = existingEntry?.product || productById.get(item.productId);
    if (!liveProduct) continue;

    const multiplier = normalizeMultiplier(item.unitMultiplier);
    const qtyRaw = Number(item.quantityReceived) || Number(item.quantityOrdered) || 0;
    const baseQty = round4(Math.max(0, qtyRaw * multiplier));
    if (baseQty <= 0) continue;

    const currentStock = Number(liveProduct.stock) || 0;
    const nextStock = round4(currentStock - baseQty);
    const updates: Partial<Product> & Record<string, any> = existingEntry ? { ...existingEntry.updates } : {};
    let nextProduct: Product = { ...liveProduct, stock: nextStock };
    updates.stock = nextStock;

    if (hasActiveBatches(liveProduct)) {
      const normalizedExpiry = toExpiryIsoDate(item.expiryDate);
      const targetBatch = (item.batchNumber?.trim() || (normalizedExpiry && params.poNumber ? params.poNumber : '')).toLowerCase();
      let remaining = baseQty;
      const cloned: ProductBatch[] = normalizeProductBatches(liveProduct.batches).map((b) => ({ ...b }));

      // First try reducing from the exact batch/expiry added by this PO
      for (let i = cloned.length - 1; i >= 0 && remaining > 0; i--) {
        const b = cloned[i];
        const expiryMatch = normalizedExpiry ? b.expiryDate === normalizedExpiry : false;
        const lotMatch = targetBatch ? (b.batchNumber || '').toLowerCase() === targetBatch : false;
        if ((normalizedExpiry && expiryMatch && (!targetBatch || lotMatch)) || (!normalizedExpiry && targetBatch && lotMatch)) {
          const take = Math.min(b.quantity, remaining);
          b.quantity = round4(b.quantity - take);
          remaining = round4(remaining - take);
        }
      }

      let finalBatches = normalizeProductBatches(cloned);
      if (remaining > 0 && finalBatches.length > 0) {
        const remainingBatchSum = round4(finalBatches.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0));
        const deducted = deductBatchesFEFO({
          product: { ...liveProduct, stock: remainingBatchSum, batches: finalBatches },
          quantitySold: remaining,
        });
        finalBatches = deducted.nextBatches;
      }

      const nextExpiry = finalBatches.find((b) => b.expiryDate)?.expiryDate ?? null;
      updates.batches = finalBatches;
      updates.expiryDate = nextExpiry;
      nextProduct = { ...nextProduct, batches: finalBatches, expiryDate: nextExpiry };
    }

    rollingState.set(item.productId, {
      product: nextProduct,
      stockDelta: round4((existingEntry?.stockDelta || 0) - baseQty),
      updates,
    });
  }

  return Array.from(rollingState.entries()).map(([productId, entry]) => ({
    productId,
    productName: entry.product.name,
    stockDelta: entry.stockDelta,
    nextStock: Number(entry.product.stock) || 0,
    updates: entry.updates,
  }));
}

/**
 * Computes exact net product patches when editing an already-`received` Purchase Order:
 * conceptually reverses the old lines onto a virtual product snapshot and applies the
 * edited lines on top, producing ONE clean final patch per affected product with zero
 * double-counting.
 */
export function buildPurchaseEditPatches(params: {
  previousItems: ReadonlyArray<PurchaseLineInput>;
  nextItems: ReadonlyArray<PurchaseLineInput>;
  products: ReadonlyArray<Product>;
  poNumber?: string;
  previousAutoRestock?: boolean;
  autoRestock?: boolean;
  autoUpdateCost?: boolean;
  autoUpdateSellingPrice?: boolean;
  now?: Date;
}): ProductRestockPatch[] {
  const autoRestock = params.autoRestock !== false;
  const previousAutoRestock = params.previousAutoRestock ?? autoRestock;
  const virtualProducts = new Map<string, Product>();
  for (const p of params.products || []) {
    if (p?.id) virtualProducts.set(p.id, { ...p, batches: p.batches ? p.batches.map((b) => ({ ...b })) : undefined });
  }

  const originalStock = new Map<string, number>();
  for (const p of params.products || []) {
    if (p?.id) originalStock.set(p.id, Number(p.stock) || 0);
  }

  const mergedPatches = new Map<string, ProductRestockPatch>();

  if (previousAutoRestock) {
    const reversals = buildPurchaseDeleteReversalPatches({
      items: params.previousItems,
      products: Array.from(virtualProducts.values()),
      poNumber: params.poNumber,
    });
    for (const rev of reversals) {
      const vp = virtualProducts.get(rev.productId);
      if (vp) {
        virtualProducts.set(rev.productId, { ...vp, ...rev.updates });
      }
      mergedPatches.set(rev.productId, rev);
    }
  }

  const additions = buildPurchaseReceivePatches({
    items: params.nextItems,
    products: Array.from(virtualProducts.values()),
    poNumber: params.poNumber,
    autoRestock,
    autoUpdateCost: params.autoUpdateCost,
    autoUpdateSellingPrice: params.autoUpdateSellingPrice,
    now: params.now,
  });

  for (const add of additions) {
    const prev = mergedPatches.get(add.productId);
    const orig = originalStock.get(add.productId) ?? 0;
    const finalUpdates = { ...(prev?.updates || {}), ...add.updates };
    const finalStock = finalUpdates.stock !== undefined ? Number(finalUpdates.stock) : orig;
    mergedPatches.set(add.productId, {
      productId: add.productId,
      productName: add.productName,
      stockDelta: round4(finalStock - orig),
      nextStock: finalStock,
      updates: finalUpdates,
    });
  }

  return Array.from(mergedPatches.values());
}

/** Computes margin percentage cleanly (`((sell - cost) / cost) * 100`) or `null` when cost <= 0. */
export function computeUnitMarginPercent(cost: number, sellingPrice?: number): number | null {
  const c = Number(cost) || 0;
  const s = Number(sellingPrice) || 0;
  if (c <= 0 || s <= 0) return null;
  return Math.round(((s - c) / c) * 100);
}
