'use client';

import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import html2canvas from 'html2canvas';
import {
  ArrowRight,
  Award,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Download,
  Eye,
  EyeOff,
  Flame,
  Gem,
  Link2,
  Loader2,
  Moon,
  Pause,
  Play,
  Rocket,
  Share2,
  Sparkles,
  Sun,
  Target,
  TrendingUp,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  computeNextYearBlueprint,
  formatWrapMoney,
  type YearWrapData,
} from '@/lib/year-wrap';
import { wrapAudio } from '@/lib/wrap-audio';

interface YearWrapExperienceProps {
  data: YearWrapData;
  availableYears?: number[];
  onYearChange?: (year: number) => void;
  isLoadingYear?: boolean;
  onClose?: () => void;
}

const SLIDE_COUNT = 8;
const AUTO_ADVANCE_MS = 8500;

// Authentic Zeneva Brand Alternation: Warm Linen (#F9F8F6) & Midnight Slate (#0F172A)
const DARK_SLIDES = new Set([1, 4, 6]);

function CornerBrackets({ dark }: { dark?: boolean }) {
  const border = dark ? 'border-slate-600/80' : 'border-slate-300';
  return (
    <>
      <div className={cn('absolute top-3 right-3 h-2.5 w-2.5 border-t-2 border-r-2 pointer-events-none', border)} />
      <div className={cn('absolute bottom-3 left-3 h-2.5 w-2.5 border-b-2 border-l-2 pointer-events-none', border)} />
    </>
  );
}

function CountUpMoney({
  symbol,
  target,
  compact = false,
  hidden = false,
  durationMs = 1250,
}: {
  symbol: string;
  target: number;
  compact?: boolean;
  hidden?: boolean;
  durationMs?: number;
}) {
  const [val, setVal] = React.useState(0);

  React.useEffect(() => {
    if (hidden) return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 4);
      setVal(target * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else setVal(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs, hidden]);

  if (hidden) return <span className="tracking-widest opacity-80">{symbol}••••••</span>;
  return <span className="tabular-nums">{formatWrapMoney(symbol, val, compact)}</span>;
}

export function YearWrapExperience({
  data,
  availableYears = [],
  onYearChange,
  isLoadingYear = false,
  onClose,
}: YearWrapExperienceProps) {
  const { toast } = useToast();
  const [slide, setSlide] = React.useState(0);
  const [direction, setDirection] = React.useState(1);
  const [isPaused, setIsPaused] = React.useState(true); // Starts paused on Cover until user clicks Unwrap (unlocks audio!)
  const [soundEnabled, setSoundEnabled] = React.useState(true);
  const [audioStarted, setAudioStarted] = React.useState(false);
  const [hideMoney, setHideMoney] = React.useState(false);
  const [selectedTarget, setSelectedTarget] = React.useState<number>(data.defaultTargetRevenue);
  const [isExportingPoster, setIsExportingPoster] = React.useState(false);
  const [progressKey, setProgressKey] = React.useState(0);
  const posterRef = React.useRef<HTMLDivElement | null>(null);
  const touchStartXRef = React.useRef<number | null>(null);

  const isDark = DARK_SLIDES.has(slide);

  // Stop Web Audio cleanly when leaving Year Wrapped
  React.useEffect(() => {
    return () => {
      wrapAudio.dispose();
    };
  }, []);

  React.useEffect(() => {
    setSelectedTarget(data.defaultTargetRevenue);
    setSlide(0);
    setIsPaused(true);
    setProgressKey((k) => k + 1);
  }, [data.year, data.defaultTargetRevenue]);

  const unlockAndStartAudio = React.useCallback(
    (slideIndexForChime?: number) => {
      if (!soundEnabled) return;
      wrapAudio.setMuted(false);
      if (!audioStarted) {
        wrapAudio.startMusic();
        setAudioStarted(true);
      }
      if (typeof slideIndexForChime === 'number') {
        wrapAudio.playSlideChime(slideIndexForChime);
      }
    },
    [soundEnabled, audioStarted],
  );

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    wrapAudio.setMuted(!next);
    if (next) {
      wrapAudio.startMusic();
      setAudioStarted(true);
      wrapAudio.playSlideChime(slide);
    }
  };

  const blueprint = React.useMemo(
    () => computeNextYearBlueprint(data, selectedTarget),
    [data, selectedTarget],
  );

  const goToSlide = React.useCallback(
    (next: number, unpause = false) => {
      const clamped = Math.max(0, Math.min(SLIDE_COUNT - 1, next));
      if (clamped === slide) return;
      setDirection(clamped > slide ? 1 : -1);
      setSlide(clamped);
      if (unpause) setIsPaused(false);
      setProgressKey((k) => k + 1);
      unlockAndStartAudio(clamped);
    },
    [slide, unlockAndStartAudio],
  );

  const nextSlide = React.useCallback(() => {
    if (slide < SLIDE_COUNT - 1) goToSlide(slide + 1, slide === 0);
  }, [slide, goToSlide]);

  const prevSlide = React.useCallback(() => {
    if (slide > 0) goToSlide(slide - 1);
  }, [slide, goToSlide]);

  // Auto-advance slides 1..5; stop on Blueprint (6) & Poster (7) so owner explores freely
  React.useEffect(() => {
    if (isPaused || isLoadingYear || !data.hasData || slide === 0 || slide >= 6) return;
    const id = setTimeout(() => {
      goToSlide(slide + 1);
    }, AUTO_ADVANCE_MS);
    return () => clearTimeout(id);
  }, [slide, isPaused, isLoadingYear, data.hasData, goToSlide, progressKey]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') nextSlide();
      else if (e.key === 'ArrowLeft') prevSlide();
      else if (e.key === ' ') {
        e.preventDefault();
        setIsPaused((p) => !p);
      } else if (e.key === 'Escape' && onClose) {
        wrapAudio.dispose();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nextSlide, prevSlide, onClose]);

  const displayMoney = (val: number, compact = false) =>
    hideMoney ? `${data.currencySymbol}••••` : formatWrapMoney(data.currencySymbol, val, compact);

  const handleDownloadPoster = async () => {
    if (!posterRef.current) return;
    setIsExportingPoster(true);
    try {
      const canvas = await html2canvas(posterRef.current, {
        scale: 3,
        backgroundColor: '#F9F8F6',
        useCORS: true,
        logging: false,
      });
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${data.year}-zeneva-wrapped.png`;
      a.click();
      toast({
        variant: 'success',
        title: 'Story Poster Downloaded',
        description: 'Ready to post on WhatsApp Status, Instagram, or LinkedIn.',
      });
    } catch {
      toast({
        variant: 'destructive',
        title: 'Could not export image',
        description: 'Please try again.',
      });
    } finally {
      setIsExportingPoster(false);
    }
  };

  const handleShareWhatsApp = () => {
    const revLine = hideMoney
      ? ''
      : `Revenue: ${formatWrapMoney(data.currencySymbol, data.totalRevenue, true)}\n`;
    const growthLine = data.growthMultiplier
      ? `Growth Surge: ${data.growthMultiplier.toFixed(1)}× (${data.firstActiveMonth?.label} → ${data.peakMonth?.label})\n`
      : '';
    const duoLine = data.uniqueInsights.powerDuo
      ? `Top Combo: ${data.uniqueInsights.powerDuo.productA} + ${data.uniqueInsights.powerDuo.productB} (${data.uniqueInsights.powerDuo.pairCount}×)\n`
      : '';
    const msg =
      `*${data.businessName} — ${data.year} Year Wrapped on Zeneva*\n\n` +
      `Persona: *${data.persona.title}*\n` +
      revLine +
      growthLine +
      `Orders: ${data.totalOrders.toLocaleString()} · Units: ${data.totalUnitsSold.toLocaleString()}\n` +
      (data.peakMonth ? `Peak Month: ${data.peakMonth.fullLabel}\n` : '') +
      duoLine +
      `\n${blueprint.targetYear} Target: ${blueprint.targetLabel}\nPowered by Zeneva POS — https://zeneva.space`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const maxMonthRev = Math.max(...data.months.map((m) => m.revenue), 1);
  const ui = data.uniqueInsights;

  const slideVariants = {
    enter: (dir: number) => ({
      opacity: 0,
      x: dir > 0 ? 36 : -36,
    }),
    center: {
      opacity: 1,
      x: 0,
      transition: { duration: 0.36, ease: [0.22, 1, 0.36, 1] as const },
    },
    exit: (dir: number) => ({
      opacity: 0,
      x: dir > 0 ? -36 : 36,
      transition: { duration: 0.22, ease: [0.4, 0, 1, 1] as const },
    }),
  };

  const cardSurface = isDark
    ? 'bg-slate-900/90 border-2 border-dashed border-slate-700 text-white'
    : 'bg-white border-2 border-dashed border-slate-200 text-slate-900 shadow-sm';

  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div
      style={{ fontFamily: 'var(--font-inter), Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
      className={cn(
        'fixed inset-0 z-[80] flex flex-col overflow-hidden select-none transition-colors duration-500 antialiased',
        isDark ? 'bg-[#0F172A] text-white' : 'bg-[#F9F8F6] text-slate-900',
      )}
      onTouchStart={(e) => {
        touchStartXRef.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartXRef.current === null) return;
        const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartXRef.current;
        touchStartXRef.current = null;
        if (dx < -55) nextSlide();
        else if (dx > 55) prevSlide();
      }}
    >
      {/* Signature Zeneva Architectural Grid Background */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: isDark
            ? 'radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)'
            : 'radial-gradient(rgba(15,23,42,0.08) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Top Story Progress Track & Controls */}
      <header className="relative z-20 px-4 sm:px-8 pt-4 pb-3 shrink-0 max-w-5xl w-full mx-auto">
        <div className="grid grid-cols-8 gap-1.5 mb-3.5">
          {Array.from({ length: SLIDE_COUNT }).map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => goToSlide(i)}
              aria-label={`Slide ${i + 1}`}
              className={cn(
                'h-1.5 rounded-sm overflow-hidden cursor-pointer',
                isDark ? 'bg-slate-800' : 'bg-slate-200',
              )}
            >
              {i < slide ? (
                <div className="h-full w-full bg-[#F47125]" />
              ) : i === slide ? (
                slide === 0 || slide >= 6 || isPaused || isLoadingYear || !data.hasData ? (
                  <div className="h-full w-full bg-[#F47125]" />
                ) : (
                  <motion.div
                    key={`${slide}-${progressKey}`}
                    initial={{ width: '0%' }}
                    animate={{ width: '100%' }}
                    transition={{ duration: AUTO_ADVANCE_MS / 1000, ease: 'linear' }}
                    className="h-full bg-[#F47125]"
                  />
                )
              ) : null}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-md bg-[#F47125] text-white font-bold text-sm flex items-center justify-center shrink-0">
              Z
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-tight truncate">{data.businessName}</p>
              <p className={cn('text-[10px] uppercase tracking-widest font-semibold', mutedText)}>
                Zeneva Year Wrapped · {data.year}
              </p>
            </div>

            {availableYears.length > 1 && onYearChange && (
              <div
                className={cn(
                  'hidden sm:inline-flex items-center gap-0.5 ml-2 rounded-md border p-0.5',
                  isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200',
                )}
              >
                {availableYears.map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => onYearChange(yr)}
                    className={cn(
                      'px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors',
                      yr === data.year
                        ? 'bg-[#F47125] text-white'
                        : isDark
                          ? 'text-slate-400 hover:text-white'
                          : 'text-slate-600 hover:text-slate-900',
                    )}
                  >
                    {yr}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHideMoney((h) => !h)}
              className={cn(
                'h-8 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                hideMoney
                  ? 'bg-[#F47125] border-[#F47125] text-white'
                  : isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400',
              )}
            >
              {hideMoney ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{hideMoney ? 'Hidden' : 'Hide ₦'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              title={soundEnabled ? 'Mute music & chimes' : 'Unmute music & chimes'}
              className={cn(
                'h-8 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                soundEnabled && audioStarted
                  ? 'border-[#F47125]/50 bg-[#F47125]/10 text-[#F47125]'
                  : isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400',
              )}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{soundEnabled ? 'Sound On' : 'Muted'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPaused((p) => !p);
                unlockAndStartAudio();
              }}
              title={isPaused ? 'Auto-play slides' : 'Pause'}
              className={cn(
                'h-8 w-8 rounded-md border inline-flex items-center justify-center cursor-pointer',
                isDark
                  ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400',
              )}
            >
              {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>

            {onClose && (
              <button
                type="button"
                onClick={() => {
                  wrapAudio.dispose();
                  onClose();
                }}
                title="Close"
                className={cn(
                  'h-8 w-8 rounded-md border inline-flex items-center justify-center cursor-pointer transition-colors',
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-rose-600 hover:border-rose-600 hover:text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-rose-600 hover:border-rose-600 hover:text-white',
                )}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Story Canvas */}
      <main className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-4 sm:px-8 py-3 overflow-y-auto">
        {isLoadingYear ? (
          <div className="flex flex-col items-center gap-3 text-center">
            <Loader2 className="h-7 w-7 text-[#F47125] animate-spin" />
            <p className="text-base font-semibold">Mining your {data.year} patterns…</p>
          </div>
        ) : !data.hasData ? (
          <div className={cn('relative max-w-md w-full rounded-xl p-8 text-center space-y-4', cardSurface)}>
            <CornerBrackets dark={isDark} />
            <Sparkles className="h-8 w-8 text-[#F47125] mx-auto" />
            <h2 className="text-xl font-bold tracking-tight">No sales recorded in {data.year} yet</h2>
            <p className={cn('text-sm', mutedText)}>
              Record sales in POS to unlock your full Year Wrapped story and next-year growth blueprint.
            </p>
            {onClose && (
              <Button onClick={onClose} className="rounded-md bg-[#F47125] hover:bg-[#E05E14] text-white">
                Back to Dashboard
              </Button>
            )}
          </div>
        ) : (
          <div className="w-full max-w-4xl mx-auto">
            <AnimatePresence mode="wait" custom={direction}>
              {/* ════════════ SLIDE 0: COVER (WARM LINEN EDITORIAL) ════════════ */}
              {slide === 0 && (
                <motion.div
                  key="slide-0"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="py-4"
                >
                  <div className={cn('relative rounded-xl p-8 sm:p-12 text-center space-y-6', cardSurface)}>
                    <CornerBrackets />
                    <div className="inline-flex items-center gap-2 rounded-md bg-orange-50 border border-orange-200 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-[#F47125]">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{data.year} Year in Review</span>
                    </div>

                    <h1 className="text-3xl sm:text-5xl lg:text-6xl font-bold tracking-[-0.03em] text-slate-900 leading-[1.05] max-w-3xl mx-auto">
                      {data.businessName},{' '}
                      <span className="text-[#F47125]">here&apos;s what your numbers really said.</span>
                    </h1>

                    {ui.firstSale && (
                      <div className="max-w-xl mx-auto rounded-lg bg-[#F9F8F6] border border-slate-200 px-4 py-3 text-sm text-slate-700">
                        Your {data.year} kicked off on{' '}
                        <strong className="text-slate-900">{ui.firstSale.dateLabel}</strong> at{' '}
                        <strong className="text-slate-900">{ui.firstSale.timeLabel}</strong> with{' '}
                        <strong className="text-[#F47125]">{ui.firstSale.firstItemName}</strong>{' '}
                        ({displayMoney(ui.firstSale.amount)}). Here&apos;s everything that happened next.
                      </div>
                    )}

                    <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                      <Button
                        size="lg"
                        onClick={() => goToSlide(1, true)}
                        className="rounded-lg px-7 h-12 bg-[#F47125] hover:bg-[#E05E14] text-white font-semibold text-sm gap-2 shadow-sm"
                      >
                        <Volume2 className="h-4 w-4" />
                        <span>Unwrap {data.year} (With Sound)</span>
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700">
                        <Crown className="h-3.5 w-3.5 text-[#F47125]" />
                        Earned Persona: <strong className="text-slate-900">{data.persona.title}</strong>
                      </span>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 1: THE BREAKOUT & WHALE RECEIPT (DARK SLATE) ════════════ */}
              {slide === 1 && (
                <motion.div
                  key="slide-1"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-5 py-2"
                >
                  <div className="text-center space-y-2">
                    <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[#F47125]">
                      Total {data.year} Revenue
                    </p>
                    <div className="text-5xl sm:text-7xl font-extrabold tracking-[-0.04em] text-white">
                      <CountUpMoney
                        symbol={data.currencySymbol}
                        target={data.totalRevenue}
                        hidden={hideMoney}
                      />
                    </div>
                    {data.growthMultiplier && data.firstActiveMonth && data.peakMonth && (
                      <p className="text-sm text-emerald-400 font-semibold inline-flex items-center gap-1.5">
                        <TrendingUp className="h-4 w-4" />
                        {data.growthMultiplier.toFixed(1)}× growth surge from {data.firstActiveMonth.fullLabel} to {data.peakMonth.fullLabel}
                      </p>
                    )}
                  </div>

                  {/* Unique Stories: Biggest 30-Day Leap + The Whale Receipt */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className={cn('relative rounded-xl p-6 space-y-2.5', cardSurface)}>
                      <CornerBrackets dark />
                      <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-bold text-[#F47125]">
                        <Trophy className="h-3.5 w-3.5" />
                        Your Wildest Single Checkout
                      </span>
                      {ui.whaleReceipt ? (
                        <>
                          <p className="text-3xl font-bold tracking-tight tabular-nums text-white">
                            {displayMoney(ui.whaleReceipt.amount)}
                          </p>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            On <strong className="text-white">{ui.whaleReceipt.dateLabel}</strong>
                            {ui.whaleReceipt.customerName ? ` (${ui.whaleReceipt.customerName})` : ''}, one receipt cleared{' '}
                            <strong className="text-white">{ui.whaleReceipt.itemCount} units</strong> — that&apos;s{' '}
                            <strong className="text-[#F47125]">{ui.whaleReceipt.multipleOfAvg.toFixed(1)}×</strong> larger than your average basket.
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-slate-400">Complete more checkouts to unlock your record receipt.</p>
                      )}
                    </div>

                    <div className={cn('relative rounded-xl p-6 space-y-2.5', cardSurface)}>
                      <CornerBrackets dark />
                      <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-bold text-emerald-400">
                        <Zap className="h-3.5 w-3.5" />
                        Biggest 30-Day Leap
                      </span>
                      {ui.biggestMonthlyJump ? (
                        <>
                          <p className="text-3xl font-bold tracking-tight tabular-nums text-emerald-400">
                            +{ui.biggestMonthlyJump.jumpPct.toFixed(0)}%
                          </p>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            Between <strong className="text-white">{ui.biggestMonthlyJump.fromMonth}</strong> ({displayMoney(ui.biggestMonthlyJump.fromRev, true)}) and{' '}
                            <strong className="text-white">{ui.biggestMonthlyJump.toMonth}</strong> ({displayMoney(ui.biggestMonthlyJump.toRev, true)}) was your sharpest single-month acceleration of the entire year.
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-3xl font-bold tracking-tight tabular-nums text-white">
                            {data.grossMarginPct.toFixed(1)}%
                          </p>
                          <p className="text-xs text-slate-300">
                            Blended gross margin across {data.totalOrders.toLocaleString()} orders ({displayMoney(data.grossProfit, true)} gross profit).
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 2: MONTHLY CURVE + PAYDAY EFFECT (WARM LINEN) ════════════ */}
              {slide === 2 && (
                <motion.div
                  key="slide-2"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-5 py-2"
                >
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                    <div>
                      <p className="text-xs uppercase tracking-widest font-bold text-[#F47125]">
                        Monthly Pattern &amp; Payday Pulse
                      </p>
                      <h2 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-slate-900 mt-1">
                        {data.peakMonth
                          ? `${data.peakMonth.fullLabel} was your #1 month (${displayMoney(data.peakMonth.revenue, true)})`
                          : 'Your monthly cadence'}
                      </h2>
                    </div>
                    {data.postPeakDipPct && data.postPeakDipPct >= 8 && data.peakMonth && (
                      <span className="inline-flex items-center rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-semibold text-amber-800 shrink-0">
                        Post-{data.peakMonth.label} dip: -{data.postPeakDipPct.toFixed(0)}%
                      </span>
                    )}
                  </div>

                  {/* Clean Zeneva Monthly Bar Chart */}
                  <div className={cn('relative rounded-xl p-5 sm:p-6', cardSurface)}>
                    <CornerBrackets />
                    <div className="grid grid-cols-12 gap-1.5 sm:gap-2.5 items-end h-48 sm:h-56 pt-7">
                      {data.months.map((m, idx) => {
                        const isPeak = data.peakMonth?.monthIndex === m.monthIndex;
                        const heightPct = m.revenue > 0 ? Math.max(8, (m.revenue / maxMonthRev) * 100) : 3;
                        return (
                          <div key={m.label} className="flex flex-col items-center justify-end h-full gap-1.5 relative">
                            {isPeak && (
                              <span className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-[#0F172A] px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                                Peak
                              </span>
                            )}
                            <motion.div
                              initial={{ height: 0 }}
                              animate={{ height: `${heightPct}%` }}
                              transition={{ delay: 0.08 + idx * 0.04, type: 'spring', stiffness: 160, damping: 18 }}
                              title={`${m.fullLabel}: ${displayMoney(m.revenue)}`}
                              className={cn(
                                'w-full rounded-t-md',
                                isPeak
                                  ? 'bg-[#F47125]'
                                  : m.revenue > 0
                                    ? 'bg-[#F47125]/70 hover:bg-[#F47125]'
                                    : 'bg-slate-200',
                              )}
                            />
                            <span
                              className={cn(
                                'text-[10px] sm:text-xs font-medium',
                                isPeak ? 'text-[#F47125] font-bold' : 'text-slate-500',
                              )}
                            >
                              {m.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Unique Payday Effect + Weekend vs Weekday */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className={cn('relative rounded-xl p-5 space-y-1.5', cardSurface)}>
                      <CornerBrackets />
                      <p className="text-[11px] uppercase tracking-wider font-bold text-[#F47125] flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5" />
                        The Payday Effect (25th – 5th)
                      </p>
                      {ui.paydayEffect ? (
                        <>
                          <p className="text-xl font-bold text-slate-900">
                            {ui.paydayEffect.liftPct >= 0
                              ? `+${ui.paydayEffect.liftPct.toFixed(0)}% higher daily sales`
                              : `${Math.abs(ui.paydayEffect.liftPct).toFixed(0)}% stronger mid-month`}
                          </p>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            Payday window avg: <strong>{displayMoney(ui.paydayEffect.paydayDailyAvg, true)}/day</strong> vs mid-month{' '}
                            <strong>{displayMoney(ui.paydayEffect.midMonthDailyAvg, true)}/day</strong>.{' '}
                            {ui.paydayEffect.liftPct >= 10
                              ? 'Always restock fast movers by the 23rd.'
                              : 'Your demand stays steady across the entire month.'}
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-slate-600">
                          Your strongest day of the week is <strong>{data.busiestDayOfWeek?.name || '—'}</strong> (
                          {data.busiestDayOfWeek?.sharePct.toFixed(0) || 0}% of sales).
                        </p>
                      )}
                    </div>

                    <div className={cn('relative rounded-xl p-5 space-y-1.5', cardSurface)}>
                      <CornerBrackets />
                      <p className="text-[11px] uppercase tracking-wider font-bold text-slate-700 flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-[#F47125]" />
                        Weekday vs. Weekend Rhythm
                      </p>
                      {ui.weekendVsWeekday ? (
                        <>
                          <p className="text-xl font-bold text-slate-900">
                            {ui.weekendVsWeekday.weekdaySharePct.toFixed(0)}% Weekdays ·{' '}
                            {ui.weekendVsWeekday.weekendSharePct.toFixed(0)}% Weekends
                          </p>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            Power day: <strong>{data.busiestDayOfWeek?.name || '—'}</strong> · Peak rush hour:{' '}
                            <strong>{data.peakHourWindow?.label || '—'}</strong>.
                          </p>
                        </>
                      ) : null}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 3: YOUR STORE'S HIDDEN CLOCK (WARM LINEN) ════════════ */}
              {slide === 3 && (
                <motion.div
                  key="slide-3"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-5 py-2"
                >
                  <div>
                    <p className="text-xs uppercase tracking-widest font-bold text-[#F47125]">
                      Behind The Counter · Hidden Time Stats
                    </p>
                    <h2 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-slate-900 mt-1">
                      The hours nobody else noticed.
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Earliest Open */}
                    <div className={cn('relative rounded-xl p-6 space-y-2', cardSurface)}>
                      <CornerBrackets />
                      <div className="w-10 h-10 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center mb-3">
                        <Sun className="h-5 w-5" />
                      </div>
                      <p className="text-[11px] uppercase tracking-wider font-bold text-slate-500">
                        Earliest Checkout of {data.year}
                      </p>
                      <p className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                        {ui.earliestSale?.timeLabel || '—'}
                      </p>
                      <p className="text-xs text-slate-600">
                        {ui.earliestSale ? `Recorded on ${ui.earliestSale.dateLabel} — beating the morning rush.` : '—'}
                      </p>
                    </div>

                    {/* Latest Grind */}
                    <div className={cn('relative rounded-xl p-6 space-y-2', cardSurface)}>
                      <CornerBrackets />
                      <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center mb-3">
                        <Moon className="h-5 w-5" />
                      </div>
                      <p className="text-[11px] uppercase tracking-wider font-bold text-slate-500">
                        Latest Checkout of {data.year}
                      </p>
                      <p className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                        {ui.latestSale?.timeLabel || '—'}
                      </p>
                      <p className="text-xs text-slate-600">
                        {ui.latestSale ? `Still closing sales on ${ui.latestSale.dateLabel}.` : '—'}
                      </p>
                    </div>

                    {/* Busiest Single 60 Minutes Ever */}
                    <div className={cn('relative rounded-xl p-6 space-y-2', cardSurface)}>
                      <CornerBrackets />
                      <div className="w-10 h-10 rounded-lg bg-orange-100 text-[#F47125] flex items-center justify-center mb-3">
                        <Zap className="h-5 w-5" />
                      </div>
                      <p className="text-[11px] uppercase tracking-wider font-bold text-[#F47125]">
                        Your Fastest 60 Minutes Ever
                      </p>
                      {ui.busiestSingleHour ? (
                        <>
                          <p className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                            {ui.busiestSingleHour.orders} checkouts in 1 hour
                          </p>
                          <p className="text-xs text-slate-600">
                            On <strong>{ui.busiestSingleHour.dateLabel}</strong> ({ui.busiestSingleHour.hourLabel}), bringing in{' '}
                            <strong>{displayMoney(ui.busiestSingleHour.revenue, true)}</strong> — roughly 1 checkout every{' '}
                            <strong>{Math.max(1, Math.round(60 / ui.busiestSingleHour.orders))} mins</strong>.
                          </p>
                        </>
                      ) : (
                        <p className="text-sm text-slate-600">
                          Peak rush window: <strong>{data.peakHourWindow?.label || '—'}</strong>
                        </p>
                      )}
                    </div>

                    {/* Longest Unbroken Streak */}
                    <div className={cn('relative rounded-xl p-6 space-y-2', cardSurface)}>
                      <CornerBrackets />
                      <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center mb-3">
                        <Flame className="h-5 w-5" />
                      </div>
                      <p className="text-[11px] uppercase tracking-wider font-bold text-emerald-700">
                        Longest Unbroken Selling Streak
                      </p>
                      <p className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                        {data.longestStreakDays} days straight
                      </p>
                      <p className="text-xs text-slate-600">
                        Total active trading days: <strong>{data.activeDays} days</strong> · Biggest single day:{' '}
                        <strong>
                          {data.biggestSingleDay ? `${displayMoney(data.biggestSingleDay.revenue, true)} (${data.biggestSingleDay.dateLabel})` : '—'}
                        </strong>
                      </p>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 4: SECRET PRODUCT PATTERNS (DARK SLATE) ════════════ */}
              {slide === 4 && (
                <motion.div
                  key="slide-4"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-5 py-2"
                >
                  <div>
                    <p className="text-xs uppercase tracking-widest font-bold text-[#F47125]">
                      Hidden Product Intelligence
                    </p>
                    <h2 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-white mt-1">
                      Combos &amp; quiet profit makers you won&apos;t see on a normal report.
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* The Unstoppable Duo */}
                    <div className={cn('relative rounded-xl p-6 space-y-3', cardSurface)}>
                      <CornerBrackets dark />
                      <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-bold text-[#F47125]">
                        <Link2 className="h-3.5 w-3.5" />
                        The Unstoppable Duo (Basket Pair)
                      </span>
                      {ui.powerDuo ? (
                        <>
                          <div className="space-y-1">
                            <p className="text-lg font-bold text-white leading-snug">
                              {ui.powerDuo.productA}
                            </p>
                            <p className="text-xs font-bold text-[#F47125]">+ paired together with</p>
                            <p className="text-lg font-bold text-white leading-snug">
                              {ui.powerDuo.productB}
                            </p>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed pt-1">
                            Bought together on <strong className="text-white">{ui.powerDuo.pairCount} receipts</strong> in {data.year}. Place them side-by-side or bundle them in {data.year + 1}!
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Your #1 volume item was <strong className="text-white">{data.topProductByUnits?.name || '—'}</strong> ({data.topProductByUnits?.units.toLocaleString() || 0} units).
                        </p>
                      )}
                    </div>

                    {/* The Hidden Margin Gem */}
                    <div className={cn('relative rounded-xl p-6 space-y-3', cardSurface)}>
                      <CornerBrackets dark />
                      <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-bold text-emerald-400">
                        <Gem className="h-3.5 w-3.5" />
                        Your Quietest High-Margin Gem
                      </span>
                      {ui.hiddenMarginGem ? (
                        <>
                          <p className="text-xl font-bold text-white leading-snug">
                            {ui.hiddenMarginGem.name}
                          </p>
                          <div className="flex items-baseline gap-3">
                            <span className="text-3xl font-extrabold text-emerald-400 tabular-nums">
                              {ui.hiddenMarginGem.marginPct.toFixed(0)}% margin
                            </span>
                            <span className="text-xs text-slate-300 tabular-nums">
                              {displayMoney(ui.hiddenMarginGem.profit, true)} profit
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            Not in your Top 2 by volume, yet quietly earned one of the highest profit margins in your entire store across {ui.hiddenMarginGem.units.toLocaleString()} units. Put it front and center!
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Add cost prices to your catalog items so Zeneva can uncover your hidden high-margin profit gems.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Compact Top 5 Concentration Strip */}
                  <div className={cn('relative rounded-xl p-5', cardSurface)}>
                    <CornerBrackets dark />
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Top 5 Revenue Concentration
                      </span>
                      <span className="text-xs font-bold text-[#F47125]">
                        {data.top5RevenueSharePct.toFixed(0)}% of your entire year
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                      {data.topProductsByRevenue.map((p, idx) => (
                        <div key={`${p.productId}-${idx}`} className="rounded-md bg-slate-800/80 border border-slate-700 p-2.5">
                          <span className="text-[10px] font-mono font-bold text-[#F47125]">#0{idx + 1}</span>
                          <p className="text-xs font-semibold text-white truncate mt-0.5">{p.name}</p>
                          <p className="text-[11px] text-slate-400 tabular-nums mt-1">
                            {displayMoney(p.revenue, true)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 5: PEOPLE & PAYMENT HABITS (WARM LINEN) ════════════ */}
              {slide === 5 && (
                <motion.div
                  key="slide-5"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-5 py-2"
                >
                  <div>
                    <p className="text-xs uppercase tracking-widest font-bold text-[#F47125]">
                      Customers, Team &amp; Payments
                    </p>
                    <h2 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-slate-900 mt-1">
                      Who powered your {data.year}.
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className={cn('relative rounded-xl p-6 space-y-2', cardSurface)}>
                      <CornerBrackets />
                      <span className="text-[11px] uppercase tracking-wider font-bold text-[#F47125] flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5" />
                        #1 Most Loyal Customer
                      </span>
                      <h3 className="text-2xl font-bold text-slate-900 truncate">
                        {data.topCustomer?.name || 'Walk-in Buyers'}
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {data.topCustomer
                          ? `Shopped ${data.topCustomer.orders} times for ${displayMoney(data.topCustomer.spent, true)}. Overall tracked repeat rate: ${data.repeatCustomerRatePct.toFixed(0)}%.`
                          : 'Link customer profiles at POS to unlock loyalty tracking & automated VIP alerts.'}
                      </p>
                    </div>

                    <div className={cn('relative rounded-xl p-6 space-y-2', cardSurface)}>
                      <CornerBrackets />
                      <span className="text-[11px] uppercase tracking-wider font-bold text-slate-600 flex items-center gap-1.5">
                        <Award className="h-3.5 w-3.5 text-[#F47125]" />
                        Counter MVP
                      </span>
                      <h3 className="text-2xl font-bold text-slate-900 truncate">
                        {data.topCashier?.name || data.businessName}
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {data.topCashier
                          ? `Completed ${data.topCashier.orders.toLocaleString()} orders totaling ${displayMoney(data.topCashier.revenue, true)}.`
                          : `${data.totalOrders.toLocaleString()} orders processed smoothly across ${data.activeDays} days.`}
                      </p>
                    </div>
                  </div>

                  <div className={cn('relative rounded-xl p-6 space-y-3', cardSurface)}>
                    <CornerBrackets />
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                        How Customers Paid
                      </span>
                      {data.paymentMix[0] && (
                        <span className="text-xs font-bold text-[#F47125]">
                          #1: {data.paymentMix[0].method} ({data.paymentMix[0].sharePct.toFixed(0)}%)
                        </span>
                      )}
                    </div>
                    <div className="h-3.5 rounded-sm overflow-hidden flex bg-slate-100">
                      {data.paymentMix.slice(0, 5).map((pm, idx) => {
                        const colors = ['bg-[#F47125]', 'bg-slate-800', 'bg-emerald-600', 'bg-amber-500', 'bg-slate-400'];
                        return (
                          <div
                            key={pm.method}
                            style={{ width: `${pm.sharePct}%` }}
                            className={cn('h-full', colors[idx % colors.length])}
                          />
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap gap-4 pt-1">
                      {data.paymentMix.slice(0, 5).map((pm, idx) => {
                        const dots = ['bg-[#F47125]', 'bg-slate-800', 'bg-emerald-600', 'bg-amber-500', 'bg-slate-400'];
                        return (
                          <div key={pm.method} className="inline-flex items-center gap-2 text-xs text-slate-700">
                            <span className={cn('h-2.5 w-2.5 rounded-sm', dots[idx % dots.length])} />
                            <span className="font-semibold">{pm.method}</span>
                            <span className="text-slate-500 tabular-nums">
                              {pm.sharePct.toFixed(0)}% ({displayMoney(pm.amount, true)})
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 6: THE 2027 BILLION BLUEPRINT (DARK SLATE) ════════════ */}
              {slide === 6 && (
                <motion.div
                  key="slide-6"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-4 py-1"
                >
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-emerald-400">
                        <Rocket className="h-3.5 w-3.5" />
                        {blueprint.targetYear} Growth Blueprint
                      </span>
                      <h2 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-white mt-1">
                        Your exact path to{' '}
                        <span className="text-[#F47125]">{blueprint.targetLabel}</span>
                      </h2>
                    </div>

                    {data.suggestedTargets.length > 1 && (
                      <div className="inline-flex items-center gap-1 rounded-md bg-slate-900 border border-slate-700 p-1 shrink-0 self-start sm:self-auto">
                        {data.suggestedTargets.map((t) => (
                          <button
                            key={t.value}
                            type="button"
                            onClick={() => setSelectedTarget(t.value)}
                            className={cn(
                              'px-3 py-1 rounded text-xs font-bold cursor-pointer transition-colors',
                              selectedTarget === t.value
                                ? 'bg-[#F47125] text-white'
                                : 'text-slate-400 hover:text-white',
                            )}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Progress Track */}
                  <div className="rounded-lg bg-slate-900 border border-slate-700 p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">
                        {data.year} Actual:{' '}
                        <strong className="text-white">{displayMoney(data.totalRevenue, true)}</strong>
                      </span>
                      <span className="font-bold text-emerald-400 tabular-nums">
                        {blueprint.multipleNeeded.toFixed(1)}× → {blueprint.targetLabel}
                      </span>
                    </div>
                    <div className="h-2 rounded-sm bg-slate-800 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{
                          width: `${Math.min(100, Math.max(6, (data.totalRevenue / blueprint.targetRevenue) * 100))}%`,
                        }}
                        transition={{ duration: 0.7 }}
                        className="h-full bg-[#F47125]"
                      />
                    </div>
                  </div>

                  {/* 4 Pattern-Backed Plays */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {blueprint.plays.map((play) => (
                      <div key={play.id} className={cn('relative rounded-xl p-4 sm:p-5 space-y-1.5', cardSurface)}>
                        <CornerBrackets dark />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] uppercase tracking-widest font-bold text-slate-400">
                            {play.eyebrow}
                          </span>
                          <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-bold text-emerald-400 tabular-nums shrink-0">
                            {hideMoney && play.id !== 'daily-target' ? 'High Impact' : play.impactLabel}
                          </span>
                        </div>
                        <h3 className="font-bold text-base text-white leading-snug">{play.title}</h3>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          {hideMoney
                            ? 'Turn off Hide ₦ above to reveal exact currency impact.'
                            : play.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 7: SHAREABLE ZENEVA EDITORIAL POSTER (WARM LINEN) ════════════ */}
              {slide === 7 && (
                <motion.div
                  key="slide-7"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center py-2"
                >
                  {/* Exportable Zeneva Brand Poster */}
                  <div className="md:col-span-6 flex justify-center">
                    <div
                      ref={posterRef}
                      className="relative w-full max-w-[335px] rounded-xl border-2 border-dashed border-slate-300 bg-[#F9F8F6] p-6 text-slate-900 shadow-lg"
                    >
                      <CornerBrackets />

                      <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2">
                          <span className="h-7 w-7 rounded-md bg-[#F47125] text-white font-bold text-xs flex items-center justify-center">
                            Z
                          </span>
                          <span className="text-[11px] font-bold uppercase tracking-widest text-slate-600">
                            Zeneva Wrapped
                          </span>
                        </div>
                        <span className="rounded bg-[#0F172A] px-2 py-0.5 text-[10px] font-bold text-white">
                          {data.year}
                        </span>
                      </div>

                      <h3 className="text-xl font-bold tracking-tight text-slate-900 truncate">
                        {data.businessName}
                      </h3>
                      <p className="text-xs font-semibold text-[#F47125] mt-0.5 flex items-center gap-1">
                        <Crown className="h-3.5 w-3.5" />
                        {data.persona.title}
                      </p>

                      {/* Obsidian Hero Metric Box */}
                      <div className="mt-4 rounded-lg bg-[#0F172A] text-white p-4">
                        <p className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">
                          {hideMoney ? 'Peak Growth Velocity' : `${data.year} Total Sales`}
                        </p>
                        <p className="text-3xl font-extrabold tracking-tight mt-0.5 tabular-nums">
                          {hideMoney
                            ? data.growthMultiplier
                              ? `${data.growthMultiplier.toFixed(1)}× Surge`
                              : `${data.totalOrders.toLocaleString()} Orders`
                            : formatWrapMoney(data.currencySymbol, data.totalRevenue, true)}
                        </p>
                        {/* 12-Month Sparkline */}
                        <div className="grid grid-cols-12 gap-1 items-end h-11 mt-3">
                          {data.months.map((m) => {
                            const isPeak = data.peakMonth?.monthIndex === m.monthIndex;
                            const h = m.revenue > 0 ? Math.max(14, (m.revenue / maxMonthRev) * 100) : 8;
                            return (
                              <div
                                key={m.label}
                                style={{ height: `${h}%` }}
                                className={cn(
                                  'rounded-t-[2px]',
                                  isPeak ? 'bg-[#F47125]' : m.revenue > 0 ? 'bg-[#F47125]/65' : 'bg-slate-700',
                                )}
                              />
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 mt-3">
                        <div className="rounded-lg bg-white border border-slate-200 p-3">
                          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-semibold">Orders</p>
                          <p className="font-bold text-base tabular-nums text-slate-900">
                            {data.totalOrders.toLocaleString()}
                          </p>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200 p-3">
                          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-semibold">Peak Month</p>
                          <p className="font-bold text-base truncate text-[#F47125]">
                            {data.peakMonth?.fullLabel || '—'}
                          </p>
                        </div>
                        {ui.powerDuo ? (
                          <div className="rounded-lg bg-white border border-slate-200 p-3 col-span-2">
                            <p className="text-[9px] uppercase tracking-wider text-slate-500 font-semibold">
                              Top Combo ({ui.powerDuo.pairCount}× together)
                            </p>
                            <p className="font-semibold text-xs truncate text-slate-900 mt-0.5">
                              {ui.powerDuo.productA} + {ui.powerDuo.productB}
                            </p>
                          </div>
                        ) : (
                          <div className="rounded-lg bg-white border border-slate-200 p-3 col-span-2">
                            <p className="text-[9px] uppercase tracking-wider text-slate-500 font-semibold">#1 Best Seller</p>
                            <p className="font-semibold text-xs truncate text-slate-900 mt-0.5">
                              {data.topProductsByRevenue[0]?.name || '—'}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="mt-4 pt-3 border-t border-dashed border-slate-300 flex items-center justify-between text-[10px]">
                        <span className="flex items-center gap-1 text-emerald-700 font-bold">
                          <Target className="h-3 w-3" />
                          {blueprint.targetYear} Goal: {blueprint.targetLabel}
                        </span>
                        <span className="text-slate-500 font-semibold">zeneva.space</span>
                      </div>
                    </div>
                  </div>

                  {/* Share & Download Controls */}
                  <div className="md:col-span-6 space-y-5 text-center md:text-left">
                    <div className="space-y-2">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-orange-50 border border-orange-200 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#F47125]">
                        <Sparkles className="h-3.5 w-3.5" />
                        Ready to Share
                      </span>
                      <h2 className="text-3xl font-bold tracking-[-0.03em] text-slate-900">
                        Share your {data.year} Wrap
                      </h2>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        Export your high-resolution Zeneva card for WhatsApp Status, Instagram, or LinkedIn. Use <strong>Hide ₦</strong> in the top bar anytime to mask exact figures.
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                      <Button
                        size="lg"
                        onClick={handleDownloadPoster}
                        disabled={isExportingPoster}
                        className="rounded-lg bg-[#F47125] hover:bg-[#E05E14] text-white font-semibold gap-2 flex-1"
                      >
                        {isExportingPoster ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        Download PNG Poster
                      </Button>

                      <Button
                        size="lg"
                        variant="outline"
                        onClick={handleShareWhatsApp}
                        className="rounded-lg bg-white border-slate-300 text-slate-900 hover:border-[#F47125] font-semibold gap-2 flex-1"
                      >
                        <Share2 className="h-4 w-4 text-[#F47125]" />
                        Share to WhatsApp
                      </Button>
                    </div>

                    <button
                      type="button"
                      onClick={() => goToSlide(0)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
                    >
                      Replay {data.year} Wrapped
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </main>

      {/* Bottom Dock */}
      {data.hasData && !isLoadingYear && (
        <footer className="relative z-20 px-4 sm:px-8 pb-5 pt-2 shrink-0 max-w-4xl w-full mx-auto flex items-center justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={slide === 0}
            onClick={prevSlide}
            className={cn(
              'rounded-md px-3.5 gap-1',
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800 hover:text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400',
            )}
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Back</span>
          </Button>

          <span className={cn('text-xs font-mono tabular-nums', mutedText)}>
            {slide + 1} / {SLIDE_COUNT}
          </span>

          <Button
            type="button"
            size="sm"
            disabled={slide === SLIDE_COUNT - 1}
            onClick={nextSlide}
            className="rounded-md px-4 gap-1 bg-[#F47125] hover:bg-[#E05E14] text-white font-semibold"
          >
            <span>
              {slide === 5 ? `See ${data.year + 1} Plan` : slide === 6 ? 'Get Poster' : 'Next'}
            </span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </footer>
      )}
    </div>
  );
}
