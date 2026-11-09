import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import { enrichLeadWithProspeo } from '@/lib/server/prospeo-client';
import { upsertDiscoveredLead } from '@/lib/server/leads-store';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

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
    const { leadId, domain, companyName, contactName } = body;

    if (!domain && !companyName) {
      return NextResponse.json(
        { ok: false, error: 'Domain or company name is required for email waterfall enrichment.' },
        { status: 400, headers: corsHeaders }
      );
    }

    const result = await enrichLeadWithProspeo({
      domain,
      companyName,
      contactName,
    });

    // Persist onto the same row the CRM and the queue read from. This used to
    // update a different collection that nothing ever wrote, so the enriched
    // address vanished on refresh. Upsert rather than update: a lead discovered
    // in a cached search may not have a row yet, and losing the address the
    // operator just paid Prospeo for is exactly the failure this replaces.
    let persisted = false;
    if (result.email) {
      try {
        await upsertDiscoveredLead({
          domain: domain || (leadId && String(leadId).includes('.') ? leadId : undefined),
          title: companyName || domain || 'Retail lead',
          email: result.email,
          emailStatus: result.emailStatus,
          decisionMaker: result.fullName,
          jobTitle: result.jobTitle,
          linkedinUrl: result.linkedinUrl,
          phone: result.phone,
        });
        persisted = true;
      } catch (error: any) {
        console.warn('[leads/enrich] could not persist enrichment:', error?.message);
      }
    }

    return NextResponse.json(
      {
        ok: true,
        enrichment: result,
        persisted,
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: corsHeaders }
    );
  } catch (error: any) {
    console.error('[api/admin/leads/enrich] Error:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'Failed to enrich lead email waterfall.' },
      { status: 500, headers: corsHeaders }
    );
  }
}

