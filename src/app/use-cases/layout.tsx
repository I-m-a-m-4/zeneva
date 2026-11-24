import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Industry Use Cases | Offline-First POS for Retail & Wholesale',
  description: 'Ten retail trades, one offline-first register. See which parts of Zeneva were built for supermarkets, pharmacies, boutiques, electronics shops, wholesale, multi-branch chains and mini-marts.',
  alternates: {
    canonical: '/use-cases'
  },
  openGraph: {
    title: 'Zeneva Use Cases - Built for Shops That Cannot Stop Selling',
    description: 'The bottleneck first, then the features that deal with it — across grocery, pharmacy, fashion, electronics, wholesale and multi-branch retail.',
    url: 'https://zeneva.space/use-cases',
    type: 'website',
  }
};

const useCasesJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'CollectionPage',
      '@id': 'https://zeneva.space/use-cases#webpage',
      url: 'https://zeneva.space/use-cases',
      name: 'Industry Use Cases | Offline-First POS for Retail & Wholesale',
      description:
        'Ten retail trades served by Zeneva offline-first POS & inventory management: supermarkets, pharmacies, boutiques, phone & electronics shops, multi-branch chains, wholesale, furniture, beauty counters, mini-marts, and food counters.',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      about: { '@id': 'https://zeneva.space/#software' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
    },
    {
      '@type': 'ItemList',
      name: 'Zeneva Retail Industry Use Cases',
      numberOfItems: 10,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Supermarkets & Grocery POS', description: 'Expiry dates per product, data-health scanner, bulk CSV import & export, and offline SQLite checkout.' },
        { '@type': 'ListItem', position: 2, name: 'Pharmacies & Health Stores POS', description: 'Expiry tracking, tamper-evident audit log, and locked-down price/discount permissions.' },
        { '@type': 'ListItem', position: 3, name: 'Fashion & Boutiques POS', description: 'Size/colour product variants, fast size-switching at checkout, and visual lookbook storefront.' },
        { '@type': 'ListItem', position: 4, name: 'Phone & Electronics Shops POS', description: 'Composite bundles, customer invoice ledger for part-payments, and held sales.' },
        { '@type': 'ListItem', position: 5, name: 'Multi-Branch Chains POS', description: 'Per-branch stock counts, accurate offline branch attribution, and consolidated multi-store reporting.' },
        { '@type': 'ListItem', position: 6, name: 'Wholesale & Distribution POS', description: 'Customer invoice receivables ledger, separate supplier debt tracking, and bulk price updates.' },
        { '@type': 'ListItem', position: 7, name: 'Home & Furniture Retail POS', description: 'Part-payment invoicing, parked quote carts, and full customer purchase history.' },
        { '@type': 'ListItem', position: 8, name: 'Beauty & Cosmetics Counters POS', description: 'Customer loyalty points, permission-gated discounts and coupons, and spend history.' },
        { '@type': 'ListItem', position: 9, name: 'Neighbourhood Shops & Mini-marts POS', description: 'Starter plan with zero hardware lock-in, runs on Windows, macOS, Android, iOS, and Web.' },
        { '@type': 'ListItem', position: 10, name: 'Food Counters & Takeaways POS', description: 'Fast four-step rush checkout, peak-hours analytics, and daily end-of-day profit report.' },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Use Cases', item: 'https://zeneva.space/use-cases' },
      ],
    },
  ],
};

export default function UseCasesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(useCasesJsonLd) }}
      />
      {children}
    </>
  );
}
