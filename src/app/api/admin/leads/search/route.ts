import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import { discoverLeads } from '@/lib/server/lead-discovery';
import { getGtmPersona } from '@/lib/server/gtm-config';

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
        { status: 401, headers: corsHeaders },
      );
    }

    const body = await req.json().catch(() => ({}));
    const {
      query,
      category = 'General Retail',
      location = 'Nigeria',
      numResults = 10,
      persona,
      provider = 'hybrid',
      autoWaterfall = false,
      refresh = false,
    } = body;

    const personaId = persona ? String(persona) : undefined;
    const personaDoc = personaId ? await getGtmPersona(personaId).catch(() => null) : null;

    const result = await discoverLeads({
      query,
      category,
      location,
      numResults,
      persona: personaId,
      personaProfile: personaDoc
        ? {
            id: personaDoc.id,
            category: personaDoc.category,
            location: personaDoc.location,
            keywords: personaDoc.keywords,
            exclusions: personaDoc.exclusions,
          }
        : undefined,
      provider,
      autoWaterfall: Boolean(autoWaterfall),
      refresh: Boolean(refresh),
    });

    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error, engines: result.engines },
        { status: result.status || 500, headers: corsHeaders },
      );
    }

    return NextResponse.json(
      { ...result, timestamp: new Date().toISOString() },
      { status: 200, headers: corsHeaders },
    );
  } catch (error: any) {
    console.error('[api/admin/leads/search] Error:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'Failed to search leads.' },
      { status: 500, headers: corsHeaders },
    );
  }
}
