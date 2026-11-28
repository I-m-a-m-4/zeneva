export interface MasteringRetailFaq {
  question: string;
  answer: string;
}

export const MASTERING_RETAIL_FAQS: MasteringRetailFaq[] = [
  {
    question: 'What are the five operational pillars that decide whether a Nigerian shop can scale?',
    answer:
      'One SKU and one sellable unit definition per product, a local-first POS that keeps selling and printing receipts when internet drops, transfer and cash confirmation before goods leave the counter, per-person logins with peer-median void and price-override audits, and weekly cash-conversion reporting (gross margin minus shrinkage and dead stock).',
  },
  {
    question: 'Why do profitable-looking shops still run out of cash to restock?',
    answer:
      'Because paper profit counts unsold stock at cost as if it were liquid, ignores unrecorded shrinkage until a stocktake forces a write-down, and treats unpaid customer credit as revenue. Your real restocking power is cash collected minus supplier payables and operating expenses.',
  },
  {
    question: 'How does Zeneva keep the counter moving during NEPA or ISP outages?',
    answer:
      'The desktop app writes sales to an embedded local SQLite database (zeneva.db) and the mobile app writes to IndexedDB, while queueing every mutation through an offline reconciliation buffer. Barcode scanning and 58mm/80mm ESC/POS thermal printing run locally over USB or Bluetooth and sync automatically when internet returns.',
  },
  {
    question: 'How do I stop staff from sharing a single cashier login?',
    answer:
      'Create one named account per person, disable price edits and backdating on counter roles, and make shift sign-off dependent on the logged-in user. Shared credentials destroy attribution — when every void reads "Cashier 1", the audit log cannot protect your honest staff or identify a leak.',
  },
  {
    question: 'How does Zeneva detect internal cashier shrinkage without false accusations?',
    answer:
      'Zeneva uses pure mathematical peer-median comparisons rather than generative AI guesses. It compares each cashier’s void rate, discount frequency, and price overrides against the median of their peers (excluding the subject from the median) to flag statistically unusual patterns for the owner to review.',
  },
  {
    question: 'What is the safest way to verify bank transfers at a busy counter?',
    answer:
      'Never verify against a customer’s phone screenshot. Use a dedicated collection account that pushes a credit alert directly to the POS (such as Zeneva Terminal) or confirm on your own banking feed, match the exact Naira amount and reference to the active receipt, and release goods only after confirmation.',
  },
  {
    question: 'When is a single store actually ready to open a second branch?',
    answer:
      'When branch one runs for a full month without the owner physically present and maintains its gross margin, stock accuracy, and daily banking reconciliation. Opening a second branch before the first runs on process halves your attention and multiplies unattributed shrinkage.',
  },
  {
    question: 'Can Zen AI change my prices or inventory counts automatically?',
    answer:
      'No. By architectural rule, Zen AI never writes directly to your database on the server. When it identifies dead stock, reorder needs, or pricing gaps, it generates a proposal card that you review and approve before any change is committed.',
  },
];

