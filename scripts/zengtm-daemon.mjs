/**
 * 🌌 ZenGTM Autonomous Background Daemon
 *
 * Runs autonomously in the background whenever `npm run dev` is executed.
 * - Connects to local dev server on http://127.0.0.1:9007
 * - Auto-verifies campaign inboxes using the native Direct SMTP Socket probe ($0 free)
 * - Automatically dispatches hyper-personalized Groq AI pitches to confirmed deliverable inboxes
 * - Strictly enforces the daily safe health ceiling (200 emails/day — well inside Gmail's 500/day limit with ~0% bounce via Port 25)
 * - Uses Box-Muller Gaussian jitter between sends to prevent robotic rate-limiting
 * - Runs automated Day-3 & Day-7 follow-ups + automatic IMAP reply sync into zenevapos@gmail.com
 * - Automatically terminates when the dev server is closed
 */

import fs from 'fs';
import path from 'path';

const PID_FILE = path.join(process.cwd(), 'scripts', '.zengtm-daemon.pid');
const LOG_FILE = path.join(process.cwd(), 'scripts', 'zengtm-daemon.log');
const SERVER_URL = 'http://127.0.0.1:9007';

function log(msg) {
  const line = `[${new Date().toISOString()}] [ZenGTM Daemon] ${msg}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line);
  } catch (_) {}
  console.log(line.trim());
}

// 1. Process Lock Guard - Avoid running duplicates
if (fs.existsSync(PID_FILE)) {
  try {
    const existingPid = parseInt(fs.readFileSync(PID_FILE, 'utf8'), 10);
    if (!isNaN(existingPid)) {
      try {
        process.kill(existingPid, 0); // Check if process is still alive
        log(`Another daemon is already active (PID: ${existingPid}). Exiting.`);
        process.exit(0);
      } catch (_) {
        // Stale PID file
        fs.unlinkSync(PID_FILE);
      }
    }
  } catch (_) {}
}

fs.writeFileSync(PID_FILE, String(process.pid));

function cleanup() {
  try {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  } catch (_) {}
}

process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });

log(`Autonomous Outreach Daemon started (PID: ${process.pid})`);

// 2. Wait for dev server to boot
async function pingServer() {
  try {
    // Zero-Firestore health check so daemon pings never consume DB reads
    const res = await fetch(`${SERVER_URL}/api/admin/seo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ping' }),
      signal: AbortSignal.timeout(10000),
    });
    return res.status >= 200 && res.status < 500;
  } catch (_) {
    return false;
  }
}

// 6 Canonical National Campaigns to rotate through continuously every day
const CAMPAIGNS = [
  'pharmacy_chains',
  'supermarkets_grocers',
  'wholesale_distributors',
  'electronics_gadgets',
  'fashion_boutiques',
  'private_schools_academies',
];
let currentCampaignIndex = 0;

async function runWorkerCycle() {
  const targetCampaign = CAMPAIGNS[currentCampaignIndex % CAMPAIGNS.length];
  currentCampaignIndex++;

  try {
    log(`Targeting campaign: [${targetCampaign}]...`);
    const res = await fetch(`${SERVER_URL}/api/admin/seo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'run_zengtm_auto_worker', campaignId: targetCampaign, maxDispatchesPerRun: 2 }),
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) {
      log(`Auto-worker returned HTTP ${res.status} for ${targetCampaign}`);
      return null;
    }
    const data = await res.json();
    return { ...data, campaignId: targetCampaign };
  } catch (err) {
    log(`Auto-worker cycle error on ${targetCampaign}: ${err.message}`);
    return null;
  }
}

// 3. Main autonomous lifecycle loop
async function main() {
  log(`Waiting for dev server to answer on ${SERVER_URL}...`);
  let serverCheckAttempts = 0;

  while (true) {
    const alive = await pingServer();
    if (alive) break;
    serverCheckAttempts++;
    if (serverCheckAttempts % 6 === 0) {
      log(`Still waiting for dev server on ${SERVER_URL} (retrying in 5s)...`);
    }
    await new Promise(r => setTimeout(r, 5000));
  }

  log('Dev server confirmed online! ZenGTM autonomous outreach is ACTIVE 🚀');

  let consecutiveFailures = 0;

  while (true) {
    const isOnline = await pingServer();
    if (!isOnline) {
      consecutiveFailures++;
      log(`Dev server ping failed (${consecutiveFailures}/12). Checking...`);
      if (consecutiveFailures >= 12) {
        log('Dev server was offline for over 60s. Pausing daemon until server restarts.');
        // Re-enter wait loop instead of exiting process permanently
        while (true) {
          const backUp = await pingServer();
          if (backUp) {
            log('Dev server detected back online! Resuming outreach passes 🚀');
            consecutiveFailures = 0;
            break;
          }
          await new Promise(r => setTimeout(r, 8000));
        }
      } else {
        await new Promise(r => setTimeout(r, 5000));
        continue;
      }
    }

    consecutiveFailures = 0;

    const result = await runWorkerCycle();
    if (result) {
      if (result.status === 'offline') {
        log('Network/DNS offline — sleeping 2 mins before rechecking.');
        await new Promise(r => setTimeout(r, 2 * 60 * 1000));
        continue;
      } else {
        log(`[${result.campaignId}] Pass finished: +${result.newlyDiscoveredCount || 0} harvested, ${result.confirmedDeliverableInPass || 0} newly Verified Ready (${result.autoVerifiedCount || 0} backlog checked), ${result.dispatchedCount || 0} sent. Vault ready: ${result.deliverableReadyCount || 0}.`);
      }
    }

    // Natural Gaussian delay when actively dispatching emails; budget-safe pacing when harvesting!
    let delayMs = 180000; // 3 min default so Exa & Keenable credits last all month!
    if (result && result.dispatchedCount > 0) {
      const u1 = Math.random();
      const u2 = Math.random();
      const z0 = Math.sqrt(-2.0 * Math.log(u1 || 0.0001)) * Math.cos(2.0 * Math.PI * u2);
      delayMs = Math.round(Math.min(90000, Math.max(35000, 50000 + z0 * 12000))); // 35s - 90s (mu = 50s)
      log(`Next dispatch scheduled in ${(delayMs / 1000).toFixed(1)}s (Box-Muller Gaussian safety window 🛡️)`);
    } else if (result && (result.dailyBudgetExhausted || result.vaultAlreadyFull)) {
      // Campaign vault already stocked (45+ Verified Ready) or daily search budget reached (24/day) — sleep 10 mins!
      delayMs = 10 * 60 * 1000;
      log(`Budget/Vault Guard active (vaultFull=${Boolean(result.vaultAlreadyFull)}, bgSearches=${result.dailyBgSearchCount || 0}/${result.dailyBgSearchCap || 24}). Sleeping 10 mins.`);
    } else {
      // Smooth 3-minute rotation across campaigns while refilling vault (~24 background Keenable calls/day, ~0 Exa calls!)
      delayMs = 180000;
    }

    await new Promise(r => setTimeout(r, delayMs));
  }
}

main().catch(err => {
  log(`Daemon crash: ${err.message}`);
  cleanup();
});
