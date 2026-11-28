/**
 * Real End-to-End Live Benchmark for Zen AI (OpenRouter + Groq Hybrid Stack)
 *
 * Tests the ACTUAL production code paths:
 * - `src/ai/provider.ts` (`getChatModelCandidates`, `generateObjectWithCascade`, `callOpenRouterDocumentJson`)
 * - `src/app/api/chat/tool-selection.ts` (`selectActiveTools`)
 * - `src/app/api/chat/tools.ts` (`createZenTools`, `slimHistory`)
 * - Vercel AI SDK v7 `streamText` with multi-step tool execution (`stopWhen: stepCountIs(8)`)
 *
 * Uses a realistic in-memory mock Firestore store so zero production data is touched,
 * while hitting the REAL live OpenRouter & Groq endpoints configured in `.env` / `.env.local`.
 *
 * Run: `npx tsx scripts/e2e-zen-ai.ts`
 */

import * as dotenv from 'dotenv';
import * as fs from 'fs';

// Load .env first, then .env.local (matching Next.js precedence, without printing secrets)
if (fs.existsSync('.env')) dotenv.config({ path: '.env' });
if (fs.existsSync('.env.local')) dotenv.config({ path: '.env.local', override: true });

import { streamText, stepCountIs } from 'ai';
import { z } from 'zod';
import {
  getChatModelCandidates,
  generateObjectWithCascade,
  hasOpenRouterKey,
  hasGroqKey,
  hasGeminiKey,
} from '../src/ai/provider';
import { createZenTools } from '../src/app/api/chat/tools';
import { selectActiveTools } from '../src/app/api/chat/tool-selection';

// ── Realistic Mock Store Firestore (In-Memory, Read-Only) ────────────────────
const now = Date.now();
const DAY = 86400_000;

const MOCK_COLLECTIONS: Record<string, any[]> = {
  products: [
    { id: 'p1', businessId: 'demo-biz', name: 'Indomie Chicken Carton (70g x 40)', sku: 'IND-70', category: 'Food', price: 12500, costPrice: 10200, stock: 3, lowStockThreshold: 10 },
    { id: 'p2', businessId: 'demo-biz', name: 'Peak Milk 400g Tin', sku: 'PK-400', category: 'Dairy', price: 4800, costPrice: 3900, stock: 42, lowStockThreshold: 10 },
    { id: 'p3', businessId: 'demo-biz', name: 'Coca-Cola 50cl Pack', sku: 'COKE-50', category: 'Drinks', price: 5400, costPrice: 4300, stock: 0, lowStockThreshold: 8 },
    { id: 'p4', businessId: 'demo-biz', name: 'Milo Refill 400g', sku: 'MILO-400', category: 'Beverages', price: 5200, costPrice: null, stock: 19, lowStockThreshold: 5 },
    { id: 'p5', businessId: 'demo-biz', name: 'Dangote Sugar 50kg Bag', sku: 'DANG-50', category: 'Food', price: 78000, costPrice: 71000, stock: 8, lowStockThreshold: 5 },
  ],
  receipts: [
    {
      id: 'r1', businessId: 'demo-biz', receiptNumber: 'REC-1001', status: 'paid', paymentMethod: 'Bank Transfer',
      createdAt: new Date(now - 2 * 3600_000), total: 49400, subtotal: 49400, profit: 9100, tax: 0, discount: 0,
      customer: { id: 'c1', name: 'Musa Traders', email: 'musa@traders.ng' },
      items: [
        { productId: 'p1', name: 'Indomie Chicken Carton (70g x 40)', quantity: 2, price: 12500, costPrice: 10200 },
        { productId: 'p2', name: 'Peak Milk 400g Tin', quantity: 5, price: 4800, costPrice: 3900 },
      ],
    },
    {
      id: 'r2', businessId: 'demo-biz', receiptNumber: 'REC-1002', status: 'paid', paymentMethod: 'Cash',
      createdAt: new Date(now - 1 * DAY), total: 78000, subtotal: 78000, profit: 7000, tax: 0, discount: 0,
      customer: { id: 'c2', name: 'Ada Ventures', email: '' },
      items: [{ productId: 'p5', name: 'Dangote Sugar 50kg Bag', quantity: 1, price: 78000, costPrice: 71000 }],
    },
    {
      id: 'r3', businessId: 'demo-biz', receiptNumber: 'INV-204', status: 'unpaid', paymentMethod: 'Invoice',
      createdAt: new Date(now - 5 * DAY), total: 156000, subtotal: 156000, profit: 14000, tax: 0, discount: 0,
      customer: { id: 'c1', name: 'Musa Traders', email: 'musa@traders.ng' },
      items: [{ productId: 'p5', name: 'Dangote Sugar 50kg Bag', quantity: 2, price: 78000, costPrice: 71000 }],
    },
  ],
  customers: [
    { id: 'c1', businessId: 'demo-biz', name: 'Musa Traders', phone: '08031234567', email: 'musa@traders.ng', totalSpent: 205400, loyaltyPoints: 205, lastPurchaseDate: new Date(now - 2 * 3600_000) },
    { id: 'c2', businessId: 'demo-biz', name: 'Ada Ventures', phone: '08098765432', email: '', totalSpent: 78000, loyaltyPoints: 78, lastPurchaseDate: new Date(now - 1 * DAY) },
  ],
  expenses: [
    { id: 'e1', businessId: 'demo-biz', title: 'Generator Diesel', category: 'Utilities', amount: 18500, date: new Date(now - 4 * 3600_000), deductionSource: 'cash_drawer' },
    { id: 'e2', businessId: 'demo-biz', title: 'Delivery Dispatch Rider', category: 'Logistics', amount: 6500, date: new Date(now - 2 * DAY), deductionSource: 'cash_drawer' },
  ],
  supplier_purchases: [],
  users: [{ id: 'u1', businessId: 'demo-biz', name: 'Bello Admin', role: 'admin' }],
  branches: [{ id: 'b1', businessId: 'demo-biz', name: 'Main Store', isPrimary: true }],
  businessInstances: [{ id: 'demo-biz', name: 'Zeneva Demo Mart', settings: { currency: 'NGN', ratingEnabled: true } }],
};

function makeQuery(rows: any[]) {
  let current = [...rows];
  const q: any = {
    where(field: string, op: string, val: any) {
      const next = current.filter((r) => {
        const v = field.split('.').reduce((o, k) => o?.[k], r);
        const norm = (x: any) => (x?.toMillis ? x.toMillis() : x instanceof Date ? x.getTime() : x);
        const a = norm(v);
        const b = norm(val);
        if (op === '==') return a === b;
        if (op === '>=') return a >= b;
        if (op === '<=') return a <= b;
        if (op === '>') return a > b;
        if (op === '<') return a < b;
        return true;
      });
      return makeQuery(next);
    },
    orderBy() { return makeQuery(current); },
    limit(n: number) { return makeQuery(current.slice(0, n)); },
    async get() {
      return {
        empty: current.length === 0,
        size: current.length,
        docs: current.map((d) => ({ id: d.id, exists: true, data: () => d })),
      };
    },
    doc(id: string) {
      const found = current.find((d) => d.id === id);
      return {
        async get() { return { id, exists: Boolean(found), data: () => found }; },
        collection(sub: string) { return makeQuery(MOCK_COLLECTIONS[sub] ?? []); },
      };
    },
  };
  return q;
}

const mockDb: any = {
  collection(name: string) {
    return makeQuery(MOCK_COLLECTIONS[name] ?? []);
  },
};

const SYSTEM_PROMPT = `You are Zen AI, the retail business intelligence copilot built into Zeneva POS.
Rules:
1. Always use tools to read live store data before answering numbers.
2. Lead directly with the answer in 1-2 crisp sentences with bold numbers.
3. Never invent numbers.`;

interface Scenario {
  name: string;
  pathname: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  expectedAnyTool: string[];
}

const SCENARIOS: Scenario[] = [
  {
    name: '1. Daily Revenue & Net Profit (Sales + Expenses)',
    pathname: '/reports',
    messages: [{ role: 'user', content: 'How much net profit did we make this past week after expenses?' }],
    expectedAnyTool: ['getSalesMetrics', 'queryExpenses', 'getDailyReport'],
  },
  {
    name: '2. Multi-turn Follow-up ("who owes us and what is low stock?")',
    pathname: '/invoices',
    messages: [
      { role: 'user', content: 'How much did we make today?' },
      { role: 'assistant', content: 'Today you recorded ₦49,400 across 1 transaction (Bank Transfer).' },
      { role: 'user', content: 'Check unpaid invoices and also tell me which items are low or out of stock right now.' },
    ],
    expectedAnyTool: ['getUnpaidInvoices', 'getLowStockAlerts'],
  },
  {
    name: '3. Data Health Audit (Missing Cost Prices)',
    pathname: '/inventory',
    messages: [{ role: 'user', content: 'Which products are missing cost prices in my inventory?' }],
    expectedAnyTool: ['getDataHealthCheck', 'queryProducts'],
  },
  {
    name: '4. Multi-step Proposal (Restock Action Card)',
    pathname: '/inventory',
    messages: [{ role: 'user', content: 'Add 20 units to Indomie Chicken Carton stock' }],
    expectedAnyTool: ['queryProducts', 'findSimilarProducts', 'proposeStockAdjustment'],
  },
];

async function runE2E() {
  console.log('\n════════════════════════════════════════════════════════════════════');
  console.log('  ZEN AI LIVE END-TO-END BENCHMARK (OpenRouter + Groq Hybrid Stack)');
  console.log('════════════════════════════════════════════════════════════════════');
  console.log(`Keys present → OpenRouter: ${hasOpenRouterKey()} | Groq: ${hasGroqKey()} | Gemini: ${hasGeminiKey()}`);

  const candidates = getChatModelCandidates();
  console.log('Chat candidate order:', candidates.map((c) => `${c.provider}/${c.modelId}${c.isFree ? ' (free)' : ''}`).join(' → '));

  const allTools = createZenTools({
    db: mockDb,
    businessId: 'demo-biz',
    currency: 'NGN',
    ratingEnabled: true,
  });
  const allNames = Object.keys(allTools);

  // Test primary chat model across all 4 live scenarios
  const primary = candidates[0];
  if (!primary) {
    console.error('No chat provider key configured!');
    process.exit(1);
  }

  console.log(`\n▶ Running ${SCENARIOS.length} live multi-step streaming scenarios on ${primary.provider}/${primary.modelId}...\n`);

  let passed = 0;
  let totalIn = 0;
  let totalOut = 0;

  for (const sc of SCENARIOS) {
    const prompt = sc.messages.filter((m) => m.role === 'user').at(-1)!.content;
    const recent = sc.messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
    const active = selectActiveTools(prompt, recent, sc.pathname, allNames);

    const t0 = Date.now();
    let ttft = 0;
    const toolTrace: string[] = [];

    try {
      const res = streamText({
        model: primary.model,
        system: SYSTEM_PROMPT,
        messages: sc.messages,
        tools: allTools,
        activeTools: active as any,
        maxOutputTokens: 2048,
        stopWhen: stepCountIs(8),
        maxRetries: 1,
      });

      let fullText = '';
      let streamError = '';
      for await (const chunk of res.fullStream) {
        if (chunk.type === 'tool-call') {
          toolTrace.push(chunk.toolName);
        } else if (chunk.type === 'text-delta') {
          if (!ttft) ttft = Date.now() - t0;
          fullText += chunk.text;
        } else if (chunk.type === 'error') {
          streamError = JSON.stringify((chunk as any).error);
        }
      }

      const elapsed = Date.now() - t0;
      const usage: any = await res.usage;
      const inTok = Number(usage?.inputTokens ?? usage?.promptTokens ?? 0);
      const outTok = Number(usage?.outputTokens ?? usage?.completionTokens ?? 0);
      totalIn += inTok;
      totalOut += outTok;

      const hitExpected = sc.expectedAnyTool.some((t) => toolTrace.includes(t));
      const ok = hitExpected && fullText.trim().length > 10 && !streamError;
      if (ok) passed++;

      console.log(`${ok ? '✅' : '❌'} ${sc.name}`);
      console.log(`   Active tools: ${active.length}/${allNames.length} | Steps called: [${toolTrace.join(' → ') || 'none'}]`);
      console.log(`   Latency: ${elapsed}ms (TTFT: ${ttft || elapsed}ms) | Tokens: ${inTok} in / ${outTok} out`);
      if (streamError) console.log(`   Stream Error: ${streamError.slice(0, 220)}`);
      console.log(`   Reply: ${fullText.replace(/\s+/g, ' ').trim().slice(0, 180)}...`);
      console.log('');
    } catch (err: any) {
      console.log(`❌ ${sc.name} — ERROR after ${Date.now() - t0}ms: ${err?.message || err}\n`);
    }
  }

  // Test Fast-JSON Cascade (Groq first → OpenRouter fallback) on invoice column mapping
  console.log('▶ Testing Fast-JSON Cascade (Groq primary → OpenRouter fallback) on invoice column mapping...');
  const tFast = Date.now();
  try {
    const mapRes = await generateObjectWithCascade({
      task: 'fast-json',
      schema: z.object({
        mappings: z.array(z.object({ index: z.number().int(), field: z.string().nullable() })),
      }),
      system: 'Map spreadsheet column headers to one of: reference, date, customerName, total, status, or null.',
      prompt: '[0] "Bill Ref" · "INV-101"\n[1] "Txn Day" · "2026-08-12"\n[2] "Buyer" · "Musa Traders"\n[3] "Grand Amt" · "₦45,000"\n[4] "Paid?" · "Unpaid"',
    });
    console.log(
      `✅ Fast-JSON succeeded via ${mapRes.provider}/${mapRes.modelId} in ${Date.now() - tFast}ms — ${JSON.stringify(mapRes.object.mappings)}`,
    );
  } catch (err: any) {
    console.log(`❌ Fast-JSON failed: ${err?.message || err}`);
  }

  console.log('\n────────────────────────────────────────────────────────────────────');
  console.log(`Summary: ${passed}/${SCENARIOS.length} live chat scenarios passed | Total tokens: ${totalIn} in / ${totalOut} out`);
  console.log(`Est. cost on ${primary.modelId} ($0.10/$0.40): $${((totalIn / 1e6) * 0.1 + (totalOut / 1e6) * 0.4).toFixed(6)}`);
  console.log('────────────────────────────────────────────────────────────────────\n');
  if (passed < SCENARIOS.length) {
    process.exitCode = 1;
  }
}

runE2E().catch((e) => {
  console.error(e);
  process.exit(1);
});
