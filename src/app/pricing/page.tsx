
import { Metadata } from 'next';
import PricingContent from './pricing-content';

export const metadata: Metadata = {
  title: 'Pricing Plans | Zeneva POS & Inventory Management',
  description:
    'Transparent POS and inventory management pricing for Nigerian and global retailers. Start with a free 14-day Pro trial (no card required), then scale with Pro (₦13,000/$10/mo) or Business (₦33,000/$30/mo) — billed monthly or yearly.',
  alternates: {
    canonical: '/pricing',
  },
  openGraph: {
    title: 'Zeneva Pricing - Scale Your Retail Business',
    description:
      'Start with a free 14-day Pro trial (no card required), then upgrade to Pro (₦13,000/$10/mo) or Business (₦33,000/$30/mo) for multi-branch retail, RBAC, and Zen AI.',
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
      '14-Day Free Pro Trial (₦0/$0), Pro (₦13,000/$10/mo), and Business (₦33,000/$30/mo) POS & inventory plans for retail stores.',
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
            'Automatic 14-day Pro trial on signup: unlimited products, up to 5 staff accounts, up to 3 branches, offline-first POS, Smart Bulk Import, Pro reports, and online storefront.',
        },
        {
          '@type': 'Offer',
          name: '14-Day Free Pro Trial (International)',
          price: '0',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          url: 'https://zeneva.space/pricing',
          description:
            'Automatic 14-day Pro trial on signup: unlimited products, up to 5 staff accounts, up to 3 branches, offline-first POS, Smart Bulk Import, Pro reports, and online storefront.',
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
            'Unlimited products, 5 staff accounts, barcode POS, debt management, 150 Zen AI credits/month, audit log, and granular RBAC permissions.',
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
            'Unlimited products, 5 staff accounts, barcode POS, debt management, 150 Zen AI credits/month, audit log, and granular RBAC permissions.',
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
            text: 'Yes! Every new store automatically starts on a 14-day free Pro trial with no credit card required — including unlimited products, up to 5 staff accounts, up to 3 branches, offline POS, Smart Bulk Import, Pro reports, and 3 Zen AI trial credits.',
          },
        },
        {
          '@type': 'Question',
          name: 'What happens when my 14-day Pro trial ends?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Your store moves to Read-Only mode — you never lose your data. All your products, sales history, receipts, and customers stay safely preserved and viewable anytime. Simply upgrade to Pro or Business to resume recording sales and editing inventory.',
          },
        },
        {
          '@type': 'Question',
          name: 'What happens if I stop paying for Pro or Business?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Your data stays 100% yours. Your products, sales history, and receipts remain safely viewable in Read-Only mode until you renew your Pro or Business subscription to resume live POS sales and inventory updates.',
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
            text: 'Yes! Zeneva supports international payments via Paystack and global card billing. You can subscribe in NGN or USD on our Pro and Business plans.',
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
