import { adminFirestore } from '@/firebase/admin';
import {
  allBlogPosts,
  BLOG_ARCHIVE_DATE,
  FEATURED_COMMERCIAL_SLUGS,
  getPostDate,
  getReadingMinutes,
} from '@/lib/blog-data';
import BlogHubClient, { type BlogHubPost } from './blog-hub-client';

const siteUrl = 'https://zeneva.space';

const STANDALONE_HUB_POST: BlogHubPost = {
  id: 'mastering-retail-operations-with-zeneva',
  slug: 'mastering-retail-operations-with-zeneva',
  title: 'Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework',
  excerpt:
    'A practical operating manual for Nigerian retail stores: SKU and cost-price discipline, offline counter speed, transfer verification, peer-median loss prevention, and cash-conversion reporting.',
  category: 'Multi-Branch & Offline POS',
  authorName: 'Zeneva Editorial',
  dateIso: `${BLOG_ARCHIVE_DATE}T00:00:00.000Z`,
  readingMinutes: 7,
  featured: false,
  directAnswer:
    'A Nigerian retail shop scales past owner-dependence when five controls hold simultaneously: one SKU and landed cost per item, a local-first POS that keeps selling offline, transfer confirmation against your own credit alert, individual logins audited against peer medians, and reorder decisions driven by net margin contribution.',
};

function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export default async function BlogLandingPage() {
  const staticPosts: BlogHubPost[] = allBlogPosts.map((staticPost) => ({
    id: staticPost.slug,
    slug: staticPost.slug,
    title: staticPost.title,
    excerpt: staticPost.excerpt,
    category: staticPost.category,
    authorName: staticPost.authorName || 'Zeneva Editorial',
    dateIso: getPostDate(staticPost).toISOString(),
    readingMinutes: getReadingMinutes(staticPost.content),
    featured: Boolean(staticPost.featured || FEATURED_COMMERCIAL_SLUGS.includes(staticPost.slug)),
    directAnswer: staticPost.directAnswer,
  }));

  const combined: BlogHubPost[] = [];
  const seenSlugs = new Set<string>();
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();

  // Optional Firestore-published posts rendered on the server so anonymous
  // visitors don't trigger client Firestore listeners.
  if (adminFirestore && !process.env.TAURI_PLATFORM && process.env.IS_TAURI !== 'true') {
    try {
      const snap = await adminFirestore
        .collection('blogPosts')
        .where('published', '==', true)
        .limit(50)
        .get();

      for (const doc of snap.docs) {
        const data = doc.data() as any;
        const slug = String(data.slug || doc.id);
        const title = String(data.title || '').trim();
        if (!title) continue;
        const createdAtDate =
          typeof data.createdAt?.toDate === 'function'
            ? data.createdAt.toDate()
            : new Date(BLOG_ARCHIVE_DATE);
        combined.push({
          id: doc.id,
          slug,
          title,
          excerpt: String(data.excerpt || ''),
          category: String(data.category || 'Buying Guides & Pricing'),
          authorName: String(data.authorName || 'Zeneva Editorial'),
          dateIso: Number.isNaN(createdAtDate.getTime())
            ? `${BLOG_ARCHIVE_DATE}T00:00:00.000Z`
            : createdAtDate.toISOString(),
          readingMinutes: getReadingMinutes(data.content),
          featured: Boolean(data.featured),
          directAnswer: typeof data.directAnswer === 'string' ? data.directAnswer : undefined,
        });
        seenSlugs.add(slug);
        seenIds.add(doc.id);
        seenTitles.add(normalizeTitle(title));
      }
    } catch (err) {
      console.warn('[blog] SSR Firestore fetch skipped:', err);
    }
  }

  for (const post of [...staticPosts, STANDALONE_HUB_POST]) {
    const titleKey = normalizeTitle(post.title);
    if (!seenSlugs.has(post.slug) && !seenIds.has(post.id) && !seenTitles.has(titleKey)) {
      combined.push(post);
      seenSlugs.add(post.slug);
      seenIds.add(post.id);
      seenTitles.add(titleKey);
    }
  }

  // Sort: featured commercial guides first among equal dates, newest overall first.
  combined.sort((a, b) => {
    const diff = new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime();
    if (diff !== 0) return diff;
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    return 0;
  });

  const featuredGuides = combined.filter((p) =>
    FEATURED_COMMERCIAL_SLUGS.includes(p.slug),
  );

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${siteUrl}/blog/#webpage`,
        url: `${siteUrl}/blog`,
        name: 'Buying Guides, POS Comparisons & Retail Playbooks | Zeneva',
        description:
          'Buying guides, POS price breakdowns, competitor comparisons, and offline retail operations guides for Nigerian and African store owners.',
        isPartOf: {
          '@id': `${siteUrl}/#website`,
        },
      },
      {
        '@type': 'Blog',
        '@id': `${siteUrl}/blog/#blog`,
        name: 'Zeneva Retail Intelligence',
        publisher: {
          '@id': `${siteUrl}/#organization`,
        },
      },
      {
        '@type': 'ItemList',
        '@id': `${siteUrl}/blog/#featured-guides`,
        name: 'Featured POS Buying & Switching Guides',
        itemListElement: featuredGuides.map((guide, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          url: `${siteUrl}/blog/${guide.slug}`,
          name: guide.title,
        })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: siteUrl },
          { '@type': 'ListItem', position: 2, name: 'Blog', item: `${siteUrl}/blog` },
        ],
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <BlogHubClient posts={combined} />
    </>
  );
}
