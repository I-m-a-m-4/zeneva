import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/actions/admin-guard';
import { leadDocId, listLeads, saveLead, updateLeadNotes, updateLeadStatus, type LeadStatus } from '@/lib/server/leads-store';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export async function OPTIONS() {
  return NextResponse.json({}, { headers: corsHeaders });
}

function failureStatus(message: string): number {
  if (/not authorized|server not configured/i.test(message)) return 401;
  return 500;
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

// GET: list leads. Default scope is the CRM (everything except raw discovery).
export async function GET(req: NextRequest) {
  try {
    const token = extractToken(req);
    await requireSuperAdmin(token);

    const scope = req.nextUrl.searchParams.get('scope') || 'crm';
    const leads = await listLeads({ includeDiscovered: scope === 'all', limit: 200 });

    return NextResponse.json({ ok: true, scope, leads }, { status: 200, headers: corsHeaders });
  } catch (error: any) {
    const message = error?.message || 'Failed to list leads.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: failureStatus(message), headers: corsHeaders },
    );
  }
}

// POST: save a discovered lead into the CRM. Upsert by domain, so saving the
// same shop from two different searches produces one row, not a duplicate.
export async function POST(req: NextRequest) {
  try {
    const token = extractToken(req);
    await requireSuperAdmin(token);

    const lead = await req.json().catch(() => null);
    if (!lead || typeof lead !== 'object' || (!lead.title && !lead.domain && !lead.url)) {
      return NextResponse.json({ ok: false, error: 'Invalid lead payload' }, { status: 400, headers: corsHeaders });
    }

    const expectedId = leadDocId(lead);
    const saved = await saveLead(lead);
    if (saved.id !== expectedId) {
      console.warn('[leads/manage] upsert id mismatch', { expectedId, actualId: saved.id });
    }

    return NextResponse.json(
      { ok: true, id: saved.id, status: saved.status, domain: lead.domain || null },
      { status: 200, headers: corsHeaders },
    );
  } catch (error: any) {
    const message = error?.message || 'Failed to save lead.';
    return NextResponse.json(
      { ok: false, error: message },
      { status: failureStatus(message), headers: corsHeaders },
    );
  }
}

// PUT: move a lead through the state machine.
export async function PUT(req: NextRequest) {
  try {
    const token = extractToken(req);
    await requireSuperAdmin(token);

    const { id, status, notes } = await req.json().catch(() => ({}));
    if (!id) {
      return NextResponse.json({ ok: false, error: 'Missing lead ID' }, { status: 400, headers: corsHeaders });
    }
    if (!status && notes === undefined) {
      return NextResponse.json(
        { ok: false, error: 'Provide a status, notes, or both.' },
        { status: 400, headers: corsHeaders },
      );
    }

    const extra: Record<string, any> = {};
    if (notes !== undefined) extra.notes = notes;

    if (status) {
      const updated = await updateLeadStatus(id, status as LeadStatus, extra);
      return NextResponse.json({ ok: true, updated: true, status: updated.status }, { status: 200, headers: corsHeaders });
    }

    await updateLeadNotes(id, notes);
    return NextResponse.json({ ok: true, updated: true }, { status: 200, headers: corsHeaders });
  } catch (error: any) {
    const message = error?.message || 'Update failed';
    const status = /not authorized|server not configured/i.test(message)
      ? 401
      : /cannot move|not found|Unknown lead status/i.test(message)
        ? 409
        : 500;
    return NextResponse.json({ ok: false, error: message }, { status, headers: corsHeaders });
  }
}
