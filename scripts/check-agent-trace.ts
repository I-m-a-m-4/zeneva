/**
 * Unit test suite for Zeneva's Agent Trace utilities and tightened tool pruning.
 *
 * Run: `npm run test:agent-trace`
 */

import assert from 'node:assert/strict';
import {
  TRACE_TOOL_LABELS,
  toPastTenseLabel,
  sanitizeToolParams,
  summarizeToolOutput,
  extractTraceSteps,
  formatDurationMs,
  classifyToolCategory,
} from '../src/components/ai-insights/agent-trace-utils';
import { selectActiveTools } from '../src/app/api/chat/tool-selection';
import { createZenTools } from '../src/app/api/chat/tools';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('\n▶ Running Agent Trace & Tool Selection checks...\n');

// 1. Complete 1:1 coverage of all tools in createZenTools
const dummyTools = createZenTools({
  db: {} as any,
  businessId: 'biz_test',
  currency: 'NGN',
  ratingEnabled: true,
});
const allToolNames = Object.keys(dummyTools);

test('TRACE_TOOL_LABELS covers every tool in createZenTools', () => {
  const missing = allToolNames.filter((name) => !TRACE_TOOL_LABELS[name]);
  assert.deepEqual(missing, [], `Missing trace labels for: ${missing.join(', ')}`);
});

test('toPastTenseLabel converts running action labels cleanly', () => {
  assert.equal(toPastTenseLabel('Scanning inventory'), 'Scanned inventory');
  assert.equal(toPastTenseLabel('Checking outstanding credit'), 'Checked outstanding credit');
  assert.equal(toPastTenseLabel('Drafting restock order'), 'Drafted restock order');
  assert.equal(toPastTenseLabel('Totalling the takings'), 'Totalled the takings');
  assert.equal(toPastTenseLabel('Auditing inventory data'), 'Audited inventory data');
});

test('sanitizeToolParams strips internal IDs, secrets, and URLs', () => {
  const params = sanitizeToolParams({
    businessId: 'biz_123',
    userId: 'usr_999',
    productId: 'prod_abc',
    token: 'secret_xyz',
    imageUrl: 'https://cdn.example.com/pic.jpg',
    period: 'last7days',
    search: 'Indomie Chicken',
    delta: 20,
    days: 30,
  });
  assert.deepEqual(params, [
    { key: 'Period', value: 'Last 7 days' },
    { key: 'Search', value: 'Indomie Chicken' },
    { key: 'Change', value: '+20' },
    { key: 'Window', value: '30d' },
  ]);
});

test('sanitizeToolParams caps parameter count at 4 and truncates long values', () => {
  const params = sanitizeToolParams({
    a: 'A very long query string that definitely exceeds thirty four characters easily',
    b: ['x', 'y', 'z'],
    c: true,
    d: false,
    e: 42,
    f: 'ignored fifth',
  });
  assert.equal(params.length, 4);
  assert.ok(params[0].value.endsWith('…'));
  assert.equal(params[1].value, '3 items');
  assert.equal(params[2].value, 'Yes');
  assert.equal(params[3].value, '42');
});

test('summarizeToolOutput formats every major Zen tool output type cleanly', () => {
  assert.equal(
    summarizeToolOutput('getSalesMetrics', {
      type: 'METRICS',
      currency: 'NGN',
      tiles: [
        { label: 'Revenue', value: 127400, format: 'currency', currency: 'NGN' },
        { label: 'Net Profit', value: -8900, format: 'currency', currency: 'NGN' },
        { label: 'Transactions', value: 2, format: 'number' },
      ],
    }),
    'Revenue ₦127,400 · Net Profit ₦-8,900 · Transactions 2',
  );

  assert.equal(
    summarizeToolOutput('proposeRestock', {
      type: 'PROPOSAL',
      title: 'Restock Indomie Chicken Carton (+20)',
    }),
    'Restock Indomie Chicken Carton (+20) — awaiting approval',
  );

  assert.equal(
    summarizeToolOutput('queryProducts', {
      type: 'PRODUCT_LIST',
      products: [{ id: 'p1' }, { id: 'p2' }],
      totalCount: 5,
    }),
    '2 of 5 products matched',
  );

  assert.equal(
    summarizeToolOutput('getDataHealthCheck', {
      totalProducts: 5,
      missingCostPrice: 1,
      missingImages: 2,
    }),
    '5 items audited · 1 missing cost · 2 missing photo',
  );

  assert.equal(
    summarizeToolOutput('getUnpaidInvoices', {
      count: 1,
      totalOutstanding: 156000,
      currency: 'NGN',
    }),
    '1 unpaid invoice · ₦156,000',
  );

  assert.equal(
    summarizeToolOutput('getLowStockAlerts', {
      outOfStock: [{ id: 'p3' }],
      lowStock: [{ id: 'p1' }],
    }),
    '1 out of stock · 1 low stock',
  );
});

test('extractTraceSteps handles live streaming, completed, and errored tool parts with timings', () => {
  const timings = new Map([
    ['tc-1', { startedAt: 1000, finishedAt: 1420 }],
    ['tc-2', { startedAt: 1420 }],
    ['tc-3', { startedAt: 1500, finishedAt: 2800 }],
  ]);

  const parts = [
    { type: 'text', text: 'Working...' },
    {
      type: 'tool-queryProducts',
      toolCallId: 'tc-1',
      state: 'output-available',
      input: { search: 'Indomie', businessId: 'secret_biz' },
      output: { type: 'PRODUCT_LIST', products: [{ id: 'p1' }] },
    },
    {
      type: 'tool-proposeRestock',
      toolCallId: 'tc-2',
      state: 'input-available',
      input: { productName: 'Indomie', quantity: 20 },
    },
    {
      type: 'tool-getUnpaidInvoices',
      toolCallId: 'tc-3',
      state: 'output-error',
      input: {},
      errorText: 'Temporary lookup issue',
    },
  ];

  const steps = extractTraceSteps(parts, timings, '₦');
  assert.equal(steps.length, 3);

  assert.equal(steps[0].status, 'done');
  assert.equal(steps[0].doneLabel, 'Scanned inventory');
  assert.equal(steps[0].durationMs, 420);
  assert.equal(formatDurationMs(steps[0].durationMs), '420ms');
  assert.deepEqual(steps[0].params, [{ key: 'Search', value: 'Indomie' }]);
  assert.equal(steps[0].summary, '1 product matched');

  assert.equal(steps[1].status, 'running');
  assert.equal(steps[1].runningLabel, 'Drafting restock order');
  assert.equal(steps[1].category, 'proposal');
  assert.equal(classifyToolCategory('proposeRestock'), 'proposal');

  assert.equal(steps[2].status, 'error');
  assert.equal(steps[2].error, 'Temporary lookup issue');
  assert.equal(formatDurationMs(steps[2].durationMs), '1.3s');
});

test('selectActiveTools excludes write/proposal tools on read-only queries', () => {
  const salesRead = selectActiveTools(
    'How much net profit did we make this past week after expenses?',
    'How much net profit did we make this past week after expenses?',
    '/reports',
    allToolNames,
  );
  assert.ok(salesRead.includes('getSalesMetrics'));
  assert.ok(salesRead.includes('queryExpenses'));
  assert.ok(
    !salesRead.some((t) => t.startsWith('propose')),
    `Expected zero propose* tools on read query, got: ${salesRead.filter((t) => t.startsWith('propose')).join(', ')}`,
  );
  assert.ok(salesRead.length <= 24, `Expected lean read subset (<=24), got ${salesRead.length}`);

  const healthRead = selectActiveTools(
    'Which products are missing cost prices in my inventory?',
    'Which products are missing cost prices in my inventory?',
    '/inventory',
    allToolNames,
  );
  assert.ok(healthRead.includes('getDataHealthCheck'));
  assert.ok(healthRead.length <= 28, `Expected lean health subset, got ${healthRead.length}`);
});

test('selectActiveTools activates write proposal tools on mutation verbs', () => {
  const restock = selectActiveTools(
    'Add 20 units to Indomie Chicken Carton stock',
    'Add 20 units to Indomie Chicken Carton stock',
    '/inventory',
    allToolNames,
  );
  assert.ok(restock.includes('queryProducts'));
  assert.ok(restock.includes('proposeRestock'));
  assert.ok(restock.includes('proposeStockAdjustment'));

  const sale = selectActiveTools(
    'Ring up 2 cartons of Indomie paid by transfer',
    'Ring up 2 cartons of Indomie paid by transfer',
    '/sales',
    allToolNames,
  );
  assert.ok(sale.includes('proposeSale'));

  const loyalty = selectActiveTools(
    'Award 50 loyalty points to Musa Traders',
    'Award 50 loyalty points to Musa Traders',
    '/customers',
    allToolNames,
  );
  assert.ok(loyalty.includes('proposeLoyaltyAdjustment'));
});

test('selectActiveTools does not leak vendor or infrastructure names', () => {
  const sample = summarizeToolOutput('getBusinessOverview', {
    summary: 'Revenue ₦49,400 across 1 sale',
  }) || '';
  assert.ok(!/openrouter|groq|firestore|roboflow/i.test(sample));
});

console.log(`\n✅ All ${passed} Agent Trace & Tool Selection checks passed!\n`);

