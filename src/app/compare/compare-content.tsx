'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Check,
  X,
  Minus,
  Sparkles,
  Zap,
  ArrowRight,
  ShieldCheck,
  Cpu,
  WifiOff,
  Printer,
  Barcode,
  Layers,
  Store,
  ChevronDown,
  Download,
  DollarSign
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import MarketingHeader from '@/components/layout/marketing-header';
import MarketingFooter from '@/components/layout/marketing-footer';
import { cn } from '@/lib/utils';

type CompetitorKey = 'all' | 'loyverse' | 'square' | 'bumpa' | 'quickbooks';

interface FeatureRow {
  category: string;
  name: string;
  description: string;
  zeneva: boolean | string;
  loyverse: boolean | string;
  square: boolean | string;
  bumpa: boolean | string;
  quickbooks: boolean | string;
}

const COMPARISON_FEATURES: FeatureRow[] = [
  {
    category: 'Offline & Resilience',
    name: 'True Local-First SQLite Engine',
    description: 'Embedded zeneva.db keeps cashier lanes ringing up sales with zero internet.',
    zeneva: 'Full Local SQLite',
    loyverse: 'Limited Cache',
    square: 'Offline Card Buffer (US only)',
    bumpa: 'Cloud Only (Requires Net)',
    quickbooks: 'Legacy Local File'
  },
  {
    category: 'Offline & Resilience',
    name: 'Zero-Latency Barcode Scanning',
    description: 'Hardware laser scanning resolves under 10ms directly against local memory.',
    zeneva: true,
    loyverse: true,
    square: true,
    bumpa: false,
    quickbooks: true
  },
  {
    category: 'Hardware Integration',
    name: 'Direct ESC/POS Thermal Printing',
    description: 'Native 58mm/80mm USB & Bluetooth thermal printing with auto-cut & drawer kick.',
    zeneva: 'Native USB/BT (No bridges)',
    loyverse: 'Requires Print Server',
    square: 'Proprietary Hardware',
    bumpa: 'Browser Print Only',
    quickbooks: 'Windows Print Spooler'
  },
  {
    category: 'Hardware Integration',
    name: 'Native Windows Desktop Shell',
    description: 'Ultra-low memory Tauri 2.0 Rust client (<30MB RAM) for high-speed cashiers.',
    zeneva: true,
    loyverse: false,
    square: false,
    bumpa: false,
    quickbooks: 'Heavy (.NET legacy)'
  },
  {
    category: 'Smart Inventory & AI',
    name: 'AI Demand Forecasting & Restock',
    description: 'Zen AI predicts stockouts and proposes purchase orders before stock depletes.',
    zeneva: true,
    loyverse: false,
    square: 'Basic (Paid plan)',
    bumpa: false,
    quickbooks: false
  },
  {
    category: 'Smart Inventory & AI',
    name: 'Loss Prevention Forensics',
    description: 'Pure peer-median arithmetic detects cashier void abuse and internal shrinkage.',
    zeneva: true,
    loyverse: false,
    square: false,
    bumpa: false,
    quickbooks: false
  },
  {
    category: 'Smart Inventory & AI',
    name: 'Multi-Source Smart Catalog Import',
    description: 'Import from Excel, CSV, supplier invoices, photo/OCR, and clipboard in seconds.',
    zeneva: true,
    loyverse: 'CSV only',
    square: 'CSV only',
    bumpa: 'CSV only',
    quickbooks: 'Excel template only'
  },
  {
    category: 'Multi-Branch & Operations',
    name: 'Centralized Multi-Location Sync',
    description: 'Manage multiple storefronts and warehouses with inter-branch stock transfers.',
    zeneva: true,
    loyverse: 'Paid Add-on',
    square: 'Paid ($60+/mo)',
    bumpa: 'Limited',
    quickbooks: 'Enterprise ($$$$)'
  },
  {
    category: 'Digital Receipts & E-Commerce',
    name: 'Instant WhatsApp Receipt Dispatch',
    description: 'Send itemized, branded receipts straight to customer WhatsApp in 1 click.',
    zeneva: true,
    loyverse: false,
    square: false,
    bumpa: 'Manual Link',
    quickbooks: false
  },
  {
    category: 'Digital Receipts & E-Commerce',
    name: 'Connected Online Storefront',
    description: 'Integrated digital storefront with real-time stock sync and order routing.',
    zeneva: true,
    loyverse: 'Requires integration',
    square: 'Square Online',
    bumpa: true,
    quickbooks: false
  },
  {
    category: 'Pricing & Economics',
    name: 'Full-Access Free Pro Trial',
    description: '14-day full Pro trial on signup: up to 1,500 products, up to 3 staff, 1 branch, offline POS, zero card required.',
    zeneva: '14-Day Free Pro Trial ($0)',
    loyverse: 'Free (Paid Add-ons)',
    square: 'Free (Charges 2.6% + 10¢)',
    bumpa: 'Trial Only',
    quickbooks: 'No Free Plan ($1,200+)'
  },
  {
    category: 'Pricing & Economics',
    name: 'Emerging Market & Multi-Currency',
    description: 'Native NGN (₦) and USD ($) support with local bank transfer and card rails.',
    zeneva: true,
    loyverse: 'Single currency',
    square: 'US/UK/EU focus',
    bumpa: 'NGN only',
    quickbooks: 'USD focus'
  }
];

const FAQ_ITEMS = [
  {
    q: 'Why should I switch from Loyverse to Zeneva?',
    a: 'Loyverse starts free, but quickly becomes expensive because employee management, advanced inventory, and integrations require separate monthly subscriptions per store. Furthermore, Loyverse lacks a native Windows desktop app, has no built-in WhatsApp receipt dispatch, and does not provide AI demand forecasting. Zeneva bundles all of these into one transparent Pro plan — starting with an automatic 14-day free Pro trial.'
  },
  {
    q: 'How does Zeneva differ from Square POS?',
    a: 'Square is designed for US and European card-heavy markets and relies heavily on constant internet connectivity. In markets with intermittent internet or bank transfers, Square struggles. Zeneva features an embedded SQLite engine (zeneva.db) that guarantees 100% offline uptime, supports local currency rails (NGN and USD), and runs on your existing Windows PC or Android phone.'
  },
  {
    q: 'Is Zeneva better than Bumpa for physical stores?',
    a: 'Bumpa is great for social media merchants selling on Instagram. However, physical supermarkets, pharmacies, and busy retail shops require fast barcode scanning, ESC/POS thermal receipt printing, cash drawer kickouts, and multi-branch warehouse transfers. Zeneva is engineered specifically for physical storefront cashier lanes.'
  },
  {
    q: 'What happened to QuickBooks POS, and why is Zeneva the ideal replacement?',
    a: 'Intuit officially discontinued QuickBooks Desktop POS. QuickBooks Online is an accounting tool, not a fast retail checkout terminal. Zeneva replaces QuickBooks POS with a modern, cloud-connected yet offline-resilient retail OS that cashiers love and accountants trust.'
  },
  {
    q: 'Does Zeneva really work 100% offline?',
    a: 'Yes. Powered by Tauri 2.0 and local SQLite, Zeneva saves products, barcodes, and transactions locally on your device. You can scan, ring up sales, and print receipts indefinitely without internet. Once a connection is detected, transactions sync to the cloud automatically with zero duplicates.'
  },
  {
    q: 'How much does Zeneva cost?',
    a: 'Every new store automatically starts with a 14-day free Pro trial (up to 1,500 products, up to 3 staff, 1 branch, full offline POS — no card required). Paid plans are Pro at ₦13,000/mo ($10/mo, 1,500 products), Growth at ₦22,000/mo ($20/mo, 5,000 products + Dual-Screen Display & 3 branches), and Business at ₦33,000/mo ($30/mo, unlimited products & branches).'
  }
];

export default function CompareContent() {
  const [selectedCompetitor, setSelectedCompetitor] = useState<CompetitorKey>('all');
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  const toggleFaq = (index: number) => {
    setOpenFaq(openFaq === index ? null : index);
  };

  const renderValue = (val: boolean | string, isZeneva = false) => {
    if (typeof val === 'boolean') {
      return val ? (
        <span className={cn('inline-flex items-center gap-1 font-semibold text-xs px-2.5 py-1 rounded-full', isZeneva ? 'bg-orange-100 text-orange-800' : 'bg-emerald-100 text-emerald-800')}>
          <Check className="w-3.5 h-3.5" /> Yes
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 font-medium text-xs px-2 py-1 rounded-full bg-slate-100 text-slate-500">
          <X className="w-3.5 h-3.5 text-slate-400" /> No
        </span>
      );
    }
    return (
      <span className={cn('text-xs font-semibold px-2.5 py-1 rounded-md inline-block', isZeneva ? 'bg-orange-50 text-orange-700 border border-orange-200' : 'bg-slate-50 text-slate-700 border border-slate-200')}>
        {val}
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-slate-900 font-dm-sans selection:bg-orange-100 selection:text-orange-900">
      <MarketingHeader />

      {/* Hero Section */}
      <section className="pt-36 pb-20 px-6 max-w-7xl mx-auto text-center relative overflow-hidden">
        {/* Subtle grid pattern */}
        <div className="absolute inset-0 z-0 opacity-[0.03] pointer-events-none" style={{
          backgroundImage: 'linear-gradient(#000 1px, transparent 1px), linear-gradient(90deg, #000 1px, transparent 1px)',
          backgroundSize: '32px 32px'
        }} />

        <div className="relative z-10 max-w-3xl mx-auto">
          <Badge className="bg-orange-100 text-orange-700 hover:bg-orange-100 border-orange-200 uppercase tracking-wider text-[11px] font-semibold py-1 px-3 mb-6">
            Head-to-Head Comparison
          </Badge>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-medium font-display tracking-tight text-slate-900 mb-6 leading-[1.05]">
            Never Lose a Sale.<br />
            <span className="text-slate-500">Never Settle for Fragile POS.</span>
          </h1>

          <p className="text-lg text-slate-600 mb-6 leading-relaxed">
            Zeneva is the operating system for serious retail—combining POS, inventory, storefront, CRM, and AI to predict demand and maximize profit.
          </p>

          <p className="text-sm font-semibold text-slate-900 mb-8">
            Built for modern retail • Works offline • Scales online • Powered by Zen AI
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4">
            <Button size="lg" className="bg-[#F47125] hover:bg-orange-600 text-white font-semibold shadow-md px-8 h-12" asChild>
              <Link href="/signup">
                Get Started Free <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
            <Button size="lg" variant="outline" className="border-slate-300 hover:bg-white text-slate-700 h-12" asChild>
              <Link href="/download">
                Download Desktop App
              </Link>
            </Button>
          </div>

          <p className="text-xs text-slate-500 mt-4">
            14-Day Free Pro Trial • No credit card needed • Setup in 2 mins
          </p>
        </div>
      </section>

      {/* The 4 Competitor Highlight Cards */}
      <section className="py-12 px-6 max-w-7xl mx-auto">
        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {/* Card 1: vs Loyverse */}
          <div className="group relative p-6 bg-white border-2 border-dashed border-slate-200 rounded-xl overflow-hidden transition-all duration-300 isolate shadow-sm hover:shadow-md">
            <div className="absolute top-3 right-3 h-3 w-3 border-t-2 border-r-2 border-slate-300 z-10 pointer-events-none" />
            <div className="absolute bottom-3 left-3 h-3 w-3 border-b-2 border-l-2 border-slate-300 z-10 pointer-events-none" />
            <div className="w-10 h-10 bg-orange-100 text-orange-600 rounded-lg flex items-center justify-center mb-4">
              <Zap className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">vs. Loyverse</h3>
            <p className="text-slate-600 text-xs leading-relaxed mb-4">
              Loyverse locks staff management and multi-store inventory behind paid add-ons. Zeneva includes native multi-location inventory, WhatsApp receipts, and Windows desktop support in one unified platform.
            </p>
            <Link href="/blog/zeneva-vs-loyverse-odoo-quickbooks-pos" className="inline-block text-xs font-semibold text-orange-600 hover:underline">
              Read Zeneva vs Loyverse guide →
            </Link>
          </div>

          {/* Card 2: vs Square */}
          <div className="group relative p-6 bg-white border-2 border-dashed border-slate-200 rounded-xl overflow-hidden transition-all duration-300 isolate shadow-sm hover:shadow-md">
            <div className="absolute top-3 right-3 h-3 w-3 border-t-2 border-r-2 border-slate-300 z-10 pointer-events-none" />
            <div className="absolute bottom-3 left-3 h-3 w-3 border-b-2 border-l-2 border-slate-300 z-10 pointer-events-none" />
            <div className="w-10 h-10 bg-blue-100 text-blue-600 rounded-lg flex items-center justify-center mb-4">
              <WifiOff className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">vs. Square POS</h3>
            <p className="text-slate-600 text-xs leading-relaxed mb-4">
              Square is built for US card swipes and fails when the internet drops. Zeneva runs on an embedded SQLite engine with zero downtime, local currency settlement, and runs on everyday PCs.
            </p>
            <Link href="/blog/zeneva-vs-square" className="inline-block text-xs font-semibold text-blue-600 hover:underline">
              Read Zeneva vs Square guide →
            </Link>
          </div>

          {/* Card 3: vs Bumpa */}
          <div className="group relative p-6 bg-white border-2 border-dashed border-slate-200 rounded-xl overflow-hidden transition-all duration-300 isolate shadow-sm hover:shadow-md">
            <div className="absolute top-3 right-3 h-3 w-3 border-t-2 border-r-2 border-slate-300 z-10 pointer-events-none" />
            <div className="absolute bottom-3 left-3 h-3 w-3 border-b-2 border-l-2 border-slate-300 z-10 pointer-events-none" />
            <div className="w-10 h-10 bg-purple-100 text-purple-600 rounded-lg flex items-center justify-center mb-4">
              <Barcode className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">vs. Bumpa</h3>
            <p className="text-slate-600 text-xs leading-relaxed mb-4">
              Bumpa is designed for Instagram vendors. Zeneva is an industrial retail OS for physical stores with sub-10ms laser barcode scanning, 80mm thermal receipt printing, and warehouse routing.
            </p>
            <Link href="/blog/zeneva-vs-bumpa-comparison-nigeria" className="inline-block text-xs font-semibold text-purple-600 hover:underline">
              Read Zeneva vs Bumpa guide →
            </Link>
          </div>

          {/* Card 4: vs QuickBooks POS */}
          <div className="group relative p-6 bg-white border-2 border-dashed border-slate-200 rounded-xl overflow-hidden transition-all duration-300 isolate shadow-sm hover:shadow-md">
            <div className="absolute top-3 right-3 h-3 w-3 border-t-2 border-r-2 border-slate-300 z-10 pointer-events-none" />
            <div className="absolute bottom-3 left-3 h-3 w-3 border-b-2 border-l-2 border-slate-300 z-10 pointer-events-none" />
            <div className="w-10 h-10 bg-emerald-100 text-emerald-600 rounded-lg flex items-center justify-center mb-4">
              <Sparkles className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">vs. QuickBooks POS</h3>
            <p className="text-slate-600 text-xs leading-relaxed mb-4">
              QuickBooks POS is officially discontinued. Zeneva gives former QuickBooks users a modern, lightning-fast replacement that syncs to the cloud while keeping physical cash registers bulletproof.
            </p>
            <Link href="/blog/zeneva-vs-loyverse-odoo-quickbooks-pos" className="inline-block text-xs font-semibold text-emerald-600 hover:underline">
              Read QuickBooks successor guide →
            </Link>
          </div>
        </div>
      </section>

      {/* Interactive Comparison Table */}
      <section className="py-16 px-6 max-w-7xl mx-auto">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="text-3xl font-display font-medium text-slate-900 mb-3">
            Feature-by-Feature Matrix
          </h2>
          <p className="text-slate-600 text-sm">
            See exactly how Zeneva compares on the features that keep physical storefronts profitable and running.
          </p>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center justify-center gap-2 mt-6">
            {(
              [
                { key: 'all', label: 'All Competitors' },
                { key: 'loyverse', label: 'vs. Loyverse' },
                { key: 'square', label: 'vs. Square' },
                { key: 'bumpa', label: 'vs. Bumpa' },
                { key: 'quickbooks', label: 'vs. QuickBooks' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => setSelectedCompetitor(tab.key)}
                className={cn(
                  'px-3.5 py-1.5 rounded-full text-xs font-medium transition-all',
                  selectedCompetitor === tab.key
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Table Container */}
        <div className="bg-white border-2 border-dashed border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70">
                  <th className="py-4 px-6 font-semibold text-slate-900 w-1/3">Feature</th>
                  <th className="py-4 px-6 font-bold text-orange-600 bg-orange-50/50 border-x border-orange-200/50">
                    Zeneva
                  </th>
                  {(selectedCompetitor === 'all' || selectedCompetitor === 'loyverse') && (
                    <th className="py-4 px-6 font-semibold text-slate-700">Loyverse</th>
                  )}
                  {(selectedCompetitor === 'all' || selectedCompetitor === 'square') && (
                    <th className="py-4 px-6 font-semibold text-slate-700">Square POS</th>
                  )}
                  {(selectedCompetitor === 'all' || selectedCompetitor === 'bumpa') && (
                    <th className="py-4 px-6 font-semibold text-slate-700">Bumpa</th>
                  )}
                  {(selectedCompetitor === 'all' || selectedCompetitor === 'quickbooks') && (
                    <th className="py-4 px-6 font-semibold text-slate-700">QuickBooks POS</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {COMPARISON_FEATURES.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                    <td className="py-4 px-6">
                      <div className="font-semibold text-slate-900">{row.name}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{row.description}</div>
                    </td>
                    <td className="py-4 px-6 bg-orange-50/20 border-x border-orange-100">
                      {renderValue(row.zeneva, true)}
                    </td>
                    {(selectedCompetitor === 'all' || selectedCompetitor === 'loyverse') && (
                      <td className="py-4 px-6">{renderValue(row.loyverse)}</td>
                    )}
                    {(selectedCompetitor === 'all' || selectedCompetitor === 'square') && (
                      <td className="py-4 px-6">{renderValue(row.square)}</td>
                    )}
                    {(selectedCompetitor === 'all' || selectedCompetitor === 'bumpa') && (
                      <td className="py-4 px-6">{renderValue(row.bumpa)}</td>
                    )}
                    {(selectedCompetitor === 'all' || selectedCompetitor === 'quickbooks') && (
                      <td className="py-4 px-6">{renderValue(row.quickbooks)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Buying Questions FAQ Section */}
      <section className="py-20 px-6 max-w-4xl mx-auto border-t border-slate-200">
        <div className="text-center mb-12">
          <Badge className="bg-slate-100 text-slate-700 hover:bg-slate-100 text-xs mb-3">
            Buyer Questions & Answers
          </Badge>
          <h2 className="text-3xl font-display font-medium text-slate-900 mb-2">
            Frequently Asked Questions
          </h2>
          <p className="text-slate-500 text-sm">
            Direct, transparent answers to help you choose the right retail operating system.
          </p>
        </div>

        <div className="space-y-4">
          {FAQ_ITEMS.map((item, idx) => (
            <div
              key={idx}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden transition-all"
            >
              <button
                onClick={() => toggleFaq(idx)}
                className="w-full text-left p-5 flex items-center justify-between gap-4 font-semibold text-slate-900 text-base hover:text-orange-600 transition-colors"
              >
                <span>{item.q}</span>
                <ChevronDown
                  className={cn(
                    'w-5 h-5 text-slate-400 transition-transform duration-200 shrink-0',
                    openFaq === idx && 'rotate-180 text-orange-600'
                  )}
                />
              </button>
              {openFaq === idx && (
                <div className="px-5 pb-5 text-sm text-slate-600 leading-relaxed border-t border-slate-100 pt-3">
                  {item.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Deep-Dive Buying & Switching Guides */}
      <section className="py-12 px-6 max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-orange-600 mb-1">
              Deep-Dive Buying Guides
            </p>
            <h2 className="text-2xl sm:text-3xl font-display font-medium text-slate-900">
              Pricing, Hardware &amp; Switching Playbooks
            </h2>
          </div>
          <Link href="/blog" className="text-xs font-bold uppercase tracking-wider text-orange-600 hover:underline">
            Browse all buying guides →
          </Link>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              href: '/blog/pos-system-price-nigeria-2026',
              tag: 'Pricing Breakdown',
              title: 'POS System Prices in Nigeria (2026): What You Actually Pay',
            },
            {
              href: '/blog/moniepoint-opay-terminal-vs-retail-pos-nigeria',
              tag: 'Terminal vs OS',
              title: 'Moniepoint & OPay POS Terminal vs Retail Inventory POS',
            },
            {
              href: '/blog/best-offline-pos-supermarket-nigeria',
              tag: 'Supermarkets',
              title: 'Best Offline POS Software for Supermarkets in Nigeria',
            },
            {
              href: '/blog/pharmacy-pos-expiry-tracking-nigeria',
              tag: 'Pharmacies',
              title: 'Pharmacy POS Software With Batch & Expiry Tracking',
            },
          ].map((g) => (
            <Link
              key={g.href}
              href={g.href}
              className="group p-5 bg-white border-2 border-dashed border-slate-200 hover:border-orange-300 rounded-xl transition-all flex flex-col justify-between shadow-sm"
            >
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-orange-600">{g.tag}</span>
                <h3 className="text-sm font-bold text-slate-900 group-hover:text-orange-600 transition-colors mt-1.5 leading-snug">
                  {g.title}
                </h3>
              </div>
              <span className="mt-4 text-xs font-semibold text-slate-700 group-hover:text-orange-600">
                Read guide →
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Bottom CTA Banner */}
      <section className="py-20 px-6 max-w-7xl mx-auto">
        <div className="relative overflow-hidden rounded-3xl bg-slate-950 text-white p-10 md:p-16 text-center shadow-2xl border border-white/10">
          <div className="max-w-2xl mx-auto relative z-10">
            <h2 className="text-3xl md:text-4xl font-display font-medium mb-4">
              Ready to Upgrade Your Retail Operations?
            </h2>
            <p className="text-slate-300 text-sm md:text-base leading-relaxed mb-8">
              Join serious retail businesses running high-speed, offline-resilient cashier lanes with Zeneva.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-4">
              <Button size="lg" className="bg-[#F47125] hover:bg-orange-600 text-white font-semibold h-12 px-8" asChild>
                <Link href="/signup">
                  Get Started Free <ArrowRight className="w-4 h-4 ml-2" />
                </Link>
              </Button>
              <Button size="lg" variant="outline" className="border-white/20 bg-white/5 hover:bg-white/10 text-white h-12" asChild>
                <Link href="/download">
                  Download Windows / Android
                </Link>
              </Button>
            </div>

            <p className="text-xs text-slate-400 mt-6">
              14-Day Free Pro Trial • No card needed • Setup in 2 mins
            </p>
          </div>
        </div>
      </section>

      <MarketingFooter />
    </div>
  );
}
