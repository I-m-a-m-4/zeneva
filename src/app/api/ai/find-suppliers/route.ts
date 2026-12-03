import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminAuth, adminFirestore } from '@/firebase/admin';
import { discoverWholesaleSuppliersFromWeb } from '@/lib/server/web-intelligence';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const RequestSchema = z.object({
  productNames: z.array(z.string().trim().min(1).max(120)).min(1).max(8),
  industry: z.string().trim().max(80).optional(),
  country: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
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
        { error: 'Provide at least one product name to discover wholesale distributors.' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    let industry = parsed.data.industry;
    let country = parsed.data.country;
    let state = parsed.data.state;

    if (!industry || !country) {
      try {
        const userSnap = await adminFirestore.collection('users').doc(decoded.uid).get();
        const businessId = userSnap.data()?.businessId;
        if (businessId) {
          const bizSnap = await adminFirestore.collection('businessInstances').doc(businessId).get();
          const settings = bizSnap.data()?.settings;
          if (!industry && settings?.industry) industry = settings.industry;
          if (!country && settings?.country) country = settings.country;
          if (!state && settings?.state) state = settings.state;
        }
      } catch {
        // Non-fatal
      }
    }

    const result = await discoverWholesaleSuppliersFromWeb({
      productNames: parsed.data.productNames,
      industry,
      country: country || 'Nigeria',
      state,
    });

    return NextResponse.json(result, { status: 200, headers: CORS_HEADERS });
  } catch (err: any) {
    const isAuth = /token|auth|credential/i.test(String(err?.code || err?.message || ''));
    return NextResponse.json(
      { error: isAuth ? 'Session expired. Please refresh and try again.' : err?.message || 'Distributor discovery failed.' },
      { status: isAuth ? 401 : 500, headers: CORS_HEADERS },
    );
  }
}
