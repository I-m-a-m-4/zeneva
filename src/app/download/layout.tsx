import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Download Zeneva | Desktop & Mobile Apps',
  description: 'Experience Zeneva on any device. Download our desktop app for Windows, macOS, and Linux, or get the mobile app for Android to manage your business on the go.',
  alternates: {
    canonical: '/download'
  },
  openGraph: {
    title: 'Download Zeneva POS - Cross-Platform Selling',
    description: 'Track inventory and sales from anywhere. Available for Desktop and Mobile.',
    url: 'https://zeneva.space/download',
    type: 'website',
  }
};

const downloadJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebPage',
      '@id': 'https://zeneva.space/download#webpage',
      url: 'https://zeneva.space/download',
      name: 'Download Zeneva | Desktop & Mobile Apps',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      about: { '@id': 'https://zeneva.space/#software' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': 'https://zeneva.space/#software',
      name: 'Zeneva Retail OS',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Point of Sale & Inventory Management',
      operatingSystem: 'Windows 10, Windows 11, macOS, Android, iOS, Web',
      downloadUrl: 'https://zeneva.space/download',
      installUrl: [
        'https://apps.microsoft.com/detail/9nvn0f8njwmj?hl=en-US&gl=NG',
        'https://play.google.com/store/apps/details?id=com.zeneva.app',
      ],
      featureList: [
        'Native Windows & macOS desktop app powered by Tauri 2.0 and local SQLite',
        'Android mobile app with camera barcode scanning and WhatsApp receipts',
        '100% offline cashier lanes with automatic cloud synchronization',
        '58mm & 80mm thermal ESC/POS receipt printer and USB/Bluetooth barcode scanner support',
      ],
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'NGN',
        availability: 'https://schema.org/InStock',
        url: 'https://zeneva.space/pricing',
      },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Download', item: 'https://zeneva.space/download' },
      ],
    },
  ],
};

export default function DownloadLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(downloadJsonLd) }}
      />
      {children}
    </>
  );
}
