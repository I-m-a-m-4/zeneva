import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import {
  MapPin,
  ShieldCheck,
  Zap,
  Printer,
  Barcode,
  CheckCircle2,
  ArrowRight,
  TrendingUp,
  AlertTriangle,
  HelpCircle,
  Sparkles,
  Layers,
  Store,
  ChevronRight,
} from 'lucide-react';
import { SEO_HUBS } from '@/lib/seo-hubs';
import MarketRoiCalculator from './market-roi-calculator';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateStaticParams() {
  return Object.keys(SEO_HUBS).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const hub = SEO_HUBS[slug];
  if (!hub) return {};

  return {
    title: hub.metaTitle,
    description: hub.metaDescription,
    keywords: hub.keywords,
    alternates: {
      canonical: `https://zeneva.space/pos/${hub.slug}`,
    },
    openGraph: {
      title: hub.metaTitle,
      description: hub.metaDescription,
      url: `https://zeneva.space/pos/${hub.slug}`,
      siteName: 'Zeneva Retail OS',
      locale: 'en_NG',
      type: 'website',
    },
  };
}

export default async function HubPage({ params }: PageProps) {
  const { slug } = await params;
  const hub = SEO_HUBS[slug];

  if (!hub) {
    notFound();
  }

  // Schema generation
  const schemaData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: 'https://zeneva.space',
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'POS Systems',
            item: 'https://zeneva.space/pos',
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: hub.marketName,
            item: `https://zeneva.space/pos/${hub.slug}`,
          },
        ],
      },
      {
        '@type': 'SoftwareApplication',
        name: `Zeneva Retail POS - ${hub.marketName}`,
        operatingSystem: 'Windows, Android, Web',
        applicationCategory: 'BusinessApplication',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'NGN',
          availability: 'https://schema.org/InStock',
        },
        description: hub.metaDescription,
      },
      {
        '@type': 'FAQPage',
        mainEntity: hub.faq.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  };

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-slate-800 font-sans pb-24">
      {/* Inject Structured Data */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaData) }}
      />

      {/* Navigation Bar */}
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

      {/* Hero Section */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 sm:pt-14 pb-12">
        {/* Breadcrumb row */}
        <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-6 font-medium">
          <Link href="/" className="hover:text-slate-900">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <Link href="/pos" className="hover:text-slate-900">
            Locations
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-orange-600 font-semibold">{hub.marketName}</span>
        </div>

        {/* Location Badge */}
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-100/80 text-orange-700 text-xs font-semibold mb-5 border border-orange-200">
          <MapPin className="w-3.5 h-3.5 text-orange-600" />
          <span>
            {hub.city}, {hub.state}
          </span>
          <span className="w-1 h-1 rounded-full bg-orange-400" />
          <span>{hub.primaryNiche}</span>
        </div>

        <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight max-w-4xl mb-6">
          {hub.h1Title}
        </h1>

        <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-3xl mb-8">
          {hub.heroTagline}
        </p>

        {/* Quick Stats Grid */}
        <div className="grid grid-cols-3 gap-3 sm:gap-6 max-w-xl mb-10">
          {hub.stats.map((s, idx) => (
            <div
              key={idx}
              className="p-3 sm:p-4 rounded-xl bg-white border border-slate-200 shadow-sm"
            >
              <div className="text-lg sm:text-2xl font-black text-slate-900 font-mono">
                {s.value}
              </div>
              <div className="text-[11px] sm:text-xs text-slate-500 font-medium mt-0.5">
                {s.label}
              </div>
            </div>
          ))}
        </div>

        {/* Primary CTA Buttons */}
        <div className="flex flex-wrap items-center gap-4">
          <Link
            href="/signup"
            className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm transition-all shadow-md hover:shadow-lg"
          >
            Deploy Free in {hub.city}
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/download"
            className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-bold text-sm transition-all"
          >
            Download Windows Desktop App
          </Link>
        </div>
      </section>

      {/* Market Realities / Pain Points vs Zeneva Solution */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
        <div className="mb-10">
          <span className="text-xs font-bold uppercase tracking-wider text-orange-600 mb-2 block">
            Real Market Reality
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Why Generic Cloud POS Software Fails in {hub.marketName}
          </h2>
          <p className="text-slate-600 text-sm sm:text-base mt-2 max-w-2xl">
            Most foreign retail software is designed for continuous California fiber internet. Here is how Zeneva solves the exact friction of trading in {hub.city}.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {hub.marketPainPoints.map((pain, idx) => (
            <div
              key={idx}
              className="p-6 sm:p-7 rounded-2xl bg-white border border-slate-200 shadow-sm flex flex-col justify-between"
            >
              <div>
                <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center font-bold mb-4">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-slate-900 mb-2">
                  {pain.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed mb-6">
                  {pain.description}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200/80">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 mb-1">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Zeneva Solution
                </div>
                <p className="text-xs text-emerald-900/90 leading-relaxed font-medium">
                  {pain.solutionInZeneva}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Market ROI & Hardware Estimator */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
        <MarketRoiCalculator
          marketName={hub.marketName}
          city={hub.city}
          primaryNiche={hub.primaryNiche}
        />
      </section>

      {/* Recommended Hardware Setup for This Market */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
        <div className="bg-white rounded-3xl p-8 sm:p-12 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between mb-8 pb-4 border-b border-slate-100 flex-wrap gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-orange-600 mb-1 block">
                Plug & Play Hardware Matcher
              </span>
              <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                Recommended Hardware Setup for {hub.marketName}
              </h2>
            </div>
            <span className="text-xs px-3 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">
              Hardware Agnostic • Zero Lock-In
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {hub.hardwareChecklist.map((hw, idx) => (
              <div
                key={idx}
                className="p-5 rounded-2xl bg-slate-50 border border-slate-200/90 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                    <Printer className="w-4 h-4 text-orange-600" />
                    {hw.item}
                  </div>
                  <h3 className="font-extrabold text-slate-900 text-sm mb-2">
                    {hw.recommendedModel}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {hw.reason}
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-200/60 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  100% Tested with Zeneva
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Local Merchant Story / Quote */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="relative p-8 rounded-3xl bg-slate-900 text-white overflow-hidden shadow-xl">
          <div className="absolute top-0 right-0 w-64 h-64 bg-orange-600/10 rounded-full blur-3xl pointer-events-none" />
          <p className="text-lg sm:text-xl font-medium leading-relaxed italic text-slate-100 mb-6">
            &ldquo;{hub.localTestimonialContext.quote}&rdquo;
          </p>
          <div className="flex items-center justify-between border-t border-slate-800 pt-4">
            <div>
              <div className="font-bold text-sm text-white">
                {hub.localTestimonialContext.traderType}
              </div>
              <div className="text-xs text-orange-400">
                {hub.localTestimonialContext.locationNote}
              </div>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 font-semibold border border-slate-700">
              Verified Zeneva Merchant
            </span>
          </div>
        </div>
      </section>

      {/* Frequently Asked Questions */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="text-center mb-10">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center justify-center gap-2">
            <HelpCircle className="w-6 h-6 text-orange-600" />
            Frequently Asked Questions for {hub.marketName}
          </h2>
          <p className="text-slate-500 text-sm mt-2">
            Clear answers for store owners in {hub.city}.
          </p>
        </div>

        <div className="space-y-4">
          {hub.faq.map((item, idx) => (
            <div
              key={idx}
              className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm"
            >
              <h3 className="font-bold text-sm sm:text-base text-slate-900 mb-2">
                {item.q}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {item.a}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Contextual Retail Buying Guides for This Market */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-8">
        <div className="bg-white rounded-3xl p-7 sm:p-10 border border-slate-200 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-6">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-orange-600 block mb-1">
                Related Retail Playbooks
              </span>
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                Buying &amp; Setup Guides for {hub.city} Store Owners
              </h2>
            </div>
            <Link href="/blog" className="text-xs font-bold text-orange-600 hover:underline">
              All Buying Guides →
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              hub.slug === 'pharmacy-pos-nigeria'
                ? {
                    href: '/blog/pharmacy-pos-expiry-tracking-nigeria',
                    tag: 'Pharmacy FEFO',
                    title: 'Pharmacy POS Software With Batch & Expiry Date Tracking in Nigeria',
                  }
                : hub.slug === 'computer-village-ikeja' || hub.slug === 'alaba-international-lagos'
                ? {
                    href: '/blog/imei-serial-number-inventory-pos-nigeria',
                    tag: 'IMEI & Serial Tracking',
                    title: 'IMEI & Serial Number Inventory Software for Phone & Gadget Shops',
                  }
                : {
                    href: '/blog/best-offline-pos-supermarket-nigeria',
                    tag: 'Offline Counter Guide',
                    title: 'Best Offline POS Software for Supermarkets & Provision Stores (2026)',
                  },
              {
                href: '/blog/pos-system-price-nigeria-2026',
                tag: '2026 Budget',
                title: 'POS System Prices in Nigeria (2026): Software, Hardware & Data Costs',
              },
              {
                href: '/blog/moniepoint-opay-terminal-vs-retail-pos-nigeria',
                tag: 'Terminal vs POS',
                title: 'Moniepoint & OPay POS Terminal vs Retail Inventory POS: Why You Need Both',
              },
            ].map((guide) => (
              <Link
                key={guide.href}
                href={guide.href}
                className="group p-5 rounded-2xl bg-[#F9F8F6] hover:bg-orange-50/50 border border-slate-200 hover:border-orange-300 transition-all flex flex-col justify-between"
              >
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-orange-600">
                    {guide.tag}
                  </span>
                  <h3 className="text-sm font-bold text-slate-900 group-hover:text-orange-700 mt-1.5 leading-snug">
                    {guide.title}
                  </h3>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-slate-700 group-hover:text-orange-600">
                  Read guide <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom Conversion Banner */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
        <div className="p-8 sm:p-12 rounded-3xl bg-slate-950 text-white flex flex-col sm:flex-row items-center justify-between gap-6 shadow-2xl">
          <div>
            <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Transform Your Store in {hub.city} Today
            </h3>
            <p className="text-sm text-slate-400 mt-2 max-w-xl">
              Get started with Zeneva&apos;s free tier. 100% offline SQLite cashier registers, thermal receipt printing, and loss prevention.
            </p>
          </div>
          <Link
            href="/signup"
            className="px-7 py-4 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm transition-all shadow-lg shrink-0 flex items-center gap-2"
          >
            Launch Free POS
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </div>
  );
}

