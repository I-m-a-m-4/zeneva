/**
 * Checks for the GTM engine's pure arithmetic.
 *
 * Run with `npm run test:gtm`.
 *
 * Two things are worth testing without Firebase: the fit score, because it
 * decides which real businesses receive cold email, and the sequence schedule,
 * because an off-by-one there either skips a follow-up or sends one too early.
 *
 * A `.ts` file with relative imports on purpose — the same CJS/ESM interop trap
 * documented in `test-import.ts`.
 */

import { computeFitScore, fitBandFor } from '../src/lib/server/gtm-score';
import {
  DAY_MS,
  isSequenceDue,
  maxSequenceSteps,
  nextSequenceTouch,
} from '../src/lib/server/gtm-sequence';

let passed = 0;
const failures: string[] = [];

function eq(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a === b) {
    passed++;
    return;
  }
  failures.push(`${label}\n    expected ${b}\n    got      ${a}`);
}

function ok(label: string, condition: boolean, detail = '') {
  if (condition) {
    passed++;
    return;
  }
  failures.push(`${label}${detail ? `\n    ${detail}` : ''}`);
}

function section(name: string) {
  console.log(`\n── ${name}`);
}

const NOW = 1_800_000_000_000;

const persona = {
  id: 'top-electronics',
  category: 'Electrical & Electronics',
  location: 'Lagos & Abuja, Nigeria',
  keywords: ['electrical', 'electronics', 'appliance', 'wholesale', 'showroom'],
  exclusions: ['repair only'],
};

section('Fit score: strong ICP match');
{
  const fit = computeFitScore(
    {
      title: 'Uv Electric',
      summary:
        'Wholesale electrical and electronics distributor with a showroom, branches, and appliance inventory.',
      highlights: ['Authorised dealer for inverters and solar lighting'],
      category: 'Electrical & Electronics',
      location: 'Lagos & Abuja, Nigeria',
      email: 'hello@uvelectric.example',
      phone: '2348012345678',
      decisionMaker: 'Ada Obi',
      domain: 'uvelectric.example',
    },
    persona,
  );

  ok('scores in band A', fit.band === 'A', `got score ${fit.score} band ${fit.band}`);
  ok('score is at least 80', fit.score >= 80, `got ${fit.score}`);
  ok('score never exceeds 100', fit.score <= 100, `got ${fit.score}`);
  ok(
    'explains the category match',
    fit.reasons.some((reason) => reason.includes('category matches')),
    JSON.stringify(fit.reasons),
  );
  ok(
    'cites the retail evidence it found',
    fit.reasons.some((reason) => reason.includes('retail evidence')),
    JSON.stringify(fit.reasons),
  );
}

section('Fit score: disqualifiers');
{
  const base = {
    title: 'Lagos Electrical Mart',
    summary: 'Wholesale electrical appliances showroom with branches.',
    category: 'Electrical & Electronics',
    location: 'Lagos, Nigeria',
    email: 'sales@example.com',
    domain: 'lagoselectrical.example',
  };

  const clean = computeFitScore(base, persona);
  const directory = computeFitScore({ ...base, domain: 'businesslist.com.ng' }, persona);
  ok('directory host lowers the score', directory.score <= clean.score - 40);
  ok(
    'directory reason is recorded',
    directory.reasons.includes('directory host'),
    JSON.stringify(directory.reasons),
  );

  const job = computeFitScore(
    {
      ...base,
      title: 'Jobs at Lagos Electrical Mart',
      summary: 'Job vacancy: cashier wanted. Apply for this role today.',
      domain: 'jobs.example',
    },
    persona,
  );
  ok('job listing lowers the score', job.score < clean.score);
  ok(
    'job listing is named',
    job.reasons.some((reason) => reason.startsWith('not a storefront')),
    JSON.stringify(job.reasons),
  );

  const online = computeFitScore(
    {
      ...base,
      summary: 'Online only dropshipping store, marketplace seller with no physical shop.',
      domain: 'onlinestore.example',
    },
    persona,
  );
  ok('online-only lowers the score', online.score < clean.score);
  ok(
    'online-only is named',
    online.reasons.some((reason) => reason.startsWith('online-only')),
    JSON.stringify(online.reasons),
  );

  const excluded = computeFitScore(
    { ...base, summary: 'Repair only workshop for electrical appliances.' },
    { ...persona, exclusions: ['repair only'] },
  );
  ok('persona exclusion lowers the score', excluded.score < clean.score);
}

section('Fit score: unknown evidence cannot win');
{
  const fit = computeFitScore(
    {
      title: 'Untitled lead',
      summary: '',
      highlights: [],
      domain: 'unknown.example',
    },
    {},
  );
  ok('unverified lead stays in band D', fit.band === 'D', `score ${fit.score}`);
  ok('score stays non-negative', fit.score >= 0, `score ${fit.score}`);
}

section('Fit bands');
eq('80 is A', fitBandFor(80), 'A');
eq('79 is B', fitBandFor(79), 'B');
eq('60 is B', fitBandFor(60), 'B');
eq('40 is C', fitBandFor(40), 'C');
eq('39 is D', fitBandFor(39), 'D');

section('Sequence scheduling');
{
  eq('two delays means three touches', maxSequenceSteps([3, 7]), 3);
  eq('no delays still means one touch', maxSequenceSteps([]), 1);

  const first = nextSequenceTouch(0, [3, 7], NOW);
  eq('first send schedules step 1 in 3 days', first, {
    nextStep: 1,
    nextTouchAt: NOW + 3 * DAY_MS,
    completed: false,
  });

  const second = nextSequenceTouch(1, [3, 7], NOW);
  eq('second send schedules step 2 in 7 days', second, {
    nextStep: 2,
    nextTouchAt: NOW + 7 * DAY_MS,
    completed: false,
  });

  const done = nextSequenceTouch(2, [3, 7], NOW);
  eq('final send completes the sequence', done, {
    nextStep: 3,
    nextTouchAt: null,
    completed: true,
  });

  eq('a zero delay is clamped to one day', nextSequenceTouch(0, [0], NOW).nextTouchAt, NOW + DAY_MS);
  eq(
    'an empty delay list completes after the first touch',
    nextSequenceTouch(0, [], NOW).nextTouchAt,
    null,
  );

  const single = nextSequenceTouch(0, [], NOW);
  ok('a one-touch sequence has nothing after step 0', single.completed && single.nextTouchAt === null);

  ok(
    'due when scheduled in the past',
    isSequenceDue(
      { status: 'contacted', sequenceStep: 1, nextTouchAt: NOW - 1 },
      [3, 7],
      NOW,
    ),
  );
  ok(
    'not due before the scheduled time',
    !isSequenceDue(
      { status: 'contacted', sequenceStep: 1, nextTouchAt: NOW + 1 },
      [3, 7],
      NOW,
    ),
  );
  ok(
    'a replied lead is never due',
    !isSequenceDue(
      { status: 'replied', sequenceStep: 1, nextTouchAt: NOW - 1 },
      [3, 7],
      NOW,
    ),
  );
  ok(
    'step 0 is not a follow-up',
    !isSequenceDue(
      { status: 'contacted', sequenceStep: 0, nextTouchAt: NOW - 1 },
      [3, 7],
      NOW,
    ),
  );
  ok(
    'a completed step is not due',
    !isSequenceDue(
      { status: 'contacted', sequenceStep: 3, nextTouchAt: NOW - 1 },
      [3, 7],
      NOW,
    ),
  );
  ok(
    'a lead without a schedule is not due',
    !isSequenceDue({ status: 'contacted', sequenceStep: 1, nextTouchAt: null }, [3, 7], NOW),
  );
}

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  for (const failure of failures) console.error(`\n✗ ${failure}`);
  process.exit(1);
}
