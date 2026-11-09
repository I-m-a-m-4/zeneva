/**
 * Shared discovery rules for the admin lead engine.
 *
 * Search engines happily return directory aggregators for queries like
 * "electrical wholesaler in Lagos with phone number". Those pages are not
 * prospects: the phone number belongs to the directory, the "Visit store" link
 * opens a listicle, and de-duplicating by domain collapses every listing in the
 * city into a single fake lead. Filtering them is cheaper and more accurate than
 * trying to tell them apart afterwards.
 */

/** Hosts that aggregate other businesses rather than being one. */
const DIRECTORY_HOSTS = [
  // Nigerian business directories and marketplaces
  'businesslist.com.ng',
  'vconnect.com',
  'connectnigeria.com',
  'finelib.com',
  'nigeriagalleria.com',
  'ngex.com',
  'yellowpages.com.ng',
  'ngyellowpages.com',
  'jiji.ng',
  'olx.com.ng',
  'konga.com',
  'jumia.com.ng',
  'jumia.com',
  'kaymu.com.ng',
  'nairaland.com',
  'hotels.ng',
  'propertypro.ng',
  'ngproperty.com.ng',
  // Global directories, social and marketplaces
  'google.com',
  'maps.google.com',
  'goo.gl',
  'maps.app.goo.gl',
  'facebook.com',
  'fb.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'youtube.com',
  'pinterest.com',
  'reddit.com',
  'yelp.com',
  'tripadvisor.com',
  'yellowpages.com',
  'yell.com',
  'bbb.org',
  'crunchbase.com',
  'wikipedia.org',
  'wikidata.org',
  'amazon.com',
  'ebay.com',
  'alibaba.com',
  'aliexpress.com',
  'walmart.com',
  'trustpilot.com',
  'glassdoor.com',
  'indeed.com',
  'medium.com',
  'blogspot.com',
  'wordpress.com',
  'quora.com',
];

const DIRECTORY_SUFFIXES = [
  '.facebook.com',
  '.instagram.com',
  '.linkedin.com',
  '.google.com',
  '.blogspot.com',
  '.wordpress.com',
  '.business.site',
  '.wixsite.com',
  '.square.site',
];

export function isDirectoryDomain(domain: string | undefined | null): boolean {
  if (!domain) return true;
  const host = domain.toLowerCase().replace(/^www\./, '').trim();
  if (!host) return true;
  if (DIRECTORY_HOSTS.includes(host)) return true;
  return DIRECTORY_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Domains handed to Tavily's `exclude_domains` and Exa's `excludeDomains`.
 * Kept free of leading `www.` because both APIs match on registered host.
 */
export const EXCLUDED_SEARCH_DOMAINS = Array.from(
  new Set(DIRECTORY_HOSTS.map((host) => host.replace(/^www\./, ''))),
);

export const DISCOVERY_USER_AGENT =
  'ZenevaLeadDiscovery/1.0 (+https://zeneva.space; contact: hello@zeneva.space)';
