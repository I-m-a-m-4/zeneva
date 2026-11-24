'use client';

import * as React from 'react';
import MarketingHeader from '@/components/layout/marketing-header';
import MarketingFooter from '@/components/layout/marketing-footer';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  ChevronRight,
  Clock,
  Briefcase,
  Share2,
  Twitter,
  ChevronLeft,
  ArrowRight,
  MessageCircle,
  Wrench,
  Layers,
  List,
  ShieldCheck,
} from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import Link from 'next/link';
import { ThemeProvider } from '@/components/theme-provider';
import { useToast } from '@/hooks/use-toast';
import { buildBlogAttributionUrl } from '@/lib/blog-data';

const STANDALONE_SLUG = 'mastering-retail-operations-with-zeneva';

export const MASTERING_RETAIL_FAQS = [
  {
    question: 'What are the five operational pillars that decide whether a Nigerian shop can scale?',
    answer:
      'One SKU and one sellable unit definition per product, a local-first POS that keeps selling and printing receipts when internet drops, transfer and cash confirmation before goods leave the counter, per-person logins with peer-median void and price-override audits, and weekly cash-conversion reporting (gross margin minus shrinkage and dead stock).',
  },
  {
    question: 'Why do profitable-looking shops still run out of cash to restock?',
    answer:
      'Because paper profit counts unsold stock at cost as if it were liquid, ignores unrecorded shrinkage until a stocktake forces a write-down, and treats unpaid customer credit as revenue. Your real restocking power is cash collected minus supplier payables and operating expenses.',
  },
  {
    question: 'How does Zeneva keep the counter moving during NEPA or ISP outages?',
    answer:
      'The desktop app writes sales to an embedded local SQLite database (zeneva.db) and the mobile app writes to IndexedDB, while queueing every mutation through an offline reconciliation buffer. Barcode scanning and 58mm/80mm ESC/POS thermal printing run locally over USB or Bluetooth and sync automatically when internet returns.',
  },
  {
    question: 'How do I stop staff from sharing a single cashier login?',
    answer:
      'Create one named account per person, disable price edits and backdating on counter roles, and make shift sign-off dependent on the logged-in user. Shared credentials destroy attribution — when every void reads "Cashier 1", the audit log cannot protect your honest staff or identify a leak.',
  },
  {
    question: 'How does Zeneva detect internal cashier shrinkage without false accusations?',
    answer:
      'Zeneva uses pure mathematical peer-median comparisons rather than generative AI guesses. It compares each cashier’s void rate, discount frequency, and price overrides against the median of their peers (excluding the subject from the median) to flag statistically unusual patterns for the owner to review.',
  },
  {
    question: 'What is the safest way to verify bank transfers at a busy counter?',
    answer:
      'Never verify against a customer’s phone screenshot. Use a dedicated collection account that pushes a credit alert directly to the POS (such as Zeneva Terminal) or confirm on your own banking feed, match the exact Naira amount and reference to the active receipt, and release goods only after confirmation.',
  },
  {
    question: 'When is a single store actually ready to open a second branch?',
    answer:
      'When branch one runs for a full month without the owner physically present and maintains its gross margin, stock accuracy, and daily banking reconciliation. Opening a second branch before the first runs on process halves your attention and multiplies unattributed shrinkage.',
  },
  {
    question: 'Can Zen AI change my prices or inventory counts automatically?',
    answer:
      'No. By architectural rule, Zen AI never writes directly to your database on the server. When it identifies dead stock, reorder needs, or pricing gaps, it generates a proposal card that you review and approve before any change is committed.',
  },
];

const NAV_SECTIONS = [
  { id: 'diagnostic', label: 'Why Shops Stall at ₦5M–₦20M/Mo' },
  { id: 'pillar-1-sku', label: 'Pillar 1: SKU & Cost-Price Discipline' },
  { id: 'pillar-2-offline', label: 'Pillar 2: Offline Counter Continuity' },
  { id: 'pillar-3-payments', label: 'Pillar 3: Transfer & Cash Verification' },
  { id: 'pillar-4-forensics', label: 'Pillar 4: Peer-Median Loss Prevention' },
  { id: 'pillar-5-liquidity', label: 'Pillar 5: Margin & Cash Conversion' },
  { id: 'multi-branch', label: 'Scaling From One Shop to Three' },
  { id: 'rollout', label: 'The 14-Day Operational Rollout' },
];

export default function MasteringZenevaClient() {
  const { toast } = useToast();
  const [activeSection, setActiveSection] = React.useState<string>('');

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    toast({ title: 'Link Copied', description: 'Article link added to clipboard.' });
  };

  const shareOnX = () => {
    const url = encodeURIComponent(window.location.href);
    const text = encodeURIComponent(
      'Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework'
    );
    window.open(
      `https://twitter.com/intent/tweet?text=${text}&url=${url}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const shareOnWhatsApp = () => {
    const message = encodeURIComponent(
      `Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework\n${window.location.href}`
    );
    window.open(`https://wa.me/?text=${message}`, '_blank', 'noopener,noreferrer');
  };

  React.useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        });
      },
      { rootMargin: '-20% 0% -35% 0%' }
    );

    NAV_SECTIONS.forEach(({ id }) => {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    });

    return () => observer.disconnect();
  }, []);

  return (
    <ThemeProvider forcedTheme="light">
      <div className="min-h-screen bg-white selection:bg-slate-900 selection:text-white">
        <MarketingHeader />

        <main className="min-h-screen">
          <div className="mx-auto max-w-6xl px-6 pb-16 pt-40 sm:px-6 sm:pb-24 lg:grid lg:grid-cols-[minmax(0,1fr)_240px] lg:gap-12 lg:pb-24 xl:gap-16">
            <article className="min-w-0">
              {/* Breadcrumbs */}
              <nav className="mb-8 text-[11px] font-medium text-slate-400 flex items-center gap-1.5 uppercase tracking-wider">
                <Link href="/blog" className="hover:text-slate-900 transition-colors">
                  Blog
                </Link>
                <span className="text-slate-300">/</span>
                <span className="truncate">Mastering Retail Operations in Nigeria</span>
              </nav>

              <header className="mb-10">
                <h1 className="text-3xl lg:text-4xl font-bold tracking-tight text-slate-900 mb-6 leading-[1.2]">
                  Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework
                </h1>

                <div className="flex flex-wrap items-center gap-4 text-[11px] font-bold text-slate-400 uppercase tracking-widest">
                  <div className="flex items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5" />
                    <span>Multi-Branch &amp; Offline POS</span>
                  </div>
                  <span className="text-slate-200">•</span>
                  <time dateTime="2026-04-19">April 19, 2026</time>
                  <span className="text-slate-200">•</span>
                  <div className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    <span>7 MIN READ</span>
                  </div>
                </div>
              </header>

              {/* Quick Answer Box */}
              <div className="mb-8 rounded-2xl border border-orange-200 bg-orange-50/60 p-6">
                <p className="mb-2 text-[11px] font-black uppercase tracking-widest text-orange-700">
                  Quick answer
                </p>
                <p className="text-lg font-medium leading-relaxed text-slate-800">
                  A Nigerian retail shop scales past owner-dependence when five controls hold simultaneously: (1) every SKU carries an identical code, sellable unit definition, and landed cost price; (2) the till runs on a local database that keeps selling and printing receipts when internet drops; (3) bank transfers are confirmed against your own credit alert rather than a customer screenshot; (4) every staff member uses an individual login audited against peer medians; and (5) reorder decisions are driven by net margin contribution and cycle counts rather than shelf guesses.
                </p>
              </div>

              {/* Collapsible Mobile Table of Contents */}
              <details className="lg:hidden mb-10 rounded-2xl border border-slate-200 bg-slate-50/80 px-5 py-4 group">
                <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-black uppercase tracking-widest text-slate-800">
                  <span className="inline-flex items-center gap-2">
                    <List className="h-3.5 w-3.5 text-orange-600" />
                    On this page ({NAV_SECTIONS.length} sections)
                  </span>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-90" />
                </summary>
                <nav className="mt-4 pt-3 border-t border-slate-200/80 flex flex-col gap-2.5">
                  {NAV_SECTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        const el = document.getElementById(item.id);
                        if (el) el.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="text-left text-xs font-semibold text-slate-600 hover:text-orange-600 transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </nav>
              </details>

              {/* Content Area */}
              <div
                className="max-w-none
                [&_h2]:font-semibold [&_h3]:font-semibold
                [&_h2]:tracking-tight [&_h3]:tracking-tight
                [&_h2]:text-slate-900 [&_h3]:text-slate-900
                [&_h2]:text-2xl [&_h2]:sm:text-3xl [&_h3]:text-xl
                [&_h2]:mt-12 [&_h3]:mt-8
                [&_h2]:mb-5 [&_h3]:mb-4
                [&_p]:text-slate-600 [&_p]:text-base [&_p]:leading-loose [&_p]:mb-6
                [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-6 [&_li]:text-slate-600 [&_li]:leading-loose [&_li]:mb-2
                [&_strong]:text-slate-900 [&_strong]:font-semibold
                [&_a]:text-orange-600 [&_a]:no-underline hover:[&_a]:underline
                [&_blockquote]:border-l-2 [&_blockquote]:border-orange-300 [&_blockquote]:pl-6 [&_blockquote]:italic [&_blockquote]:text-slate-600 [&_blockquote]:my-8
                [&_hr]:border-slate-100 [&_hr]:my-12
                [&_table]:border-collapse [&_th]:text-left [&_th]:font-semibold [&_th]:text-slate-900 [&_th]:pb-3 [&_td]:py-3.5 [&_td]:border-t [&_td]:border-slate-100"
              >
                <h2 id="diagnostic" className="scroll-mt-32">
                  Why Profitable Shops Stall Between ₦5 Million and ₦20 Million a Month
                </h2>
                <p>
                  Most Nigerian supermarkets, pharmacies, gadget dealers, and wholesale provision stores do not fail for lack of demand. They stall because the owner’s physical presence is the operating system. When the owner stands behind the counter, transfers are verified properly, discounts require permission, fast movers get reordered on time, and cash reconciles at 9pm.
                </p>
                <p>
                  The moment that owner steps away for ten days — or opens a second branch across town — four leaks open at once: unverified transfer screenshots slip past a pressured cashier, high-margin A-class items stock out while cash sits trapped in slow C-class cartons, supplier price hikes eat the replacement margin before shelf prices are updated, and stock adjustments hide unexplained shortages.
                </p>
                <p>
                  Replacing owner presence with software only works when the software enforces specific operational rules. Below are the five pillars that turn an owner-dependent shop into an auditable retail system, together with how to set each one up.
                </p>

                <hr />

                <h2 id="pillar-1-sku" className="scroll-mt-32">
                  Pillar 1: SKU, Unit-of-Measure, and Landed Cost Discipline
                </h2>
                <p>
                  Every downstream report in a POS — gross margin, reorder alerts, branch transfers, and stock valuation — is only as honest as three fields on the product record:
                </p>
                <ul>
                  <li>
                    <strong>One canonical SKU and name per item:</strong> If one clerk enters <em>&quot;Peak Milk 400g Tin&quot;</em> and another enters <em>&quot;Peak 400g&quot;</em>, your sales velocity is split across two records, neither triggers a reorder alert on time, and your stocktake variance is permanently distorted. Print scannable labels using our <Link href="/tools/barcode-generator">free Code-128 barcode and sticker generator</Link> for any item that arrives without a manufacturer barcode.
                  </li>
                  <li>
                    <strong>One fixed sellable base unit:</strong> Decide on day one whether an item is tracked by the piece, pack, or carton. Receiving 10 cartons as <code>10</code> and selling 240 individual tins as <code>240</code> creates a phantom negative balance of <code>-230</code> that makes real theft impossible to isolate. See our <Link href="/blog/excel-to-pos-migration-guide">Excel to POS migration guide</Link> for the exact cleaning sequence before import.
                  </li>
                  <li>
                    <strong>Landed cost price updated on every supplier delivery:</strong> In an inflationary market, last month’s cost price overstates this month’s margin. When a supplier invoice moves from ₦18,500 to ₦21,000 a carton, update the cost price at receiving so your <Link href="/blog/abc-analysis-retail-inventory">ABC profit ranking</Link> reflects replacement cost rather than historical cost.
                  </li>
                </ul>

                <h2 id="pillar-2-offline" className="scroll-mt-32">
                  Pillar 2: Local-First Counter Speed and Offline Continuity
                </h2>
                <p>
                  A browser-only cloud POS that freezes when MTN or Airtel drops for forty minutes forces your cashiers back onto a paper exercise book. Once staff switch to paper mid-rush, at least 10% to 15% of those handwritten lines never make it into the computer afterwards, and your inventory counts break that same evening.
                </p>
                <p>
                  Zeneva is built local-first: the Windows/macOS desktop shell runs an embedded SQLite database (<code>zeneva.db</code>) via Tauri 2.0, and the Android app persists to local IndexedDB. Every sale, receipt, and stock deduction commits locally in milliseconds, prints directly to an 80mm or 58mm ESC/POS thermal printer, and queues in an encrypted offline buffer until the network returns. Read the complete technical drill in our <Link href="/blog/offline-pos-internet-outage">offline POS outage playbook</Link> and <Link href="/blog/high-volume-retail-scaling">high-volume counter scaling guide</Link>.
                </p>

                <h2 id="pillar-3-payments" className="scroll-mt-32">
                  Pillar 3: Unforgeable Transfer and Cash Verification
                </h2>
                <p>
                  Bank transfers account for over half of counter payments in urban Nigerian retail, and edited payment screenshots are the single easiest external loss at rush hour. Asking a 22-year-old cashier to judge whether a screenshot on a customer’s phone is real while six shoppers wait in line is a structural failure.
                </p>
                <p>
                  Write one non-negotiable counter rule: <strong>goods leave only when the credit alert lands on your side of the counter</strong>. With <Link href="/blog/the-power-of-zeneva-terminal">Zeneva Terminal</Link>, customer transfers go to a dedicated collection account that pushes an immediate visual banner and audio chime to the POS screen with the exact Naira figure and payer reference — without exposing the owner’s main corporate bank balance to counter staff.
                </p>

                <h2 id="pillar-4-forensics" className="scroll-mt-32">
                  Pillar 4: Individual Logins and Peer-Median Loss Prevention
                </h2>
                <p>
                  Internal shrinkage at the till rarely looks like someone carrying a carton out the back door. It happens through four digital habits: voiding a cash sale after the customer walks away with a printed receipt, applying an unauthorized discount and pocketing the difference, overriding a price for an acquaintance, or writing off missing stock as &quot;damaged.&quot;
                </p>
                <p>
                  Stopping it requires two layers working together:
                </p>
                <ul>
                  <li>
                    <strong>Strict Role-Based Access Control (RBAC):</strong> Give every cashier a personal login, block counter roles from editing product prices or deleting stock, and require manager approval for voids and backdated entries.
                  </li>
                  <li>
                    <strong>Pure-Arithmetic Peer-Median Forensics:</strong> Zeneva’s loss-prevention scanner does not use generative AI to guess who is stealing. It computes the mathematical median void rate, discount rate, and price-override frequency across your staff (excluding the cashier being evaluated from the peer median) and flags statistically significant outliers for your weekly ten-minute audit. Full details are in our <Link href="/blog/prevent-retail-theft-audit-logs">audit log theft-detection guide</Link>.
                  </li>
                </ul>

                <h2 id="pillar-5-liquidity" className="scroll-mt-32">
                  Pillar 5: Margin Contribution, Cycle Counts, and Cash Conversion
                </h2>
                <p>
                  Many store owners feel broke while standing inside a shop packed with ₦15 million of stock. That is the retail liquidity trap: your working capital is locked inside slow-moving C-class items while your top 150 A-class items — which generate 75% of your actual Naira gross margin — repeatedly run out of stock.
                </p>
                <p>
                  Replace annual shop-closing stocktakes with a weekly 20-minute blind cycle count (<Link href="/blog/retail-stocktake-checklist">use our retail stocktake checklist</Link>), set per-product <Link href="/blog/retail-reorder-points">reorder points</Link> based on real daily velocity and supplier lead time, and run a monthly clearance ladder on <Link href="/blog/dead-stock-trapped-cash">dead stock</Link> that has not moved in 60 to 90 days. When pricing VAT-able goods or B2B invoices, verify your net margin after tax using our <Link href="/tools/nigeria-vat-calculator">free Nigeria 7.5% VAT &amp; profit margin calculator</Link>.
                </p>

                {/* Operational Diagnostic Matrix */}
                <div className="my-12 overflow-hidden rounded-3xl border border-slate-200 bg-slate-50/50 p-1">
                  <div className="bg-white rounded-[1.4rem] overflow-hidden border border-slate-100">
                    <div className="p-5 border-b border-slate-100 bg-slate-50/70">
                      <h3 className="!mt-0 !mb-0 text-base font-black text-slate-900 tracking-tight">
                        The 5-Pillar Retail Operations Diagnostic Matrix
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50/50 text-slate-500 font-bold uppercase tracking-widest text-[10px]">
                          <tr>
                            <th className="px-5 py-3.5">Pillar</th>
                            <th className="px-5 py-3.5">Broken Shop Symptom</th>
                            <th className="px-5 py-3.5">Zeneva Control</th>
                            <th className="px-5 py-3.5">Weekly Metric to Check</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                          <tr>
                            <td className="px-5 py-3.5 font-bold text-slate-900">1. SKU &amp; Cost Data</td>
                            <td className="px-5 py-3.5 text-slate-600">Duplicate product names; negative stock balances</td>
                            <td className="px-5 py-3.5 text-slate-700">Single base unit + landed cost updated on receipt</td>
                            <td className="px-5 py-3.5 text-slate-600">0 negative-stock SKUs</td>
                          </tr>
                          <tr>
                            <td className="px-5 py-3.5 font-bold text-slate-900">2. Offline Continuity</td>
                            <td className="px-5 py-3.5 text-slate-600">Paper fallback during network or power cuts</td>
                            <td className="px-5 py-3.5 text-slate-700">Local SQLite till + queued background cloud sync</td>
                            <td className="px-5 py-3.5 text-slate-600">100% receipts issued via POS</td>
                          </tr>
                          <tr>
                            <td className="px-5 py-3.5 font-bold text-slate-900">3. Payment Proof</td>
                            <td className="px-5 py-3.5 text-slate-600">Fake transfer screenshots &amp; end-of-day short cash</td>
                            <td className="px-5 py-3.5 text-slate-700">Zeneva Terminal live credit alert linked to receipt</td>
                            <td className="px-5 py-3.5 text-slate-600">Expected vs banked transfers = ₦0 gap</td>
                          </tr>
                          <tr>
                            <td className="px-5 py-3.5 font-bold text-slate-900">4. Loss Prevention</td>
                            <td className="px-5 py-3.5 text-slate-600">Shared &quot;cashier&quot; login; unattributed voids</td>
                            <td className="px-5 py-3.5 text-slate-700">Named RBAC logins + peer-median forensic scan</td>
                            <td className="px-5 py-3.5 text-slate-600">Void &amp; override rate by staff member</td>
                          </tr>
                          <tr>
                            <td className="px-5 py-3.5 font-bold text-slate-900">5. Cash Conversion</td>
                            <td className="px-5 py-3.5 text-slate-600">Full shelves but no cash to restock fast movers</td>
                            <td className="px-5 py-3.5 text-slate-700">ABC margin ranking + blind cycle counts + dead-stock ladder</td>
                            <td className="px-5 py-3.5 text-slate-600">0 stockouts on top 50 A-class SKUs</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                <h2 id="multi-branch" className="scroll-mt-32">
                  Scaling From One Shop to Three Without Losing Stock in Transit
                </h2>
                <p>
                  Before signing a lease on a second shop, apply the two-week absence test from our <Link href="/blog/mastering-multi-branch-management">multi-branch management guide</Link>: if branch one cannot hold its margin and stock accuracy for two weeks without you standing in it, a second location will double your overhead and halve your control.
                </p>
                <p>
                  Once you do expand, never move stock between locations using two separate manual adjustments. Record every movement as a three-state transfer (<strong>Dispatched → In Transit → Received</strong>) so any two-carton shortfall between the warehouse and the branch is caught by a named receiver the day the van arrives.
                </p>

                <h2 id="rollout" className="scroll-mt-32">
                  The 14-Day Operational Rollout Sequence
                </h2>
                <ul>
                  <li>
                    <strong>Days 1–3 (Catalogue &amp; Top 100 SKUs):</strong> Import your cleaned product sheet via Smart Importer, verify cost and selling prices on your top 100 fast movers, and print barcode labels for unlabelled items.
                  </li>
                  <li>
                    <strong>Days 4–7 (Counter &amp; Staff Cutover):</strong> Create individual staff logins, lock price overrides on cashier roles, test offline checkout by unplugging the router mid-sale, and enforce POS-issued thermal or WhatsApp receipts for every customer.
                  </li>
                  <li>
                    <strong>Days 8–14 (Cycle Count &amp; Weekly Audit):</strong> Run your first blind cycle count on 30 A-class items, review the weekly void and price-override log, and set calculated reorder thresholds on your top revenue drivers. Compare total first-year costs in our <Link href="/blog/pos-system-price-nigeria-2026">2026 Nigeria POS pricing breakdown</Link>.
                  </li>
                </ul>

                {/* Free Manual Utility Bridge */}
                <div className="mt-14 rounded-2xl border-2 border-dashed border-slate-200 bg-[#F9F8F6] p-6 sm:p-8">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="space-y-2 max-w-xl">
                      <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-orange-700 bg-orange-100 px-2.5 py-1 rounded-full">
                        <Wrench className="h-3 w-3" />
                        <span>Local Market Playbooks</span>
                      </div>
                      <h4 className="text-lg sm:text-xl font-black text-slate-950 tracking-tight !mt-2 !mb-1">
                        Hardware Checklists &amp; ROI Guides by Nigerian Retail Hub
                      </h4>
                      <p className="text-sm text-slate-600 leading-relaxed !mb-0">
                        Inspect recommended 80mm thermal printers, 2D barcode scanners, and offline setups tailored for Lagos, Abuja, Kano, Ibadan, and Onitsha retail hubs.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row md:flex-col gap-2.5 shrink-0">
                      <Link
                        href="/pos"
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 !text-white font-bold text-xs whitespace-nowrap transition-colors no-underline"
                      >
                        Explore Market POS Hubs
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={buildBlogAttributionUrl('/signup', STANDALONE_SLUG, 'tool_bridge')}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-orange-50 border border-slate-200 !text-slate-900 font-bold text-xs whitespace-nowrap transition-colors no-underline"
                      >
                        Try Zeneva Free (1 Till)
                      </Link>
                    </div>
                  </div>
                </div>

                {/* FAQ Section */}
                <div className="mt-20 pt-14 border-t border-slate-100">
                  <h3 className="text-2xl font-black text-slate-950 mb-8 tracking-tight font-bricolage">
                    Operational FAQ
                  </h3>
                  <Accordion type="multiple" className="w-full">
                    {MASTERING_RETAIL_FAQS.map((item, index) => (
                      <AccordionItem key={index} value={`item-${index}`} className="border-slate-100">
                        <AccordionTrigger className="text-left font-bold text-slate-900 hover:text-orange-600 transition-all py-4 text-base">
                          {item.question}
                        </AccordionTrigger>
                        <AccordionContent className="text-slate-500 text-base leading-relaxed pb-4">
                          {item.answer}
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                </div>

                {/* Verified E-E-A-T Editorial & Technical Review Credential Box */}
                <div className="mt-14 rounded-2xl border border-slate-200 bg-slate-50/70 p-6 flex flex-col sm:flex-row items-start gap-4">
                  <div className="h-11 w-11 rounded-xl bg-slate-950 text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="h-5 w-5 text-orange-400" />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-black text-slate-950 !mb-0">
                        Authored &amp; Technically Reviewed by Zeneva Retail Engineering
                      </p>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        CAC Reg: BN 9673520
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed !mb-0">
                      Verified against Zeneva&apos;s production SQLite offline POS engine and peer-median forensic scanner. Built in Lagos for high-volume physical stores across West Africa.
                    </p>
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] font-bold">
                      <Link href="/about/our-mission" className="text-orange-600 hover:underline">
                        Our Mission &amp; Team
                      </Link>
                      <Link href="/compare" className="text-slate-700 hover:text-slate-950 hover:underline">
                        Live Competitor Matrix
                      </Link>
                      <Link href="/status" className="text-slate-700 hover:text-slate-950 hover:underline">
                        System Uptime Observatory
                      </Link>
                    </div>
                  </div>
                </div>
              </div>

              {/* Share */}
              <div className="mt-20 pt-10 border-t border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-6">
                  <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400">
                    Share
                  </span>
                  <div className="flex gap-4">
                    <button
                      type="button"
                      onClick={copyLink}
                      aria-label="Copy article link"
                      title="Copy link"
                      className="text-slate-400 hover:text-slate-900 transition-colors"
                    >
                      <Share2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={shareOnX}
                      aria-label="Share on X"
                      title="Share on X"
                      className="text-slate-400 hover:text-slate-900 transition-colors"
                    >
                      <Twitter className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={shareOnWhatsApp}
                      aria-label="Share on WhatsApp"
                      title="Share on WhatsApp"
                      className="text-slate-400 hover:text-emerald-600 transition-colors"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <Button
                  asChild
                  variant="link"
                  className="text-slate-400 hover:text-slate-900 p-0 h-auto text-[11px] font-bold uppercase tracking-widest no-underline"
                >
                  <Link href="/blog" className="flex items-center gap-2">
                    <ChevronLeft className="h-3 w-3" />
                    All articles
                  </Link>
                </Button>
              </div>

              {/* Next Steps CTA */}
              <div className="mt-16 rounded-[2.5rem] bg-gradient-to-l from-[#f1dfd1] to-white text-slate-900 p-8 md:p-14 relative overflow-hidden group border border-dashed border-[#f1dfd1]">
                <div className="absolute inset-0 grid-lines opacity-10 pointer-events-none" />
                <div className="relative z-10 flex flex-col md:flex-row items-center justify-between gap-8 text-center md:text-left">
                  <div className="max-w-md">
                    <h3 className="text-2xl md:text-3xl font-semibold tracking-tight mb-3 leading-tight text-slate-950">
                      Test Zeneva on one till for free
                    </h3>
                    <p className="text-slate-600 font-medium text-base">
                      Start free on one till — offline POS, unlimited products, receipts, and margin tracking included. Upgrade only when you add staff or branches.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-4 w-full md:w-auto">
                    <Link
                      href={buildBlogAttributionUrl('/signup', STANDALONE_SLUG, 'footer_cta')}
                      className="hover:bg-[#0f172a] transition-colors text-sm font-medium text-white tracking-tight font-dm-sans bg-[#1e293b] rounded-md pt-2.5 pr-8 pb-2.5 pl-8 shadow-sm text-center"
                    >
                      Start Free
                    </Link>
                    <Link
                      href={buildBlogAttributionUrl('/pricing', STANDALONE_SLUG, 'footer_pricing')}
                      className="transition-colors text-sm font-medium bg-[#ffffff] border rounded-md px-8 py-2.5 font-dm-sans tracking-tight hover:text-slate-600 text-slate-900 border-stone-200 shadow-sm text-center"
                    >
                      View Pricing
                    </Link>
                  </div>
                </div>
              </div>
            </article>

            {/* Sidebar / On this page */}
            <aside className="hidden lg:block">
              <div className="sticky top-40 space-y-10">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 mb-5 font-mono">
                    On this page
                  </p>
                  <div className="space-y-5">
                    <p className="text-xs font-medium text-slate-500 leading-relaxed border-l-2 border-slate-100 pl-4 mb-4">
                      The five operational controls that let a Nigerian retail store scale without leaks.
                    </p>
                    <nav className="flex flex-col gap-3.5">
                      {NAV_SECTIONS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            const el = document.getElementById(item.id);
                            if (el) el.scrollIntoView({ behavior: 'smooth' });
                          }}
                          className={cn(
                            'text-left text-xs font-bold transition-all duration-300',
                            activeSection === item.id
                              ? 'text-orange-600 pl-2'
                              : 'text-slate-500 hover:text-slate-900'
                          )}
                        >
                          {item.label}
                        </button>
                      ))}
                    </nav>
                  </div>
                </div>

                <div className="pt-8 border-t border-slate-100">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 mb-4 font-mono">
                    Take Action
                  </p>
                  <div className="flex flex-col gap-3 p-5 rounded-2xl bg-[#FFF7ED]/80 border-2 border-dashed border-orange-200 shadow-sm">
                    <span className="text-[10px] font-black uppercase tracking-widest text-orange-700">
                      Free 1-Till Starter Plan
                    </span>
                    <p className="text-sm font-extrabold text-slate-950 leading-snug">
                      Test Zeneva offline on your shop counter
                    </p>
                    <Link
                      href={buildBlogAttributionUrl('/signup', STANDALONE_SLUG, 'sidebar_cta')}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold transition-colors"
                    >
                      Start Free on 1 Till <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href="/tools"
                      className="inline-flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-orange-300 text-slate-800 text-[11px] font-bold transition-colors"
                    >
                      <span>Free Retail Calculators</span>
                      <Wrench className="h-3 w-3 text-orange-600 shrink-0 ml-1" />
                    </Link>
                    <Link
                      href={buildBlogAttributionUrl('/compare', STANDALONE_SLUG, 'sidebar_compare')}
                      className="inline-flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-slate-700 text-[11px] font-bold transition-colors"
                    >
                      <span>Compare POS Systems</span>
                      <Layers className="h-3 w-3 text-slate-500 shrink-0 ml-1" />
                    </Link>
                  </div>
                </div>

                <div className="pt-8 border-t border-slate-100">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 mb-5 font-mono">
                    Buying Guides
                  </p>
                  <div className="flex flex-col gap-5">
                    <Link href="/blog/pos-system-price-nigeria-2026" className="group block">
                      <h4 className="text-sm font-bold leading-snug text-slate-600 group-hover:text-slate-900 transition-colors mb-1">
                        POS System Prices in Nigeria (2026): What You Actually Pay
                      </h4>
                      <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                        <span>Buying Guides</span>
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          Read <ChevronRight className="h-2.5 w-2.5" />
                        </span>
                      </div>
                    </Link>
                    <Link href="/blog/zeneva-vs-loyverse-odoo-quickbooks-pos" className="group block">
                      <h4 className="text-sm font-bold leading-snug text-slate-600 group-hover:text-slate-900 transition-colors mb-1">
                        Zeneva vs Loyverse, Odoo and QuickBooks POS
                      </h4>
                      <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                        <span>POS Comparisons</span>
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          Read <ChevronRight className="h-2.5 w-2.5" />
                        </span>
                      </div>
                    </Link>
                    <Link href="/blog/offline-pos-internet-outage" className="group block">
                      <h4 className="text-sm font-bold leading-snug text-slate-600 group-hover:text-slate-900 transition-colors mb-1">
                        Offline POS: How to Keep Selling When the Internet Goes Down
                      </h4>
                      <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                        <span>Multi-Branch &amp; Offline</span>
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          Read <ChevronRight className="h-2.5 w-2.5" />
                        </span>
                      </div>
                    </Link>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </main>

        <MarketingFooter />
      </div>
    </ThemeProvider>
  );
}
