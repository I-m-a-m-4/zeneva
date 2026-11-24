import { Metadata } from 'next';
import VatCalculatorClient from './vat-calculator-client';

export const metadata: Metadata = {
  title: 'Free Nigeria 7.5% Retail VAT & Profit Calculator | Zeneva Tools',
  description: 'Instantly calculate 7.5% Nigerian Value Added Tax (VAT), Withholding Tax (WHT), and gross profit margins. Built for Nigerian retailers, supermarkets, and mini-marts.',
  alternates: {
    canonical: '/tools/nigeria-vat-calculator',
  },
  keywords: [
    'nigeria vat calculator',
    '7.5 vat calculation nigeria',
    'calculate vat inclusive nigeria',
    'retail profit margin calculator naira',
    'firs vat calculator 2026',
    'free retail accounting tools nigeria',
  ],
  openGraph: {
    title: 'Free Nigeria 7.5% Retail VAT Calculator | Zeneva',
    description: 'Calculate 7.5% VAT inclusive & exclusive, WHT, and profit margins for retail stores in Nigeria.',
    url: 'https://zeneva.space/tools/nigeria-vat-calculator',
    siteName: 'Zeneva',
    locale: 'en_NG',
    type: 'website',
  },
};

const vatCalculatorJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebApplication',
      '@id': 'https://zeneva.space/tools/nigeria-vat-calculator#app',
      name: 'Nigeria 7.5% Retail VAT & Profit Calculator',
      url: 'https://zeneva.space/tools/nigeria-vat-calculator',
      applicationCategory: 'FinanceApplication',
      operatingSystem: 'All browsers, Mobile, Desktop',
      isAccessibleForFree: true,
      creator: { '@id': 'https://zeneva.space/#organization' },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'NGN',
      },
      description:
        'Free browser-based calculator to compute 7.5% Nigerian VAT (inclusive & exclusive), Withholding Tax (WHT), and retail gross profit margins.',
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://zeneva.space/tools/nigeria-vat-calculator#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How is VAT calculated when the price already includes tax?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'When displaying tax-inclusive shelf prices in supermarkets, you extract the net amount by dividing the total price by 1.075. For example, an item sold at ₦10,750 has a net price of ₦10,000 (10,750 ÷ 1.075) and ₦750 VAT.',
          },
        },
        {
          '@type': 'Question',
          name: 'Are basic food items and medicines exempt from VAT?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Under Section 46 of the Value Added Tax Act, locally manufactured sanitary towels, bread, cereals, fish, fruits, medical supplies, and pharmaceutical products are zero-rated or exempt from VAT in Nigeria.',
          },
        },
        {
          '@type': 'Question',
          name: 'What is the small-business VAT exemption threshold in Nigeria?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Under the Nigeria Tax Act 2025, the small-company exemption threshold rose from ₦25 million to ₦100 million in annual gross turnover (subject to statutory conditions). Even when exempt, maintaining itemized POS receipts and TIN records is essential — confirm your band with a qualified Nigerian tax practitioner.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does Zeneva POS handle VAT compliance?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Zeneva POS includes built-in tax configuration. You can toggle VAT per category (e.g. 7.5% on electronics, 0% on bread and essential medicines), split taxes automatically on ESC/POS thermal receipts, and export monthly FIRS reconciliation reports in 1 click.',
          },
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Free Tools', item: 'https://zeneva.space/tools' },
        { '@type': 'ListItem', position: 3, name: 'Nigeria 7.5% VAT Calculator', item: 'https://zeneva.space/tools/nigeria-vat-calculator' },
      ],
    },
  ],
};

export default function VatCalculatorPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(vatCalculatorJsonLd) }}
      />
      <VatCalculatorClient />
    </>
  );
}

