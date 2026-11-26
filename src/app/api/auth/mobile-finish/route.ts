import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const ALLOWED_PROTOCOLS = new Set(['zeneva:', 'exp:', 'exps:']);
const SID_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

/**
 * Performs a real server-side HTTP 302 redirect back to the mobile app's
 * custom scheme (`exp://...` in Expo Go or `zeneva://...` in standalone builds).
 *
 * Chrome Custom Tabs on Android blocks async JS `window.location.replace('exp://...')`
 * calls without a user gesture, whereas an HTTP 302 redirect from a same-origin
 * HTTPS navigation is intercepted by Android/iOS AuthSession and immediately
 * returns control to the Zeneva mobile app.
 */
export async function GET(req: NextRequest) {
  const rawRedirect = req.nextUrl.searchParams.get('redirect_uri') || '';
  const sid = (req.nextUrl.searchParams.get('sid') || '').trim();
  const error = (req.nextUrl.searchParams.get('error') || '').trim();
  const message = (req.nextUrl.searchParams.get('message') || '').trim();

  let target: URL;
  try {
    target = new URL(rawRedirect);
    if (!ALLOWED_PROTOCOLS.has(target.protocol)) {
      return NextResponse.json({ error: 'Invalid redirect_uri protocol.' }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: 'Invalid redirect_uri.' }, { status: 400 });
  }

  if (sid && SID_PATTERN.test(sid)) {
    target.searchParams.set('sid', sid);
  }
  if (error) {
    target.searchParams.set('error', error);
  }
  if (message) {
    target.searchParams.set('message', message);
  }

  return NextResponse.redirect(target.toString(), {
    status: 302,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
    },
  });
}

