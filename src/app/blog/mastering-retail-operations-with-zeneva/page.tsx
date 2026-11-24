import { Metadata } from 'next';
import { BLOG_ARCHIVE_DATE, truncateMeta } from '@/lib/blog-data';
import MasteringZenevaClient from './mastering-retail-client';
import { MASTERING_RETAIL_FAQS } from './faqs';

const siteUrl = 'https://zeneva.space';
const postUrl = `${siteUrl}/blog/mastering-retail-operations-with-zeneva`;
const title = 'Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework';
const description = truncateMeta(
  'A practical operating manual for Nigerian retail stores: SKU and cost-price discipline, offline counter speed, transfer verification, peer-median loss prevention, and cash-conversion reporting.'
);
const image = 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?q=80&w=2070&auto=format&fit=crop';
const modifiedDate = '2026-11-23T00:00:00.000Z';

export const metadata: Metadata = {
  title: { absolute: `${title} | Zeneva` },
  description,
  alternates: {
    canonical: '/blog/mastering-retail-operations-with-zeneva',
  },
  openGraph: {
    title,
    description,
    url: '/blog/mastering-retail-operations-with-zeneva',
    siteName: 'Zeneva',
    locale: 'en_US',
    images: [{ url: image, alt: title }],
    type: 'article',
    publishedTime: `${BLOG_ARCHIVE_DATE}T00:00:00.000Z`,
    modifiedTime: modifiedDate,
    section: 'Multi-Branch & Offline POS',
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: [image],
  },
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BlogPosting',
      '@id': `${postUrl}#article`,
      headline: title,
      description,
      image,
      datePublished: `${BLOG_ARCHIVE_DATE}T00:00:00.000Z`,
      dateModified: modifiedDate,
      articleSection: 'Multi-Branch & Offline POS',
      inLanguage: 'en',
      about: {
        '@type': 'SoftwareApplication',
        name: 'Zeneva',
        applicationCategory: 'BusinessApplication',
        url: siteUrl,
      },
      mainEntityOfPage: { '@type': 'WebPage', '@id': postUrl },
      author: {
        '@type': 'Organization',
        name: 'Zeneva Editorial',
        url: siteUrl,
        sameAs: [`${siteUrl}/about/our-mission`, 'https://instagram.com/zeneva_pos'],
      },
      reviewedBy: {
        '@type': 'Organization',
        name: 'Zeneva Retail Engineering & Operations Team',
        url: `${siteUrl}/about/our-mission`,
      },
      publisher: { '@id': `${siteUrl}/#organization` },
    },
    {
      '@type': 'FAQPage',
      '@id': `${postUrl}#faq`,
      mainEntity: MASTERING_RETAIL_FAQS.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer },
      })),
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: siteUrl },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${siteUrl}/blog` },
        { '@type': 'ListItem', position: 3, name: title, item: postUrl },
      ],
    },
  ],
};

export default function Page() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <MasteringZenevaClient />
    </>
  );
}
