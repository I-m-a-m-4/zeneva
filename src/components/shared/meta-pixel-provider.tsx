'use client';

import * as React from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  captureMetaAttribution,
  trackMetaPageView,
  trackMetaViewContent,
} from '@/lib/meta-pixel';

const HIGH_INTENT_ROUTES: Record<string, { name: string; category: string }> = {
  '/pricing': { name: 'Zeneva Pricing Plans', category: 'pricing' },
  '/download': { name: 'Zeneva App Download', category: 'download' },
  '/zen-ai': { name: 'Zen AI Retail Copilot', category: 'product_feature' },
  '/terminal': { name: 'Zeneva Bank Transfer Terminal', category: 'product_feature' },
  '/signup': { name: 'Zeneva Trial Signup Page', category: 'signup' },
};

function MetaPixelRouteTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const hasMountedRef = React.useRef(false);
  const lastTrackedUrlRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    captureMetaAttribution();

    const query = searchParams?.toString() || '';
    const fullPath = query ? `${pathname}?${query}` : pathname || '/';

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      lastTrackedUrlRef.current = fullPath;
    } else if (lastTrackedUrlRef.current !== fullPath) {
      lastTrackedUrlRef.current = fullPath;
      trackMetaPageView();
    }

    const intent = pathname ? HIGH_INTENT_ROUTES[pathname] : undefined;
    if (intent) {
      trackMetaViewContent({
        contentName: intent.name,
        contentCategory: intent.category,
      });
    }
  }, [pathname, searchParams]);

  return null;
}

export function MetaPixelProvider() {
  return (
    <React.Suspense fallback={null}>
      <MetaPixelRouteTracker />
    </React.Suspense>
  );
}
