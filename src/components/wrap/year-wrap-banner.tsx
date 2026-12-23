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
      const wasDismissed = localStorage.getItem(storageKey) === '1';
      setDismissed(wasDismissed);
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
    <div className="no-capture relative overflow-hidden rounded-2xl border border-orange-500/30 bg-gradient-to-r from-[#120D0B] via-[#1C120D] to-[#0D1412] text-white p-4 sm:p-5 shadow-md">
      <div className="pointer-events-none absolute -top-12 -right-12 h-40 w-40 rounded-full bg-[#F47125]/30 blur-3xl" />
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-[#F47125] to-amber-400 text-white flex items-center justify-center shrink-0 shadow-lg shadow-orange-500/25">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-[#FF9B62]">
                Zeneva Wrapped · {wrapYear}
              </span>
              <span className="rounded-full bg-emerald-500/20 border border-emerald-400/35 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                Includes {wrapYear + 1} Growth Blueprint
              </span>
            </div>
            <p className="font-bricolage text-base sm:text-lg font-bold tracking-tight mt-0.5 truncate">
              Your {wrapYear} Year in Business is ready to unwrap
            </p>
            <p className="text-xs text-white/65 truncate">
              Replay your peak month, #1 products, growth curve &amp; exact plan to scale even bigger in {wrapYear + 1}.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            asChild
            size="sm"
            className="rounded-full bg-[#F47125] hover:bg-[#E05E14] text-white font-bold gap-1.5 px-4 shadow-md shadow-orange-500/25"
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
            className="h-8 w-8 rounded-full hover:bg-white/10 inline-flex items-center justify-center text-white/60 hover:text-white cursor-pointer transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
