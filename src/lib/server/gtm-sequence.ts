/**
 * Outbound sequence arithmetic.
 *
 * Pure on purpose: the schedule is the part most likely to be wrong, and a pure
 * function can be tested without Firestore or a mail provider. `sequenceStep` on
 * a lead is always the *next* step to send; step 0 is the first touch.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export interface SequenceConfig {
  enabled: boolean;
  /** Days to wait after step i before sending step i+1. */
  delaysDays: number[];
}

export const DEFAULT_SEQUENCE: SequenceConfig = {
  enabled: true,
  delaysDays: [3, 7],
};

export interface SequenceLeadLike {
  status?: string;
  sequenceStep?: number;
  nextTouchAt?: number | null;
}

export function maxSequenceSteps(delaysDays: number[]): number {
  return Math.max(1, delaysDays.length + 1);
}

export interface NextTouch {
  nextStep: number;
  nextTouchAt: number | null;
  completed: boolean;
}

/**
 * Where a send lands the lead. A missing or non-positive delay is clamped to one
 * day so a bad config can never schedule two cold emails in the same hour.
 */
export function nextSequenceTouch(
  step: number,
  delaysDays: number[],
  now = Date.now(),
): NextTouch {
  const safeStep = Math.max(0, Math.floor(Number(step) || 0));
  const nextStep = safeStep + 1;
  const max = maxSequenceSteps(delaysDays);

  if (nextStep >= max) {
    return { nextStep, nextTouchAt: null, completed: true };
  }

  const days = Math.max(1, Number(delaysDays[safeStep] ?? 3) || 1);
  return {
    nextStep,
    nextTouchAt: now + days * DAY_MS,
    completed: false,
  };
}

/** True when a contacted lead has a scheduled touch that is due now. */
export function isSequenceDue(
  lead: SequenceLeadLike,
  delaysDays: number[],
  now = Date.now(),
): boolean {
  if (lead.status !== 'contacted') return false;
  if (typeof lead.nextTouchAt !== 'number' || lead.nextTouchAt > now) return false;
  const step = Number(lead.sequenceStep ?? 0);
  return step > 0 && step < maxSequenceSteps(delaysDays);
}
