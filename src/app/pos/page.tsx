import { Metadata } from 'next';
import Link from 'next/link';
import {
  MapPin,
  ArrowRight,
  Sparkles,
  Store,
  ChevronRight,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import { SEO_HUBS } from '@/lib/seo-hubs';

export const metadata: Metadata = {
  title: 'Retail POS & Inventory Software Locations in Nigeria | Zeneva',
  description:
    'Localized offline-first retail POS systems for major commercial hubs across Nigeria: Computer Village Ikeja, Alaba International, Trade Fair, Abuja, Kano, Ibadan, and Onitsha.',
  alternates: {
    canonical: '/pos',
  },
  keywords: [
    'retail pos locations nigeria',
    'pos software lagos abuja kano onitsha',
    'market inventory software nigeria',
    'offline point of sale nigeria',
  ],
  openGraph: {
    title: 'Retail POS Systems by Commercial Hub | Zeneva',
    description:
      'Explore localized offline POS solutions engineered for Nigeria’s largest physical trade centers.',
    url: 'https://zeneva.space/pos',
    siteName: 'Zeneva',
    locale: 'en_NG',
    type: 'website',
  },
};

export default function PosLocationsIndexPage() {
  const hubsList = Object.values(SEO_HUBS);

  const posIndexJsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': 'https://zeneva.space/pos#webpage',
        url: 'https://zeneva.space/pos',
        name: 'Retail POS & Inventory Software Locations in Nigeria | Zeneva',
        description:
          'Localized offline-first POS and inventory software deployment guides for major commercial hubs across Nigeria.',
        isPartOf: { '@id': 'https://zeneva.space/#website' },
        about: { '@id': 'https://zeneva.space/#software' },
        publisher: { '@id': 'https://zeneva.space/#organization' },
      },
      {
        '@type': 'ItemList',
        name: 'Zeneva POS Commercial Hubs in Nigeria',
        numberOfItems: hubsList.length,
        itemListElement: hubsList.map((hub, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: `${hub.marketName} (${hub.city}, ${hub.state})`,
          url: `https://zeneva.space/pos/${hub.slug}`,
          description: hub.metaDescription,
        })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
          { '@type': 'ListItem', position: 2, name: 'Commercial Hubs POS', item: 'https://zeneva.space/pos' },
        ],
      },
    ],
  };

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-slate-800 font-sans pb-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(posIndexJsonLd) }}
      />
      {/* Header */}
      <header className="border-b border-slate-200/80 bg-white/80 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-orange-600 flex items-center justify-center text-white font-bold text-lg shadow-sm">
              Z
            </div>
            <span className="font-bold text-xl tracking-tight text-slate-900">
              Zeneva <span className="text-orange-600 text-sm font-medium">POS</span>
            </span>
          </Link>

          <div className="flex items-center gap-3">
            <Link
              href="/tools"
              className="text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors hidden sm:block"
            >
              Free Tools
            </Link>
            <Link
              href="/signup"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs sm:text-sm font-semibold transition-all shadow-sm"
            >
              Start Free
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 sm:pt-16">
        <div className="text-center max-w-3xl mx-auto mb-14">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-100/80 text-orange-700 text-xs font-semibold mb-4 border border-orange-200">
            <MapPin className="w-3.5 h-3.5 text-orange-600" />
            <span>Commercial Market Hubs</span>
            <span className="w-1 h-1 rounded-full bg-orange-400" />
            <span>Nigeria & West Africa</span>
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight mb-4">
            Localized Retail POS for Major Commercial Centers
          </h1>
          <p className="text-base sm:text-lg text-slate-600 leading-relaxed">
            Every market operates under unique conditions: generator cutovers, wholesale carton breakdowns, or rush-hour cashier queues. 
            Choose your market to see hardware specs and offline configurations.
          </p>
        </div>

        {/* Hubs Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-16">
          {hubsList.map((hub) => (
            <Link
              key={hub.slug}
              href={`/pos/${hub.slug}`}
              className="group relative p-6 sm:p-7 bg-white border border-slate-200/90 rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-xl hover:border-orange-300 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-4">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-orange-600 px-2.5 py-0.5 rounded-md bg-orange-50 border border-orange-200">
                    <MapPin className="w-3 h-3" />
                    {hub.city}, {hub.state}
                  </span>
                  <span className="text-[11px] font-semibold text-slate-400">
                    Offline Ready
                  </span>
                </div>

                <h2 className="text-lg font-bold text-slate-900 mb-2 group-hover:text-orange-600 transition-colors leading-snug">
                  {hub.marketName}
                </h2>
                <p className="text-xs text-slate-500 font-medium mb-3">
                  {hub.primaryNiche}
                </p>
                <p className="text-slate-600 text-xs sm:text-sm leading-relaxed mb-6 line-clamp-3">
                  {hub.metaDescription}
                </p>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-orange-600 text-xs font-bold group-hover:translate-x-1 transition-transform">
                <span>View Market Guide & Hardware</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </Link>
          ))}
        </div>

        {/* Bottom Banner */}
        <div className="p-8 sm:p-12 rounded-3xl bg-slate-950 text-white flex flex-col sm:flex-row items-center justify-between gap-6">
          <div>
            <h3 className="text-2xl font-extrabold tracking-tight">
              Don&apos;t See Your Commercial Hub?
            </h3>
            <p className="text-sm text-slate-400 mt-1 max-w-xl">
              Zeneva runs anywhere in Nigeria. Start free and get 100% offline SQLite cashier lanes, receipt printing, and loss prevention out of the box.
            </p>
          </div>
          <Link
            href="/signup"
            className="px-6 py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm transition-all shadow-lg shrink-0 flex items-center gap-2"
          >
            Deploy Free Today
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </main>
    </div>
  );
}

