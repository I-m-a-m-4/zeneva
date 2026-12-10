'use client';

import * as React from 'react';

export interface UseIncrementalListOptions {
  /** Number of items rendered initially and after each reset. Default: 60. */
  initialCount?: number;
  /** Number of additional items appended each time the user approaches the bottom. Default: 60. */
  step?: number;
  /** Preload distance in pixels before the sentinel enters the visible scroll area. Default: 600. */
  preloadPx?: number;
  /** Legacy alias for preloadPx (e.g. '500px 0px'). */
  rootMargin?: string;
  /** Reset key (pass any filter/search/tab tuple serialized or joined) — resets visibleCount to initialCount when changed. */
  resetKey?: string;
}

export interface UseIncrementalListResult<T> {
  visibleItems: T[];
  visibleCount: number;
  totalCount: number;
  hasMore: boolean;
  loadMore: () => void;
  /** Callback ref — reliably fires even when the sentinel mounts after loading skeletons or tab switches. */
  sentinelRef: React.RefCallback<HTMLDivElement>;
}

const SCROLLABLE_OVERFLOW = new Set(['auto', 'scroll', 'overlay']);

function parsePreloadPx(preloadPx?: number, rootMargin?: string): number {
  if (typeof preloadPx === 'number' && Number.isFinite(preloadPx) && preloadPx >= 0) {
    return preloadPx;
  }
  if (rootMargin) {
    const match = rootMargin.match(/(\d+)\s*px/i);
    if (match) return Number.parseInt(match[1], 10);
  }
  return 600;
}

/**
 * Finds the nearest vertical scroll container for `el` (e.g. POS's inner grid
 * scroller or `<main id="app-main-content">` in the app shell), skipping
 * horizontal-only table wrappers whose `scrollHeight <= clientHeight`.
 */
function findVerticalScrollContainer(el: HTMLElement): HTMLElement | null {
  let fallback: HTMLElement | null = null;
  let parent = el.parentElement;

  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    if (SCROLLABLE_OVERFLOW.has(style.overflowY)) {
      if (parent.scrollHeight > parent.clientHeight + 2) {
        return parent;
      }
      if (!fallback || parent.id === 'app-main-content') {
        fallback = parent;
      }
    }
    parent = parent.parentElement;
  }

  return fallback;
}

/**
 * Collects every ancestor that could scroll `el` (plus `window`) so our passive
 * scroll fallback stays reliable even inside nested layouts or WebView2.
 */
function collectScrollTargets(el: HTMLElement): Array<HTMLElement | Window> {
  const targets: Array<HTMLElement | Window> = [];
  let parent = el.parentElement;

  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    if (SCROLLABLE_OVERFLOW.has(style.overflowY)) {
      targets.push(parent);
    }
    parent = parent.parentElement;
  }

  targets.push(window);
  return targets;
}

/**
 * Progressive infinite-scroll hook for large client-side catalogs & ledgers.
 * Keeps 100% of search/filter/sort operations instant in memory while capping
 * initial DOM nodes and automatically appending the next batch well before the
 * user reaches the bottom — regardless of whether scrolling occurs on `window`
 * or inside an inner `overflow-y-auto` container like `#app-main-content`.
 */
export function useIncrementalList<T>(
  items: ReadonlyArray<T>,
  options: UseIncrementalListOptions = {},
): UseIncrementalListResult<T> {
  const {
    initialCount = 60,
    step = 60,
    preloadPx: explicitPreloadPx,
    rootMargin,
    resetKey = '',
  } = options;

  const preloadPx = parsePreloadPx(explicitPreloadPx, rootMargin);
  const [visibleCount, setVisibleCount] = React.useState(initialCount);
  const [sentinelEl, setSentinelEl] = React.useState<HTMLDivElement | null>(null);
  const totalCount = items.length;

  React.useEffect(() => {
    setVisibleCount(initialCount);
  }, [resetKey, initialCount]);

  const loadMore = React.useCallback(() => {
    setVisibleCount((prev) => (prev < totalCount ? Math.min(totalCount, prev + step) : prev));
  }, [totalCount, step]);

  const hasMore = visibleCount < totalCount;

  React.useEffect(() => {
    if (!hasMore || !sentinelEl || typeof window === 'undefined') return;

    const scrollRoot = findVerticalScrollContainer(sentinelEl);
    const scrollTargets = collectScrollTargets(sentinelEl);
    let rafId: number | null = null;
    let triggeredForCurrentBatch = false;

    const triggerLoad = () => {
      if (triggeredForCurrentBatch) return;
      triggeredForCurrentBatch = true;
      setVisibleCount((prev) => (prev < totalCount ? Math.min(totalCount, prev + step) : prev));
    };

    const checkNearBottom = () => {
      rafId = null;
      if (triggeredForCurrentBatch || !sentinelEl.isConnected) return;
      const rect = sentinelEl.getBoundingClientRect();
      // Ignore hidden tabs (display: none yields 0×0 rect at top: 0)
      if (rect.width === 0 && rect.height === 0) return;

      const rootBottom = scrollRoot
        ? Math.min(scrollRoot.getBoundingClientRect().bottom, window.innerHeight)
        : window.innerHeight;

      if (rect.top <= rootBottom + preloadPx) {
        triggerLoad();
      }
    };

    const scheduleCheck = () => {
      if (rafId !== null || triggeredForCurrentBatch) return;
      rafId = window.requestAnimationFrame(checkNearBottom);
    };

    // 1. Primary: IntersectionObserver rooted to the real vertical scroll container
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            triggerLoad();
          }
        },
        {
          root: scrollRoot,
          rootMargin: `${preloadPx}px 0px`,
          threshold: 0,
        },
      );
      observer.observe(sentinelEl);
    }

    // 2. Fallback: passive scroll + resize listeners so WebView2 / nested scrollers never stall
    scrollTargets.forEach((target) => {
      target.addEventListener('scroll', scheduleCheck, { passive: true });
    });
    window.addEventListener('resize', scheduleCheck, { passive: true });

    // 3. Immediate post-paint check in case the sentinel is already within preload range
    scheduleCheck();

    return () => {
      if (observer) observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollTargets.forEach((target) => {
        target.removeEventListener('scroll', scheduleCheck);
      });
      window.removeEventListener('resize', scheduleCheck);
    };
  }, [hasMore, sentinelEl, visibleCount, totalCount, step, preloadPx, resetKey]);

  const visibleItems = React.useMemo(
    () => items.slice(0, visibleCount),
    [items, visibleCount],
  );

  return {
    visibleItems,
    visibleCount: visibleItems.length,
    totalCount,
    hasMore,
    loadMore,
    sentinelRef: setSentinelEl,
  };
}
