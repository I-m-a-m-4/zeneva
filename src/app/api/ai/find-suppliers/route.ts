import { NextResponse } from 'next/server';
import { z } from 'zod';
import { adminAuth, adminFirestore } from '@/firebase/admin';
import { discoverWholesaleSuppliersFromWeb, isWebIntelConfigured } from '@/lib/server/web-intelligence';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const RequestSchema = z.object({
  productNames: z.array(z.string().trim().min(1).max(120)).max(8).optional().default([]),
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
        { error: 'Provide at least one product, category, or business industry to discover wholesale suppliers.' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    if (!isWebIntelConfigured().any) {
      return NextResponse.json(
        { error: 'Live web supplier discovery is not configured on this server yet.' },
        { status: 503, headers: CORS_HEADERS },
      );
    }

    let industry = parsed.data.industry;
    let country = parsed.data.country;
    let state = parsed.data.state;
    let productNames = parsed.data.productNames.filter(Boolean);

    if (!industry || !country || productNames.length === 0) {
      try {
        const userSnap = await adminFirestore.collection('users').doc(decoded.uid).get();
        const businessId = userSnap.data()?.businessId;
        if (businessId) {
          const bizSnap = await adminFirestore.collection('businessInstances').doc(businessId).get();
          const bizData = bizSnap.data();
          const settings = bizData?.settings;
          if (!industry && settings?.industry) industry = settings.industry;
          if (!country && settings?.country) country = settings.country;
          if (!state && settings?.state) state = settings.state;
          if (productNames.length === 0 && Array.isArray(settings?.productCategories) && settings.productCategories.length > 0) {
            productNames = settings.productCategories
              .map((c: unknown) => String(c || '').trim())
              .filter(Boolean)
              .slice(0, 3);
          }
        }
      } catch {
        // Non-fatal
      }
    }

    if (productNames.length === 0 && !industry) {
      return NextResponse.json(
        { error: 'Tell Keenable AI what products or industry you want wholesale suppliers for.' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    const result = await discoverWholesaleSuppliersFromWeb({
      productNames: productNames.length > 0 ? productNames : [industry || 'wholesale retail'],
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
