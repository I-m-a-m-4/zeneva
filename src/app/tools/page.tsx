import { Metadata } from 'next';
import Link from 'next/link';
import {
  Calculator,
  Barcode,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  Zap,
  TrendingUp,
  Receipt,
  Layers,
} from 'lucide-react';

export const metadata: Metadata = {
  title: 'Free Retail Tools & Calculators for Store Owners | Zeneva',
  description:
    'Free zero-maintenance retail tools for Nigerian and African merchants: 7.5% FIRS VAT calculator, printable barcode & sticker sheet generator, retail margin tools.',
  alternates: {
    canonical: '/tools',
  },
  keywords: [
    'free retail tools nigeria',
    'supermarket tools',
    'nigeria retail vat calculator',
    'barcode label maker',
    'pos software free tools',
  ],
  openGraph: {
    title: 'Free Retail Tools & Calculators for Merchants | Zeneva',
    description:
      'High-utility web calculators and barcode generators for retail store owners, supermarkets, and pharmacies.',
    url: 'https://zeneva.space/tools',
    siteName: 'Zeneva',
    locale: 'en_NG',
    type: 'website',
  },
};

const toolsJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'CollectionPage',
      '@id': 'https://zeneva.space/tools#webpage',
      url: 'https://zeneva.space/tools',
      name: 'Free Retail Tools & Calculators for Store Owners | Zeneva',
      description:
        'Free browser-based utilities for Nigerian retail store owners: 7.5% VAT & Profit Calculator, Code-128 Barcode & Printable Sticker Sheet Maker, and Stocktake CSV Template.',
      isPartOf: { '@id': 'https://zeneva.space/#website' },
      publisher: { '@id': 'https://zeneva.space/#organization' },
    },
    {
      '@type': 'ItemList',
      name: 'Zeneva Free Retail Utilities',
      numberOfItems: 2,
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Nigeria 7.5% Retail VAT & Profit Calculator',
          url: 'https://zeneva.space/tools/nigeria-vat-calculator',
          description:
            'Compute 7.5% VAT inclusive and exclusive prices, 5%/10% Withholding Tax (WHT), and net retail profit margins.',
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Retail Barcode & Printable Sticker Sheet Maker',
          url: 'https://zeneva.space/tools/barcode-generator',
          description:
            'Create Code-128 retail barcodes with Naira prices and printable A4 24-up/30-up or 58mm/80mm thermal sticker sheets.',
        },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://zeneva.space' },
        { '@type': 'ListItem', position: 2, name: 'Free Tools', item: 'https://zeneva.space/tools' },
      ],
    },
  ],
};

const TOOLS = [
  {
    title: 'Nigeria 7.5% Retail VAT & Profit Calculator',
    slug: '/tools/nigeria-vat-calculator',
    icon: Calculator,
    badge: 'FIRS Compliant',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    description:
      'Instantly compute 7.5% VAT inclusive and exclusive prices, 5%/10% Withholding Tax (WHT), and net retail profit margins on goods.',
    features: ['VAT Inclusive / Exclusive switch', 'Withholding Tax (WHT) deduction', 'Gross profit margin calculation', 'One-click copy & breakdown'],
  },
  {
    title: 'Retail Barcode & Printable Sticker Sheet Maker',
    slug: '/tools/barcode-generator',
    icon: Barcode,
    badge: 'Code 128 Vector',
    badgeColor: 'bg-orange-50 text-orange-700 border-orange-200',
    description:
      'Create high-resolution Code-128 retail barcodes with custom product names, selling prices in Naira, and multi-label printable A4 sticker sheets.',
    features: ['Standard Code-128 vector rendering', 'A4 24-up / 30-up die-cut sheets', '58mm & 80mm thermal roll presets', 'Instant high-res PNG & SVG export'],
  },
];

export default function ToolsIndexPage() {
  return (
    <div className="min-h-screen bg-[#F9F8F6] text-slate-800 font-sans pb-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(toolsJsonLd) }}
      />
      {/* Header */}
      <header className="border-b border-slate-200/80 bg-white/80 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-orange-600 flex items-center justify-center text-white font-bold text-lg shadow-sm">
              Z
            </div>
            <span className="font-bold text-xl tracking-tight text-slate-900">
              Zeneva <span className="text-orange-600 text-sm font-medium">Tools</span>
            </span>
          </Link>

          <Link
            href="/signup"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs sm:text-sm font-semibold transition-all shadow-sm"
          >
            Launch POS
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-12 sm:pt-16">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-100/80 text-orange-700 text-xs font-semibold mb-4 border border-orange-200">
            <Sparkles className="w-3.5 h-3.5 text-orange-600" />
            <span>Free Retail Utility Suite</span>
          </div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight mb-4">
            Free Retail Utilities for Smart Store Owners
          </h1>
          <p className="text-base sm:text-lg text-slate-600 leading-relaxed">
            Fast, zero-login tools engineered specifically for retail store owners, supermarkets, and physical cashier lanes. Free forever.
          </p>
        </div>

        {/* Tools Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-16">
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.slug}
                href={tool.slug}
                className="group relative p-7 sm:p-8 bg-white border-2 border-dashed border-slate-200 rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-xl hover:border-orange-300 flex flex-col justify-between"
              >
                {/* Signature Corner Accent Brackets */}
                <div className="absolute top-4 right-4 h-3 w-3 border-t-2 border-r-2 border-slate-300 group-hover:border-orange-500 transition-colors pointer-events-none" />
                <div className="absolute bottom-4 left-4 h-3 w-3 border-b-2 border-l-2 border-slate-300 group-hover:border-orange-500 transition-colors pointer-events-none" />

                <div>
                  <div className="flex items-center justify-between mb-5">
                    <div className="w-12 h-12 bg-orange-100 text-orange-600 rounded-xl flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform">
                      <Icon className="w-6 h-6" />
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${tool.badgeColor}`}
                    >
                      {tool.badge}
                    </span>
                  </div>

                  <h2 className="text-xl font-bold text-slate-900 mb-2 group-hover:text-orange-600 transition-colors">
                    {tool.title}
                  </h2>
                  <p className="text-slate-600 text-sm leading-relaxed mb-6">
                    {tool.description}
                  </p>

                  <div className="space-y-2 mb-6">
                    {tool.features.map((feat, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-2 text-xs font-medium text-slate-700"
                      >
                        <div className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                        <span>{feat}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-orange-600 text-sm font-bold group-hover:translate-x-1 transition-transform">
                  <span>Open Free Tool</span>
                  <ArrowRight className="w-4 h-4" />
                </div>
              </Link>
            );
          })}
        </div>

        {/* Why Zeneva Built These Free Tools */}
        <div className="bg-white rounded-3xl p-8 sm:p-10 border border-slate-200/90 shadow-sm mb-16">
          <h2 className="text-xl font-bold text-slate-900 mb-4">
            Why We Made These Tools 100% Free
          </h2>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed mb-6">
            Small business owners shouldn&apos;t have to pay expensive monthly subscriptions just to print a sheet of price tags or calculate tax compliance. 
            At Zeneva, our mission is to equip African merchants with industrial-grade tools to eliminate cashier fraud, prevent stock loss, and automate store bookkeeping.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-slate-100">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-1">
                <Zap className="w-4 h-4 text-orange-600" />
                Zero Signup Required
              </div>
              <p className="text-xs text-slate-500">
                Use instantly right in your browser. No email gate, no credit card.
              </p>
            </div>

            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-1">
                <ShieldCheck className="w-4 h-4 text-orange-600" />
                100% Client-Side Privacy
              </div>
              <p className="text-xs text-slate-500">
                Your pricing, cost numbers, and SKUs never leave your device.
              </p>
            </div>

            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-1">
                <Layers className="w-4 h-4 text-orange-600" />
                Native POS Ready
              </div>
              <p className="text-xs text-slate-500">
                Barcodes and tax rates map directly into Zeneva&apos;s offline POS.
              </p>
            </div>
          </div>
        </div>

        {/* Bottom Banner */}
        <div className="p-8 sm:p-10 rounded-3xl bg-slate-950 text-white flex flex-col sm:flex-row items-center justify-between gap-6">
          <div>
            <h3 className="text-2xl font-extrabold tracking-tight">
              Ready to Upgrade to a Complete Offline POS?
            </h3>
            <p className="text-sm text-slate-400 mt-1 max-w-xl">
              Take complete control of your store with Zeneva. 100% offline SQLite cashier lanes, laser barcode scanning, staff audit logs, and WhatsApp receipts.
            </p>
          </div>
          <Link
            href="/signup"
            className="px-6 py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm transition-all shadow-lg shrink-0 flex items-center gap-2"
          >
            Start Free Store
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </main>
    </div>
  );
}

