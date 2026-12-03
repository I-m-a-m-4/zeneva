import type { CartItem, Customer, PricingTier, Product } from '@/types';

export interface UomConversion {
  unitName: string;
  multiplier: number;
  price?: number;
  wholesalePrice?: number;
  barcode?: string;
}

const finiteNum = (v: unknown): number | null => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Normalizes any UoM multiplier to a positive finite number (minimum 1).
 * A missing, zero, negative, or non-finite multiplier always falls back to 1.
 */
export function normalizeMultiplier(multiplier: unknown): number {
  const n = finiteNum(multiplier);
  if (n === null || n <= 0) return 1;
  return n;
}

/**
 * Parses an optional UoM or wholesale price override from form inputs or legacy persisted data.
 *
 * Empty strings (`""`), `null`, `undefined`, `NaN`, and `<= 0` all become `undefined`
 * so the unit falls back cleanly to its auto-calculated or retail price instead of
 * silently coercing blank inputs into `0` (free items/packs).
 */
export function sanitizeOptionalUomPrice(price: unknown): number | undefined {
  const n = finiteNum(price);
  if (n === null || n <= 0) return undefined;
  return n;
}

/**
 * Cleans a product's UoM conversion list before saving to Firestore/SQLite.
 * Strips undefined/empty optional fields so Firestore never receives `undefined`
 * and blank retail/wholesale prices never coerce to `0`.
 */
export function sanitizeUomConversions(
  conversions?: Array<Partial<UomConversion>> | null,
): UomConversion[] {
  if (!Array.isArray(conversions)) return [];
  const seen = new Set<string>();
  const out: UomConversion[] = [];

  for (const row of conversions) {
    if (!row) continue;
    const unitName = String(row.unitName ?? '').trim();
    if (!unitName) continue;

    const dedupeKey = unitName.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const multiplier = Math.max(1, normalizeMultiplier(row.multiplier));
    const cleanPrice = sanitizeOptionalUomPrice(row.price);
    const cleanWholesalePrice = sanitizeOptionalUomPrice(row.wholesalePrice);
    const cleanBarcode = String(row.barcode ?? '').trim();

    const entry: UomConversion = { unitName, multiplier };
    if (cleanPrice !== undefined) entry.price = cleanPrice;
    if (cleanWholesalePrice !== undefined) entry.wholesalePrice = cleanWholesalePrice;
    if (cleanBarcode) entry.barcode = cleanBarcode;
    out.push(entry);
  }

  return out;
}

/**
 * Resolves the official catalog selling price for a sold unit (e.g., 1 Pack = 10 Sachets).
 *
 * - If an explicit positive UoM price is configured (e.g., bulk pack discount ₦1,800),
 *   returns that explicit price.
 * - Otherwise returns `basePrice * multiplier` (e.g., ₦200 × 10 = ₦2,000).
 * - Protects against legacy Firestore rows where a blank price was coerced to `0`.
 */
export function resolveUomPrice(
  basePrice: unknown,
  multiplier: unknown,
  explicitUnitPrice?: unknown,
): number {
  const safeBase = Math.max(0, finiteNum(basePrice) ?? 0);
  const safeMult = normalizeMultiplier(multiplier);
  const cleanExplicit = sanitizeOptionalUomPrice(explicitUnitPrice);
  if (cleanExplicit !== undefined) return cleanExplicit;
  return safeBase * safeMult;
}

/**
 * Resolves the base-unit selling price for the chosen pricing tier (`retail` vs `wholesale`).
 * Falls back cleanly to retail `price` when a product has no wholesale price configured.
 */
export function resolveBasePriceForTier(
  product: Pick<Product, 'price' | 'wholesalePrice'> | null | undefined,
  tier: PricingTier = 'retail',
): number {
  if (!product) return 0;
  if (tier === 'wholesale') {
    const ws = sanitizeOptionalUomPrice(product.wholesalePrice);
    if (ws !== undefined) return ws;
  }
  return Math.max(0, finiteNum(product.price) ?? 0);
}

/**
 * Returns true when a product (or specific UoM unit) has a dedicated wholesale price configured.
 */
export function hasWholesalePrice(
  product: Pick<Product, 'wholesalePrice' | 'uomConversions'> | null | undefined,
  unitName?: string | null,
): boolean {
  if (!product) return false;
  if (unitName) {
    const conv = findUomConversion(product, unitName);
    if (sanitizeOptionalUomPrice(conv?.wholesalePrice) !== undefined) return true;
  }
  return sanitizeOptionalUomPrice(product.wholesalePrice) !== undefined;
}

/**
 * Resolves the unit cost for a sold unit from the product's per-base-unit cost.
 * Example: ₦150 per Sachet × 10 Sachets/Pack = ₦1,500 per Pack.
 */
export function resolveUomCost(
  baseCostPrice: unknown,
  multiplier: unknown,
): number {
  const safeCost = Math.max(0, finiteNum(baseCostPrice) ?? 0);
  return safeCost * normalizeMultiplier(multiplier);
}

/**
 * Finds a matching UoM conversion on a product by unit name (exact first, then
 * case-insensitive trimmed match).
 */
export function findUomConversion(
  product: Pick<Product, 'uomConversions'> | null | undefined,
  unitName?: string | null,
): UomConversion | undefined {
  if (!unitName || !Array.isArray(product?.uomConversions)) return undefined;
  const exact = product.uomConversions.find((u) => u.unitName === unitName);
  if (exact) return exact;
  const lower = unitName.trim().toLowerCase();
  return product.uomConversions.find((u) => u.unitName?.trim().toLowerCase() === lower);
}

/**
 * Resolves the official shelf/list price for a product in the chosen unit and pricing tier.
 * Always returns the per-sold-unit catalog price (never the per-sachet price for a Pack).
 *
 * Wholesale cascade for a Pack (`unitName` set):
 *   1. Explicit `conversion.wholesalePrice` (if > 0)
 *   2. Product `wholesalePrice * multiplier` (if product.wholesalePrice > 0)
 *   3. Fallback to retail Pack price (`conversion.price` or `product.price * multiplier`)
 */
export function resolveCatalogUnitPrice(
  product: Pick<Product, 'price' | 'wholesalePrice' | 'uomConversions'> | null | undefined,
  unitName?: string | null,
  multiplier?: unknown,
  tier: PricingTier = 'retail',
): number {
  if (!product) return 0;
  if (!unitName) return resolveBasePriceForTier(product, tier);

  const conv = findUomConversion(product, unitName);
  const mult = normalizeMultiplier(multiplier ?? conv?.multiplier ?? 1);

  if (tier === 'wholesale') {
    const explicitWs = sanitizeOptionalUomPrice(conv?.wholesalePrice);
    if (explicitWs !== undefined) return explicitWs;

    const baseWs = sanitizeOptionalUomPrice(product.wholesalePrice);
    if (baseWs !== undefined) return baseWs * mult;
  }

  return resolveUomPrice(product.price, mult, conv?.price);
}

/**
 * Pure cart re-pricing helper when toggling POS between Retail and Wholesale mode.
 *
 * - Re-prices every non-manually-overridden cart line to its official catalog price
 *   for `nextTier` (keeping `isPriceOverride: false` so no false override badges appear).
 * - Preserves any cashier's manual price override (`isPriceOverride: true`) intact,
 *   while updating its reference `originalPrice` and `priceTier` to `nextTier`.
 */
export function repriceCartForTier(
  cart: CartItem[],
  products: Product[] | null | undefined,
  nextTier: PricingTier,
): CartItem[] {
  const byId = new Map<string, Product>((products || []).filter(Boolean).map((p) => [p.id, p]));

  return cart.map((item) => {
    const master = byId.get(item.product.id) ?? item.product;
    const mult = normalizeMultiplier(item.multiplier);
    const nextCatalogPrice = resolveCatalogUnitPrice(master, item.unit, mult, nextTier);

    if (item.isPriceOverride) {
      return {
        ...item,
        priceTier: nextTier,
        originalPrice: nextCatalogPrice,
      };
    }

    return {
      ...item,
      priceTier: nextTier,
      originalPrice: nextCatalogPrice,
      isPriceOverride: false,
      product: {
        ...master,
        price: nextCatalogPrice,
      },
    };
  });
}

const WHOLESALE_TAG_PATTERN = /\b(wholesale|wholesaler|distributor|reseller|dealer|bulk)\b/i;

/**
 * Returns true when a customer carries a wholesale/distributor tag (e.g., `tags: ['wholesale']`).
 */
export function isWholesaleCustomer(
  customer: Pick<Customer, 'tags'> | null | undefined,
): boolean {
  if (!customer || !Array.isArray(customer.tags) || customer.tags.length === 0) return false;
  return customer.tags.some((tag) => WHOLESALE_TAG_PATTERN.test(String(tag ?? '').trim()));
}

/**
 * Resolves the number of base units moved by a receipt line (`quantity * multiplier`).
 * Example: 2 Packs (multiplier 10) = 20 Sachets.
 */
export function resolveBaseUnitsSold(line: {
  quantity?: unknown;
  multiplier?: unknown;
  unitMultiplier?: unknown;
} | null | undefined): number {
  if (!line) return 0;
  const qty = Math.max(0, finiteNum(line.quantity) ?? 0);
  const mult = normalizeMultiplier(line.multiplier ?? line.unitMultiplier ?? 1);
  return qty * mult;
}

/**
 * Resolves the cost *per sold unit* for a receipt line (e.g., per Pack when sold by Pack,
 * per Sachet when sold by Sachet), so `cost * line.quantity` equals true line COGS.
 *
 * Handles three cases safely:
 * 1. Modern receipts stamped with `unitCostIncludesMultiplier: true`: uses `line.costPrice` directly.
 * 2. Legacy UoM receipts (`multiplier > 1`) recorded before the UoM cost fix where `line.costPrice`
 *    stored the single base-unit cost (`product.costPrice`): scales by `multiplier` so historical
 *    profit/margin reports stop showing 10× inflated profit on packs.
 * 3. Receipts missing `line.costPrice`: falls back to `product.costPrice * multiplier`.
 */
export function resolveReceiptLineUnitCost(
  line: {
    costPrice?: unknown;
    multiplier?: unknown;
    unitMultiplier?: unknown;
    unitCostIncludesMultiplier?: boolean;
  } | null | undefined,
  product: Pick<Product, 'costPrice'> | null | undefined,
  opts: { treatZeroAsMissing?: boolean } = {},
): number | null {
  const mult = normalizeMultiplier(line?.multiplier ?? line?.unitMultiplier ?? 1);
  const lineCost = finiteNum(line?.costPrice);
  const productCost = finiteNum(product?.costPrice);

  const hasUsableLineCost =
    lineCost !== null && (opts.treatZeroAsMissing ? lineCost > 0 : lineCost >= 0);

  if (hasUsableLineCost && lineCost !== null) {
    if (
      mult > 1 &&
      line?.unitCostIncludesMultiplier !== true &&
      lineCost > 0 &&
      productCost !== null &&
      productCost > 0 &&
      Math.abs(lineCost - productCost) < 0.001
    ) {
      return lineCost * mult;
    }
    return lineCost;
  }

  const hasUsableProductCost =
    productCost !== null && (opts.treatZeroAsMissing ? productCost > 0 : productCost >= 0);

  if (hasUsableProductCost && productCost !== null) {
    return productCost * mult;
  }

  return null;
}

/**
 * Canonical cart-line identifier shared across `addToCart`, `removeFromCart`,
 * `updateQuantity`, `updateCartItemPrice`, and the POS cart UI.
 */
export function getCartItemId(item: {
  product: { id: string };
  unit?: string;
  selectedSerialNumber?: string;
}): string {
  if (item.selectedSerialNumber && item.unit) {
    return `${item.product.id}-${item.unit}-${item.selectedSerialNumber}`;
  }
  if (item.selectedSerialNumber) {
    return `${item.product.id}-${item.selectedSerialNumber}`;
  }
  if (item.unit) {
    return `${item.product.id}-${item.unit}`;
  }
  return item.product.id;
}

/**
 * Total base units requested across ALL cart lines sharing the same `productId`
 * (e.g., 1 Pack [10] + 5 Sachets [5] = 15 Sachets).
 * Pass `excludeCartItemId` when calculating the new total for an in-place quantity edit.
 */
export function getProductCartBaseUnits(
  cart: CartItem[],
  productId: string,
  excludeCartItemId?: string,
): number {
  let total = 0;
  for (const item of cart) {
    if (item.product.id !== productId) continue;
    if (excludeCartItemId && getCartItemId(item) === excludeCartItemId) continue;
    total += (Number(item.quantity) || 0) * normalizeMultiplier(item.multiplier);
  }
  return total;
}

/**
 * Prepares inherited UoM conversions for a child variant created from a parent template.
 *
 * - Keeps unit names and multipliers (e.g., Pack = 10 Sachets).
 * - Drops parent-specific barcodes (each dosage pack has its own barcode).
 * - If the child variant has a different base price than the parent (e.g., 500mg vs 250mg),
 *   clears the parent's hardcoded retail & wholesale pack prices so the child auto-calculates
 *   from its own base price instead of accidentally underpricing a higher-dosage variant.
 */
export function resolveVariantUomConversions(
  parentBasePrice: number,
  variantBasePrice: number,
  parentUoms?: Array<Partial<UomConversion>> | null,
): UomConversion[] | undefined {
  const clean = sanitizeUomConversions(parentUoms);
  if (clean.length === 0) return undefined;

  const sameBasePrice = Math.abs((Number(parentBasePrice) || 0) - (Number(variantBasePrice) || 0)) < 0.001;
  return clean.map((u) => {
    const entry: UomConversion = {
      unitName: u.unitName,
      multiplier: u.multiplier,
    };
    if (sameBasePrice) {
      if (u.price !== undefined) entry.price = u.price;
      if (u.wholesalePrice !== undefined) entry.wholesalePrice = u.wholesalePrice;
    }
    return entry;
  });
}

/**
 * Formats a base-unit stock count into a human-friendly grouped breakdown for
 * products with larger units (e.g., `124` Sachets with `Pack = 10` → `"12 Pack + 4 Sachet"`).
 *
 * Returns `null` when the product has no conversions (`multiplier > 1`), when stock is
 * `<= 0`, or when stock is smaller than the smallest larger unit (so raw base units are clearest).
 */
export function formatStockBreakdown(
  stock: unknown,
  baseUnit?: string | null,
  uomConversions?: UomConversion[] | null,
): string | null {
  const qty = Math.floor(finiteNum(stock) ?? 0);
  if (qty <= 0 || !Array.isArray(uomConversions) || uomConversions.length === 0) {
    return null;
  }

  const valid = uomConversions
    .filter((u) => u && u.unitName?.trim() && normalizeMultiplier(u.multiplier) > 1)
    .map((u) => ({
      unitName: u.unitName.trim(),
      multiplier: Math.floor(normalizeMultiplier(u.multiplier)),
    }))
    .filter((u) => u.multiplier > 1)
    .sort((a, b) => b.multiplier - a.multiplier);

  if (valid.length === 0) return null;

  const smallestMult = valid[valid.length - 1].multiplier;
  if (qty < smallestMult) return null;

  let remaining = qty;
  const parts: string[] = [];

  for (const conv of valid) {
    if (remaining >= conv.multiplier) {
      const whole = Math.floor(remaining / conv.multiplier);
      remaining = remaining % conv.multiplier;
      parts.push(`${whole} ${conv.unitName}`);
    }
  }

  if (parts.length === 0) return null;

  if (remaining > 0) {
    const baseLabel = baseUnit?.trim() || 'unit';
    return `${parts.join(', ')} + ${remaining} ${baseLabel}`;
  }

  return parts.join(', ');
}

/**
 * Looks up a product (or specific UoM pack barcode) from a barcode / SKU scan.
 * Checks UoM-specific barcodes first so scanning a Pack box adds 1 Pack directly.
 */
export function findProductByScanCode(
  products: Product[] | null | undefined,
  rawCode: string,
): { product: Product; uom: UomConversion | null } | null {
  const code = rawCode.trim();
  if (!code || !Array.isArray(products) || products.length === 0) return null;
  const lower = code.toLowerCase();

  // 1. Check UoM-level barcodes first (e.g., barcode printed on a Pack/Box)
  for (const product of products) {
    if (!product || !Array.isArray(product.uomConversions)) continue;
    for (const uom of product.uomConversions) {
      if (uom.barcode && uom.barcode.trim().toLowerCase() === lower) {
        return { product, uom };
      }
    }
  }

  // 2. Check product barcode or SKU
  const direct = products.find(
    (p) =>
      p &&
      ((p.barcode && p.barcode.trim().toLowerCase() === lower) ||
        (p.sku && p.sku.trim().toLowerCase() === lower)),
  );
  if (direct) return { product: direct, uom: null };

  return null;
}

/**
 * Formats a product display name with its sold unit suffix (e.g., "Paracetamol (Pack)")
 * without duplicating the suffix if already present.
 */
export function formatCartItemDisplayName(name: string, unit?: string | null): string {
  if (!unit || !unit.trim()) return name;
  const cleanUnit = unit.trim();
  if (name.endsWith(`(${cleanUnit})`)) return name;
  return `${name} (${cleanUnit})`;
}
