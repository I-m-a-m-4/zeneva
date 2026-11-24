import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import { DAILY_CAP, dispatchBatch, dispatchFollowUps, dispatchSingle, getSentToday, previewOutreach } from '@/lib/server/lead-dispatch';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

function extractToken(req: NextRequest): string | undefined {
  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const tokenParam = req.nextUrl.searchParams.get('token');
  if (tokenParam) return tokenParam.trim();
  return undefined;
}

export async function POST(req: NextRequest) {
  try {
    const token = extractToken(req);
    try {
      await requireSuperAdmin(token);
    } catch (authErr: any) {
      return NextResponse.json(
        { ok: false, error: authErr.message || 'Unauthorized access. Super admin required.' },
        { status: 401, headers: corsHeaders }
      );
    }

    const body = await req.json().catch(() => ({}));
    const {
      mode = 'single',
      leadId,
      email,
      businessName,
      category = 'General Retail',
      recipientName,
      location = 'Nigeria',
      customSubject,
      customBody,
      batchLimit = 5,
      force = false,
    } = body;

    if (mode === 'preview') {
      // Same composer the batch uses, minus validation, the cap and the send.
      const preview = await previewOutreach({
        leadId,
        email,
        businessName,
        category,
        recipientName,
        location,
        step: body.step,
      });
      return NextResponse.json({ ...preview, timestamp: new Date().toISOString() }, {
        status: 200,
        headers: corsHeaders,
      });
    }

    if (mode === 'single') {
      const result = await dispatchSingle({
        leadId,
        email,
        businessName,
        category,
        recipientName,
        location,
        customSubject,
        customBody,
        force: Boolean(force),
      });

      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error, code: result.code },
          { status: result.status || 500, headers: corsHeaders }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          trackId: result.trackId,
          transport: result.transport,
          writer: result.writer,
          step: result.step,
          nextTouchAt: result.nextTouchAt,
          recipient: email,
          sentToday: await getSentToday(),
          dailyCap: DAILY_CAP,
          timestamp: new Date().toISOString(),
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (mode === 'daily_batch') {
      // Manual parity with the cron: due follow-ups go first, then fresh queued
      // leads. Both draw from the same daily allowance.
      const deadlineAt = Date.now() + 45_000;
      const followUps = await dispatchFollowUps({
        limit: Math.max(1, Math.ceil(batchLimit / 2)),
        trigger: 'manual',
        deadlineAt,
      });
      const result = await dispatchBatch({
        limit: followUps.totalAttempted > 0 ? Math.max(1, Math.floor(batchLimit / 2)) : batchLimit,
        trigger: 'manual',
        deadlineAt,
      });
      return NextResponse.json(
        {
          ...result,
          sentCount: result.sentCount + followUps.sentCount,
          freshSentCount: result.sentCount,
          followUpSentCount: followUps.sentCount,
          followUps,
          timestamp: new Date().toISOString(),
        },
        { status: 200, headers: corsHeaders }
      );
    }

    return NextResponse.json(
      { ok: false, error: 'Invalid outreach mode specified.' },
      { status: 400, headers: corsHeaders }
    );
  } catch (error: any) {
    console.error('[api/admin/leads/outreach] Error:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'Failed to dispatch outreach email.' },
      { status: 500, headers: corsHeaders }
    );
  }
}
