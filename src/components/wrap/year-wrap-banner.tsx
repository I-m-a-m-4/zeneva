'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function YearWrapBanner({ businessId }: { businessId?: string | null }) {
  const now = new Date();
  const wrapYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  const storageKey = `zeneva_year_wrap_dismissed_${wrapYear}_${businessId || 'default'}`;
  const [dismissed, setDismissed] = React.useState(true);

  React.useEffect(() => {
    try {
      setDismissed(localStorage.getItem(storageKey) === '1');
    } catch {
      setDismissed(false);
    }
  }, [storageKey]);

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(storageKey, '1');
    } catch {}
  };

  return (
    <div
      style={{ fontFamily: 'var(--font-inter), Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
      className="no-capture relative overflow-hidden rounded-xl border-2 border-dashed border-orange-300/80 dark:border-orange-500/40 bg-[#F9F8F6] dark:bg-card p-4 sm:p-5 shadow-xs"
    >
      <div className="absolute top-3 right-3 h-2.5 w-2.5 border-t-2 border-r-2 border-slate-300 dark:border-slate-600 pointer-events-none" />
      <div className="absolute bottom-3 left-3 h-2.5 w-2.5 border-b-2 border-l-2 border-slate-300 dark:border-slate-600 pointer-events-none" />

      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-10 w-10 rounded-lg bg-orange-100 dark:bg-orange-950/60 text-[#F47125] flex items-center justify-center shrink-0">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#F47125]">
                Zeneva Year Wrapped · {wrapYear}
              </span>
              <span className="rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-700/40 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Includes {wrapYear + 1} Growth Blueprint
              </span>
            </div>
            <p className="text-sm sm:text-base font-bold tracking-tight text-foreground mt-0.5 truncate">
              Uncover your hidden {wrapYear} patterns, wildest checkout &amp; {wrapYear + 1} playbook
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            asChild
            size="sm"
            className="rounded-md bg-[#F47125] hover:bg-[#E05E14] text-white font-semibold gap-1.5 px-4"
          >
            <Link href="/year-wrap">
              <span>Watch {wrapYear} Wrap</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss Year Wrapped banner"
            className="h-8 w-8 rounded-md hover:bg-muted inline-flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
