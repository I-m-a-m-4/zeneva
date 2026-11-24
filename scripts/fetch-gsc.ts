/**
 * Google Search Console Telemetry & Striking-Distance Miner
 *
 * Pulls real search performance data directly from Google Search Console API.
 * Identifies:
 * 1. Top performing queries & pages (impressions, clicks, CTR, position).
 * 2. "Striking Distance" queries (positions 8 - 20) with high impressions that need a boost.
 * 3. Low CTR opportunities (high impressions but nobody clicking your title tag).
 *
 * Setup:
 * 1. Place your service account JSON key in the root directory as `gsc-key.json`
 * 2. Ensure the service account email is added as a user in Search Console for zeneva.space.
 *
 * Run: npx tsx scripts/fetch-gsc.ts
 */

import { google } from 'googleapis';
import * as path from 'path';
import * as fs from 'fs';

const SITE_URL = process.env.GSC_SITE_URL || 'sc-domain:zeneva.space';
function findKeyFile(): string | null {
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

const keyPath = findKeyFile();
const KEY_FILE = keyPath || path.join(process.cwd(), 'gsc-key.json');

async function main() {
  console.log('====================================================');
  console.log('   📊 GOOGLE SEARCH CONSOLE ANALYTICS MINER');
  console.log('====================================================\n');

  if (!fs.existsSync(KEY_FILE)) {
    console.error(`❌ Key file not found: ${KEY_FILE}`);
    console.log('\nTo fix:');
    console.log('1. Download your Service Account JSON key from Google Cloud Console.');
    console.log('2. Rename or save it as `gsc-key.json` in the root of this project.');
    console.log('3. Ensure your Service Account email has permission in Google Search Console.');
    process.exit(1);
  }

  const auth = new google.auth.GoogleAuth({
    keyFile: KEY_FILE,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  });

  const searchconsole = google.searchconsole({ version: 'v1', auth });

  const endDate = new Date().toISOString().split('T')[0];
  const startDateObj = new Date();
  startDateObj.setDate(startDateObj.getDate() - 28);
  const startDate = startDateObj.toISOString().split('T')[0];

  const siteUrlsToTry = process.env.GSC_SITE_URL 
    ? [process.env.GSC_SITE_URL] 
    : ['sc-domain:zeneva.space', 'https://zeneva.space/', 'https://www.zeneva.space/'];

  let success = false;

  for (const siteUrl of siteUrlsToTry) {
    console.log(`📡 Fetching queries for ${siteUrl} from ${startDate} to ${endDate}...`);

    try {
      const res = await searchconsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate,
          endDate,
          dimensions: ['query'],
          rowLimit: 50,
        },
      });

      success = true;
      const rows = res.data.rows || [];

      if (rows.length === 0) {
        console.log(`ℹ️ No search analytics rows returned for ${siteUrl} yet (impressions/clicks take a few days to populate).`);
        continue;
      }

      console.log(`\nFound ${rows.length} queries for ${siteUrl} in the past 28 days:\n`);

      const strikingDistance = [];
      const lowCtr = [];

      console.log('Top 15 Queries by Impressions:');
      console.log('--------------------------------------------------------------------------------');
      console.log(
        'Query'.padEnd(35) +
        'Clicks'.padEnd(10) +
        'Impr'.padEnd(10) +
        'CTR'.padEnd(10) +
        'Position'
      );
      console.log('--------------------------------------------------------------------------------');

      for (const row of rows.slice(0, 15)) {
        const query = (row.keys?.[0] || '').slice(0, 33);
        const clicks = row.clicks || 0;
        const impressions = row.impressions || 0;
        const ctr = ((row.ctr || 0) * 100).toFixed(1) + '%';
        const position = (row.position || 0).toFixed(1);

        console.log(
          query.padEnd(35) +
          clicks.toString().padEnd(10) +
          impressions.toString().padEnd(10) +
          ctr.padEnd(10) +
          position
        );

        if ((row.position || 0) >= 7.5 && (row.position || 0) <= 20) {
          strikingDistance.push(row);
        }

        if ((row.impressions || 0) >= 20 && (row.ctr || 0) < 0.02) {
          lowCtr.push(row);
        }
      }

      if (strikingDistance.length > 0) {
        console.log('\n🎯 STRIKING DISTANCE OPPORTUNITIES (Page 2 Keywords waiting to jump to Page 1):');
        for (const row of strikingDistance) {
          console.log(`  • "${row.keys?.[0]}" (Rank: ${(row.position || 0).toFixed(1)}, Impr: ${row.impressions})`);
        }
      }

      if (lowCtr.length > 0) {
        console.log('\n⚠️ LOW CTR ALERTS (High impressions, but low clicks - title tag rewrite needed):');
        for (const row of lowCtr) {
          console.log(`  • "${row.keys?.[0]}" (Impr: ${row.impressions}, CTR: ${((row.ctr || 0) * 100).toFixed(1)}%)`);
        }
      }

      break; // Found working site property
    } catch (err: any) {
      if (err.message?.includes('User does not have sufficient permission')) {
        console.warn(`  ⚠️ Service account does not have permission for property: ${siteUrl}`);
      } else {
        console.warn(`  ⚠️ Error for ${siteUrl}: ${err.message || err}`);
      }
    }
  }

  if (!success) {
    console.error('\n❌ Could not query any property. Please verify:');
    console.error('1. Go to https://search.google.com/search-console');
    console.error('2. Select your zeneva property.');
    console.error('3. Click Settings > Users and Permissions > Add User.');
    console.error(`4. Add: zeneva-gsc-reader@studio-3699136485-6747d.iam.gserviceaccount.com as Full or Restricted user.`);
  }
}

main().catch(console.error);

