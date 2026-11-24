import { Metadata } from 'next';
import BarcodeClient from './barcode-client';

export const metadata: Metadata = {
  title: 'Free Retail Barcode & Label Sheet Generator (Code 128) | Zeneva Tools',
  description:
    'Generate free Code-128 retail barcodes, custom shelf tags, and printable A4 sticker sheets (24/30-up) or thermal rolls (58mm/80mm). Instant SVG/PNG download.',
  alternates: {
    canonical: '/tools/barcode-generator',
  },
  keywords: [
    'free barcode generator retail',
    'code 128 barcode generator online',
    'printable barcode sticker sheet a4',
    'barcode generator with price and name',
    'retail price tag generator nigeria',
    'supermarket barcode maker',
    'thermal barcode printer 58mm 80mm',
  ],
  openGraph: {
    title: 'Free Retail Barcode & Printable Label Sheet Generator | Zeneva',
    description:
      'Generate crisp Code 128 barcodes and multi-label printable sticker sheets with custom product name, price, and store header for free.',
    url: 'https://zeneva.space/tools/barcode-generator',
    siteName: 'Zeneva',
    locale: 'en_NG',
    type: 'website',
  },
};

const barcodeJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebApplication',
      '@id': 'https://zeneva.space/tools/barcode-generator#app',
      name: 'Free Retail Barcode & Printable Label Sheet Generator',
      url: 'https://zeneva.space/tools/barcode-generator',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'All browsers, Mobile, Desktop',
      isAccessibleForFree: true,
      creator: { '@id': 'https://zeneva.space/#organization' },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'NGN',
      },
      description:
        'Generate crisp Code-128 retail barcodes, custom shelf tags with Naira prices, and printable A4 (24-up/30-up) or 58mm/80mm thermal label rolls with instant PNG and SVG export.',
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://zeneva.space/tools/barcode-generator#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is the difference between Code 128 and EAN-13 barcodes?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'EAN-13 is a 13-digit numeric code primarily used by major FMCG manufacturers who purchase official GS1 barcodes to sell across international supermarkets. Code 128 is the gold standard for independent retail, internal store inventory, boutique clothing tags, and pharmacy batch labeling because it encodes letters, numbers, and dashes freely without paying GS1 registration fees.',
          },
        },
        {
          '@type': 'Question',
          name: 'Do I need a special printer to print these barcodes?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. You can print our A4 sheet layouts using any standard HP, Canon, or Epson office laser/inkjet printer onto die-cut sticker paper. Alternatively, you can select the 58mm or 80mm thermal preset to print continuous labels directly on Xprinter, Rongta, or Zebra thermal label printers.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does Zeneva POS integrate with barcode scanners?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Zeneva has zero-configuration plug-and-play support for all USB and wireless Bluetooth barcode scanners. Just plug the scanner into your PC or laptop running Zeneva Desktop, and every scan instantly pulls up the product, verifies stock levels, and adds it to the cart in 0.1 seconds.',
          },
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Free Tools', item: 'https://zeneva.space/tools' },
        { '@type': 'ListItem', position: 3, name: 'Code-128 Barcode Generator', item: 'https://zeneva.space/tools/barcode-generator' },
      ],
    },
  ],
};

export default function BarcodePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(barcodeJsonLd) }}
      />
      <BarcodeClient />
    </>
  );
}

