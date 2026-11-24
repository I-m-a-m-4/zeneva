import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { dispatchBatch, dispatchFollowUps } from '@/lib/server/lead-dispatch';
import { runGtmCycle } from '@/lib/server/gtm-engine';
import { syncGmailReplies } from '@/lib/server/gmail-replies';

/**
 * Scheduled GTM loop.
 *
 * One authenticated request performs the whole cycle:
 *
 *   1. read replies, so a prospect who answered stops receiving follow-ups;
 *   2. discover and queue new fits, when autopilot is enabled;
 *   3. send due sequence follow-ups;
 *   4. send the remaining daily allowance to fresh queued leads.
 *
 * Discovery is gated on the persisted `autopilot` flag, which is off by default.
 * A deploy must never start cold emailing by itself. Inbound reply sync and
 * sending already-queued leads still run, because those are consequences of
 * actions an operator already took.
 *
 * Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`. Without that
 * secret the endpoint refuses to run, so a public GET cannot drain the daily
 * allowance, spend discovery credits, or read the mailbox.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

async function run(req: NextRequest) {
  const startedAt = Date.now();
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not configured; the scheduled GTM loop is disabled.' },
      { status: 503 },
    );
  }

  const header = req.headers.get('authorization') || '';
  const provided = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!provided || !safeEqual(provided, secret)) {
    return NextResponse.json({ ok: false, error: 'Not authorized.' }, { status: 401 });
  }

  const limit = Math.min(
    Math.max(Number.parseInt(process.env.OUTREACH_CRON_BATCH || '5', 10) || 5, 1),
    20,
  );

  // Inbound first: a reply that arrived overnight must cancel today's follow-up.
  const replies = await syncGmailReplies({ days: 14, limit: 40 }).catch((error: any) => ({
    ok: false,
    configured: false,
    checked: 0,
    matched: 0,
    errors: [error?.message || 'Reply sync failed.'],
  }));

  const cycle = await runGtmCycle('cron').catch((error: any) => ({
    ok: false,
    ran: false,
    reason: error?.message || 'GTM cycle failed.',
    personas: [] as string[],
    discovered: 0,
    qualified: 0,
    queued: 0,
    skippedLowFit: 0,
    suppressed: 0,
    errors: [error?.message || 'GTM cycle failed.'],
    durationMs: 0,
  }));

  const followUps = await dispatchFollowUps({
    limit: Math.max(1, Math.ceil(limit / 2)),
    trigger: 'cron',
    // Leave discovery and reply sync room inside the 60s function limit.
    deadlineAt: startedAt + 45_000,
  }).catch((error: any) => ({
    ok: false,
    sentCount: 0,
    totalAttempted: 0,
    results: [] as any[],
    error: error?.message || 'Follow-up dispatch failed.',
  }));

  // Only top up with fresh leads when no follow-up was waiting; otherwise the
  // two queues would each claim the whole allowance and the daily cap would cut
  // one of them off mid-run.
  const freshLimit =
    (followUps as any).totalAttempted > 0 ? Math.max(1, Math.floor(limit / 2)) : limit;
  const dispatch = await dispatchBatch({
    limit: freshLimit,
    trigger: 'cron',
    deadlineAt: startedAt + 45_000,
  }).catch(
    (error: any) => ({
      ok: false,
      sentCount: 0,
      totalAttempted: 0,
      results: [] as any[],
      error: error?.message || 'Dispatch failed.',
    }),
  );

  const sentCount =
    Number((followUps as any).sentCount || 0) + Number((dispatch as any).sentCount || 0);

  return NextResponse.json({
    ok: true,
    replies,
    cycle,
    followUps,
    dispatch,
    sentCount,
    timestamp: new Date().toISOString(),
  });
}

export async function GET(req: NextRequest) {
  try {
    return await run(req);
  } catch (error: any) {
    console.error('[api/admin/leads/cron] Error:', error);
    return NextResponse.json(
      { ok: false, error: error?.message || 'Scheduled GTM loop failed.' },
      { status: 500 },
    );
  }
}

// Allows a manual authorised trigger with the same secret.
export const POST = GET;
