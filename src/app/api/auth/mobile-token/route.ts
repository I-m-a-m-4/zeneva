import { NextRequest, NextResponse } from 'next/server';
import { adminAuth } from '@/firebase/admin';

export const dynamic = 'force-dynamic';

/**
 * Exchanges a freshly verified Firebase Web ID token (obtained via the
 * `/auth/mobile-google` OAuth bridge) for a short-lived Firebase Custom Token
 * that the Zeneva Mobile app consumes via `signInWithCustomToken`.
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization') || '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';

    let idToken = bearerToken;
    if (!idToken) {
      const body = await req.json().catch(() => ({}));
      if (typeof body?.idToken === 'string') {
        idToken = body.idToken.trim();
      }
    }

    if (!idToken) {
      return NextResponse.json(
        { error: 'Firebase ID token is required.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (!adminAuth) {
      return NextResponse.json(
        { error: 'Authentication service is not configured.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const decoded = await adminAuth.verifyIdToken(idToken, true);
    const customToken = await adminAuth.createCustomToken(decoded.uid);

    return NextResponse.json(
      {
        customToken,
        uid: decoded.uid,
        email: decoded.email ?? null,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
        },
      },
    );
  } catch (error: any) {
    console.error('[api/auth/mobile-token] Token exchange failed:', error?.message || error);
    return NextResponse.json(
      { error: 'Could not verify Google authentication session.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
