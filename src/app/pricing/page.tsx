
import { Metadata } from 'next';
import PricingContent from './pricing-content';

export const metadata: Metadata = {
  title: 'Pricing Plans | Zeneva POS & Inventory Management',
  description:
    'Transparent POS and inventory management pricing for Nigerian and global retailers. Start with a free 14-day Pro trial (no card required), then scale with Pro (₦13,000/$10/mo), Growth (₦22,000/$20/mo), or Business (₦33,000/$30/mo).',
  alternates: {
    canonical: '/pricing',
  },
  openGraph: {
    title: 'Zeneva Pricing - Scale Your Retail Business',
    description:
      'Start with a free 14-day Pro trial (no card required), then choose Pro (₦13,000/$10/mo), Growth (₦22,000/$20/mo), or Business (₦33,000/$30/mo) for multi-branch retail, RBAC, and Zen AI.',
    url: 'https://zeneva.space/pricing',
    siteName: 'Zeneva',
    images: [
      {
        url: 'https://zeneva.space/zeneva-og-image.png?v=5',
        width: 1200,
        height: 630,
        alt: 'Zeneva POS & Inventory Pricing Plans',
      },
    ],
    locale: 'en_NG',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Zeneva Pricing - Scale Your Retail Business',
    description:
      'Free 14-day Pro trial, then Pro (₦13,000/$10/mo), Growth (₦22,000/$20/mo), and Business (₦33,000/$30/mo) POS & inventory plans.',
    images: ['https://zeneva.space/zeneva-og-image.png?v=5'],
  },
};

const pricingJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://zeneva.space/pricing#webpage',
      url: 'https://zeneva.space/pricing',
      name: 'Pricing Plans | Zeneva POS & Inventory Management',
      description:
        'Transparent POS and inventory management pricing for Nigerian and global retailers in Naira (NGN) and US Dollars (USD).',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      about: { '@id': 'https://zeneva.space/#software' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': 'https://zeneva.space/#software',
      name: 'Zeneva Retail OS',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Windows, macOS, Android, iOS, Web',
      url: 'https://zeneva.space',
      offers: [
        {
          '@type': 'Offer',
          name: '14-Day Free Pro Trial (Nigeria)',
          price: '0',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          description:
            'Automatic 14-day Pro trial on signup: up to 1,500 products, up to 3 staff accounts, 1 branch, offline-first POS, Smart Bulk Import, web image search, and online storefront.',
        },
        {
          '@type': 'Offer',
          name: '14-Day Free Pro Trial (International)',
          price: '0',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          description:
            'Automatic 14-day Pro trial on signup: up to 1,500 products, up to 3 staff accounts, 1 branch, offline-first POS, Smart Bulk Import, web image search, and online storefront.',
        },
        {
          '@type': 'Offer',
          name: 'Pro Plan — Monthly (Nigeria)',
          price: '13000',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '13000',
            priceCurrency: 'NGN',
            billingDuration: 1,
            unitCode: 'MON',
          },
          description:
            'Up to 1,500 products & unlimited sales, up to 3 staff accounts, 1 branch, offline POS, barcode scanning, WhatsApp/PDF receipts, Smart Bulk Import, Online Storefront, and 150 Zen AI credits/month.',
        },
        {
          '@type': 'Offer',
          name: 'Pro Plan — Yearly (Nigeria)',
          price: '132600',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '132600',
            priceCurrency: 'NGN',
            billingDuration: 1,
            unitCode: 'ANN',
          },
          description: 'Annual billing for Zeneva Pro in Nigeria (15% off — save ₦23,400 per year).',
        },
        {
          '@type': 'Offer',
          name: 'Pro Plan — Monthly (International)',
          price: '10',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '10',
            priceCurrency: 'USD',
            billingDuration: 1,
            unitCode: 'MON',
          },
          description:
            'Up to 1,500 products & unlimited sales, up to 3 staff accounts, 1 branch, offline POS, barcode scanning, WhatsApp/PDF receipts, Smart Bulk Import, Online Storefront, and 150 Zen AI credits/month.',
        },
        {
          '@type': 'Offer',
          name: 'Pro Plan — Yearly (International)',
          price: '100',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '100',
            priceCurrency: 'USD',
            billingDuration: 1,
            unitCode: 'ANN',
          },
          description: 'Annual billing for Zeneva Pro in USD (save $20 per year).',
        },
        {
          '@type': 'Offer',
          name: 'Growth Plan — Monthly (Nigeria)',
          price: '22000',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '22000',
            priceCurrency: 'NGN',
            billingDuration: 1,
            unitCode: 'MON',
          },
          description:
            'Up to 5,000 products & unlimited sales, up to 10 staff accounts (RBAC), up to 3 branches with stock sync, dual-screen customer display (two-way touch & live cart), customer debt ledger & partial payments, FEFO batch expiry, loss prevention forensics, Pro reports, automated email receipts, webhooks, and 300 Zen AI credits/month.',
        },
        {
          '@type': 'Offer',
          name: 'Growth Plan — Yearly (Nigeria)',
          price: '224400',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '224400',
            priceCurrency: 'NGN',
            billingDuration: 1,
            unitCode: 'ANN',
          },
          description: 'Annual billing for Zeneva Growth in Nigeria (15% off — save ₦39,600 per year).',
        },
        {
          '@type': 'Offer',
          name: 'Growth Plan — Monthly (International)',
          price: '20',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '20',
            priceCurrency: 'USD',
            billingDuration: 1,
            unitCode: 'MON',
          },
          description:
            'Up to 5,000 products & unlimited sales, up to 10 staff accounts (RBAC), up to 3 branches with stock sync, dual-screen customer display (two-way touch & live cart), customer debt ledger & partial payments, FEFO batch expiry, loss prevention forensics, Pro reports, automated email receipts, webhooks, and 300 Zen AI credits/month.',
        },
        {
          '@type': 'Offer',
          name: 'Growth Plan — Yearly (International)',
          price: '200',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '200',
            priceCurrency: 'USD',
            billingDuration: 1,
            unitCode: 'ANN',
          },
          description: 'Annual billing for Zeneva Growth in USD (save $40 per year).',
        },
        {
          '@type': 'Offer',
          name: 'Business Plan — Monthly (Nigeria)',
          price: '33000',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '33000',
            priceCurrency: 'NGN',
            billingDuration: 1,
            unitCode: 'MON',
          },
          description:
            'Unlimited products and staff accounts, 600 Zen AI credits/month, multi-branch management, integrated Zeneva Terminal, and priority 24/7 support.',
        },
        {
          '@type': 'Offer',
          name: 'Business Plan — Yearly (Nigeria)',
          price: '336600',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '336600',
            priceCurrency: 'NGN',
            billingDuration: 1,
            unitCode: 'ANN',
          },
          description: 'Annual billing for Zeneva Business in Nigeria (15% off — save ₦59,400 per year).',
        },
        {
          '@type': 'Offer',
          name: 'Business Plan — Monthly (International)',
          price: '30',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '30',
            priceCurrency: 'USD',
            billingDuration: 1,
            unitCode: 'MON',
          },
          description:
            'Unlimited products and staff accounts, 600 Zen AI credits/month, multi-branch management, integrated Zeneva Terminal, and priority 24/7 support.',
        },
        {
          '@type': 'Offer',
          name: 'Business Plan — Yearly (International)',
          price: '300',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: '300',
            priceCurrency: 'USD',
            billingDuration: 1,
            unitCode: 'ANN',
          },
          description: 'Annual billing for Zeneva Business in USD (save $60 per year).',
        },
      ],
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://zeneva.space/pricing#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Can I try Zeneva for free?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes! Every new store automatically starts on a 14-day free Pro trial with no credit card required — including up to 1,500 products, up to 3 staff accounts, 1 branch, offline POS, Smart Bulk Import, web image search, and Online Storefront.',
          },
        },
        {
          '@type': 'Question',
          name: 'What happens when my 14-day Pro trial ends?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Your store moves to Read-Only mode — you never lose your data. All your products, sales history, receipts, and customers stay safely preserved and viewable anytime. Simply upgrade to Pro, Growth, or Business to resume recording sales and editing inventory.',
          },
        },
        {
          '@type': 'Question',
          name: 'What happens if I stop paying for Pro, Growth, or Business?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Your data stays 100% yours. Your products, sales history, and receipts remain safely viewable in Read-Only mode until you renew your Pro, Growth, or Business subscription to resume live POS sales and inventory updates.',
          },
        },
        {
          '@type': 'Question',
          name: 'Do I need a credit card to sign up?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. You only provide payment details when you choose to subscribe to a paid plan.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I cancel my subscription anytime?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: "Yes, you can cancel at any time from your dashboard. If you've paid for a year upfront, you'll continue to have access until the end of your billing cycle.",
          },
        },
        {
          '@type': 'Question',
          name: 'Do you offer discounts for non-profits?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'We support businesses that give back. Please reach out to our team at hello@zeneva.space to discuss special pricing for registered charitable organizations.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I accept international payments?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes! Zeneva supports international payments via Paystack and global card billing. You can subscribe in NGN or USD on our Pro, Growth, and Business plans.',
          },
        },
        {
          '@type': 'Question',
          name: 'Is my data secure?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Absolutely. Zeneva uses AES-256 bank-grade encryption to protect your local data at rest and industry-standard SSL/TLS for data in transit. We also provide full audit logs to track every movement in your business.',
          },
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Pricing', item: 'https://zeneva.space/pricing' },
      ],
    },
  ],
};

export default function Page() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(pricingJsonLd) }}
      />
      <PricingContent />
    </>
  );
}
