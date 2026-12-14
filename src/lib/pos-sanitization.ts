import type { CartItem, HeldSale } from '@/types';

/**
 * Parses any unknown input into a finite number, falling back when the value is
 * `null`, `undefined`, empty string, `NaN`, or `±Infinity`.
 *
 * Important: `Number(null)` is `0`, and `JSON.stringify(NaN)` produces `null`.
 * Treating `null`/`undefined`/blank explicitly as missing lets callers distinguish
 * a genuinely zero amount from a corrupted/serialized-NaN field (e.g. so a parked
 * sale with `total: null` can recompute its real total from `sale.items`).
 */
export function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function safeFiniteNumber(value: unknown, fallback = 0): number {
  const n = parseFiniteNumber(value);
  return n === null ? fallback : n;
}

export function safeNonNegativeNumber(value: unknown, fallback = 0): number {
  const n = parseFiniteNumber(value);
  if (n === null || n < 0) return fallback;
  return n;
}

/**
 * Computes a guaranteed-finite cart subtotal from any cart array, tolerating
 * corrupted localStorage rows without ever producing `NaN`.
 */
export function computeCartSubtotal(cart: ReadonlyArray<Partial<CartItem>> | null | undefined): number {
  if (!Array.isArray(cart)) return 0;
  let sum = 0;
  for (const item of cart) {
    if (!item || !item.product) continue;
    const price = safeNonNegativeNumber((item.product as any).price, 0);
    const qty = safeNonNegativeNumber(item.quantity, 0);
    sum += price * qty;
  }
  return Number.isFinite(sum) ? sum : 0;
}

/**
 * Cleans cart items hydrated from localStorage or resumed from a parked sale so
 * every item carries a valid product object and finite numeric price & quantity.
 */
export function sanitizeCartItems(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: CartItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<CartItem>;
    if (!item.product || typeof item.product !== 'object' || typeof (item.product as any).id !== 'string') {
      continue;
    }

    const safePrice = safeNonNegativeNumber((item.product as any).price, 0);
    const rawQty = parseFiniteNumber(item.quantity);
    const safeQty = rawQty !== null && rawQty > 0 ? rawQty : 1;
    const rawOriginal = parseFiniteNumber(item.originalPrice);
    const rawCostOverride = parseFiniteNumber(item.costPriceOverride);
    const rawMultiplier = parseFiniteNumber(item.multiplier);

    cleaned.push({
      ...item,
      product: {
        ...item.product,
        price: safePrice,
      },
      quantity: safeQty,
      ...(rawMultiplier !== null && rawMultiplier > 0 ? { multiplier: rawMultiplier } : { multiplier: undefined }),
      ...(rawOriginal !== null && rawOriginal >= 0 ? { originalPrice: rawOriginal } : { originalPrice: undefined }),
      ...(rawCostOverride !== null && rawCostOverride >= 0
        ? { costPriceOverride: rawCostOverride }
        : { costPriceOverride: undefined }),
    } as CartItem);
  }

  return cleaned;
}

/**
 * Resolves a guaranteed-finite total for a parked sale.
 *
 * When a parked sale was saved while `total` was `NaN`, `JSON.stringify` wrote
 * `"total": null` into `localStorage`. On reload, `sale.total` is `null`, so
 * falling back to `computeCartSubtotal(sale.items)` both prevents a crash and
 * recovers the real monetary value of the parked cart.
 */
export function resolveHeldSaleTotal(sale: Partial<HeldSale> | null | undefined): number {
  if (!sale || typeof sale !== 'object') return 0;
  const parsed = parseFiniteNumber(sale.total);
  if (parsed !== null) return parsed;
  return computeCartSubtotal(sale.items);
}

/**
 * Sanitizes the `pos_held_sales` list read from localStorage. Drops null/corrupt
 * rows, repairs `total: null` / `NaN` from `sale.items`, and ensures every entry
 * has a valid `id`, `items` array, finite `total`, and valid `timestamp`.
 */
export function sanitizeHeldSales(raw: unknown, now: () => number = Date.now): HeldSale[] {
  if (!Array.isArray(raw)) return [];
  const out: HeldSale[] = [];

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const sale = entry as Partial<HeldSale>;
    const items = sanitizeCartItems(sale.items);
    const parsedTs = parseFiniteNumber(sale.timestamp);
    const safeTs = parsedTs !== null && parsedTs > 0 ? parsedTs : now();
    const safeId =
      typeof sale.id === 'string' && sale.id.trim().length > 0
        ? sale.id
        : `held-${safeTs}-${i}`;

    out.push({
      id: safeId,
      items,
      customer: sale.customer ?? null,
      timestamp: safeTs,
      total: resolveHeldSaleTotal({ ...sale, items }),
      ...(typeof sale.notes === 'string' && sale.notes ? { notes: sale.notes } : {}),
      ...(typeof sale.branchId === 'string' && sale.branchId ? { branchId: sale.branchId } : {}),
      ...(sale.pricingTier === 'wholesale' || sale.pricingTier === 'retail'
        ? { pricingTier: sale.pricingTier }
        : {}),
    });
  }

  return out;
}
