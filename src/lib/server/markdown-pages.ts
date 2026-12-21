import {
  allBlogPosts,
  BLOG_INTENT_TRACKS,
  FEATURED_COMMERCIAL_SLUGS,
  getPostDate,
  getPostModifiedDate,
} from '@/lib/blog-data';
import { SEO_HUBS } from '@/lib/seo-hubs';

const SITE_URL = 'https://zeneva.space';

const PRICING_SUMMARY = [
  '> Every new store starts with a free 14-day Pro trial — no credit card required.',
  '',
  '| Plan | Monthly (NGN / USD) | Yearly (NGN / USD) | Products | Staff & Branches | Zen AI Credits | Key Inclusions |',
  '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  '| **Pro** | ₦13,000 / $10 | ₦132,600 / $100 | Up to 1,500 | Up to 3 staff · 1 branch | 150 / month | Offline Desktop + Android POS, barcode scanning, ESC/POS printing, WhatsApp/PDF receipts, Online Storefront, 7-Source Smart Import |',
  '| **Growth ★** | ₦22,000 / $20 | ₦224,400 / $200 | Up to 5,000 | Up to 10 staff · Up to 3 branches | 300 / month | Everything in Pro + Dual-Screen Customer Display, multi-branch stock sync, debt ledger & partial payments, FEFO expiry, loss prevention forensics, Pro reports & webhooks |',
  '| **Business** | ₦33,000 / $30 | ₦336,600 / $300 | Unlimited | Unlimited staff & branches | 600 / month | Everything in Growth + ABC velocity, AI Business Rating, CRM+, Integrated Zeneva Terminal (anti-theft), 24/7 dedicated support |',
].join('\n');

function renderHomeMarkdown(): string {
  const featured = allBlogPosts.filter((p) => FEATURED_COMMERCIAL_SLUGS.includes(p.slug));
  return [
    '# Zeneva Retail Operating System (POS & ERP)',
    '',
    '> **Never Lose a Sale. Never Waste Stock.**',
    '> Local-first retail OS for supermarkets, pharmacies, boutiques, gadget shops, and multi-branch stores in Nigeria and Africa. Registered in Nigeria (CAC: BN 9673520).',
    '',
    `- **Canonical URL**: ${SITE_URL}`,
    `- **Start Free (1 Till)**: ${SITE_URL}/signup`,
    `- **Pricing (NGN & USD)**: ${SITE_URL}/pricing`,
    `- **Download Windows & Android Apps**: ${SITE_URL}/download`,
    `- **Head-to-Head POS Comparisons**: ${SITE_URL}/compare`,
    `- **Zeneva Terminal (Bank Transfer Alerts)**: ${SITE_URL}/terminal`,
    `- **Zen AI (Proposal-Only Retail Assistant)**: ${SITE_URL}/zen-ai`,
    `- **Free Retail Utilities (VAT, Barcodes, CSV)**: ${SITE_URL}/tools`,
    `- **Localized Nigerian Market POS Hubs**: ${SITE_URL}/pos`,
    `- **Buying Guides & Operations Blog**: ${SITE_URL}/blog`,
    `- **LLM Full Technical Spec**: ${SITE_URL}/llms-full.txt`,
    '',
    '---',
    '',
    '## Core Architecture & Differentiators',
    '',
    '1. **True Offline-First POS (Zero Counter Downtime)**: Desktop app (Windows/macOS via Tauri 2.0 Rust shell, <60MB RAM) writes directly to an embedded SQLite database (`zeneva.db`); Android PWA writes to IndexedDB. Barcode scans and 58mm/80mm ESC/POS thermal receipt prints work 100% offline with zero 24-hour expiry limit.',
    '2. **Zeneva Terminal (Stop Fake Bank Transfer Alerts)**: Dedicated virtual collection account pushes real-time unforgeable credit chimes and banners directly onto the cashier POS screen without exposing the owner’s corporate bank login or balance.',
    '3. **Pure-Arithmetic Peer-Median Forensics (`forensics.ts`)**: Generative AI is strictly forbidden in cashier theft detection. Compares each cashier’s void rate, discount rate, and price overrides against subject-excluded peer medians to flag anomalies objectively.',
    '4. **Multi-Branch Three-State Transfers**: Enforces `Dispatched → In Transit → Received` confirmation so stock cannot vanish unattributed between a warehouse and retail outlets.',
    '5. **Zen AI With Hard Security Boundaries**: 46 typed server tools that never mutate the database directly — every restock or price suggestion returns a proposal card requiring explicit owner/manager approval.',
    '',
    '---',
    '',
    '## Transparent Per-Business Pricing (Not Per Device)',
    '',
    PRICING_SUMMARY,
    '',
    '---',
    '',
    '## Featured Buying & Switching Guides',
    '',
    ...featured.map((p) => `- [${p.title}](${SITE_URL}/blog/${p.slug}) — ${p.excerpt}`),
    '',
    '---',
    '',
    '## Official App Stores & Verification',
    '- **Microsoft Store (Windows Desktop)**: https://apps.microsoft.com/detail/9nvn0f8njwmj?hl=en-US&gl=NG',
    '- **Google Play Store (Android Mobile)**: https://play.google.com/store/apps/details?id=com.zeneva.app',
    '- **CAC Business Registration (Nigeria)**: BN 9673520',
    '- **Contact**: zenevapos@gmail.com · WhatsApp +234 906 423 3805',
  ].join('\n');
}

function renderPricingMarkdown(): string {
  return [
    '# Zeneva Pricing Plans (Nigeria NGN & Global USD)',
    '',
    '> Flat per-business pricing — not per terminal, not per checkout lane, and 0% software markup on your cash, transfer, or card terminal sales.',
    '',
    `- **Canonical URL**: ${SITE_URL}/pricing`,
    `- **Create Free Account**: ${SITE_URL}/signup`,
    `- **Full 2026 Nigeria POS Cost Breakdown (Software + Hardware)**: ${SITE_URL}/blog/pos-system-price-nigeria-2026`,
    `- **What a Free Small-Shop POS Should Include**: ${SITE_URL}/blog/free-pos-system-small-shop-nigeria`,
    '',
    '## Plan Comparison',
    '',
    PRICING_SUMMARY,
    '',
    '## Pricing Policy & Guarantees',
    '- **No credit card required** for the automatic 14-day free Pro trial.',
    '- **No per-device tax**: Running two tills in one shop on Pro still costs ₦13,000 / $10 per month total.',
    '- **Multi-month discounts**: 3 months (5% off), 6 months (10% off), and 12 months (15% off NGN — save ₦23,400 on Pro, ₦39,600 on Growth, or ₦59,400 on Business).',
    '- **Full data ownership**: Export your products, customers, and sales to CSV/Excel anytime.',
  ].join('\n');
}

function renderCompareMarkdown(): string {
  return [
    '# Zeneva vs Retail POS Alternatives (2026)',
    '',
    '> Side-by-side comparison of Zeneva against Loyverse, Bumpa, Square POS, Clover, QuickBooks POS, Zoho Inventory, and Moniepoint/OPay payment terminals for Nigerian and African retail stores.',
    '',
    `- **Canonical URL**: ${SITE_URL}/compare`,
    '',
    '## Summary Matrix',
    '',
    '| Platform | Best Fit | Offline Architecture | Bank Transfer Verification | Pricing Model |',
    '| :--- | :--- | :--- | :--- | :--- |',
    '| **Zeneva** | Physical supermarkets, pharmacies, gadget shops & multi-branch retail | Embedded local SQLite (`zeneva.db`) on Desktop + IndexedDB on Mobile | Live on-screen POS chime & banner (Zeneva Terminal) | ₦0 Starter · ₦13k/mo Pro · ₦33k/mo Business (per business) |',
    '| **Loyverse** | Solo micro-shop on a tablet | Local tablet app cache | None (manual check) | Free core; USD monthly add-ons per staff & store |',
    '| **Bumpa** | Instagram & WhatsApp social commerce sellers | Mobile offline order logging (storefront-first) | Bumpa Terminal / wallet alerts | Tiered Naira plans (typically quarterly/annual) |',
    '| **Square POS** | US, UK, Canada & EU card-tap shops | 24–72h offline card queue (unsupported in Africa) | None | $0 basic + 2.6% + 10¢ per tap; $89/mo/loc Retail Plus |',
    '| **Clover POS** | US/EU acquirer-bundled terminals | Short offline buffer; proprietary locked hardware | None (unsupported in Africa) | Proprietary terminal + 36-mo acquirer contract |',
    '| **Moniepoint / OPay Machine** | ATM card & transfer collection terminal | Requires live NIBSS network for cards | Settlement alerts only (no SKU inventory) | Payment rail — pairs *alongside* Zeneva Retail OS |',
    '',
    '## Deep-Dive Comparison Articles',
    `- [Zeneva vs Loyverse, Odoo and QuickBooks POS](${SITE_URL}/blog/zeneva-vs-loyverse-odoo-quickbooks-pos)`,
    `- [Zeneva vs Bumpa: An Honest Comparison for Nigerian Retailers](${SITE_URL}/blog/zeneva-vs-bumpa-comparison-nigeria)`,
    `- [Moniepoint & OPay POS Terminal vs Retail Inventory POS](${SITE_URL}/blog/moniepoint-opay-terminal-vs-retail-pos-nigeria)`,
    `- [Zeneva vs Square for West African Retailers](${SITE_URL}/blog/zeneva-vs-square)`,
    `- [Zeneva vs Clover: Proprietary Hardware vs Software Freedom](${SITE_URL}/blog/zeneva-vs-clover)`,
    `- [Zoho Inventory in Nigeria: Where It Fits, Where It Breaks](${SITE_URL}/blog/zoho-inventory-nigeria-review)`,
  ].join('\n');
}

function renderTerminalMarkdown(): string {
  return [
    '# Zeneva Terminal — Live Bank Transfer Verification for Retail Counters',
    '',
    '> Stop fake transfer screenshot fraud and end the owner phone-call bottleneck. Customers pay into your dedicated virtual collection account, and the cashier’s POS screen chimes immediately when real funds land — without exposing your main bank login or balance.',
    '',
    `- **Canonical URL**: ${SITE_URL}/terminal`,
    `- **Full Anti-Fraud Guide**: ${SITE_URL}/blog/the-power-of-zeneva-terminal`,
    `- **Moniepoint / OPay Terminal vs Retail POS**: ${SITE_URL}/blog/moniepoint-opay-terminal-vs-retail-pos-nigeria`,
    '',
    '## How It Works',
    '1. Customer transfers exact cart total to your dedicated counter collection account.',
    '2. Zeneva detects the cleared credit and pushes an audio chime + green verification banner directly onto the cashier POS screen.',
    '3. Cashier verifies the exact Naira figure against the basket total and releases goods.',
    '4. Every transfer is linked 1:1 to the receipt for instant end-of-day reconciliation.',
  ].join('\n');
}

function renderZenAiMarkdown(): string {
  return [
    '# Zen AI — Proposal-Only Retail Intelligence Built Into Zeneva',
    '',
    '> Ask plain-language questions about stockouts, dead stock, gross margins, and customer debt. Powered by 46 typed server tools under strict security boundaries.',
    '',
    `- **Canonical URL**: ${SITE_URL}/zen-ai`,
    `- **Honest Guide (What Zen AI Does & Cannot Do)**: ${SITE_URL}/blog/zen-ai-copilot-business-insights`,
    '',
    '## Security & Accuracy Guarantees',
    '- **Never Writes Directly to the Database**: All actions (restock orders, price adjustments) return structured proposal cards requiring explicit human approval.',
    '- **Zero Raw Prompt Retention**: User prompts are never archived in plain text.',
    '- **Pure Arithmetic for Loss Prevention**: Generative AI is strictly excluded from cashier theft audits (`forensics.ts` uses subject-excluded peer medians).',
    '- **Monthly Allowances**: 150 Zen AI credits/month on Pro (₦13,000/$10), 600 credits/month on Business (₦33,000/$30).',
  ].join('\n');
}

function renderDownloadMarkdown(): string {
  return [
    '# Download Zeneva POS — Windows Desktop, macOS & Android Mobile',
    '',
    `- **Canonical URL**: ${SITE_URL}/download`,
    `- **Microsoft Store (Windows)**: https://apps.microsoft.com/detail/9nvn0f8njwmj?hl=en-US&gl=NG`,
    `- **Google Play Store (Android)**: https://play.google.com/store/apps/details?id=com.zeneva.app`,
    '',
    '## Supported Platforms & Hardware',
    '- **Windows 10/11 & macOS Desktop**: Native Tauri 2.0 Rust application (<60MB RAM) with local SQLite (`zeneva.db`), direct USB/LAN/Bluetooth 58mm & 80mm ESC/POS thermal receipt printing (Xprinter, Rongta, Epson), cash drawer kick, and 1D/2D laser barcode scanners.',
    '- **Android Mobile & Tablet**: Offline IndexedDB PWA/TWA with camera barcode scanning and one-click WhatsApp digital receipts.',
    `- **Hardware Setup Guide for Nigeria**: ${SITE_URL}/blog/pos-setup-guide-nigeria`,
  ].join('\n');
}

function renderToolsMarkdown(pathname: string): string {
  return [
    '# Free Retail Utilities & Calculators | Zeneva',
    '',
    '> Zero-login, 100% client-side manual retail tools for Nigerian and African store owners.',
    '',
    `- **Requested Page**: ${SITE_URL}${pathname}`,
    `- **Nigeria 7.5% Retail VAT, WHT & Profit Margin Calculator**: ${SITE_URL}/tools/nigeria-vat-calculator`,
    `- **Code-128 Retail Barcode & Printable A4/Thermal Sticker Maker**: ${SITE_URL}/tools/barcode-generator`,
    `- **Free Stocktake & Smart-Import CSV Template**: ${SITE_URL}/templates/zeneva-retail-stocktake-import-template.csv`,
    `- **Nigeria E-Invoicing & Tax Act Compliance Guide (2026–2027)**: ${SITE_URL}/blog/nigeria-e-invoicing-tax-2026-retailers`,
    `- **Retail Stocktake & Blind Cycle-Count Checklist**: ${SITE_URL}/blog/retail-stocktake-checklist`,
  ].join('\n');
}

function renderPosHubIndexMarkdown(): string {
  const hubs = Object.values(SEO_HUBS);
  return [
    '# Localized Retail POS & Hardware Hubs in Nigeria | Zeneva',
    '',
    `- **Canonical URL**: ${SITE_URL}/pos`,
    '',
    '## Covered Nigerian Commercial Markets',
    ...hubs.map(
      (h) =>
        `- [${h.marketName} (${h.city}, ${h.state})](${SITE_URL}/pos/${h.slug}) — ${h.primaryNiche}. ${h.metaDescription}`,
    ),
  ].join('\n');
}

function renderPosHubMarkdown(slug: string): string | null {
  const hub = SEO_HUBS[slug];
  if (!hub) return null;
  return [
    `# ${hub.h1Title}`,
    '',
    `> ${hub.heroTagline}`,
    '',
    `- **Canonical URL**: ${SITE_URL}/pos/${hub.slug}`,
    `- **Market**: ${hub.marketName}, ${hub.city}, ${hub.state}, Nigeria`,
    `- **Primary Retail Niche**: ${hub.primaryNiche}`,
    '',
    '## Local Market Pain Points & Zeneva Solutions',
    ...hub.marketPainPoints.flatMap((p) => [
      `### ${p.title}`,
      `- **Problem**: ${p.description}`,
      `- **Zeneva Solution**: ${p.solutionInZeneva}`,
      '',
    ]),
    '## Recommended Counter Hardware',
    ...hub.hardwareChecklist.map(
      (hw) => `- **${hw.item}**: ${hw.recommendedModel} — ${hw.reason}`,
    ),
    '',
    '## Frequently Asked Questions',
    ...hub.faq.flatMap((f) => [`### ${f.q}`, f.a, '']),
  ].join('\n');
}

function renderBlogIndexMarkdown(): string {
  const sections: string[] = [
    '# Zeneva Blog — Retail Buying Guides, POS Comparisons & Operations Playbooks',
    '',
    `- **Canonical URL**: ${SITE_URL}/blog`,
    `- **Total Published Guides**: ${allBlogPosts.length + 1}`,
    '',
  ];

  for (const track of BLOG_INTENT_TRACKS) {
    const trackPosts = allBlogPosts.filter((p) => p.category === track.id);
    sections.push(`## ${track.label} (${trackPosts.length})`);
    sections.push(track.description);
    sections.push('');
    for (const p of trackPosts) {
      sections.push(`- [${p.title}](${SITE_URL}/blog/${p.slug}) — ${p.excerpt}`);
    }
    sections.push('');
  }

  sections.push(
    `- [Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework](${SITE_URL}/blog/mastering-retail-operations-with-zeneva) — Five operational controls that let a Nigerian retail store scale past owner dependence.`,
  );

  return sections.join('\n');
}

function renderBlogPostMarkdown(slug: string): string | null {
  if (slug === 'mastering-retail-operations-with-zeneva') {
    return [
      '# Mastering Retail Operations in Nigeria: The 5-Pillar Store Framework',
      '',
      `- **Canonical URL**: ${SITE_URL}/blog/${slug}`,
      '- **Category**: Multi-Branch & Offline POS',
      '- **Reviewed By**: Zeneva Retail Engineering & Operations (CAC BN 9673520)',
      '',
      '## Quick Answer',
      'A Nigerian retail shop scales past owner-dependence when five controls hold simultaneously: (1) every SKU carries an identical code, sellable unit definition, and landed cost price; (2) the till runs on a local SQLite database that keeps selling and printing receipts when internet drops; (3) bank transfers are confirmed against your own credit alert rather than a customer screenshot; (4) every staff member uses an individual login audited against peer medians; and (5) reorder decisions are driven by net margin contribution and blind cycle counts.',
    ].join('\n');
  }

  const post = allBlogPosts.find((p) => p.slug === slug);
  if (!post) return null;

  const lines: string[] = [
    `# ${post.title}`,
    '',
    `- **Canonical URL**: ${SITE_URL}/blog/${post.slug}`,
    `- **Category**: ${post.category}`,
    `- **Published**: ${getPostDate(post).toISOString().split('T')[0]}`,
    `- **Last Updated**: ${getPostModifiedDate(post).toISOString().split('T')[0]}`,
    `- **Author**: ${post.authorName || 'Zeneva Editorial'} (CAC Reg: BN 9673520)`,
    '',
  ];

  if (post.directAnswer) {
    lines.push('## Quick Answer', '', post.directAnswer, '');
  }

  if (post.content) {
    lines.push(post.content.trim(), '');
  }

  if (post.tableData?.headers?.length && post.tableData?.rows?.length) {
    lines.push(`## ${post.tableData.title}`, '');
    lines.push(`| ${post.tableData.headers.join(' | ')} |`);
    lines.push(`| ${post.tableData.headers.map(() => ':---').join(' | ')} |`);
    for (const row of post.tableData.rows) {
      lines.push(`| ${row.join(' | ')} |`);
    }
    lines.push('');
  }

  if (post.faq?.length) {
    lines.push('## Frequently Asked Questions', '');
    for (const item of post.faq) {
      lines.push(`### ${item.question}`, '', item.answer, '');
    }
  }

  return lines.join('\n');
}

export function renderPathToMarkdown(rawPathname: string): {
  markdown: string;
  canonicalPath: string;
} | null {
  const clean =
    (rawPathname || '/')
      .split('?')[0]
      .replace(/\/+$/, '') || '/';

  if (clean === '/') return { markdown: renderHomeMarkdown(), canonicalPath: '/' };
  if (clean === '/pricing') return { markdown: renderPricingMarkdown(), canonicalPath: '/pricing' };
  if (clean === '/compare') return { markdown: renderCompareMarkdown(), canonicalPath: '/compare' };
  if (clean === '/terminal') return { markdown: renderTerminalMarkdown(), canonicalPath: '/terminal' };
  if (clean === '/zen-ai') return { markdown: renderZenAiMarkdown(), canonicalPath: '/zen-ai' };
  if (clean === '/download') return { markdown: renderDownloadMarkdown(), canonicalPath: '/download' };
  if (clean === '/tools' || clean.startsWith('/tools/')) {
    return { markdown: renderToolsMarkdown(clean), canonicalPath: clean };
  }
  if (clean === '/pos') return { markdown: renderPosHubIndexMarkdown(), canonicalPath: '/pos' };
  if (clean.startsWith('/pos/')) {
    const slug = clean.slice('/pos/'.length);
    const md = renderPosHubMarkdown(slug);
    return md ? { markdown: md, canonicalPath: clean } : null;
  }
  if (clean === '/blog') return { markdown: renderBlogIndexMarkdown(), canonicalPath: '/blog' };
  if (clean.startsWith('/blog/')) {
    const slug = clean.slice('/blog/'.length);
    const md = renderBlogPostMarkdown(slug);
    return md ? { markdown: md, canonicalPath: clean } : null;
  }
  if (clean === '/use-cases' || clean === '/about/our-mission' || clean === '/help-center') {
    return { markdown: renderHomeMarkdown(), canonicalPath: clean };
  }

  return null;
}

