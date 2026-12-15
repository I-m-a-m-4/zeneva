import { Metadata } from 'next';
import CompareContent from './compare-content';

const siteUrl = 'https://zeneva.space';

export const metadata: Metadata = {
  title: 'Zeneva vs. Alternatives | Retail POS & Inventory Comparison (2026)',
  description:
    'Compare Zeneva with Loyverse, Square POS, Bumpa, and QuickBooks POS. Discover why high-volume supermarkets, pharmacies, and physical retail stores choose Zeneva for true offline SQLite resilience, thermal printing, and AI demand forecasting.',
  keywords: [
    'zeneva vs loyverse',
    'zeneva vs square',
    'loyverse alternative',
    'square pos alternative',
    'bumpa alternative',
    'quickbooks pos alternative',
    'best offline pos for retail',
    'offline inventory management software',
    'supermarket pos system comparison',
    'pos with whatsapp receipts',
    'retail operating system'
  ],
  alternates: {
    canonical: '/compare'
  },
  openGraph: {
    title: 'Zeneva vs. Competitors | Retail POS & Inventory Comparison',
    description:
      'Never Lose a Sale. Never Waste Stock. Head-to-head feature and pricing comparison of Zeneva vs. Loyverse, Square, Bumpa, and QuickBooks POS.',
    url: `${siteUrl}/compare`,
    siteName: 'Zeneva',
    images: [
      {
        url: `${siteUrl}/zeneva-og-image.png?v=5`,
        width: 1200,
        height: 630,
        type: 'image/png',
        alt: 'Zeneva vs Competitors Comparison Matrix',
      },
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Zeneva vs. Alternatives | Retail POS Comparison',
    description:
      'Discover why serious retail stores choose Zeneva over Loyverse, Square, and Bumpa for offline checkout, thermal printing, and AI forecasting.',
    images: [`${siteUrl}/zeneva-og-image.png?v=5`],
    creator: '@zeneva_retail',
  },
};

const compareStructuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': `${siteUrl}/compare#webpage`,
      url: `${siteUrl}/compare`,
      name: 'Zeneva vs. Alternatives | Retail POS & Inventory Comparison',
      description:
        'Detailed comparison between Zeneva, Loyverse, Square POS, Bumpa, and QuickBooks POS across offline resilience, hardware compatibility, and pricing.',
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: siteUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Compare',
            item: `${siteUrl}/compare`,
          },
        ],
      },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${siteUrl}/#software`,
      name: 'Zeneva',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Point of Sale & Retail ERP',
      operatingSystem: 'Windows, Android, iOS, macOS, Web',
      description:
        'Zeneva is the operating system for serious retail—combining POS, inventory, storefront, CRM, and AI to predict demand and maximize profit.',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'NGN',
        description: 'Automatic 14-day free Pro trial on signup with full offline POS, up to 5 staff, and up to 3 branches.',
      },
    },
    {
      '@type': 'FAQPage',
      '@id': `${siteUrl}/compare#faq`,
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is the best offline-capable retail POS software?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Zeneva is engineered with a local embedded SQLite database (zeneva.db) inside a native Tauri 2.0 shell, allowing supermarkets and retail stores to ring up sales, scan barcodes, and print receipts without internet. Queued transactions sync automatically when connection restores.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does Zeneva compare to Loyverse?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'While Loyverse offers a basic free POS, it charges separate monthly subscription fees for employee management and advanced inventory, lacks a built-in online storefront, does not offer automated WhatsApp receipts, and has no native Windows desktop app. Zeneva includes unified multi-branch inventory, WhatsApp receipts, and starts every store with a full 14-day Pro trial with no credit card required.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does Zeneva compare to Square POS?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Square is tailored for US and European card-swipe payments and requires continuous internet connectivity. Zeneva offers true local SQLite offline resilience, multi-currency support (NGN ₦ and USD $), bank transfer reconciliation, and runs on standard Windows PCs and Android devices.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does Zeneva compare to Bumpa?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Bumpa is a mobile-first social commerce tool designed for Instagram merchants. Zeneva is an industrial retail ERP built for high-speed physical checkout lanes, laser barcode scanning, thermal receipt printing, SKU matrix variants, and multi-store warehouse tracking.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Zeneva support thermal receipt printers and barcode scanners?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Zeneva communicates natively with standard 58mm and 80mm ESC/POS thermal printers (USB, Bluetooth, Ethernet) and 1D/2D laser barcode scanners without requiring third-party drivers or print bridges.',
          },
        },
        {
          '@type': 'Question',
          name: 'Does Zeneva offer a free trial?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Every new store automatically starts with a 14-day free Pro trial including full offline POS, unlimited products, up to 5 staff accounts, up to 3 branches, Smart Bulk Import, and an online storefront. No credit card required.',
          },
        },
      ],
    },
  ],
};

export default function ComparePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(compareStructuredData) }}
      />
      <CompareContent />
    </>
  );
}
