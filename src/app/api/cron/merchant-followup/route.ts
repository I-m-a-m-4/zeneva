import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { runAutopilotMerchantRescue } from '@/lib/server/merchant-rescue-engine';
import { ZENGTM_CACHE_KEYS, zengtmCacheInvalidate } from '@/lib/server/zengtm-cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function safeSecretEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isAuthorizedCronRequest(request: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) {
    // Allow unauthenticated local dev testing only; fail closed in production
    return process.env.NODE_ENV !== 'production';
  }
  const authHeader = (request.headers.get('authorization') || '').trim();
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const queryKey = (request.nextUrl.searchParams.get('key') || '').trim();
  const candidate = bearer || queryKey;
  if (!candidate) return false;
  return safeSecretEqual(candidate, secret);
}

/**
 * GET /api/cron/merchant-followup
 * Daily Vercel Cron autopilot: detects high-intent & stalled recent signups who dropped off,
 * sends hyper-personalized native-language founder emails with the custom-workflow hook,
 * and queues localized WhatsApp drafts for 1-click USB ADB / wa.me dispatch in ZenGTM Stage 02.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const dryRun = request.nextUrl.searchParams.get('dryRun') === '1';
    const maxSendsRaw = Number(request.nextUrl.searchParams.get('maxSends') || 12);
    const maxSends = Number.isFinite(maxSendsRaw) ? Math.max(1, Math.min(25, maxSendsRaw)) : 12;

    const run = await runAutopilotMerchantRescue({
      maxSends,
      dryRun,
      trigger: 'cron',
      timeBudgetMs: 44_000,
    });

    if (!dryRun && (run.sent > 0 || run.whatsappQueued > 0)) {
      await zengtmCacheInvalidate(ZENGTM_CACHE_KEYS.lifecycle).catch(() => {});
    }

    return NextResponse.json({ success: true, run });
  } catch (err: any) {
    console.error('[CRON merchant-followup] Failed:', err?.message || err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Merchant rescue cron failed' },
      { status: 500 },
    );
  }
}

