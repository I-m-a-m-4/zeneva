import { NextRequest, NextResponse } from 'next/server';
import { adminAuth, adminFirestore } from '@/firebase/admin';
import { redis } from '@/lib/redis';

export const dynamic = 'force-dynamic';

const SID_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;
const SESSION_TTL_SECONDS = 120;
const ALLOWED_ERROR_CODES = new Set(['account_not_found', 'cancelled']);

interface StoredMobileSession {
  customToken?: string;
  isNewUser?: boolean;
  error?: string;
  message?: string;
  expiresAt: number;
}

const hasRedis = Boolean(
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
);

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
};

async function saveSession(sid: string, payload: Omit<StoredMobileSession, 'expiresAt'>) {
  const record: StoredMobileSession = {
    ...payload,
    expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000,
  };

  if (hasRedis) {
    try {
      await redis.set(`mobile_auth:${sid}`, JSON.stringify(record), {
        ex: SESSION_TTL_SECONDS,
      });
      return;
    } catch (err) {
      console.warn('[api/auth/mobile-token] Redis write failed, falling back to Firestore:', err);
    }
  }

  if (adminFirestore) {
    await adminFirestore.collection('_mobileAuthSessions').doc(sid).set(record);
  }
}

async function consumeSession(sid: string): Promise<StoredMobileSession | null> {
  if (hasRedis) {
    try {
      const key = `mobile_auth:${sid}`;
      const raw = await redis.get<string | StoredMobileSession>(key);
      if (raw) {
        await redis.del(key).catch(() => {});
        const parsed: StoredMobileSession =
          typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (parsed.expiresAt && parsed.expiresAt < Date.now()) {
          return null;
        }
        return parsed;
      }
      return null;
    } catch (err) {
      console.warn('[api/auth/mobile-token] Redis read failed, falling back to Firestore:', err);
    }
  }

  if (adminFirestore) {
    const ref = adminFirestore.collection('_mobileAuthSessions').doc(sid);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const data = snap.data() as StoredMobileSession;
    await ref.delete().catch(() => {});
    if (data.expiresAt && data.expiresAt < Date.now()) {
      return null;
    }
    return data;
  }

  return null;
}

/**
 * One-time claim endpoint polled/called by the Zeneva Mobile app using its
 * opaque `sid` so custom tokens never need to travel inside deep-link URLs
 * and Android Custom Tabs dismissal races never lose a completed login.
 */
export async function GET(req: NextRequest) {
  const sid = (req.nextUrl.searchParams.get('sid') || '').trim();
  if (!SID_PATTERN.test(sid)) {
    return NextResponse.json(
      { status: 'invalid', error: 'Invalid session ID.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const session = await consumeSession(sid);
    if (!session) {
      return NextResponse.json(
        { status: 'pending' },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        status: 'ready',
        customToken: session.customToken ?? null,
        isNewUser: Boolean(session.isNewUser),
        error: session.error ?? null,
        message: session.message ?? null,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error: any) {
    console.error('[api/auth/mobile-token] GET claim error:', error?.message || error);
    return NextResponse.json(
      { status: 'error', error: 'Failed to check mobile auth session.' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

/**
 * Exchanges a freshly verified Firebase Web ID token (obtained via the
 * `/auth/mobile-google` OAuth bridge) for a short-lived Firebase Custom Token
 * and stores it under the one-time `sid` for immediate mobile handoff.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const sid = typeof body?.sid === 'string' && SID_PATTERN.test(body.sid.trim())
      ? body.sid.trim()
      : '';
    const mode = body?.mode === 'signup' ? 'signup' : 'login';

    // Allow the bridge page to report explicit cancellation cleanly under `sid`
    if (!body?.idToken && typeof body?.error === 'string' && ALLOWED_ERROR_CODES.has(body.error)) {
      if (sid) {
        await saveSession(sid, {
          error: body.error,
          message: typeof body?.message === 'string' ? body.message : undefined,
        });
      }
      return NextResponse.json(
        { ok: false, error: body.error },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    const authHeader = req.headers.get('authorization') || '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const idToken = bearerToken || (typeof body?.idToken === 'string' ? body.idToken.trim() : '');

    if (!idToken) {
      return NextResponse.json(
        { error: 'Firebase ID token is required.' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    if (!adminAuth) {
      return NextResponse.json(
        { error: 'Authentication service is not configured.' },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    const decoded = await adminAuth.verifyIdToken(idToken, true);
    const clientFlagNew = Boolean(body?.isNewUser);

    let hasFirestoreProfile = true;
    if (adminFirestore) {
      const userSnap = await adminFirestore.collection('users').doc(decoded.uid).get();
      hasFirestoreProfile = userSnap.exists;
    }

    const effectiveNewUser = clientFlagNew || !hasFirestoreProfile;

    // Mirror web login rule: never silently create a brand-new account from Login
    if (mode === 'login' && effectiveNewUser) {
      if (clientFlagNew) {
        await adminAuth.deleteUser(decoded.uid).catch(() => {});
      }
      const message = "It looks like you don't have an account. Please sign up first.";
      if (sid) {
        await saveSession(sid, {
          error: 'account_not_found',
          message,
        });
      }
      return NextResponse.json(
        { ok: false, error: 'account_not_found', message },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    const customToken = await adminAuth.createCustomToken(decoded.uid);

    if (sid) {
      await saveSession(sid, {
        customToken,
        isNewUser: effectiveNewUser,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        customToken,
        uid: decoded.uid,
        email: decoded.email ?? null,
        isNewUser: effectiveNewUser,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error: any) {
    console.error('[api/auth/mobile-token] Token exchange failed:', error?.message || error);
    return NextResponse.json(
      { error: 'Could not verify Google authentication session.' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }
}
