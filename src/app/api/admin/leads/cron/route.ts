import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { dispatchBatch } from '@/lib/server/lead-dispatch';

/**
 * Scheduled outreach.
 *
 * Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET` once
 * `CRON_SECRET` is set in the project environment. Without that secret the
 * endpoint refuses to run, so a public GET cannot drain the daily allowance or
 * spend Resend quota.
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
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET is not configured; scheduled outreach is disabled.' },
      { status: 503 },
    );
  }

  const header = req.headers.get('authorization') || '';
  const provided = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!provided || !safeEqual(provided, secret)) {
    return NextResponse.json({ ok: false, error: 'Not authorized.' }, { status: 401 });
  }

  const limit = Number.parseInt(process.env.OUTREACH_CRON_BATCH || '5', 10) || 5;
  const result = await dispatchBatch({ limit, trigger: 'cron' });

  return NextResponse.json({ ...result, timestamp: new Date().toISOString() });
}

export async function GET(req: NextRequest) {
  try {
    return await run(req);
  } catch (error: any) {
    console.error('[api/admin/leads/cron] Error:', error);
    return NextResponse.json(
      { ok: false, error: error?.message || 'Scheduled dispatch failed.' },
      { status: 500 },
    );
  }
}

// Allows a manual authorised trigger with the same secret.
export const POST = GET;
