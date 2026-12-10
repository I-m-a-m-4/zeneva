import type { Product } from '@/types';

/**
 * Pre-normalized search field representation.
 * Computing `norm` and `strip` ONCE when the catalog changes eliminates
 * thousands of per-keystroke regex allocations on large (1,500+ SKU) catalogs.
 */
export interface IndexedSearchField {
  norm: string;
  strip: string;
}

export interface IndexedProductSearch {
  id: string;
  fields: IndexedSearchField[];
}

export interface PreparedSearchQuery {
  raw: string;
  norm: string;
  strip: string;
  tokens: Array<{ norm: string; strip: string }>;
  /** Optional letter/digit split tokens (e.g. "para500" -> ["para", "500"]) for pharmacy drug shorthand. */
  alnumSplitTokens?: string[];
}

const SEP_RE = /[-_/\s.]+/g;
const NON_ALNUM_RE = /[^a-z0-9]/g;

export function normalizeSearchField(text: string | undefined | null): IndexedSearchField | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  const norm = lower.replace(SEP_RE, ' ').trim();
  if (!norm) return null;
  const strip = norm.replace(NON_ALNUM_RE, '');
  return { norm, strip };
}

export function prepareSearchQuery(query: string | undefined | null): PreparedSearchQuery | null {
  if (!query) return null;
  const trimmed = query.trim();
  if (!trimmed) return null;
  const norm = trimmed.toLowerCase().replace(SEP_RE, ' ').trim();
  if (!norm) return null;
  const strip = norm.replace(NON_ALNUM_RE, '');
  const rawTokens = norm.split(' ').filter(Boolean);
  const tokens = rawTokens.map((tok) => ({
    norm: tok,
    strip: tok.replace(NON_ALNUM_RE, ''),
  }));
  // Support pharmacy shorthand like "para500" -> "PARACETAMOL 500MG" or "diclo50" -> "DICLOFENAC-50"
  const splitNorm = norm.replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  const splitParts = splitNorm !== norm ? splitNorm.split(' ').filter(Boolean) : [];
  const alnumSplitTokens = splitParts.length > rawTokens.length ? splitParts : undefined;
  return { raw: trimmed, norm, strip, tokens, alnumSplitTokens };
}

/**
 * Matches a single pre-normalized field against a pre-parsed query.
 * Pure substring scans (`includes`) — zero regex passes, zero allocations.
 */
export function matchIndexedField(
  field: IndexedSearchField,
  query: PreparedSearchQuery,
): boolean {
  if (field.norm.includes(query.norm)) return true;
  if (query.strip.length > 0 && field.strip.includes(query.strip)) return true;
  if (query.tokens.length > 1) {
    let allMatched = true;
    for (let i = 0; i < query.tokens.length; i++) {
      const t = query.tokens[i];
      if (!field.norm.includes(t.norm) && !(t.strip.length > 0 && field.strip.includes(t.strip))) {
        allMatched = false;
        break;
      }
    }
    if (allMatched) return true;
  }
  if (query.alnumSplitTokens && query.alnumSplitTokens.length > 1) {
    for (let i = 0; i < query.alnumSplitTokens.length; i++) {
      const part = query.alnumSplitTokens[i];
      if (!field.norm.includes(part) && !field.strip.includes(part)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/**
 * Builds a Map<productId, IndexedProductSearch> once per catalog snapshot.
 * Indexes name, SKU, barcode, category, UOM barcodes, and active batch numbers.
 */
export function buildProductSearchIndex(
  products: ReadonlyArray<Pick<Product, 'id' | 'name' | 'sku' | 'barcode' | 'category' | 'uomConversions' | 'batches'>> | null | undefined,
): Map<string, IndexedProductSearch> {
  const index = new Map<string, IndexedProductSearch>();
  if (!products || products.length === 0) return index;

  for (let i = 0; i < products.length; i++) {
    const p = products[i];
    if (!p || !p.id) continue;
    const fields: IndexedSearchField[] = [];
    const nameField = normalizeSearchField(p.name);
    if (nameField) fields.push(nameField);
    const skuField = normalizeSearchField(p.sku);
    if (skuField) fields.push(skuField);
    const barcodeField = normalizeSearchField(p.barcode);
    if (barcodeField) fields.push(barcodeField);
    const categoryField = normalizeSearchField(p.category);
    if (categoryField) fields.push(categoryField);

    if (Array.isArray(p.uomConversions) && p.uomConversions.length > 0) {
      for (let j = 0; j < p.uomConversions.length; j++) {
        const bc = p.uomConversions[j]?.barcode;
        if (bc) {
          const uomField = normalizeSearchField(bc);
          if (uomField) fields.push(uomField);
        }
      }
    }

    if (Array.isArray(p.batches) && p.batches.length > 0) {
      for (let j = 0; j < p.batches.length; j++) {
        const lot = p.batches[j]?.batchNumber;
        if (lot) {
          const lotField = normalizeSearchField(lot);
          if (lotField) fields.push(lotField);
        }
      }
    }

    index.set(p.id, { id: p.id, fields });
  }

  return index;
}

export function matchesIndexedProduct(
  index: Map<string, IndexedProductSearch>,
  product: Pick<Product, 'id' | 'name' | 'sku' | 'barcode' | 'category'>,
  query: PreparedSearchQuery,
): boolean {
  const entry = index.get(product.id);
  if (entry) {
    const { fields } = entry;
    for (let i = 0; i < fields.length; i++) {
      if (matchIndexedField(fields[i], query)) return true;
    }
    return false;
  }

  // Fallback for any ad-hoc product not yet in the index (e.g. optimistic item)
  const fallbackTexts = [product.name, product.sku, product.barcode, product.category];
  for (let i = 0; i < fallbackTexts.length; i++) {
    const f = normalizeSearchField(fallbackTexts[i]);
    if (f && matchIndexedField(f, query)) return true;
  }
  return false;
}
