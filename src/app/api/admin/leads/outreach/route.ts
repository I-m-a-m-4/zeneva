import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import { DAILY_CAP, dispatchBatch, dispatchSingle, getSentToday } from '@/lib/server/lead-dispatch';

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
          recipient: email,
          sentToday: await getSentToday(),
          dailyCap: DAILY_CAP,
          timestamp: new Date().toISOString(),
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (mode === 'daily_batch') {
      const result = await dispatchBatch({ limit: batchLimit, trigger: 'manual' });
      return NextResponse.json(
        { ...result, timestamp: new Date().toISOString() },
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
