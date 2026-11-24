'use client';

import * as React from 'react';
import posthog from 'posthog-js';
import { PostHogProvider as PHProvider } from 'posthog-js/react';
import { usePathname, useSearchParams } from 'next/navigation';
import { usePOS } from '@/context/pos-context';

let posthogInitialized = false;
let lastPageviewUrl: string | null = null;

function currentPageUrl(): string {
  return window.location.origin + window.location.pathname + window.location.search;
}

function capturePageView(url: string) {
  // React runs child effects before parent effects, so the pageview component's
  // first effect fires before `initPostHog()` has run. Guarding on init here and
  // capturing the landing page explicitly means a visitor who bounces without
  // navigating still shows up.
  if (!posthogInitialized || lastPageviewUrl === url) return;
  lastPageviewUrl = url;
  posthog.capture('$pageview', { $current_url: url });
}

// Exceptions that are already classified as non-actionable noise in-app
// (see NOISE_PATTERNS / isSurfaceableError in src/lib/error-logger.ts).
// Firestore's persistent cache throws INTERNAL ASSERTION when a stale tab on
// an old service-worker chunk shares its IndexedDB with the new build, the
// old tab then refuses the (newer) database version, and the ServiceWorker
// registration aborts for the same stale-chunk reason. None of these are
// fixable from a stack trace — the SDK recovers by itself — but they
// dominate the weekly exception digest and crowd out real issues.
const POSTHOG_EXCEPTION_NOISE = [
  'INTERNAL ASSERTION FAILED',
  'refusing to open IndexedDB',
  'Failed to register a ServiceWorker',
  'ResizeObserver loop completed with undelivered notifications',
];

function initPostHog() {
  if (posthogInitialized || typeof window === 'undefined') return;

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN || 'phc_sCh7vv7ptLAQm9SNXYmPZ73Pjp3eaMtSUTspRtffbnjn';
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com';

  if (!token) {
    if (process.env.NODE_ENV === 'development') {
      console.info('[PostHog] Project token not configured, telemetry is inactive.');
    }
    return;
  }

  try {
    posthog.init(token, {
      api_host: host,
      // Every visitor gets a person profile, not just signed-in merchants.
      // `identified_only` was hiding anonymous website traffic from the People
      // list, which is exactly the traffic acquisition is judged on.
      person_profiles: 'always',
      capture_pageview: false, // captured manually via PostHogPageView to support SPA Next.js routing
      capture_pageleave: true,
      autocapture: true,
      before_send: (event) => {
        if (event.event === '$exception') {
          const props = event.properties ?? {};
          const haystack = Object.values(props)
            .filter((v): v is string => typeof v === 'string')
            .join('\n');
          if (POSTHOG_EXCEPTION_NOISE.some((p) => haystack.includes(p))) {
            return null;
          }
        }
        return event;
      },
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: '.sensitive-data',
      },
      loaded: (ph) => {
        const isTauri = typeof window !== 'undefined' && (
          !!(window as any).__TAURI_INTERNALS__ || 
          window.location.protocol === 'tauri:' || 
          window.location.hostname === 'tauri.localhost'
        );
        ph.register({
          platform: isTauri ? 'desktop' : 'web',
          app_type: isTauri ? 'windows_desktop' : 'web_browser',
        });
        if (process.env.NODE_ENV === 'development') {
          console.log('[PostHog] Initialized successfully. Platform:', isTauri ? 'desktop' : 'web');
        }
      },
    });
    posthogInitialized = true;
    capturePageView(currentPageUrl());
  } catch (err) {
    console.warn('[PostHog] Failed to initialize:', err);
  }
}

/**
 * Tracks route changes in Next.js App Router for PostHog analytics.
 */
function PostHogPageViewContent() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  React.useEffect(() => {
    if (pathname) {
      let url = window.origin + pathname;
      if (searchParams?.toString()) {
        url += `?${searchParams.toString()}`;
      }
      capturePageView(url);
    }
  }, [pathname, searchParams]);

  return null;
}

export function PostHogPageView() {
  return (
    <React.Suspense fallback={null}>
      <PostHogPageViewContent />
    </React.Suspense>
  );
}

/**
 * Automatically associates the PostHog session and recording with the logged-in
 * merchant profile, business name, and role.
 */
export function PostHogUserIdentify() {
  const { user, business, currentUserProfile } = usePOS();
  const identifiedUserIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!posthogInitialized) return;

    if (user?.uid) {
      if (identifiedUserIdRef.current !== user.uid) {
        identifiedUserIdRef.current = user.uid;
        posthog.identify(user.uid, {
          email: user.email || undefined,
          name: currentUserProfile?.name || user.displayName || undefined,
          businessId: business?.id || undefined,
          businessName: business?.name || undefined,
          role: currentUserProfile?.role || undefined,
          subscriptionTier: business?.subscription?.tier || 'free',
        });
      }
    } else {
      if (identifiedUserIdRef.current) {
        identifiedUserIdRef.current = null;
        posthog.reset();
      }
    }
  }, [user?.uid, user?.email, user?.displayName, business?.id, business?.name, currentUserProfile?.name, currentUserProfile?.role, business?.subscription?.tier]);

  return null;
}

/**
 * Root PostHog Provider wrapping the application.
 */
export function PostHogClientProvider({ children }: { children: React.ReactNode }) {
  React.useEffect(() => {
    initPostHog();
  }, []);

  return (
    <PHProvider client={posthog}>
      <PostHogPageView />
      {children}
    </PHProvider>
  );
}
