/**
 * Zeneva AEO Citation & Competitor Gap Tracker
 *
 * Runs target retail prompts across AI search engines (Tavily, Gemini, Exa) to:
 * 1. Check if zeneva.space is cited in AI search results.
 * 2. Identify which competitors (Loyverse, Bumpa, Kyepos, etc.) are cited instead.
 * 3. Extract the exact third-party URLs being quoted so you know where to get featured.
 *
 * Run: npx tsx scripts/aeo-tracker.ts
 */

import * as fs from 'fs';
import * as path from 'path';

// Target prompts that retail store owners and buyers search
const TARGET_PROMPTS = [
  'best offline pos system for supermarket in nigeria',
  'inventory software with imei and serial number tracking lagos',
  'pharmacy pos software with expiry date tracking nigeria',
  'cheaper alternative to loyverse pos in west africa',
  'pos machine software that works without internet connection',
  'retail pos system supporting thermal receipt printer esc pos nigeria',
  'boutique clothing inventory and whatsapp sales app lagos',
  'best point of sale system for mini mart computer village',
];

interface AuditResult {
  prompt: string;
  zenevaCited: boolean;
  citedCompetitors: string[];
  sourceUrls: string[];
}

const KNOWN_COMPETITORS = [
  'loyverse',
  'bumpa',
  'kyepos',
  'moniepoint',
  'opay',
  'quickbooks',
  'odoo',
  'zoho',
  'lightspeed',
  'square',
];

async function queryTavily(prompt: string, apiKey: string): Promise<{ urls: string[]; text: string }> {
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query: prompt,
        search_depth: 'basic',
        include_answer: true,
        max_results: 6,
      }),
    });
    if (!res.ok) {
      console.warn(`[Tavily] Error ${res.status}: ${await res.text()}`);
      return { urls: [], text: '' };
    }
    const data = await res.json();
    const urls = (data.results || []).map((r: any) => r.url);
    const text = (data.answer || '') + ' ' + (data.results || []).map((r: any) => r.content).join(' ');
    return { urls, text };
  } catch (err) {
    console.warn('[Tavily] Fetch failed:', err);
    return { urls: [], text: '' };
  }
}

async function queryExa(prompt: string, apiKey: string): Promise<string[]> {
  try {
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        query: prompt,
        type: 'neural',
        useAutoprompt: true,
        numResults: 5,
      }),
    });
    if (!res.ok) {
      console.warn(`[Exa] Error ${res.status}: ${await res.text()}`);
      return [];
    }
    const data = await res.json();
    return (data.results || []).map((r: any) => r.url);
  } catch (err) {
    console.warn('[Exa] Fetch failed:', err);
    return [];
  }
}

async function runTracker() {
  console.log('====================================================');
  console.log('   🌌 ZENEVA AEO & CITATION TRACKER');
  console.log('====================================================\n');

  const tavilyKey = process.env.TAVILY_API_KEY;
  const exaKey = process.env.EXA_API_KEY;

  if (!tavilyKey && !exaKey) {
    console.log('⚠️ No TAVILY_API_KEY or EXA_API_KEY found in environment.');
    console.log('To run live AEO tracking, pass keys:');
    console.log('  TAVILY_API_KEY=tvly-... EXA_API_KEY=... npx tsx scripts/aeo-tracker.ts\n');
    console.log('Simulating prompt run to show report structure:\n');
  }

  const results: AuditResult[] = [];

  for (const prompt of TARGET_PROMPTS) {
    console.log(`🔎 Probing: "${prompt}"...`);
    let sourceUrls: string[] = [];
    let combinedText = '';

    if (tavilyKey) {
      const tavilyData = await queryTavily(prompt, tavilyKey);
      sourceUrls.push(...tavilyData.urls);
      combinedText += ' ' + tavilyData.text;
    }

    if (exaKey) {
      const exaUrls = await queryExa(prompt, exaKey);
      sourceUrls.push(...exaUrls);
    }

    // Deduplicate URLs
    sourceUrls = Array.from(new Set(sourceUrls));

    // Check if Zeneva is in the sources or answer text
    const zenevaCited = sourceUrls.some(u => u.includes('zeneva.space')) || combinedText.toLowerCase().includes('zeneva');

    // Find which competitors are mentioned
    const citedCompetitors = KNOWN_COMPETITORS.filter(comp => {
      return (
        sourceUrls.some(u => u.toLowerCase().includes(comp)) ||
        combinedText.toLowerCase().includes(comp)
      );
    });

    results.push({
      prompt,
      zenevaCited,
      citedCompetitors,
      sourceUrls,
    });

    if (zenevaCited) {
      console.log(`  🎉 ZENEVA CITED!`);
    } else {
      console.log(`  ❌ Not cited yet. Competitors seen: [${citedCompetitors.join(', ') || 'None'}]`);
      if (sourceUrls.length > 0) {
        console.log(`  Top sources AI referenced:`);
        sourceUrls.slice(0, 3).forEach(u => console.log(`     - ${u}`));
      }
    }
    console.log('');
  }

  // Summary Report
  const total = results.length;
  const citedCount = results.filter(r => r.zenevaCited).length;
  const citationRate = Math.round((citedCount / total) * 100);

  console.log('----------------------------------------------------');
  console.log(`📊 AEO CITATION SHARE: ${citedCount}/${total} (${citationRate}%)`);
  console.log('----------------------------------------------------');

  const reportPath = path.join(__dirname, 'aeo-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf-8');
  console.log(`Detailed audit report written to: ${reportPath}`);
}

runTracker().catch(console.error);

