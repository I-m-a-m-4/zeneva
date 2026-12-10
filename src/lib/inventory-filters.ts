import type { Product } from '@/types';
import { diffChangedProductFields } from '@/lib/product-write-guards';
import { hasActiveBatches, toExpiryIsoDate } from '@/lib/batches';

/**
 * Common retail/pharmacy units offered as quick suggestions in Group Edit
 * alongside whatever custom units the store already uses on its products.
 */
export const COMMON_INVENTORY_UNITS = [
  'Piece',
  'Card',
  'Pack',
  'Sachet',
  'Carton',
  'Bottle',
  'Box',
  'Strip',
  'Tube',
  'Vial',
  'Blister',
  'Ampoule',
  'Roll',
  'Bag',
  'Can',
  'Jar',
  'Kg',
  'Litre',
] as const;

export const UNSET_UNIT_FILTER = '__unset__';

/**
 * Merges configured categories from `business.settings.productCategories` with
 * every category actually used across active products (e.g. imported from Prokip/CSV),
 * deduplicated case-insensitively and sorted alphabetically.
 */
export function extractAvailableCategories(
  products: ReadonlyArray<Product> | null | undefined,
  configuredCategories?: ReadonlyArray<string> | null,
): string[] {
  const seen = new Map<string, string>();
  const add = (raw?: string | null) => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, trimmed);
  };
  (configuredCategories || []).forEach(add);
  (products || []).forEach((p) => {
    if (p && !p.parentId && !p.isArchived) add(p.category);
  });
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Extracts every unique unit (`baseUnit` and `uomConversions[].unitName`)
 * across active products, deduplicated case-insensitively and sorted alphabetically.
 */
export function extractAvailableUnits(
  products: ReadonlyArray<Product> | null | undefined,
): string[] {
  const seen = new Map<string, string>();
  const add = (raw?: string | null) => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, trimmed);
  };
  (products || []).forEach((p) => {
    if (!p || p.parentId || p.isArchived) return;
    add(p.baseUnit);
    if (Array.isArray(p.uomConversions)) {
      for (const u of p.uomConversions) {
        add(u?.unitName);
      }
    }
  });
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Returns true if `product` matches the selected Unit filter:
 * - `'all'` matches everything.
 * - `'__unset__'` matches products with no `baseUnit` and no `uomConversions`.
 * - Any unit label (e.g. `'Card'`, `'Pack'`, `'Sachet'`) matches case-insensitively
 *   against `product.baseUnit` OR any `product.uomConversions[].unitName`.
 */
export function productMatchesUnitFilter(
  product: Pick<Product, 'baseUnit' | 'uomConversions'> | null | undefined,
  unitFilter: string,
): boolean {
  if (!unitFilter || unitFilter === 'all') return true;
  if (!product) return false;

  const base = (product.baseUnit || '').trim().toLowerCase();
  const uoms = Array.isArray(product.uomConversions)
    ? product.uomConversions.map((u) => (u?.unitName || '').trim().toLowerCase()).filter(Boolean)
    : [];

  if (unitFilter === UNSET_UNIT_FILTER) {
    return !base && uoms.length === 0;
  }

  const target = unitFilter.trim().toLowerCase();
  if (!target) return true;
  if (base === target) return true;
  return uoms.includes(target);
}

export interface BulkEditRowDraft {
  category: string;
  baseUnit: string;
  price: number;
  wholesalePrice: string; // empty string = unset/cleared
  costPrice: string; // empty string = unset
  stock: number;
  lowStockThreshold: string;
  expiryDate: string; // YYYY-MM-DD or ''
}

export interface BulkEditPlanItem {
  productId: string;
  productName: string;
  nonStockChanges: Record<string, any>;
  stockDelta: number;
  /** Optional new batch expiry if stock increased and user supplied an expiry date. */
  batchExpiryDate?: string;
}

export function createInitialBulkRowDraft(product: Product): BulkEditRowDraft {
  return {
    category: product.category || '',
    baseUnit: product.baseUnit || '',
    price: Number(product.price) || 0,
    wholesalePrice:
      product.wholesalePrice !== undefined && product.wholesalePrice !== null && Number.isFinite(Number(product.wholesalePrice))
        ? String(product.wholesalePrice)
        : '',
    costPrice:
      product.costPrice !== undefined && product.costPrice !== null && Number.isFinite(Number(product.costPrice))
        ? String(product.costPrice)
        : '',
    stock: Number(product.stock) || 0,
    lowStockThreshold:
      product.lowStockThreshold !== undefined && product.lowStockThreshold !== null && Number.isFinite(Number(product.lowStockThreshold))
        ? String(product.lowStockThreshold)
        : '',
    expiryDate: toExpiryIsoDate(product.expiryDate) || '',
  };
}

/**
 * Computes exact, minimal, concurrency-safe write operations for a Group Edit save:
 * - Non-stock fields go through `diffChangedProductFields` so untouched sibling fields
 *   are NEVER resent and stale form snapshots cannot clobber concurrent edits.
 * - Stock changes are emitted as relative `stockDelta` (`adjust-stock`), never absolute overwrites.
 * - Products with multi-batch FEFO tracking preserve their existing batches instead of
 *   clobbering `expiryDate` from the flat single-date input.
 */
export function buildBulkProductUpdates(
  products: ReadonlyArray<Product>,
  drafts: Record<string, BulkEditRowDraft>,
  options?: { isWholesaleEnabled?: boolean; canViewCostPrice?: boolean },
): BulkEditPlanItem[] {
  const isWholesaleEnabled = options?.isWholesaleEnabled === true;
  const canViewCostPrice = options?.canViewCostPrice !== false;
  const plan: BulkEditPlanItem[] = [];

  for (const product of products) {
    const draft = drafts[product.id];
    if (!draft) continue;

    const candidate: Record<string, any> = {};

    const cleanCategory = draft.category.trim();
    if (cleanCategory) {
      candidate.category = cleanCategory;
    }

    const cleanBaseUnit = draft.baseUnit.trim();
    if (cleanBaseUnit !== (product.baseUnit || '').trim()) {
      candidate.baseUnit = cleanBaseUnit || null;
    }

    const parsedPrice = Number(draft.price);
    if (Number.isFinite(parsedPrice) && parsedPrice >= 0) {
      candidate.price = parsedPrice;
    }

    if (isWholesaleEnabled) {
      const wsTrim = draft.wholesalePrice.trim();
      if (wsTrim === '') {
        if (product.wholesalePrice !== undefined && product.wholesalePrice !== null) {
          candidate.wholesalePrice = null;
        }
      } else {
        const parsedWs = Number(wsTrim);
        if (Number.isFinite(parsedWs) && parsedWs >= 0) {
          candidate.wholesalePrice = parsedWs;
        }
      }
    }

    if (canViewCostPrice) {
      const cpTrim = draft.costPrice.trim();
      if (cpTrim !== '') {
        const parsedCp = Number(cpTrim);
        if (Number.isFinite(parsedCp) && parsedCp >= 0) {
          candidate.costPrice = parsedCp;
        }
      }
    }

    const lowTrim = draft.lowStockThreshold.trim();
    if (lowTrim !== '') {
      const parsedLow = parseInt(lowTrim, 10);
      if (Number.isFinite(parsedLow) && parsedLow >= 0) {
        candidate.lowStockThreshold = parsedLow;
      }
    }

    const origExpiry = toExpiryIsoDate(product.expiryDate) || '';
    const nextExpiry = toExpiryIsoDate(draft.expiryDate) || '';
    const hasBatches = hasActiveBatches(product);
    const parsedStock = Number.isFinite(Number(draft.stock)) ? Number(draft.stock) : Number(product.stock) || 0;
    const stockDelta = Math.round((parsedStock - (Number(product.stock) || 0)) * 10000) / 10000;

    // If the product is NOT multi-batch and expiryDate changed:
    // - If stock ALSO increased AND there was existing stock with a DIFFERENT expiry date,
    //   route the new expiry date onto the new restock batch (FEFO) instead of overwriting the old stock's date!
    // - Otherwise update product.expiryDate directly.
    let batchExpiryDate: string | undefined;
    if (!hasBatches && nextExpiry !== origExpiry) {
      if (stockDelta > 0 && (Number(product.stock) || 0) > 0 && origExpiry && nextExpiry) {
        batchExpiryDate = nextExpiry;
      } else {
        candidate.expiryDate = nextExpiry || null;
      }
    } else if (hasBatches && stockDelta > 0 && nextExpiry && nextExpiry !== origExpiry) {
      batchExpiryDate = nextExpiry;
    }

    const nonStockChanges = diffChangedProductFields(product as any, candidate);
    if (Object.keys(nonStockChanges).length > 0 || stockDelta !== 0) {
      plan.push({
        productId: product.id,
        productName: product.name,
        nonStockChanges,
        stockDelta,
        ...(batchExpiryDate ? { batchExpiryDate } : {}),
      });
    }
  }

  return plan;
}
