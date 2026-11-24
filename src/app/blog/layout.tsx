import { Metadata } from 'next';

const blogTitle = 'POS Pricing, Comparisons & Retail Operations | Zeneva Blog';
const blogDescription = 'Buying guides, POS price breakdowns, Bumpa/Loyverse/Square comparisons, free retail calculators, and offline POS playbooks for Nigerian & African stores.';

export const metadata: Metadata = {
  // Absolute so the root `%s | Zeneva` template does not append a second brand
  // and push the title past the ~60-character SERP cut-off.
  title: { absolute: blogTitle },
  description: blogDescription,
  keywords: [
    'pos system price in nigeria',
    'best offline pos software nigeria',
    'zeneva vs loyverse vs bumpa',
    'free pos system for small shop nigeria',
    'excel to pos inventory migration',
    'stop cashier theft audit logs',
    'supermarket and pharmacy pos nigeria',
    'retail vat calculator and barcode maker'
  ],
  alternates: {
    canonical: '/blog'
  },
  openGraph: {
    title: blogTitle,
    description: blogDescription,
    url: '/blog',
    siteName: 'Zeneva',
    locale: 'en_US',
    type: 'website',
    images: [
      {
        url: '/zeneva-blog-hero.webp',
        width: 1535,
        height: 1024,
        alt: 'Zeneva Retail Insights',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: blogTitle,
    description: blogDescription,
    images: ['/zeneva-blog-hero.webp'],
  },
};

import { Bricolage_Grotesque, Inter } from 'next/font/google';

const bricolage = Bricolage_Grotesque({ 
  subsets: ['latin'], 
  variable: '--font-bricolage',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export default function BlogLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div className={`${bricolage.variable} ${inter.variable} blog-layout`}>{children}</div>;
}
