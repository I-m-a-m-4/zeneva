/**
 * IndexNow Bulk URL Submitter
 *
 * Submits all public URLs from Zeneva to IndexNow (Bing, Copilot, Yandex, Seznam).
 * IndexNow immediately alerts search engines and AI search crawlers of updated content.
 *
 * Run: npx tsx scripts/submit-indexnow.ts
 */

const INDEXNOW_KEY = '4d155c9d24714868b6aea330ce24093e';
const HOST = 'zeneva.space';
const BASE_URL = `https://${HOST}`;

const PUBLIC_URLS = [
  `${BASE_URL}/`,
  `${BASE_URL}/pricing`,
  `${BASE_URL}/download`,
  `${BASE_URL}/terminal`,
  `${BASE_URL}/zen-ai`,
  `${BASE_URL}/blog`,
  `${BASE_URL}/status`,
  `${BASE_URL}/use-cases`,
  `${BASE_URL}/help-center`,
  `${BASE_URL}/help-center/guides`,
  `${BASE_URL}/signup`,
  `${BASE_URL}/login`,
  `${BASE_URL}/contact`,
  `${BASE_URL}/grants`,
  `${BASE_URL}/careers`,
  `${BASE_URL}/about/our-mission`,
  `${BASE_URL}/legal/privacy-policy`,
  `${BASE_URL}/legal/terms-of-service`,
  `${BASE_URL}/blog/mastering-retail-operations-with-zeneva`,
];

async function submitToIndexNow() {
  console.log(`[IndexNow] Submitting ${PUBLIC_URLS.length} URLs to IndexNow for ${HOST}...`);

  const payload = {
    host: HOST,
    key: INDEXNOW_KEY,
    keyLocation: `${BASE_URL}/${INDEXNOW_KEY}.txt`,
    urlList: PUBLIC_URLS,
  };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    const response = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (response.status === 200) {
      console.log(`✅ [IndexNow] Success (HTTP 200): All ${PUBLIC_URLS.length} URLs submitted to search engines!`);
    } else if (response.status === 202) {
      console.log(`✅ [IndexNow] Accepted (HTTP 202): URLs queued for crawling.`);
    } else {
      const errorText = await response.text();
      console.error(`⚠️ [IndexNow] Received HTTP ${response.status}: ${errorText}`);
      console.log(`Note: If testing on localhost, IndexNow will verify the key against live https://${HOST}/${INDEXNOW_KEY}.txt once deployed.`);
    }
  } catch (error) {
    console.error('❌ [IndexNow] Network error submitting to IndexNow:', error);
  }
}

submitToIndexNow();
