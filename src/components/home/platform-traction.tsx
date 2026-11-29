'use client';

import React, { useEffect, useRef, useState } from 'react';
import { TrendingUp, Receipt, Package, Boxes } from 'lucide-react';

function AnimatedCounter({
  target,
  prefix = '',
  suffix = '+',
  durationMs = 1600,
  started,
}: {
  target: number;
  prefix?: string;
  suffix?: string;
  durationMs?: number;
  started: boolean;
}) {
  // Start at the real final value so SSR / crawlers never render "0" and hydration matches cleanly.
  const [displayValue, setDisplayValue] = useState<number>(target);
  const hasAnimatedRef = useRef(false);

  useEffect(() => {
    if (!started || hasAnimatedRef.current) return;
    hasAnimatedRef.current = true;

    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setDisplayValue(target);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Smooth ease-out quartic curve so numbers roll briskly and settle crisply
      const eased = 1 - Math.pow(1 - progress, 4);
      const current = Math.round(eased * target);
      setDisplayValue(current);

      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplayValue(target);
      }
    };

    setDisplayValue(0);
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [started, target, durationMs]);

  return (
    <span className="tabular-nums">
      {prefix}
      {displayValue.toLocaleString('en-US')}
      {suffix}
    </span>
  );
}

export function PlatformTraction() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={sectionRef}
      id="traction"
      className="bg-black border-y border-stone-800 relative overflow-hidden"
    >
      <div className="max-w-7xl mr-auto ml-auto py-14 sm:py-16 px-6">
        <div className="flex items-center justify-between gap-4 mb-8">
          <p className="uppercase text-xs font-medium tracking-wider font-dm-sans text-stone-400 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <span>Verified Platform Traction</span>
          </p>
          <span className="hidden sm:inline-block uppercase text-[11px] font-mono tracking-wider text-stone-500">
            Live Retail Volume
          </span>
        </div>

        {/* Asymmetric Editorial Bento Grid: Left Hero GMV (5 cols) + Right 1-over-2 Metrics (7 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 border-t border-s border-stone-700">
          {/* Featured Left Panel: Total Platform GMV */}
          <div className="lg:col-span-6 border-e border-b border-stone-700 p-7 sm:p-10 flex flex-col justify-between bg-gradient-to-br from-stone-950 via-black to-black relative overflow-hidden group">
            <div className="absolute -top-24 -end-24 w-64 h-64 bg-primary/10 rounded-full blur-3xl pointer-events-none group-hover:bg-primary/15 transition-colors duration-500" />

            <div className="flex items-center justify-between relative z-10 mb-8">
              <span className="uppercase text-[11px] font-semibold tracking-widest text-primary font-dm-sans">
                Total Platform GMV
              </span>
              <TrendingUp className="w-5 h-5 text-primary/80" />
            </div>

            <div className="relative z-10">
              <div className="text-3xl sm:text-5xl font-medium tracking-tight font-bricolage text-white leading-none">
                <AnimatedCounter
                  target={500000000}
                  prefix="₦"
                  suffix="+"
                  durationMs={1900}
                  started={inView}
                />
              </div>
              <p className="mt-4 text-sm sm:text-base text-stone-400 font-dm-sans leading-relaxed max-w-md">
                Over <span className="text-stone-200 font-medium">₦500 million</span> in real retail commerce processed across stores running Zeneva every day.
              </p>
            </div>
          </div>

          {/* Right Panel: 1 Wide Top Row + 2 Split Bottom Cells */}
          <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2">
            {/* Wide Top Metric: Total Units Sold */}
            <div className="sm:col-span-2 border-e border-b border-stone-700 p-7 sm:p-8 flex items-center justify-between gap-6 hover:bg-stone-950/80 transition-colors group">
              <div>
                <p className="uppercase text-[11px] font-semibold tracking-widest text-stone-400 font-dm-sans">
                  Total Units Sold
                </p>
                <div className="mt-2 text-3xl sm:text-4xl font-medium tracking-tight font-bricolage text-white">
                  <AnimatedCounter
                    target={81504}
                    suffix="+"
                    durationMs={1700}
                    started={inView}
                  />
                </div>
                <p className="mt-1.5 text-xs sm:text-sm text-stone-500 font-dm-sans">
                  Physical checkout goods moved across counters
                </p>
              </div>
              <div className="w-11 h-11 rounded-lg border border-stone-800 bg-stone-950 flex items-center justify-center shrink-0 group-hover:border-stone-600 transition-colors">
                <Boxes className="w-5 h-5 text-stone-400 group-hover:text-white transition-colors" />
              </div>
            </div>

            {/* Bottom Left: Total Sales Count */}
            <div className="border-e border-b border-stone-700 p-7 sm:p-8 flex flex-col justify-between hover:bg-stone-950/80 transition-colors group">
              <div className="flex items-center justify-between mb-4">
                <p className="uppercase text-[11px] font-semibold tracking-widest text-stone-400 font-dm-sans">
                  Total Sales Count
                </p>
                <Receipt className="w-4 h-4 text-stone-500 group-hover:text-stone-300 transition-colors" />
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-medium tracking-tight font-bricolage text-white">
                  <AnimatedCounter
                    target={6140}
                    suffix="+"
                    durationMs={1500}
                    started={inView}
                  />
                </div>
                <p className="mt-1.5 text-xs text-stone-500 font-dm-sans">
                  Completed POS checkouts
                </p>
              </div>
            </div>

            {/* Bottom Right: Total Products */}
            <div className="border-e border-b border-stone-700 p-7 sm:p-8 flex flex-col justify-between hover:bg-stone-950/80 transition-colors group">
              <div className="flex items-center justify-between mb-4">
                <p className="uppercase text-[11px] font-semibold tracking-widest text-stone-400 font-dm-sans">
                  Total Products
                </p>
                <Package className="w-4 h-4 text-stone-500 group-hover:text-stone-300 transition-colors" />
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-medium tracking-tight font-bricolage text-white">
                  <AnimatedCounter
                    target={2371}
                    suffix="+"
                    durationMs={1400}
                    started={inView}
                  />
                </div>
                <p className="mt-1.5 text-xs text-stone-500 font-dm-sans">
                  Unique catalog variants
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
