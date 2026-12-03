import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminAuth, adminFirestore } from '@/firebase/admin';
import { lookupProductSpecFromWeb } from '@/lib/server/web-intelligence';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const RequestSchema = z.object({
  query: z.string().trim().min(2).max(160),
  barcode: z.string().trim().max(80).optional(),
  industry: z.string().trim().max(80).optional(),
  availableCategories: z.array(z.string().trim().max(80)).max(60).optional(),
});

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401, headers: CORS_HEADERS },
      );
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const body = await req.json().catch(() => null);
    const parsed = RequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please enter at least 2 characters for the product name or barcode.' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    // Hydrate industry/categories from verified business doc if client omitted them
    let industry = parsed.data.industry;
    let availableCategories = parsed.data.availableCategories;
    if (!industry || !availableCategories) {
      try {
        const userSnap = await adminFirestore.collection('users').doc(decoded.uid).get();
        const businessId = userSnap.data()?.businessId;
        if (businessId) {
          const bizSnap = await adminFirestore.collection('businessInstances').doc(businessId).get();
          const settings = bizSnap.data()?.settings;
          if (!industry && settings?.industry) industry = settings.industry;
          if (!availableCategories && Array.isArray(settings?.productCategories)) {
            availableCategories = settings.productCategories;
          }
        }
      } catch {
        // Non-fatal; proceed with client-provided hints
      }
    }

    const spec = await lookupProductSpecFromWeb({
      query: parsed.data.query,
      barcode: parsed.data.barcode,
      industry,
      availableCategories,
    });

    return NextResponse.json({ spec }, { status: 200, headers: CORS_HEADERS });
  } catch (err: any) {
    const isAuth = /token|auth|credential/i.test(String(err?.code || err?.message || ''));
    return NextResponse.json(
      { error: isAuth ? 'Session expired. Please refresh and try again.' : err?.message || 'Product auto-fill failed.' },
      { status: isAuth ? 401 : 500, headers: CORS_HEADERS },
    );
  }
}
