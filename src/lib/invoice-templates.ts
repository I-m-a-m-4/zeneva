import type { InvoiceTemplateId } from '@/types';

export const DEFAULT_INVOICE_TEMPLATE: InvoiceTemplateId = 'classic';

export interface InvoiceTemplateMeta {
  id: InvoiceTemplateId;
  name: string;
  badge?: string;
  tagline: string;
  description: string;
}

export const INVOICE_TEMPLATES: InvoiceTemplateMeta[] = [
  {
    id: 'classic',
    name: 'Classic',
    badge: 'Default',
    tagline: 'Original Zeneva layout',
    description: 'Clean, familiar two-column header with crisp item rows and clear totals — unchanged from your existing default.',
  },
  {
    id: 'modern',
    name: 'Modern Accent',
    tagline: 'Top color bar & soft tinted header',
    description: 'Vibrant brand stripe at the top, tinted summary header with logo support, subtle striped rows, and a highlighted balance box.',
  },
  {
    id: 'minimal',
    name: 'Minimal Studio',
    tagline: 'Editorial whitespace & fine rules',
    description: 'Understated typographic design with micro-uppercase labels, airy padding, and hairline dividers for boutiques and clinics.',
  },
  {
    id: 'executive',
    name: 'Executive Formal',
    tagline: 'Structured grid & signature block',
    description: 'Formal framed masthead, boxed billing metadata, full table gridlines, and authorized signature lines for B2B and wholesale trade.',
  },
  {
    id: 'bold',
    name: 'Bold Ledger',
    tagline: 'High-contrast dark header banner',
    description: 'Dark slate header band with high-contrast invoice number, dark table header, and an elevated amount-due summary panel.',
  },
];

const VALID_IDS = new Set<string>(INVOICE_TEMPLATES.map((t) => t.id));

/**
 * Safely resolves any persisted business setting to a supported template id.
 * Unset or unknown values ALWAYS fall back to `'classic'` so existing stores
 * never experience unexpected layout changes.
 */
export function resolveInvoiceTemplate(raw?: unknown): InvoiceTemplateId {
  if (typeof raw === 'string' && VALID_IDS.has(raw)) {
    return raw as InvoiceTemplateId;
  }
  return DEFAULT_INVOICE_TEMPLATE;
}
