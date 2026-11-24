import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import {
  ensureGtmSeeded,
  getGtmConfig,
  getGtmStats,
  listGtmPersonas,
  listGtmRuns,
  updateGtmConfig,
  updateGtmPersona,
} from '@/lib/server/gtm-config';
import { queueSavedLeads, runGtmCycle } from '@/lib/server/gtm-engine';
import { DAILY_CAP, OUTREACH_TRANSPORT, getSentToday } from '@/lib/server/lead-dispatch';
import { isGmailConfigured } from '@/lib/server/gmail';
import { isOutreachWriterEnabled } from '@/lib/server/outreach-writer';
import { getActiveModelName } from '@/ai/provider';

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
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  const tokenParam = req.nextUrl.searchParams.get('token');
  return tokenParam ? tokenParam.trim() : undefined;
}

async function authorize(req: NextRequest): Promise<NextResponse | null> {
  try {
    await requireSuperAdmin(extractToken(req));
    return null;
  } catch (authErr: any) {
    return NextResponse.json(
      { ok: false, error: authErr?.message || 'Unauthorized access. Super admin required.' },
      { status: 401, headers: corsHeaders },
    );
  }
}

export async function GET(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;

  try {
    await ensureGtmSeeded();
    const [config, personas, runs, stats, sentToday] = await Promise.all([
      getGtmConfig(),
      listGtmPersonas(),
      listGtmRuns(10).catch(() => []),
      getGtmStats(),
      getSentToday(),
    ]);

    return NextResponse.json(
      {
        ok: true,
        config,
        personas,
        runs,
        stats,
        transport: OUTREACH_TRANSPORT,
        gmailConfigured: isGmailConfigured(),
        writerEnabled: isOutreachWriterEnabled(),
        writerModel: isOutreachWriterEnabled() ? getActiveModelName() : 'template',
        zeroBounceConfigured: Boolean(process.env.ZEROBOUNCE_API_KEY),
        replySyncEnabled:
          OUTREACH_TRANSPORT === 'gmail' &&
          isGmailConfigured() &&
          String(process.env.GMAIL_REPLY_SYNC || '').toLowerCase() !== 'off',
        dailyCap: DAILY_CAP,
        sentToday,
        remaining: Math.max(0, DAILY_CAP - sentToday),
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: corsHeaders },
    );
  } catch (error: any) {
    console.error('[api/admin/gtm] GET error:', error);
    return NextResponse.json(
      { ok: false, error: error?.message || 'Failed to load GTM settings.' },
      { status: 500, headers: corsHeaders },
    );
  }
}

export async function POST(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '').trim();

    if (action === 'run_now') {
      const result = await runGtmCycle('manual', { force: true });
      return NextResponse.json(
        { ...result, timestamp: new Date().toISOString() },
        { status: 200, headers: corsHeaders },
      );
    }

    if (action === 'queue_saved') {
      const result = await queueSavedLeads({
        limit: Number.parseInt(String(body.limit ?? ''), 10) || undefined,
      });
      return NextResponse.json(
        { ...result, timestamp: new Date().toISOString() },
        { status: 200, headers: corsHeaders },
      );
    }

    if (action === 'set_autopilot') {
      if (typeof body.autopilot !== 'boolean') {
        return NextResponse.json(
          { ok: false, error: 'autopilot must be a boolean.' },
          { status: 400, headers: corsHeaders },
        );
      }
      const config = await updateGtmConfig({ autopilot: body.autopilot });
      return NextResponse.json({ ok: true, config }, { status: 200, headers: corsHeaders });
    }

    if (action === 'update_config') {
      const patch: Record<string, unknown> = {};
      for (const key of ['minFitScore', 'perPersonaLimit', 'maxPersonasPerRun']) {
        if (body[key] !== undefined) patch[key] = body[key];
      }
      if (body.sequence && typeof body.sequence === 'object') {
        patch.sequence = {
          ...(body.sequence.enabled === undefined ? {} : { enabled: body.sequence.enabled }),
          ...(body.sequence.delaysDays === undefined
            ? {}
            : { delaysDays: body.sequence.delaysDays }),
        };
      }
      const config = await updateGtmConfig(patch);
      return NextResponse.json({ ok: true, config }, { status: 200, headers: corsHeaders });
    }

    if (action === 'update_persona') {
      const personaId = String(body.personaId || '').trim();
      if (!personaId) {
        return NextResponse.json(
          { ok: false, error: 'personaId is required.' },
          { status: 400, headers: corsHeaders },
        );
      }
      const persona = await updateGtmPersona(personaId, body.patch || {});
      return NextResponse.json({ ok: true, persona }, { status: 200, headers: corsHeaders });
    }

    return NextResponse.json(
      { ok: false, error: 'Unknown GTM action.' },
      { status: 400, headers: corsHeaders },
    );
  } catch (error: any) {
    console.error('[api/admin/gtm] POST error:', error);
    return NextResponse.json(
      { ok: false, error: error?.message || 'GTM action failed.' },
      { status: 500, headers: corsHeaders },
    );
  }
}
