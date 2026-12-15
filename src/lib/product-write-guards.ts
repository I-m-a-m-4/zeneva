/**
 * Pure, testable product write guards shared between production POS/UI code
 * and the Stress Test Lab (`scripts/stress-test-lab/cases/stale-edit-overwrite-guard.ts`).
 *
 * Prevents stale multi-device form snapshots and cached stock figures from
 * silently clobbering concurrent cashier sales or later price edits.
 */
import {
  addBatchToProduct,
  deductBatchesFEFO,
  hasActiveBatches,
  restoreBatchesOnReturn,
  toExpiryIsoDate,
} from '@/lib/batches';

function toComparableMs(val: any): number | null {
  if (!val) return null;
  if (val instanceof Date) {
    const t = val.getTime();
    return Number.isNaN(t) ? null : t;
  }
  if (typeof val?.toMillis === 'function') {
    const t = val.toMillis();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof val?.toDate === 'function') {
    const t = val.toDate()?.getTime?.();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof val?.seconds === 'number') {
    return val.seconds * 1000 + Math.round((val.nanoseconds || 0) / 1e6);
  }
  return null;
}

function areFieldValuesEqual(nextVal: any, prevVal: any): boolean {
  if (nextVal === prevVal) return true;
  if (nextVal === '' && (prevVal === undefined || prevVal === null)) return true;
  if (nextVal === false && prevVal === undefined) return true;
  if (Array.isArray(nextVal) && nextVal.length === 0 && (prevVal === undefined || prevVal === null)) {
    return true;
  }

  const nextMs = toComparableMs(nextVal);
  const prevMs = toComparableMs(prevVal);
  if (nextMs !== null && prevMs !== null) {
    return Math.abs(nextMs - prevMs) < 1000;
  }

  if (typeof nextVal === 'object' && nextVal !== null) {
    try {
      return JSON.stringify(nextVal) === JSON.stringify(prevVal ?? null);
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Returns ONLY the non-stock fields that genuinely changed relative to `prevProduct`.
 * Always strips `stock` so callers cannot accidentally include an absolute cached
 * stock figure inside a regular `update-product` payload.
 */
export function diffChangedProductFields(
  prevProduct: Record<string, any> | null | undefined,
  candidateValues: Record<string, any>,
): Record<string, any> {
  const changed: Record<string, any> = {};
  const prev = prevProduct || {};

  for (const [key, val] of Object.entries(candidateValues)) {
    if (key === 'stock' || val === undefined) continue;
    if (key === 'expiryDate') {
      const nextIso = toExpiryIsoDate(val);
      const prevIso = toExpiryIsoDate(prev[key]);
      if (nextIso === prevIso) continue;
    }
    if (!areFieldValuesEqual(val, prev[key])) {
      changed[key] = val;
    }
  }

  if (typeof changed.name === 'string' && changed.name.trim()) {
    changed.lowercaseName = changed.name.toLowerCase();
  }

  return changed;
}

export interface QueuedProductUpdateResolution {
  /** Fields safe to write to Firestore (never includes `updatedAt`; caller stamps serverTimestamp). */
  fieldsToWrite: Record<string, any>;
  /** True when a stale multi-field form snapshot tried to overwrite newer server stock. */
  droppedStaleStock: boolean;
  /** The absolute stock written to Firestore, or `undefined` if stock was not written. */
  appliedStock: number | undefined;
  /** True stock delta (`appliedStock - liveStock`) for `inventory_transactions`, or `0` if none. */
  ledgerDiff: number;
  /** Firestore's live stock prior to this update. */
  liveStock: number;
}

/**
 * Resolves a queued `update-product` payload against the LIVE Firestore product
 * document inside `runTransaction`:
 *
 * 1. If another device already updated the product AFTER this action was queued
 *    (`serverUpdatedMs > actionTimestampMs + 2000`) AND the payload carries
 *    non-stock fields alongside `stock` (a legacy multi-field full-form dump)
 *    without `forceAbsoluteStock: true`, `stock` is stripped so concurrent sales
 *    cannot be silently erased.
 * 2. When `stock` IS legitimately applied (e.g. Visual Stock Take or forced CSV
 *    import), computes `ledgerDiff = newStock - liveStock` against Firestore's
 *    live count — never against a stale local cache.
 */
export function resolveQueuedProductUpdate(params: {
  actionValues: Record<string, any>;
  actionTimestampMs?: number;
  serverProduct: Record<string, any>;
  forceAbsoluteStock?: boolean;
}): QueuedProductUpdateResolution {
  const values = params.actionValues || {};
  const liveStock = Number(params.serverProduct?.stock) || 0;
  const serverUpdatedMs = toComparableMs(params.serverProduct?.updatedAt) || 0;
  const actionCreatedMs = Number(params.actionTimestampMs || 0);

  if (values.stock === undefined) {
    return {
      fieldsToWrite: { ...values },
      droppedStaleStock: false,
      appliedStock: undefined,
      ledgerDiff: 0,
      liveStock,
    };
  }

  const nonStockKeys = Object.keys(values).filter((k) => k !== 'stock' && k !== 'updatedAt');
  const isStaleMultiFieldWrite =
    actionCreatedMs > 0 &&
    serverUpdatedMs > actionCreatedMs + 2000 &&
    nonStockKeys.length > 0 &&
    !params.forceAbsoluteStock;

  if (isStaleMultiFieldWrite) {
    const { stock: _dropped, ...safeValues } = values;
    return {
      fieldsToWrite: safeValues,
      droppedStaleStock: true,
      appliedStock: undefined,
      ledgerDiff: 0,
      liveStock,
    };
  }

  const newStock = Number(values.stock) || 0;
  return {
    fieldsToWrite: { ...values, stock: newStock },
    droppedStaleStock: false,
    appliedStock: newStock,
    ledgerDiff: newStock - liveStock,
    liveStock,
  };
}

/**
 * Pure optimistic overlay of pending `queuedActions` onto the merged product list.
 * Used by `POSProvider.allProducts` AND tested directly in the Stress Test Lab so
 * offline `adjust-stock`, `complete-sale`, `update-product`, `bulk-update-products`,
 * `add-product`, and `delete-product` always compose cleanly on-screen.
 */
export function applyQueuedProductActions<T extends { id: string; stock?: number; [key: string]: any }>(
  baseProducts: T[],
  queuedActions: Array<{ type: string; payload?: any }>,
): T[] {
  const deletedIds = new Set(
    queuedActions
      .filter((a) => a.type === 'delete-product')
      .flatMap((a) => (Array.isArray(a.payload?.productIds) ? a.payload.productIds : [])),
  );

  const merged: T[] =
    deletedIds.size > 0
      ? baseProducts.filter((p) => !deletedIds.has(p.id)).map((p) => ({ ...p }))
      : baseProducts.map((p) => ({ ...p }));

  for (const action of queuedActions) {
    if (action.type === 'update-product') {
      const idx = merged.findIndex((p) => p.id === action.payload?.productId);
      if (idx !== -1) merged[idx] = { ...merged[idx], ...(action.payload?.values || {}) };
    } else if (action.type === 'adjust-stock') {
      const idx = merged.findIndex((p) => p.id === action.payload?.productId);
      const delta = Number(action.payload?.delta) || 0;
      if (idx !== -1 && delta !== 0) {
        const current = merged[idx];
        const wantsBatch =
          Boolean(action.payload?.batchExpiryDate) ||
          Boolean(action.payload?.batchNumber) ||
          hasActiveBatches(current as any);
        if (wantsBatch && delta > 0) {
          const res = addBatchToProduct({
            product: current as any,
            quantity: delta,
            expiryDate: action.payload?.batchExpiryDate,
            batchNumber: action.payload?.batchNumber,
            costPrice: action.payload?.batchCostPrice,
            batchId: action.payload?.batchId,
          });
          merged[idx] = {
            ...current,
            stock: res.nextStock,
            batches: res.nextBatches,
            expiryDate: res.nextExpiryDate,
          };
        } else if (wantsBatch && delta < 0) {
          const res = deductBatchesFEFO({
            product: current as any,
            quantitySold: Math.abs(delta),
          });
          merged[idx] = {
            ...current,
            stock: res.nextStock,
            batches: res.nextBatches,
            expiryDate: res.nextExpiryDate,
          };
        } else {
          merged[idx] = { ...current, stock: (Number(current.stock) || 0) + delta };
        }
      }
    } else if (action.type === 'bulk-update-products') {
      const ids = Array.isArray(action.payload?.productIds) ? action.payload.productIds : [];
      ids.forEach((id: string) => {
        const idx = merged.findIndex((p) => p.id === id);
        if (idx !== -1) merged[idx] = { ...merged[idx], ...(action.payload?.values || {}) };
      });
    } else if (action.type === 'add-product') {
      if (action.payload?.id && !merged.some((p) => p.id === action.payload.id)) {
        merged.push({ ...action.payload, isOptimistic: true });
      }
    } else if (action.type === 'bulk-add-products') {
      const items = Array.isArray(action.payload?.products) ? action.payload.products : [];
      const existingIds = new Set(merged.map((p) => p.id));
      for (const item of items) {
        if (item?.id && !existingIds.has(item.id)) {
          merged.push({ ...item, isOptimistic: true });
          existingIds.add(item.id);
        }
      }
    } else if (action.type === 'complete-sale') {
      if (action.payload?.receiptData?.stockDeducted !== false) {
        const items = action.payload?.receiptData?.items || action.payload?.items;
        if (Array.isArray(items)) {
          items.forEach((item: any) => {
            const idx = merged.findIndex((p) => p.id === item.productId);
            if (idx !== -1) {
              const mult = Number(item.multiplier || item.unitMultiplier || 1) || 1;
              const qty = (Number(item.quantity) || 0) * mult;
              const current = merged[idx];
              if (qty > 0 && hasActiveBatches(current as any)) {
                const res = deductBatchesFEFO({ product: current as any, quantitySold: qty });
                merged[idx] = {
                  ...current,
                  stock: res.nextStock,
                  batches: res.nextBatches,
                  expiryDate: res.nextExpiryDate,
                };
              } else {
                merged[idx] = { ...current, stock: (Number(current.stock) || 0) - qty };
              }
            }
          });
        }
      }
    } else if (action.type === 'refund-receipt') {
      const restockLines = Array.isArray(action.payload?.restockByProduct)
        ? action.payload.restockByProduct
        : [];
      for (const entry of restockLines) {
        const idx = merged.findIndex((p) => p.id === entry?.productId);
        const units = Number(entry?.baseUnits) || 0;
        if (idx !== -1 && units > 0) {
          const current = merged[idx];
          if (hasActiveBatches(current as any)) {
            const res = restoreBatchesOnReturn({ product: current as any, quantityRestored: units });
            merged[idx] = {
              ...current,
              stock: res.nextStock,
              batches: res.nextBatches,
              expiryDate: res.nextExpiryDate,
            };
          } else {
            merged[idx] = { ...current, stock: (Number(current.stock) || 0) + units };
          }
        }
      }
    }
  }

  return merged;
}

