'use client';

import { useEffect } from 'react';
import { logErrorToFirestore } from '@/lib/error-logger';
import { getErrorContext } from '@/lib/error-context';

/**
 * Logs uncaught async errors (Firestore listeners, sync, dynamic imports,
 * event handlers) without interrupting the user.
 *
 * Rendering errors still get the crash card from the route/app-shell
 * boundaries, which is where a broken UI can actually be recovered from.
 * An async rejection, on the other hand, is often a single retried request or
 * a listener that reconnects on its own — taking over the whole screen for it
 * made every minor hiccup look like a fatal crash.
 */
export function GlobalErrorCatcher() {
  useEffect(() => {
    let lastKey = '';
    let lastAt = 0;

    const report = (error: unknown, type: 'window' | 'unhandledrejection') => {
      const key =
        error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'unknown');
      const now = Date.now();

      // The same failure usually fires several times (one per listener/retry).
      if (key === lastKey && now - lastAt < 5_000) return;
      lastKey = key;
      lastAt = now;

      const err = error instanceof Error ? error : new Error(String(error ?? 'unknown'));
      logErrorToFirestore(err, type, getErrorContext()).catch(() => {});
    };

    const handleError = (event: ErrorEvent) => {
      // Resource load failures are owned by ChunkErrorListener.
      if (event.defaultPrevented || !event.error) return;
      report(event.error, 'window');
    };

    const handleRejection = (event: PromiseRejectionEvent) => {
      if (event.defaultPrevented) return;
      report(event.reason, 'unhandledrejection');
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleRejection);

    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, []);

  return null;
}
