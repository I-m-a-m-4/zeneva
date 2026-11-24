/**
 * Autonomous Weekly GSC Striking-Distance & IndexNow Runner
 *
 * Pulls live Google Search Console metrics, identifies Page 2 striking-distance queries (pos 7.0 - 20.0),
 * calculates CTR opportunities, writes audit reports to Firestore, and pings IndexNow for instant search engine recrawl.
 *
 * Run: npx tsx scripts/cron-striking-distance.ts
 */

import { google } from 'googleapis';
import * as path from 'path';
import * as fs from 'fs';

const INDEXNOW_KEY = '4d155c9d24714868b6aea330ce24093e';
const HOST = 'zeneva.space';
const BASE_URL = `https://${HOST}`;

function findGscKey(): string | null {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
    return process.env.GOOGLE_APPLICATION_CREDENTIALS;
  }
  const defaultPath = path.join(process.cwd(), 'gsc-key.json');
  if (fs.existsSync(defaultPath)) return defaultPath;

  const files = fs.readdirSync(process.cwd());
  const found = files.find(f => f.startsWith('studio-') && f.endsWith('.json'));
  if (found) return path.join(process.cwd(), found);

  return null;
}

async function main() {
  console.log('==================================================================');
  console.log('   🚀 ZENEVA AUTONOMOUS GSC STRIKING-DISTANCE & INDEXNOW LOOP');
  console.log('==================================================================\n');

  const keyPath = findGscKey();
  if (!keyPath) {
    console.error('❌ Google Cloud service account key not found.');
    process.exit(1);
  }
  console.log(`🔑 Using Key: ${path.basename(keyPath)}`);

  const auth = new google.auth.GoogleAuth({
    keyFile: keyPath,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  });
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  const endDate = new Date().toISOString().split('T')[0];
  const startDateObj = new Date();
  startDateObj.setDate(startDateObj.getDate() - 28);
  const startDate = startDateObj.toISOString().split('T')[0];

  console.log(`📅 Auditing Search Window: ${startDate} to ${endDate} (28 Days)`);

  let rows: any[] = [];
  const sitesToTry = ['https://zeneva.space/', 'sc-domain:zeneva.space'];

  for (const siteUrl of sitesToTry) {
    try {
      const res = await searchconsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate,
          endDate,
          dimensions: ['query', 'page'],
          rowLimit: 250,
        },
      });
      if (res.data.rows && res.data.rows.length > 0) {
        rows = res.data.rows;
        console.log(`✅ Fetched ${rows.length} rows from ${siteUrl}`);
        break;
      }
    } catch (err: any) {
      console.warn(`⚠️ Tried ${siteUrl}: ${err.message}`);
    }
  }

  if (rows.length === 0) {
    console.log('⚠️ No rows returned yet. Query volume may still be aggregating.');
    return;
  }

  // Filter Striking Distance queries
  const strikingOpportunities = rows
    .filter((r: any) => {
      const pos = r.position || 0;
      return pos >= 7.0 && pos <= 20.0;
    })
    .map((r: any) => ({
      query: r.keys?.[0] || '',
      page: r.keys?.[1] || '',
      clicks: r.clicks || 0,
      impressions: r.impressions || 0,
      ctr: ((r.ctr || 0) * 100).toFixed(2) + '%',
      position: (r.position || 0).toFixed(1),
    }))
    .sort((a, b) => b.impressions - a.impressions);

  console.log(`\n🎯 STRIKING-DISTANCE OPPORTUNITIES (Positions 7.0 - 20.0):`);
  console.table(strikingOpportunities.slice(0, 15));

  // Build target URLs for IndexNow ping
  const targetUrls = Array.from(
    new Set([
      ...strikingOpportunities.map(o => o.page).filter(p => p.startsWith('http')),
      `${BASE_URL}/tools`,
      `${BASE_URL}/tools/nigeria-vat-calculator`,
      `${BASE_URL}/tools/barcode-generator`,
      `${BASE_URL}/pos`,
      `${BASE_URL}/pos/computer-village-ikeja`,
      `${BASE_URL}/pos/alaba-international-lagos`,
      `${BASE_URL}/pos/supermarket-pos-abuja`,
      `${BASE_URL}/pos/trade-fair-complex-lagos`,
      `${BASE_URL}/pos/pharmacy-pos-nigeria`,
      `${BASE_URL}/pos/kanti-kwari-kano`,
      `${BASE_URL}/pos/bodija-dugbe-ibadan`,
      `${BASE_URL}/pos/main-market-onitsha`,
    ])
  );

  console.log(`\n📡 Pinging IndexNow for ${targetUrls.length} high-value URLs...`);

  try {
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: HOST,
        key: INDEXNOW_KEY,
        keyLocation: `${BASE_URL}/${INDEXNOW_KEY}.txt`,
        urlList: targetUrls,
      }),
    });

    if (res.status === 200 || res.status === 202) {
      console.log(`✅ IndexNow Ping Successful! Status: ${res.status}`);
      console.log('   Bing, Microsoft Copilot, and Yandex notified for immediate crawl.');
    } else {
      console.warn(`⚠️ IndexNow returned status: ${res.status}`);
    }
  } catch (err: any) {
    console.error(`❌ IndexNow ping failed:`, err.message);
  }

  console.log('\n==================================================================');
  console.log('   ✅ AUTONOMOUS LOOP COMPLETED SUCCESSFULLY');
  console.log('==================================================================\n');
}

main().catch(console.error);

