'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  GoogleAuthProvider,
  getAdditionalUserInfo,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import { auth } from '@/firebase';
import { AppConfig } from '@/lib/config';
import { Loader2, AlertCircle, ArrowLeft, ExternalLink } from 'lucide-react';

const STORAGE_KEY = 'zeneva_mobile_google_oauth_ctx';
const ALLOWED_PROTOCOLS = new Set(['zeneva:', 'exp:', 'exps:']);

type BridgeMode = 'login' | 'signup';
type BridgePhase = 'init' | 'redirecting' | 'ready_for_manual' | 'completing' | 'done' | 'error';

interface StoredContext {
  redirectUri: string;
  mode: BridgeMode;
  nonce: string;
  phase: 'redirecting';
  ts: number;
}

function validateRedirectUri(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildCallbackUrl(baseRedirectUri: string, params: Record<string, string>): string {
  const url = new URL(baseRedirectUri);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

function readStoredContext(): StoredContext | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredContext>;
    if (!parsed.redirectUri || !validateRedirectUri(parsed.redirectUri)) return null;
    // Expire stale attempts after 10 minutes
    if (!parsed.ts || Date.now() - parsed.ts > 10 * 60 * 1000) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      redirectUri: parsed.redirectUri,
      mode: parsed.mode === 'signup' ? 'signup' : 'login',
      nonce: typeof parsed.nonce === 'string' ? parsed.nonce : '',
      phase: 'redirecting',
      ts: parsed.ts,
    };
  } catch {
    return null;
  }
}

function clearStoredContext() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {}
}

function MobileGoogleAuthContent() {
  const searchParams = useSearchParams();
  const [phase, setPhase] = useState<BridgePhase>('init');
  const [statusMessage, setStatusMessage] = useState('Connecting to Google...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [returnUrl, setReturnUrl] = useState<string | null>(null);
  const [activeRedirectUri, setActiveRedirectUri] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<BridgeMode>('login');
  const hasStartedRef = useRef(false);

  const finishWithResult = useCallback(
    async (result: UserCredential, redirectUri: string, mode: BridgeMode) => {
      setPhase('completing');
      setStatusMessage('Signing you into Zeneva...');
      clearStoredContext();

      const addlInfo = getAdditionalUserInfo(result);
      const isNewUser = Boolean(addlInfo?.isNewUser);

      // Mirror desktop/web login rule: do not auto-create an account on the Login screen
      if (mode === 'login' && isNewUser) {
        await result.user.delete().catch(() => {});
        await signOut(auth).catch(() => {});
        const errCallback = buildCallbackUrl(redirectUri, {
          error: 'account_not_found',
          message: "It looks like you don't have an account. Please sign up first.",
        });
        setReturnUrl(errCallback);
        setPhase('done');
        window.location.replace(errCallback);
        return;
      }

      const firebaseIdToken = await result.user.getIdToken(true);
      const googleCred = GoogleAuthProvider.credentialFromResult(result);

      let customToken = '';
      try {
        const res = await fetch('/api/auth/mobile-token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${firebaseIdToken}`,
          },
          body: JSON.stringify({ idToken: firebaseIdToken }),
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data?.customToken === 'string') {
            customToken = data.customToken;
          }
        }
      } catch (err) {
        console.warn('[mobile-google] Custom token exchange failed, checking credential fallback:', err);
      }

      // Sign out the temporary Custom Tabs web session so account switching stays clean
      await signOut(auth).catch(() => {});

      const payload: Record<string, string> = {
        isNewUser: isNewUser ? 'true' : 'false',
      };
      if (customToken) {
        payload.customToken = customToken;
      } else if (googleCred?.idToken) {
        payload.googleIdToken = googleCred.idToken;
        if (googleCred.accessToken) {
          payload.googleAccessToken = googleCred.accessToken;
        }
      } else {
        throw new Error('Could not complete Google token handoff to the mobile app.');
      }

      const callbackUrl = buildCallbackUrl(redirectUri, payload);
      setReturnUrl(callbackUrl);
      setPhase('done');
      window.location.replace(callbackUrl);
    },
    [],
  );

  const startGooglePopupOrRedirect = useCallback(
    async (redirectUri: string, mode: BridgeMode, nonce: string, preferPopup: boolean) => {
      setErrorMessage(null);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });

      if (preferPopup) {
        try {
          setPhase('completing');
          setStatusMessage('Waiting for Google account selection...');
          const result = await signInWithPopup(auth, provider);
          await finishWithResult(result, redirectUri, mode);
          return;
        } catch (err: any) {
          const code = err?.code || '';
          const cancelled =
            code === 'auth/popup-closed-by-user' ||
            code === 'auth/cancelled-popup-request' ||
            code === 'auth/user-cancelled';
          if (cancelled) {
            setPhase('ready_for_manual');
            setStatusMessage('Sign in with your Google account to continue.');
            return;
          }
          // Fall through to redirect if popup is blocked or unsupported
          if (
            code !== 'auth/popup-blocked' &&
            code !== 'auth/operation-not-supported-in-this-environment' &&
            code !== 'auth/internal-error'
          ) {
            setPhase('error');
            setErrorMessage(err?.message || 'Google sign-in failed. Please try again.');
            return;
          }
        }
      }

      try {
        const ctx: StoredContext = {
          redirectUri,
          mode,
          nonce,
          phase: 'redirecting',
          ts: Date.now(),
        };
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(ctx));
      } catch {}

      setPhase('redirecting');
      setStatusMessage('Redirecting to Google...');
      await signInWithRedirect(auth, provider);
    },
    [finishWithResult],
  );

  useEffect(() => {
    if (hasStartedRef.current) return;
    hasStartedRef.current = true;

    const queryRedirect = validateRedirectUri(searchParams.get('redirect_uri'));
    const queryMode: BridgeMode = searchParams.get('mode') === 'signup' ? 'signup' : 'login';
    const queryNonce = searchParams.get('nonce') || '';
    const stored = readStoredContext();

    const resolvedRedirect = queryRedirect || stored?.redirectUri || null;
    const resolvedMode: BridgeMode = queryRedirect ? queryMode : stored?.mode || queryMode;
    const resolvedNonce = queryNonce || stored?.nonce || '';

    if (!resolvedRedirect) {
      setPhase('error');
      setErrorMessage('Missing or invalid mobile redirect URI. Please return to the Zeneva app and try again.');
      return;
    }

    setActiveRedirectUri(resolvedRedirect);
    setActiveMode(resolvedMode);

    // If a fresh attempt arrived from mobile with a new nonce, discard any stale
    // `redirecting` state left behind by a previously cancelled Custom Tab.
    const isFreshLaunch = Boolean(queryNonce && stored?.nonce && queryNonce !== stored.nonce);
    if (isFreshLaunch) {
      clearStoredContext();
    }

    const run = async () => {
      // Returning from Google OAuth redirect
      if (!isFreshLaunch && stored && stored.phase === 'redirecting') {
        setPhase('completing');
        setStatusMessage('Verifying your Google account...');
        try {
          const result = await getRedirectResult(auth);
          if (result) {
            await finishWithResult(result, resolvedRedirect, resolvedMode);
            return;
          }
          // User backed out of Google or browser (e.g., iOS ITP) dropped redirect storage;
          // present one-tap popup button so they can still complete immediately.
          clearStoredContext();
          setPhase('ready_for_manual');
          setStatusMessage('Tap below to continue with your Google account.');
        } catch (err: any) {
          clearStoredContext();
          const code = err?.code || '';
          const cancelled =
            code === 'auth/redirect-cancelled-by-user' ||
            code === 'auth/user-cancelled';
          if (cancelled) {
            const cancelUrl = buildCallbackUrl(resolvedRedirect, { error: 'cancelled' });
            setReturnUrl(cancelUrl);
            window.location.replace(cancelUrl);
            return;
          }
          setPhase('error');
          setErrorMessage(err?.message || 'Google sign-in could not be completed.');
        }
        return;
      }

      // Fresh launch from Zeneva Mobile -> auto-redirect to Google
      try {
        await startGooglePopupOrRedirect(resolvedRedirect, resolvedMode, resolvedNonce, false);
      } catch (err: any) {
        clearStoredContext();
        setPhase('ready_for_manual');
        setErrorMessage(err?.message || null);
        setStatusMessage('Tap below to continue with your Google account.');
      }
    };

    run();
  }, [searchParams, finishWithResult, startGooglePopupOrRedirect]);

  const handleCancel = () => {
    clearStoredContext();
    if (activeRedirectUri) {
      const cancelUrl = buildCallbackUrl(activeRedirectUri, { error: 'cancelled' });
      window.location.replace(cancelUrl);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#131110] text-white flex items-center justify-center p-6 font-sans">
      <div className="w-full max-w-sm rounded-2xl bg-[#1C1917] border border-white/10 p-7 text-center shadow-2xl space-y-5">
        <div className="flex justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={AppConfig.logoUrl} alt="Zeneva" className="h-12 object-contain" />
        </div>

        {(phase === 'init' || phase === 'redirecting' || phase === 'completing') && (
          <div className="space-y-4 py-2">
            <div className="flex justify-center">
              <Loader2 className="h-9 w-9 animate-spin text-[#F47125]" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold tracking-tight">{statusMessage}</h1>
              <p className="text-xs text-white/60">
                You will be returned to the Zeneva mobile app automatically.
              </p>
            </div>
          </div>
        )}

        {phase === 'ready_for_manual' && activeRedirectUri && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h1 className="text-lg font-semibold tracking-tight">
                {activeMode === 'signup' ? 'Create account with Google' : 'Sign in with Google'}
              </h1>
              <p className="text-xs text-white/65">{statusMessage}</p>
            </div>

            {errorMessage ? (
              <div className="rounded-lg bg-red-500/15 border border-red-500/30 p-3 text-xs text-red-200 text-left">
                {errorMessage}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => startGooglePopupOrRedirect(activeRedirectUri, activeMode, '', true)}
              className="w-full h-11 rounded-full bg-white text-black font-medium text-sm flex items-center justify-center gap-2.5 hover:bg-gray-100 active:scale-[0.98] transition"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#EA4335" d="M12 5.04c1.64 0 3.12.56 4.28 1.66l3.2-3.2C17.54 1.69 14.95.6 12 .6 7.41.6 3.45 3.23 1.54 7.06l3.73 2.9C6.15 7.22 8.83 5.04 12 5.04z" />
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.51-1.14 2.79-2.42 3.65l3.72 2.89c2.18-2.01 3.72-4.97 3.72-8.78z" />
                <path fill="#FBBC05" d="M5.27 14.94c-.24-.71-.37-1.47-.37-2.26 0-.79.14-1.55.37-2.26L1.54 7.52C.56 9.48 0 11.67 0 14c0 2.33.56 4.52 1.54 6.48l3.73-2.9z" />
                <path fill="#34A853" d="M12 23.4c3.24 0 5.96-1.07 7.95-2.91l-3.72-2.89c-1.08.72-2.46 1.15-4.23 1.15-3.17 0-5.85-2.18-6.73-5.11l-3.73 2.9C3.45 20.77 7.41 23.4 12 23.4z" />
              </svg>
              Continue with Google
            </button>

            <button
              type="button"
              onClick={handleCancel}
              className="w-full h-10 rounded-full bg-white/10 text-white/80 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-white/15 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to Zeneva
            </button>
          </div>
        )}

        {phase === 'done' && returnUrl && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h1 className="text-lg font-semibold tracking-tight">Signed in!</h1>
              <p className="text-xs text-white/65">
                Opening the Zeneva app. If it didn&apos;t switch automatically, tap below.
              </p>
            </div>
            <a
              href={returnUrl}
              className="w-full h-11 rounded-full bg-[#F47125] text-white font-medium text-sm flex items-center justify-center gap-2 hover:bg-[#EA580C] transition"
            >
              <ExternalLink className="h-4 w-4" />
              Return to Zeneva
            </a>
          </div>
        )}

        {phase === 'error' && (
          <div className="space-y-4">
            <div className="flex justify-center">
              <AlertCircle className="h-9 w-9 text-red-400" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold tracking-tight">Google Sign-In Failed</h1>
              <p className="text-xs text-white/70">{errorMessage}</p>
            </div>
            <div className="space-y-2.5">
              {activeRedirectUri ? (
                <button
                  type="button"
                  onClick={() => startGooglePopupOrRedirect(activeRedirectUri, activeMode, '', true)}
                  className="w-full h-11 rounded-full bg-white text-black font-medium text-sm hover:bg-gray-100 transition"
                >
                  Try Again
                </button>
              ) : null}
              {activeRedirectUri ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="w-full h-10 rounded-full bg-white/10 text-white/80 text-xs font-medium hover:bg-white/15 transition"
                >
                  Back to App
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function MobileGoogleAuthPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] w-full bg-[#131110] text-white flex items-center justify-center p-6">
          <Loader2 className="h-8 w-8 animate-spin text-[#F47125]" />
        </div>
      }
    >
      <MobileGoogleAuthContent />
    </Suspense>
  );
}
