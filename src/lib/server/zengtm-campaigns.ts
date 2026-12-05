import { adminFirestore } from '@/firebase/admin';
import {
  ZENGTM_CACHE_KEYS,
  ZENGTM_TTL,
  currentUsageMonthKey,
  zengtmCacheGet,
  zengtmCacheInvalidate,
  zengtmCacheSet,
  zengtmCacheWrap,
  zengtmGetApiUsage,
  zengtmIncrApiUsage,
} from './zengtm-cache';

export type ApiProviderKey =
  | 'keenable'
  | 'exa'
  | 'prospeo'
  | 'moltseats'
  | 'zerobounce'
  | 'port25_socket'
  | 'cerebras'
  | 'groq'
  | 'gmail_smtp';

export interface CampaignOffer {
  id: string;
  campaignId: string;
  variant: string; // e.g. 'A', 'B', 'C'
  name: string;
  angle: string;
  hook: string;
  cta: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CampaignOfferWithStats extends CampaignOffer {
  sentCount: number;
  repliedCount: number;
  replyRate: number;
  isWinner: boolean;
}

export interface CanonicalCampaignDef {
  id: string;
  title: string;
  icon: string;
  targetAudience: string;
  painPoint: string;
  exaQuery: string;
  defaultRole: string;
  targetTitles: string[];
  verticalKeywords: string[];
}

// Laser-Focused Amplemarket Core ICP Hubs (75% Nigeria + 25% UAE & Africa — ZERO UK hospital schools / AU/US enterprise waste!)
export const GLOBAL_TARGET_HUBS: string[] = [
  'Lagos, Nigeria',
  'Abuja, Nigeria',
  'Lekki, Nigeria',
  'Ikeja, Nigeria',
  'Port Harcourt, Nigeria',
  'Ibadan, Nigeria',
  'Kano, Nigeria',
  'Enugu, Nigeria',
  'Benin City, Nigeria',
  'Kaduna, Nigeria',
  'Victoria Island, Lagos, Nigeria',
  'Wuse, Abuja, Nigeria',
  'Dubai, UAE',
  'Abu Dhabi, UAE',
  'Accra, Ghana',
  'Nairobi, Kenya',
  'Johannesburg, South Africa',
  'Kigali, Rwanda',
];

/**
 * Amplemarket Rule #1: Detect generic role/department inboxes (info@, sales@, finance@, hr@, *.branch@, etc.)
 * so Autopilot NEVER burns daily sending quota on unmonitored reception/support mailboxes!
 */
export const GENERIC_ROLE_EMAIL_RE =
  /^(?:info|infos|sales|hello|hi|enquiries|enquiry|inquiries|inquiry|office|admin|administration|care|contact|contacts|support|customercare|customerservice|customerservices|customersupport|clientcare|clientservice|reception|frontdesk|orders|order|store|stores|shop|pharmacy|help|helpdesk|general|mail|email|finance|accounts|accounting|billing|hr|careers|jobs|recruitment|reservations|reservation|bookings|booking|admissions|admission|governance|complaints|dpo|legal|privacy|marketing|media|press|pr|team|welcome|service|services|branch|branches|headquarters|hq|feedback|noreply|no-reply|donotreply)@|\.(?:branch|store|office|desk|support|info)@/i;

export function isGenericRoleInboxEmail(email?: string | null): boolean {
  const em = String(email || '').trim().toLowerCase();
  if (!em || !em.includes('@')) return true;
  return GENERIC_ROLE_EMAIL_RE.test(em);
}

/**
 * Amplemarket Rule #2: Enforce Core Target Markets (Nigeria, UAE, Ghana, Kenya, South Africa, Rwanda, East/West Africa)
 * and block non-target UK/AU/US public schools, NGOs, and enterprise PLCs.
 */
export function isCoreTargetMarket(location?: string | null, domain?: string | null): boolean {
  const loc = String(location || '').toLowerCase();
  const dom = String(domain || '').toLowerCase();

  // Hard block UK/AU/US public/charity/government/academic domains
  if (/\.(?:org\.uk|ac\.uk|gov\.uk|nhs\.uk|sch\.uk|edu|gov|com\.au|org\.au|gov\.au|ca|us)$/i.test(dom)) {
    return false;
  }
  if (/\b(?:united kingdom|london|manchester|birmingham|scotland|wales|australia|sydney|melbourne|canada|toronto|vancouver|new york|houston|california|texas|usa|united states|singapore|germany|france)\b/i.test(loc)) {
    return false;
  }

  // Match Core Tier-1 & Tier-2 Markets (Nigeria, Africa, UAE / GCC)
  if (
    /\.(?:ng|com\.ng|org\.ng|ae|gh|com\.gh|ke|co\.ke|za|co\.za|rw|ug|tz|bw|eg|sa)$/i.test(dom) ||
    /\b(?:nigeria|lagos|abuja|lekki|ikeja|port harcourt|ibadan|kano|enugu|kaduna|benin|abeokuta|onitsha|warri|uyo|calabar|owerri|dubai|abu dhabi|sharjah|uae|emirates|ghana|accra|kumasi|kenya|nairobi|mombasa|south africa|johannesburg|cape town|pretoria|rwanda|kigali|uganda|kampala|tanzania|dar es salaam|saudi|riyadh|africa)\b/i.test(
      loc,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Amplemarket Precision Decision-Maker Gate:
 * Returns true ONLY for verified human decision makers (`firstname@domain` or named `contactName`)
 * OR verified direct owner personal emails (`@gmail.com`/`@yahoo.com`) inside our Core ICP Markets!
 */
export function isAmplemarketDecisionMakerLead(lead: any): boolean {
  const em = String(lead?.email || '').trim().toLowerCase();
  if (!em || !em.includes('@')) return false;

  // Must be genuinely verified deliverable (never MX-only, never bounced)
  const isVerified =
    lead?.verification?.canSend === true &&
    lead?.verification?.status === 'verified' &&
    lead?.verification?.subStatus !== 'mx_confirmed' &&
    !lead?.bounced;
  if (!isVerified) return false;

  // NEVER auto-send to generic role inboxes (info@, sales@, finance@, customersupport@, *.branch@)
  if (isGenericRoleInboxEmail(em)) return false;

  // Must be in Core Target Markets (Nigeria, UAE, Ghana, Kenya, South Africa, Rwanda) unless explicitly imported/cloned by operator
  const isOperatorCurated = ['csv_import', 'lookalike_clone', 'competitor_intel'].includes(String(lead?.source || ''));
  if (!isOperatorCurated && !isCoreTargetMarket(lead?.location, lead?.domain)) {
    return false;
  }

  return true;
}

export function inferGlobalLocationFromDomainAndText(
  domain?: string,
  text?: string,
  fallback = 'Global',
): string {
  const dom = String(domain || '').toLowerCase();
  const body = String(text || '').toLowerCase();

  const cityPatterns: Array<[RegExp, string]> = [
    [/\bdubai\b/i, 'Dubai, UAE'],
    [/\babu dhabi\b/i, 'Abu Dhabi, UAE'],
    [/\bsharjah\b|\buae\b|\bunited arab emirates\b/i, 'UAE'],
    [/\blondon\b/i, 'London, UK'],
    [/\bmanchester\b/i, 'Manchester, UK'],
    [/\bbirmingham\b/i, 'Birmingham, UK'],
    [/\bnew york\b|\bnyc\b/i, 'New York, USA'],
    [/\bhouston\b|\btexas\b/i, 'Houston, USA'],
    [/\blos angeles\b|\bcalifornia\b/i, 'California, USA'],
    [/\btoronto\b|\bontario\b/i, 'Toronto, Canada'],
    [/\bvancouver\b/i, 'Vancouver, Canada'],
    [/\baccra\b|\bkumasi\b|\bghana\b/i, 'Accra, Ghana'],
    [/\bnairobi\b|\bmombasa\b|\bkenya\b/i, 'Nairobi, Kenya'],
    [/\bjohannesburg\b|\bpretoria\b/i, 'Johannesburg, South Africa'],
    [/\bcape town\b/i, 'Cape Town, South Africa'],
    [/\bsingapore\b/i, 'Singapore'],
    [/\bsydney\b|\bmelbourne\b|\baustralia\b/i, 'Australia'],
    [/\briyadh\b|\bjeddah\b|\bsaudi arabia\b/i, 'Saudi Arabia'],
    [/\bkigali\b|\brwanda\b/i, 'Kigali, Rwanda'],
    [/\blagos\b|\bikeja\b|\blekki\b/i, 'Lagos, Nigeria'],
    [/\babuja\b|\bwuse\b/i, 'Abuja, Nigeria'],
    [/\bport harcourt\b/i, 'Port Harcourt, Nigeria'],
    [/\bibadan\b/i, 'Ibadan, Nigeria'],
    [/\bkano\b/i, 'Kano, Nigeria'],
    [/\bnigeria\b/i, 'Nigeria'],
  ];

  for (const [re, label] of cityPatterns) {
    if (re.test(body)) return label;
  }

  if (dom.endsWith('.ae')) return 'UAE';
  if (dom.endsWith('.uk') || dom.endsWith('.co.uk')) return 'United Kingdom';
  if (dom.endsWith('.gh') || dom.endsWith('.com.gh')) return 'Ghana';
  if (dom.endsWith('.ke') || dom.endsWith('.co.ke')) return 'Kenya';
  if (dom.endsWith('.za') || dom.endsWith('.co.za')) return 'South Africa';
  if (dom.endsWith('.ng') || dom.endsWith('.com.ng') || dom.endsWith('.org.ng')) return 'Nigeria';
  if (dom.endsWith('.ca')) return 'Canada';
  if (dom.endsWith('.au') || dom.endsWith('.com.au')) return 'Australia';
  if (dom.endsWith('.sg')) return 'Singapore';
  if (dom.endsWith('.sa')) return 'Saudi Arabia';
  if (dom.endsWith('.in')) return 'India';
  if (dom.endsWith('.de')) return 'Germany';
  if (dom.endsWith('.fr')) return 'France';
  if (dom.endsWith('.us')) return 'USA';

  return fallback || 'Global';
}

export const CANONICAL_CAMPAIGNS: CanonicalCampaignDef[] = [
  {
    id: 'pharmacy_chains',
    title: 'Pharmacy Chains',
    icon: '💊',
    targetAudience: 'Multi-branch community pharmacies, chemist superstores, and licensed pharmaceutical retailers worldwide',
    painPoint: 'Expensive drug expiration, missing batch tracking, and multi-branch stock leakage across retail dispensaries',
    exaQuery: 'multi-branch retail pharmacy chains chemist stores superintendent pharmacist contact email',
    defaultRole: 'Superintendent Pharmacist / Managing Director',
    targetTitles: ['Superintendent Pharmacist', 'Managing Director', 'Owner'],
    verticalKeywords: ['pharmacy', 'chemist', 'pharmaceutical', 'drug', 'prescription', 'rx'],
  },
  {
    id: 'supermarkets_grocers',
    title: 'Supermarkets & Grocers',
    icon: '🛒',
    targetAudience: 'High-volume grocery stores, neighborhood marts, and multi-lane supermarkets worldwide',
    painPoint: 'Rush-hour queue bottlenecks, cashier shrinkage, void fraud, and slow-moving shelf capital',
    exaQuery: 'independent supermarket grocery chains retail marts multiple branches store manager contact email',
    defaultRole: 'Store Operations Director / General Manager',
    targetTitles: ['Store Manager', 'General Manager', 'Managing Director'],
    verticalKeywords: ['supermarket', 'grocery', 'grocer', 'minimart', 'mart', 'provisions'],
  },
  {
    id: 'wholesale_distributors',
    title: 'General Wholesalers',
    icon: '📦',
    targetAudience: 'Bulk carton FMCG, electrical, and commercial commodity distributors globally',
    painPoint: 'Carton-to-piece warehouse mismatches, staff shrinkage, and overdue B2B customer receivables',
    exaQuery: 'wholesale FMCG consumer goods electronics distributors warehouse contact email',
    defaultRole: 'Wholesale Director / Managing Director',
    targetTitles: ['Wholesale Director', 'Head of Procurement', 'Managing Director'],
    verticalKeywords: ['wholesale', 'distributor', 'bulk', 'fmcg', 'supply', 'trading'],
  },
  {
    id: 'electronics_gadgets',
    title: 'Electronics & Phones',
    icon: '💻',
    targetAudience: 'Consumer electronics, smartphones, laptops, solar/inverter, and gadget retail showrooms globally',
    painPoint: 'High-ticket inventory shrinkage, serial/IMEI tracking errors, and cashier shift discrepancies',
    exaQuery: 'consumer electronics smartphone laptop retail showrooms multi-store contact email',
    defaultRole: 'Managing Director / Store Manager',
    targetTitles: ['Managing Director', 'Store Manager', 'Head of Sales'],
    verticalKeywords: ['electronics', 'phone', 'gadget', 'computer', 'laptop', 'solar', 'inverter', 'appliance'],
  },
  {
    id: 'fashion_boutiques',
    title: 'Fashion & Boutiques',
    icon: '🛍️',
    targetAudience: 'Multi-branch clothing, footwear, cosmetics, skincare, and lifestyle retail boutiques globally',
    painPoint: 'Stock tracking across color/size SKU variants and omnichannel in-store + online/WhatsApp order sync',
    exaQuery: 'fashion boutique apparel footwear cosmetics retail stores multiple locations contact email',
    defaultRole: 'Founder / Creative Director',
    targetTitles: ['Founder', 'Creative Director', 'Store Manager'],
    verticalKeywords: ['fashion', 'boutique', 'clothing', 'apparel', 'cosmetics', 'skincare', 'beauty'],
  },
  {
    id: 'private_schools_academies',
    title: 'Private Schools & Academies',
    icon: '🎓',
    targetAudience: 'K-12 private schools, international colleges, and educational academies with bookshops & uniform stores globally',
    painPoint: 'Bursary cash leakage, bookshop/uniform inventory discrepancies, and manual term-fee reconciliation',
    exaQuery: 'private international schools academies colleges bursar accounts bookshop contact email',
    defaultRole: 'Bursar / School Administrator',
    targetTitles: ['Bursar', 'School Administrator', 'Head of Accounts', 'Principal'],
    verticalKeywords: ['school', 'academy', 'college', 'international school', 'montessori', 'bursar'],
  },
];

export const OFFER_CATALOG_VERSION = 3;

export const DEFAULT_OFFERS_BY_CAMPAIGN: Record<string, Omit<CampaignOffer, 'id' | 'campaignId'>[]> = {
  pharmacy_chains: [
    {
      variant: 'A',
      name: 'Stop Silent Drug Expiry & Shelf Waste',
      angle: 'Cut monthly losses from expired medications and slow-moving shelf stock',
      hook: 'Zeneva tracks batch expiry dates across every branch and alerts pharmacists 60–90 days before drugs expire—turning dead shelf stock back into recovered margin.',
      cta: 'Reply "EXPIRY" and I will send a 2-minute walkthrough on cutting expired stock write-offs.',
      active: true,
    },
    {
      variant: 'B',
      name: 'End Cashier Void & Drawer Leakage',
      angle: 'Eliminate unexplained cash shortages, fake voids, and card/transfer mismatches',
      hook: 'Blind Shift Balancing requires cashiers to declare physical cash & payments before the system reveals expected totals, paired with mathematical Loss Prevention anomaly alerts.',
      cta: 'Open to testing a free 7-day shift audit on your busiest pharmacy counter this week?',
      active: true,
    },
    {
      variant: 'C',
      name: 'Real-Time Multi-Branch Owner Visibility',
      angle: 'Monitor live daily net profit, stock levels, and branch transfers from your phone',
      hook: 'One cloud-synced multi-currency Retail OS connects every pharmacy branch in real time (with seamless offline continuity built in) and imports 3,000+ SKUs from Excel in 3 minutes.',
      cta: 'Worth a quick 5-minute walkthrough to see all your branches live on one dashboard?',
      active: true,
    },
  ],
  supermarkets_grocers: [
    {
      variant: 'A',
      name: 'Cut Cashier Shrinkage & Till Variance',
      angle: 'Stop silent drawer skimming, unapproved voids, and payment reconciliation gaps',
      hook: 'Zeneva combines Blind Shift Balancing with mathematical peer-median Loss Prevention to flag cashier anomalies automatically—without you standing behind the till all day.',
      cta: 'Reply "AUDIT" for a 2-minute video on how supermarkets cut till variance to zero.',
      active: true,
    },
    {
      variant: 'B',
      name: 'Live Net Profit & Dead-Stock Radar',
      angle: 'Know exact daily profit and slow-moving stock without waiting for month-end',
      hook: 'Track real-time gross margin, fastest-moving aisles, and cash trapped in slow inventory across all lanes from your phone—cloud-synced with seamless offline support.',
      cta: 'Would you like a 5-minute live demo tailored to your supermarket?',
      active: true,
    },
    {
      variant: 'C',
      name: '3-Minute AI Catalog Migration',
      angle: 'Upgrade off messy spreadsheets or legacy POS without re-typing 3,000+ SKUs',
      hook: 'Upload your existing Excel sheet or snap supplier invoices—Zeneva AI structures your entire product catalog automatically so your team can go live the same afternoon.',
      cta: 'Want us to load a sample of your catalog into a free test workspace today?',
      active: true,
    },
  ],
  wholesale_distributors: [
    {
      variant: 'A',
      name: 'Carton-to-Piece Warehouse Control',
      angle: 'End warehouse shrinkage and broken-carton inventory discrepancies',
      hook: 'Track bulk carton inflows and unit outflows in one tamper-proof cloud ledger so stock stops disappearing between your warehouse and sales floor.',
      cta: 'Reply "LEDGER" to see a 2-minute walkthrough of our wholesale inventory & staff audit.',
      active: true,
    },
    {
      variant: 'B',
      name: 'Automated B2B Credit & Debt Recovery',
      angle: 'Recover overdue wholesale receivables without manual chasing',
      hook: 'Issue itemized B2B credit invoices, log partial payments cleanly, and let Zeneva send polite automated WhatsApp/email balance reminders to speed up collections.',
      cta: 'Open to a 5-minute preview of how wholesalers recover overdue customer balances faster?',
      active: true,
    },
    {
      variant: 'C',
      name: 'Live Multi-Outlet Margin & Stock Visibility',
      angle: 'See daily wholesale turnover, net margin, and top debtors from your phone',
      hook: 'Cloud-synced multi-branch dashboard (with built-in offline continuity) gives you real-time multi-currency control over every outlet and warehouse.',
      cta: 'Can we import your price list into a free sandbox account in 3 minutes for your manager to test?',
      active: true,
    },
  ],
  electronics_gadgets: [
    {
      variant: 'A',
      name: 'High-Ticket Shrinkage & Staff Audit Trail',
      angle: 'Stop unexplained phone, laptop, and accessory inventory loss',
      hook: 'Lock price overrides behind manager PINs, track every shift with Blind Shift Balancing, and get automatic anomaly alerts whenever a counter shows unusual voids or discounts.',
      cta: 'Reply "AUDIT" and I will show you how electronics showrooms eliminate silent stock loss.',
      active: true,
    },
    {
      variant: 'B',
      name: 'Instant Digital & Thermal Warranty Receipts',
      angle: 'Build buyer trust with verifiable digital receipts and purchase histories',
      hook: 'Send branded WhatsApp/email receipts + thermal printouts in 1 click, tied to each customer profile so warranty lookups and repeat-buyer follow-ups take seconds.',
      cta: 'Worth a 2-minute walkthrough for your showroom team?',
      active: true,
    },
    {
      variant: 'C',
      name: 'Live Showroom Profit & 3-Minute Excel Switch',
      angle: 'See real-time showroom profit and stock counts without weeks of setup',
      hook: 'Zeneva AI imports your entire electronics stock sheet in under 3 minutes into a cloud-synced Retail OS (with seamless offline backup built in).',
      cta: 'Want us to load a sample of your catalog into a free test workspace today?',
      active: true,
    },
  ],
  fashion_boutiques: [
    {
      variant: 'A',
      name: 'Size & Color SKU Variant Matrix',
      angle: 'Never oversell an item or lose track of sizes across boutique branches',
      hook: 'Real-time SKU variant tracking across sizes, colors, and locations keeps your physical racks and stock counts 100% accurate from your phone.',
      cta: 'Reply "MATRIX" to see how multi-branch boutiques track every size & color effortlessly.',
      active: true,
    },
    {
      variant: 'B',
      name: 'Unified In-Store POS + Online & Social Orders',
      angle: 'Stop double-selling items between walk-in shoppers and online/WhatsApp DMs',
      hook: 'One cloud-synced inventory ledger powers both your physical boutique checkout and your online storefront/WhatsApp order desk automatically.',
      cta: 'Can I send a quick 2-minute demo tailored to your boutique?',
      active: true,
    },
    {
      variant: 'C',
      name: 'Blind Shift Balancing for Cash & Card/Transfers',
      angle: 'Make sure boutique daily revenue always matches your bank statement',
      hook: 'Reconcile card/bank transfers, cash, and staff sales blindly at shift close with instant owner visibility into daily net profit and top-selling collections.',
      cta: 'Open to trying 1 counter free for 7 days with your catalog imported in 3 minutes?',
      active: true,
    },
  ],
  private_schools_academies: [
    {
      variant: 'A',
      name: 'Zero-Leakage Bookshop & Uniform Inventory',
      angle: 'Account for every textbook, uniform size, and tuck-shop sale',
      hook: 'Cloud-synced barcode POS (with seamless offline support) tracks every bookshop and uniform issue by student/parent with instant thermal & digital receipts.',
      cta: 'Reply "SCHOOL" for a 5-minute walkthrough built for private school bursars & admins.',
      active: true,
    },
    {
      variant: 'B',
      name: 'Automated Term Invoices & Debtor Tracking',
      angle: 'End spreadsheet chaos during back-to-school fee & supply collection',
      hook: 'Issue itemized term invoices, record partial payments cleanly, and view exact debtor balances across classes in seconds with polite parent reminders.',
      cta: 'Would your Bursar or Admin Head be open to a quick 5-minute preview this week?',
      active: true,
    },
    {
      variant: 'C',
      name: 'Tamper-Proof Bursary Reconciliation & Audit Trail',
      angle: 'Give the School Director and Board full financial visibility every day',
      hook: 'Every daily collection closes with Blind Shift Balancing and immutable audit logs—eliminating unexplained variances across bursary and campus retail counters.',
      cta: 'Can we set up a free pilot account for your school bursary team to test?',
      active: true,
    },
  ],
};

export const DAILY_OUTREACH_CAP = 200;

export const API_PROVIDER_META: Record<
  ApiProviderKey,
  { label: string; role: string; quotaLabel: string; monthlyQuota: number | null; costLabel: string }
> = {
  keenable: {
    label: 'Keenable AI Search',
    role: 'Primary real-time web lead discovery',
    quotaLabel: '100,000 / mo',
    monthlyQuota: 100_000,
    costLabel: 'Included',
  },
  exa: {
    label: 'Exa Neural Search',
    role: 'Deep semantic company & signal discovery',
    quotaLabel: '1,000 / mo',
    monthlyQuota: 1_000,
    costLabel: 'API Credits',
  },
  prospeo: {
    label: 'Prospeo Decision-Maker',
    role: 'Verified executive email discovery (90%+ Core ICP)',
    quotaLabel: '100 / mo',
    monthlyQuota: 100,
    costLabel: '$0 Free Tier',
  },
  moltseats: {
    label: 'Moltseats B2B',
    role: 'Surgical decision-maker enrichment (90%+ fit)',
    quotaLabel: 'Strategic Use',
    monthlyQuota: 500,
    costLabel: 'Credits',
  },
  zerobounce: {
    label: 'ZeroBounce Verifier',
    role: 'HTTPS mailbox verification fallback',
    quotaLabel: '100 / mo',
    monthlyQuota: 100,
    costLabel: 'API Credits',
  },
  port25_socket: {
    label: 'Port 25 Socket Verifier',
    role: 'Direct SMTP 250 OK mailbox verification',
    quotaLabel: 'Infinite',
    monthlyQuota: null,
    costLabel: '$0 Free',
  },
  groq: {
    label: 'Groq LLM Copywriter',
    role: 'Signal + Offer personalized cold emails & follow-ups',
    quotaLabel: 'High Velocity',
    monthlyQuota: 14_400,
    costLabel: 'Sub-cent',
  },
  cerebras: {
    label: 'Cerebras Cloud (2,100 tok/s)',
    role: 'Primary ultra-fast AI pitch writer, ICP gatekeeper & dossier engine',
    quotaLabel: '1M free tokens / day',
    monthlyQuota: 30_000,
    costLabel: '$0 Free Tier',
  },
  gmail_smtp: {
    label: 'Gmail SMTP Dispatcher',
    role: 'Gaussian-paced daily sends + Day-3/7 follow-ups',
    quotaLabel: '200 / day target',
    monthlyQuota: 6_000,
    costLabel: '$0 Free',
  },
};

const BLOCKED_MEDIA_AND_DIRECTORY_DOMAINS = [
  'businessday.ng', 'punchng.com', 'vanguardngr.com', 'guardian.ng', 'nairametrics.com',
  'techcabal.com', 'technext24.com', 'techpoint.africa', 'abujaguide.com.ng', 'brandspurng.com',
  'finelib.com', 'vconnect.com', 'jiji.ng', 'businesslist.com.ng', 'nigeria24.me',
  'yellowpages.com', 'yellowpages.com.ng', 'nigeriagalleria.com', 'nigeriabusinessweb.com',
  'ngcontacts.com', 'infoguideafrica.com', 'nigerianfinder.com', 'nigerianinfopedia.com.ng',
  'legit.ng', 'pulse.ng', 'tribuneonlineng.com', 'thenationonlineng.net', 'thisdaylive.com',
  'dailytrust.com', 'premiumtimesng.com', 'thecable.ng', 'channelstv.com', 'informationng.com',
  'naijaloaded.com', 'lindaikejisblog.com', 'bellanaija.com', 'nairaland.com', 'medium.com',
  'wikipedia.org', 'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
  'youtube.com', 'tiktok.com', 'pinterest.com', 'reddit.com', 'quora.com', 'tripadvisor.com',
  'yelp.com', 'trustpilot.com', 'glassdoor.com', 'indeed.com', 'jobberman.com', 'myjobmag.com', '192.com', 'yell.com', 'thomsonlocal.com', 'cylex-uk.co.uk',
  'hotnigerianjobs.com', 'ngcareers.com', 'talentapply.io', 'closely.ng', 'jobzilla.ng',
  'enlistar.com', 'africarrieres.com', 'profolio.ng', 'jobgurus.com.ng', 'grabjobs.co',
  'jooble.org', 'careerjet.com.ng', 'ng.indeed.com', 'workable.com', 'greenhouse.io',
  'lever.co', 'bamboohr.com', 'zohorecruit.com', 'konga.com', 'jumia.com.ng', 'amazon.com',
  'alibaba.com', 'crunchbase.com', 'zoominfo.com', 'apollo.io', 'dnb.com', 'kompass.com',
  'cybo.com', 'yalwa.com.ng', 'hotfrog.com.ng', 'cylex.com.ng', 'locanto.com.ng', 'afribaba.com.ng',
  'propertypro.ng', 'privateproperty.com.ng', 'nigeriapropertycentre.com', 'lagosstate.gov.ng',
  'gov.ng', 'blogspot.com', 'wordpress.com', 'substack.com', 'forbes.com', 'bloomberg.com',
  'reuters.com', 'bbc.com', 'cnn.com', 'allAfrica.com', 'allafrica.com', 'leadership.ng',
  'sunnewsonline.com', 'blueprint.ng', 'independent.ng', 'pmnewsnigeria.com', 'dailypost.ng',
];

const BLOCKED_ARTICLE_URL_RE =
  /\/(?:news|blog|articles?|press-release|editorial|top-\d+|best-\d+|list-of-|directory|directories|listings?|category|tag)\//i;

const BLOCKED_ARTICLE_TITLE_RE =
  /^(?:top\s+\d+|best\s+\d+|\d+\s+(?:best|top|leading)|list\s+of\s+|how\s+to\s+|why\s+|directory\s+of)/i;

/**
 * Blocks news sites, directories, blogs, social networks, job boards, and listicles
 * so daily email quota is NEVER wasted on non-storefront domains.
 */
export function isBlockedDirectoryOrNewsDomain(domain?: string, url?: string, title?: string): boolean {
  const cleanDom = String(domain || '')
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .replace(/^www\./i, '')
    .trim()
    .toLowerCase();

  if (!cleanDom || cleanDom === 'zeneva.space' || !cleanDom.includes('.')) return true;

  for (const blocked of BLOCKED_MEDIA_AND_DIRECTORY_DOMAINS) {
    if (cleanDom === blocked || cleanDom.endsWith(`.${blocked}`)) {
      return true;
    }
  }

  if (/(?:news|blog|guide|directory|yellowpages|listings|job|career|carriere|recruit|talent|vacancy|vacancies|hiring|enlistar|press|magazine|newspaper|tribune|gazette)/i.test(cleanDom)) {
    return true;
  }

  if (url && BLOCKED_ARTICLE_URL_RE.test(url)) return true;
  if (title && BLOCKED_ARTICLE_TITLE_RE.test(title.trim())) return true;

  return false;
}

export interface ZenGtmActivityEntry {
  id?: string;
  type: 'discover' | 'crawl' | 'verify' | 'send' | 'followup' | 'reply' | 'moltseats' | 'skip';
  campaignId: string;
  summary: string;
  detail?: string;
  createdAt: string;
}

export async function logZenGtmActivity(entry: Omit<ZenGtmActivityEntry, 'id' | 'createdAt'>): Promise<void> {
  const fullEntry: ZenGtmActivityEntry = {
    ...entry,
    createdAt: new Date().toISOString(),
  };
  if (adminFirestore) {
    try {
      await adminFirestore.collection('admin_autogtm_activity_log').add(fullEntry);
    } catch (_) {}
  }
  // Write-through prepend to Upstash activity log so sidebar reads cost 0 Firestore reads!
  try {
    const cached = await zengtmCacheGet<ZenGtmActivityEntry[]>(ZENGTM_CACHE_KEYS.activityLog);
    if (Array.isArray(cached)) {
      const next = [{ ...fullEntry, id: `mem_${Date.now()}` }, ...cached].slice(0, 30);
      await zengtmCacheSet(ZENGTM_CACHE_KEYS.activityLog, next, ZENGTM_TTL.activityLog);
    }
  } catch (_) {}
}

export async function getRecentZenGtmActivity(limit = 20, forceRefresh = false): Promise<ZenGtmActivityEntry[]> {
  const all = await zengtmCacheWrap<ZenGtmActivityEntry[]>(
    ZENGTM_CACHE_KEYS.activityLog,
    ZENGTM_TTL.activityLog,
    async () => {
      if (!adminFirestore) return [];
      try {
        const snap = await adminFirestore
          .collection('admin_autogtm_activity_log')
          .orderBy('createdAt', 'desc')
          .limit(30)
          .get();
        return snap.docs.map((d: any) => ({ id: d.id, ...d.data() }) as ZenGtmActivityEntry);
      } catch {
        return [];
      }
    },
    forceRefresh,
  );
  return (all || []).slice(0, limit);
}

/**
 * Shared Upstash-backed loader for a single ZenGTM campaign's leads (6-hour gzip-compressed Redis cache!).
 * Reused across get_campaign_leads, get_icp_campaigns, get_zengtm_analytics, AND run_zengtm_auto_worker
 * so ZenGTM NEVER performs redundant thousands-of-docs Firestore reads!
 */
export async function loadCampaignLeadsCached(
  campaignId: string,
  forceRefresh = false,
): Promise<any[]> {
  if (!campaignId) return [];
  return zengtmCacheWrap<any[]>(
    ZENGTM_CACHE_KEYS.leads(String(campaignId)),
    ZENGTM_TTL.leads,
    async () => {
      if (!adminFirestore) return [];
      try {
        const snap = await adminFirestore
          .collection('admin_autogtm_leads')
          .where('campaignId', '==', campaignId)
          .get();
        if (snap.empty) return [];
        return snap.docs
          .map((d: any) => {
            const data = d.data();
            // Exclude heavy nested accountBrief from list cache (keeps compressed Redis blob <80KB!)
            const { accountBrief: _omitBrief, ...rest } = data;
            const verification =
              data.verification?.subStatus === 'mx_confirmed'
                ? {
                    ...data.verification,
                    canSend: false,
                    status: 'unverified',
                    reason: 'MX-only check downgraded — requires real mailbox verification before sending.',
                  }
                : data.verification;
            return {
              id: d.id,
              ...rest,
              description: String(data.description || '')
                .replace(/#{1,6}\s*/g, '')
                .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 260),
              verification,
            };
          })
          .filter(
            (l: any) =>
              !l.archivedReason && !isBlockedDirectoryOrNewsDomain(l.domain, l.url, l.company),
          );
      } catch (err) {
        console.warn('[AutoGTM] Failed to fetch campaign leads:', err);
        return [];
      }
    },
    forceRefresh,
  );
}

/**
 * Shared Upstash-backed loader for ZenGTM sent outreach history (2-hour gzip-compressed Redis cache!).
 * Shared across get_icp_campaigns, check_email_history, AND get_zengtm_analytics.
 */
export async function loadSentOutreachCached(forceRefresh = false): Promise<any[]> {
  return zengtmCacheWrap<any[]>(
    ZENGTM_CACHE_KEYS.sentHistory,
    ZENGTM_TTL.sentHistory,
    async () => {
      const allSentRecords: any[] = [];
      if (!adminFirestore) return allSentRecords;
      try {
        const allOutreachSnap = await adminFirestore
          .collection('admin_outreach_emails')
          .select(
            'leadEmail',
            'to',
            'companyName',
            'campaign',
            'campaignId',
            'offerId',
            'offerVariant',
            'offerName',
            'subject',
            'senderEmail',
            'sentAt',
            'provider',
            'status',
            'followUpStep',
            'followUpStatus',
            'replied',
            'repliedAt',
            'replySentiment',
            'replySnippet',
            'replyReceivedInbox',
            'bounced',
            'messageId',
          )
          .get();
        allOutreachSnap.forEach((doc: any) => {
          const data = doc.data();
          allSentRecords.push({
            id: doc.id,
            leadEmail: data.leadEmail || data.to,
            companyName: data.companyName,
            campaign: data.campaign,
            campaignId: data.campaignId || null,
            offerId: data.offerId || null,
            offerVariant: data.offerVariant || null,
            offerName: data.offerName || null,
            subject: data.subject || null,
            senderEmail: data.senderEmail || null,
            sentAt: data.sentAt,
            provider: data.provider,
            status: data.status,
            followUpStep: Number(data.followUpStep || 0),
            followUpStatus: data.followUpStatus || null,
            replied: data.replied === true,
            repliedAt: data.repliedAt || null,
            replySentiment: data.replySentiment || null,
            replySnippet: data.replySnippet || null,
            replyReceivedInbox: data.replyReceivedInbox || data.senderEmail || null,
            bounced: data.bounced === true,
            messageId: data.messageId,
          });
        });
        allSentRecords.sort((a, b) => (b.sentAt || '').localeCompare(a.sentAt || ''));
      } catch (err) {
        console.warn('[AutoGTM] Failed to load sent outreach records:', err);
      }
      return allSentRecords;
    },
    forceRefresh,
  );
}

/**
 * Atomically increment real API usage counters in Upstash Redis (ZERO Firestore writes!).
 */
export async function trackCampaignApiUsage(
  campaignId: string | undefined,
  provider: ApiProviderKey,
  count: number = 1,
): Promise<void> {
  if (count <= 0) return;
  await zengtmIncrApiUsage(campaignId, provider, count);
}

export async function getCampaignApiUsage(campaignId?: string): Promise<{
  campaignId: string;
  month: string;
  providers: Array<{
    key: ApiProviderKey;
    label: string;
    role: string;
    count: number;
    lastUsed: string | null;
    quotaLabel: string;
    monthlyQuota: number | null;
    costLabel: string;
  }>;
  totalCalls: number;
}> {
  const month = currentUsageMonthKey();
  const safeId = campaignId ? campaignId.replace(/[^a-zA-Z0-9_-]/g, '_') : 'summary';
  const docId = campaignId && campaignId !== 'all' ? `campaign_${safeId}` : 'summary';

  // Read monthly-scoped telemetry straight from Upstash Redis / memory — ZERO Firestore reads!
  const raw: Record<string, any> = await zengtmGetApiUsage(docId, month);

  const keys: ApiProviderKey[] = [
    'keenable',
    'exa',
    'prospeo',
    'moltseats',
    'zerobounce',
    'port25_socket',
    'cerebras',
    'groq',
    'gmail_smtp',
  ];

  let totalCalls = 0;
  const providers = keys.map((key) => {
    const meta = API_PROVIDER_META[key];
    const entry = raw[key];
    const count = typeof entry?.count === 'number' ? entry.count : 0;
    totalCalls += count;
    return {
      key,
      label: meta.label,
      role: meta.role,
      count,
      lastUsed: typeof entry?.lastUsed === 'string' ? entry.lastUsed : null,
      quotaLabel: meta.quotaLabel,
      monthlyQuota: meta.monthlyQuota,
      costLabel: meta.costLabel,
    };
  });

  return {
    campaignId: campaignId || 'all',
    month,
    providers,
    totalCalls,
  };
}

/**
 * Ensure default A/B offers exist for a campaign and return them enriched with
 * real Sent / Replied / Reply Rate stats from `admin_outreach_emails`.
 */
export async function getCampaignOffersWithStats(
  campaignId: string,
  forceRefresh = false,
): Promise<CampaignOfferWithStats[]> {
  return zengtmCacheWrap(
    ZENGTM_CACHE_KEYS.offers(campaignId),
    600,
    async () => {
      const defaults = DEFAULT_OFFERS_BY_CAMPAIGN[campaignId] || DEFAULT_OFFERS_BY_CAMPAIGN.pharmacy_chains;
      let offers: CampaignOffer[] = [];

      if (adminFirestore) {
        try {
          const snap = await adminFirestore
            .collection('admin_autogtm_offers')
            .where('campaignId', '==', campaignId)
            .get();

          if (snap.empty) {
            const now = new Date().toISOString();
            offers = defaults.map((def) => ({
              id: `${campaignId}_offer_${def.variant.toLowerCase()}`,
              campaignId,
              ...def,
              offerVersion: OFFER_CATALOG_VERSION,
              createdAt: now,
              updatedAt: now,
            } as any));
            await Promise.all(
              offers.map((o) =>
                adminFirestore!
                  .collection('admin_autogtm_offers')
                  .doc(o.id)
                  .set(o, { merge: true })
                  .catch(() => {}),
              ),
            );
          } else {
            const existingDocs = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
            const defaultIds = new Set(defaults.map((def) => `${campaignId}_offer_${def.variant.toLowerCase()}`));
            const needsV2Upgrade = existingDocs.some(
              (doc: any) => defaultIds.has(doc.id) && Number(doc.offerVersion || 1) < OFFER_CATALOG_VERSION,
            );

            if (needsV2Upgrade) {
              const now = new Date().toISOString();
              const upgradedDefaults = defaults.map((def) => ({
                id: `${campaignId}_offer_${def.variant.toLowerCase()}`,
                campaignId,
                ...def,
                offerVersion: OFFER_CATALOG_VERSION,
                updatedAt: now,
              }));
              await Promise.all(
                upgradedDefaults.map((o) =>
                  adminFirestore!
                    .collection('admin_autogtm_offers')
                    .doc(o.id)
                    .set(o, { merge: true })
                    .catch(() => {}),
                ),
              );
              const customOffers = existingDocs.filter((doc: any) => !defaultIds.has(doc.id));
              offers = ([...upgradedDefaults, ...customOffers] as CampaignOffer[]).sort(
                (a: CampaignOffer, b: CampaignOffer) => a.variant.localeCompare(b.variant),
              );
            } else {
              offers = (existingDocs as CampaignOffer[]).sort(
                (a: CampaignOffer, b: CampaignOffer) => a.variant.localeCompare(b.variant),
              );
            }
          }
        } catch (err) {
          console.warn('[ZenGTM Offers] Failed to load offers:', err);
          offers = defaults.map((def) => ({
            id: `${campaignId}_offer_${def.variant.toLowerCase()}`,
            campaignId,
            ...def,
          }));
        }
      } else {
        offers = defaults.map((def) => ({
          id: `${campaignId}_offer_${def.variant.toLowerCase()}`,
          campaignId,
          ...def,
        }));
      }

      // Aggregate real sent & reply metrics from admin_outreach_emails (lean projection!)
      const sentByOffer = new Map<string, number>();
      const repliedByOffer = new Map<string, number>();

      if (adminFirestore) {
        try {
          const sentSnap = await adminFirestore
            .collection('admin_outreach_emails')
            .where('campaignId', '==', campaignId)
            .select('offerId', 'replied')
            .get();

          sentSnap.forEach((doc: any) => {
            const data = doc.data();
            const offerId = data.offerId || `${campaignId}_offer_a`;
            sentByOffer.set(offerId, (sentByOffer.get(offerId) || 0) + 1);
            if (data.replied === true) {
              repliedByOffer.set(offerId, (repliedByOffer.get(offerId) || 0) + 1);
            }
          });
        } catch (err) {
          console.warn('[ZenGTM Offers] Failed to aggregate outreach stats:', err);
        }
      }

      const enriched: CampaignOfferWithStats[] = offers.map((offer) => {
        const sentCount = sentByOffer.get(offer.id) || 0;
        const repliedCount = repliedByOffer.get(offer.id) || 0;
        const replyRate = sentCount > 0 ? Math.round((repliedCount / sentCount) * 1000) / 10 : 0;
        return {
          ...offer,
          sentCount,
          repliedCount,
          replyRate,
          isWinner: false,
        };
      });

      // Highlight winner if at least one offer has replies
      let bestRate = 0;
      let bestId: string | null = null;
      for (const item of enriched) {
        if (item.repliedCount > 0 && item.replyRate > bestRate) {
          bestRate = item.replyRate;
          bestId = item.id;
        }
      }
      if (bestId) {
        for (const item of enriched) {
          item.isWinner = item.id === bestId;
        }
      }

      return enriched;
    },
    forceRefresh,
  );
}

/**
 * Auto-Winner Offer Bandit (Epsilon-Greedy 70/30):
 * - Exploration phase (any active offer has < 20 sends): fair round-robin (lowest-sent-first).
 * - Exploitation phase (all active offers >= 20 sends & winner has replies):
 *   70% traffic automatically routes to the Winning Offer, 30% tests challengers.
 */
export async function pickNextActiveOffer(campaignId: string): Promise<CampaignOffer | null> {
  const offers = await getCampaignOffersWithStats(campaignId);
  const active = offers.filter((o) => o.active);
  if (active.length === 0) return offers[0] || null;
  if (active.length === 1) return active[0];

  const allSampled = active.every((o) => o.sentCount >= 20);
  const winner = active.find((o) => o.isWinner && o.repliedCount > 0);

  if (allSampled && winner) {
    // 70% exploit winning offer, 30% explore challengers
    if (Math.random() < 0.7) {
      return winner;
    }
    const challengers = active.filter((o) => o.id !== winner.id);
    challengers.sort((a, b) => a.sentCount - b.sentCount);
    return challengers[0] || winner;
  }

  active.sort((a, b) => a.sentCount - b.sentCount || a.variant.localeCompare(b.variant));
  return active[0];
}

export async function upsertCampaignOffer(input: {
  id?: string;
  campaignId: string;
  variant: string;
  name: string;
  angle: string;
  hook: string;
  cta: string;
  active?: boolean;
}): Promise<CampaignOffer> {
  const now = new Date().toISOString();
  const variantClean = String(input.variant || 'D').trim().toUpperCase().slice(0, 6);
  const id = input.id || `${input.campaignId}_offer_${variantClean.toLowerCase()}_${Date.now().toString(36)}`;
  const offer: CampaignOffer = {
    id,
    campaignId: input.campaignId,
    variant: variantClean,
    name: String(input.name || '').trim().slice(0, 120),
    angle: String(input.angle || '').trim().slice(0, 200),
    hook: String(input.hook || '').trim().slice(0, 500),
    cta: String(input.cta || '').trim().slice(0, 300),
    active: typeof input.active === 'boolean' ? input.active : true,
    updatedAt: now,
  };

  if (adminFirestore) {
    await adminFirestore
      .collection('admin_autogtm_offers')
      .doc(id)
      .set({ ...offer, createdAt: now }, { merge: true });
  }
  await zengtmCacheInvalidate(ZENGTM_CACHE_KEYS.offers(input.campaignId));
  return offer;
}
