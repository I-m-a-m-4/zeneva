'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  initializeAuth,
  GoogleAuthProvider,
  getAdditionalUserInfo,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { firebaseConfig } from '@/firebase/config';
import { AppConfig } from '@/lib/config';
import { AlertCircle, ArrowLeft, ExternalLink } from 'lucide-react';

const BRIDGE_APP_NAME = 'zeneva-mobile-google-bridge';
const STORAGE_KEY = 'zeneva_mobile_google_oauth_ctx';
const ALLOWED_PROTOCOLS = new Set(['zeneva:', 'exp:', 'exps:']);

type BridgeMode = 'login' | 'signup';
type BridgePhase = 'loading' | 'manual' | 'return_fallback' | 'error';

interface StoredContext {
  redirectUri: string;
  mode: BridgeMode;
  sid: string;
  phase: 'redirecting';
  ts: number;
}

function getBridgeAuth(): Auth {
  const existing = getApps().find((a) => a.name === BRIDGE_APP_NAME);
  let app: FirebaseApp;
  if (existing) {
    app = existing;
  } else {
    app = initializeApp(firebaseConfig, BRIDGE_APP_NAME);
  }

  try {
    return initializeAuth(app, {
      persistence: browserSessionPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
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

function buildFinishUrl(
  redirectUri: string,
  params: { sid?: string; error?: string; message?: string },
): string {
  const url = new URL('/api/auth/mobile-finish', window.location.origin);
  url.searchParams.set('redirect_uri', redirectUri);
  if (params.sid) url.searchParams.set('sid', params.sid);
  if (params.error) url.searchParams.set('error', params.error);
  if (params.message) url.searchParams.set('message', params.message);
  return url.toString();
}

function buildDirectAppUrl(
  redirectUri: string,
  params: { sid?: string; error?: string; message?: string },
): string {
  const url = new URL(redirectUri);
  if (params.sid) url.searchParams.set('sid', params.sid);
  if (params.error) url.searchParams.set('error', params.error);
  if (params.message) url.searchParams.set('message', params.message);
  return url.toString();
}

function readStoredContext(): StoredContext | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredContext>;
    if (!parsed.redirectUri || !validateRedirectUri(parsed.redirectUri)) return null;
    if (!parsed.ts || Date.now() - parsed.ts > 10 * 60 * 1000) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      redirectUri: parsed.redirectUri,
      mode: parsed.mode === 'signup' ? 'signup' : 'login',
      sid: typeof parsed.sid === 'string' ? parsed.sid : '',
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
  const [phase, setPhase] = useState<BridgePhase>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fallbackAppUrl, setFallbackAppUrl] = useState<string | null>(null);
  const [activeCtx, setActiveCtx] = useState<{
    redirectUri: string;
    mode: BridgeMode;
    sid: string;
  } | null>(null);
  const hasStartedRef = useRef(false);

  const handoffToApp = useCallback(
    (redirectUri: string, params: { sid?: string; error?: string; message?: string }) => {
      const serverRedirectUrl = buildFinishUrl(redirectUri, params);
      const directAppUrl = buildDirectAppUrl(redirectUri, params);
      setFallbackAppUrl(directAppUrl);

      // Navigate via same-origin HTTPS -> HTTP 302 Location: exp:// or zeneva://
      // Chrome Custom Tabs & iOS ASWebAuthenticationSession intercept server 302s
      // automatically without requiring an extra tap.
      window.location.replace(serverRedirectUrl);

      // Only if the OS/browser didn't switch back after 1.5s, reveal a clean one-tap button.
      window.setTimeout(() => {
        setPhase('return_fallback');
      }, 1500);
    },
    [],
  );

  const completeForUser = useCallback(
    async (
      bridgeAuth: Auth,
      user: User,
      isNewUser: boolean,
      redirectUri: string,
      mode: BridgeMode,
      sid: string,
    ) => {
      clearStoredContext();

      const firebaseIdToken = await user.getIdToken(true);
      const res = await fetch('/api/auth/mobile-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${firebaseIdToken}`,
        },
        body: JSON.stringify({
          idToken: firebaseIdToken,
          sid,
          mode,
          isNewUser,
        }),
      });

      const data = await res.json().catch(() => ({}));
      await signOut(bridgeAuth).catch(() => {});

      if (!res.ok) {
        throw new Error(data?.error || 'Could not verify your Google account.');
      }

      if (data?.error === 'account_not_found') {
        handoffToApp(redirectUri, {
          sid,
          error: 'account_not_found',
          message: data?.message || "It looks like you don't have an account. Please sign up first.",
        });
        return;
      }

      handoffToApp(redirectUri, { sid });
    },
    [handoffToApp],
  );

  const launchGoogle = useCallback(
    async (redirectUri: string, mode: BridgeMode, sid: string, preferPopup: boolean) => {
      const bridgeAuth = getBridgeAuth();
      setErrorMessage(null);

      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });

      if (preferPopup) {
        try {
          setPhase('loading');
          const result = await signInWithPopup(bridgeAuth, provider, browserPopupRedirectResolver);
          const isNewUser = Boolean(getAdditionalUserInfo(result)?.isNewUser);
          await completeForUser(bridgeAuth, result.user, isNewUser, redirectUri, mode, sid);
          return;
        } catch (err: any) {
          const code = err?.code || '';
          const cancelled =
            code === 'auth/popup-closed-by-user' ||
            code === 'auth/cancelled-popup-request' ||
            code === 'auth/user-cancelled';
          if (cancelled) {
            setPhase('manual');
            return;
          }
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
          sid,
          phase: 'redirecting',
          ts: Date.now(),
        };
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(ctx));
      } catch {}

      await signInWithRedirect(bridgeAuth, provider, browserPopupRedirectResolver);
    },
    [completeForUser],
  );

  useEffect(() => {
    if (hasStartedRef.current) return;
    hasStartedRef.current = true;

    const queryRedirect = validateRedirectUri(searchParams.get('redirect_uri'));
    const queryMode: BridgeMode = searchParams.get('mode') === 'signup' ? 'signup' : 'login';
    const querySid = (searchParams.get('sid') || searchParams.get('nonce') || '').trim();
    const stored = readStoredContext();

    const resolvedRedirect = queryRedirect || stored?.redirectUri || null;
    const resolvedMode: BridgeMode = queryRedirect ? queryMode : stored?.mode || queryMode;
    const resolvedSid = querySid || stored?.sid || '';

    if (!resolvedRedirect) {
      setPhase('error');
      setErrorMessage('Invalid mobile redirect link. Please return to Zeneva and try again.');
      return;
    }

    setActiveCtx({ redirectUri: resolvedRedirect, mode: resolvedMode, sid: resolvedSid });

    // A fresh launch with a new sid supersedes any stale cancelled session
    const isFreshLaunch = Boolean(querySid && stored?.sid && querySid !== stored.sid);
    if (isFreshLaunch) {
      clearStoredContext();
    }

    const run = async () => {
      const bridgeAuth = getBridgeAuth();

      if (!isFreshLaunch && stored && stored.phase === 'redirecting') {
        try {
          const result = await getRedirectResult(bridgeAuth, browserPopupRedirectResolver);
          if (result) {
            const isNewUser = Boolean(getAdditionalUserInfo(result)?.isNewUser);
            await completeForUser(
              bridgeAuth,
              result.user,
              isNewUser,
              resolvedRedirect,
              resolvedMode,
              resolvedSid,
            );
            return;
          }

          // Fallback: Chrome Android storage partitioning can make getRedirectResult return null
          // even when Firebase Auth has already hydrated `bridgeAuth.currentUser`.
          await bridgeAuth.authStateReady();
          if (bridgeAuth.currentUser) {
            await completeForUser(
              bridgeAuth,
              bridgeAuth.currentUser,
              false,
              resolvedRedirect,
              resolvedMode,
              resolvedSid,
            );
            return;
          }

          // User backed out or browser dropped redirect state — offer instant popup button
          clearStoredContext();
          setPhase('manual');
        } catch (err: any) {
          clearStoredContext();
          const code = err?.code || '';
          if (code === 'auth/redirect-cancelled-by-user' || code === 'auth/user-cancelled') {
            if (resolvedSid) {
              fetch('/api/auth/mobile-token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sid: resolvedSid, error: 'cancelled' }),
              }).catch(() => {});
            }
            handoffToApp(resolvedRedirect, { sid: resolvedSid, error: 'cancelled' });
            return;
          }
          setPhase('error');
          setErrorMessage(err?.message || 'Google sign-in could not be completed.');
        }
        return;
      }

      // Fresh launch: clear any leftover session on the isolated bridge instance and jump straight to Google
      try {
        if (bridgeAuth.currentUser) {
          await signOut(bridgeAuth).catch(() => {});
        }
        await launchGoogle(resolvedRedirect, resolvedMode, resolvedSid, false);
      } catch (err: any) {
        clearStoredContext();
        setErrorMessage(err?.message || null);
        setPhase('manual');
      }
    };

    run();
  }, [searchParams, completeForUser, launchGoogle, handoffToApp]);

  const handleCancel = () => {
    clearStoredContext();
    if (!activeCtx) return;
    if (activeCtx.sid) {
      fetch('/api/auth/mobile-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid: activeCtx.sid, error: 'cancelled' }),
      }).catch(() => {});
    }
    handoffToApp(activeCtx.redirectUri, { sid: activeCtx.sid, error: 'cancelled' });
  };

  // Minimal clean white transition (zero "Redirecting to something..." text!)
  if (phase === 'loading') {
    return (
      <div className="min-h-[100dvh] w-full bg-white flex items-center justify-center">
        <div
          aria-label="Loading"
          className="h-8 w-8 rounded-full border-[3px] border-slate-200 border-t-[#F47125] animate-spin"
        />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] w-full bg-white text-slate-900 flex items-center justify-center p-6 font-sans">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm space-y-5">
        <div className="flex justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={AppConfig.logoUrl} alt="Zeneva" className="h-10 object-contain" />
        </div>

        {phase === 'manual' && activeCtx && (
          <div className="space-y-4">
            <h1 className="text-lg font-semibold tracking-tight">
              {activeCtx.mode === 'signup' ? 'Continue with Google' : 'Sign in with Google'}
            </h1>
            {errorMessage ? (
              <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 text-left">
                {errorMessage}
              </div>
            ) : null}
            <button
              type="button"
              onClick={() =>
                launchGoogle(activeCtx.redirectUri, activeCtx.mode, activeCtx.sid, true)
              }
              className="w-full h-11 rounded-full bg-slate-900 text-white font-medium text-sm flex items-center justify-center gap-2.5 hover:bg-slate-800 active:scale-[0.98] transition"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#EA4335" d="M12 5.04c1.64 0 3.12.56 4.28 1.66l3.2-3.2C17.54 1.69 14.95.6 12 .6 7.41.6 3.45 3.23 1.54 7.06l3.73 2.9C6.15 7.22 8.83 5.04 12 5.04z" />
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.51-1.14 2.79-2.42 3.65l3.72 2.89c2.18-2.01 3.72-4.97 3.72-8.78z" />
                <path fill="#FBBC05" d="M5.27 14.94c-.24-.71-.37-1.47-.37-2.26 0-.79.14-1.55.37-2.26L1.54 7.52C.56 9.48 0 11.67 0 14c0 2.33.56 4.52 1.54 6.48l3.73-2.9z" />
                <path fill="#34A853" d="M12 23.4c3.24 0 5.96-1.07 7.95-2.91l-3.72-2.89c-1.08.72-2.46 1.15-4.23 1.15-3.17 0-5.85-2.18-6.73-5.11l-3.73 2.9C3.45 20.77 7.41 23.4 12 23.4z" />
              </svg>
              Choose Google Account
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="w-full h-10 rounded-full bg-slate-100 text-slate-600 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-slate-200 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Zeneva
            </button>
          </div>
        )}

        {phase === 'return_fallback' && fallbackAppUrl && (
          <div className="space-y-4">
            <h1 className="text-lg font-semibold tracking-tight">Signed in</h1>
            <a
              href={fallbackAppUrl}
              className="w-full h-11 rounded-full bg-[#F47125] text-white font-medium text-sm flex items-center justify-center gap-2 hover:bg-[#EA580C] transition"
            >
              <ExternalLink className="h-4 w-4" />
              Open Zeneva
            </a>
          </div>
        )}

        {phase === 'error' && (
          <div className="space-y-4">
            <div className="flex justify-center">
              <AlertCircle className="h-9 w-9 text-red-500" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold tracking-tight">Google Sign-In Failed</h1>
              <p className="text-xs text-slate-500">{errorMessage}</p>
            </div>
            {activeCtx ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() =>
                    launchGoogle(activeCtx.redirectUri, activeCtx.mode, activeCtx.sid, true)
                  }
                  className="w-full h-11 rounded-full bg-slate-900 text-white font-medium text-sm hover:bg-slate-800 transition"
                >
                  Try Again
                </button>
                <button
                  type="button"
                  onClick={handleCancel}
                  className="w-full h-10 rounded-full bg-slate-100 text-slate-600 text-xs font-medium hover:bg-slate-200 transition"
                >
                  Back to App
                </button>
              </div>
            ) : null}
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
        <div className="min-h-[100dvh] w-full bg-white flex items-center justify-center">
          <div className="h-8 w-8 rounded-full border-[3px] border-slate-200 border-t-[#F47125] animate-spin" />
        </div>
      }
    >
      <MobileGoogleAuthContent />
    </Suspense>
  );
}
