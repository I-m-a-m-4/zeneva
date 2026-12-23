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
  Loader2,
  Package,
  Pause,
  Play,
  Rocket,
  Share2,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  computeNextYearBlueprint,
  formatWrapMoney,
  type YearWrapData,
} from '@/lib/year-wrap';

interface YearWrapExperienceProps {
  data: YearWrapData;
  availableYears?: number[];
  onYearChange?: (year: number) => void;
  isLoadingYear?: boolean;
  onClose?: () => void;
}

const SLIDE_COUNT = 7;
const AUTO_ADVANCE_MS = 7800;

const SLIDE_BACKGROUNDS: string[] = [
  // 0: Cover — Obsidian + Tangerine Aurora
  'from-[#09090D] via-[#171110] to-[#0B0B10]',
  // 1: Big Money Reveal — Deep Ember & Copper
  'from-[#120A07] via-[#1C0F0A] to-[#09090D]',
  // 2: Monthly Surge Chart — Warm Charcoal + Orange
  'from-[#0C0B0E] via-[#1A1310] to-[#0B0D12]',
  // 3: MVP Products — Velvet Plum & Gold
  'from-[#110B18] via-[#1A1024] to-[#09090F]',
  // 4: VIPs & Team — Midnight Indigo
  'from-[#090E1A] via-[#0F172A] to-[#080B12]',
  // 5: 2027 Billion Blueprint — Deep Executive Emerald
  'from-[#051410] via-[#0A221B] to-[#070D0C]',
  // 6: Shareable Poster Finale — Studio Obsidian
  'from-[#0A0A0E] via-[#161210] to-[#09090C]',
];

function playSoftTransitionTone(stepIndex: number) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const t = ctx.currentTime;
    const notes = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25, 783.99];
    const freq = notes[stepIndex % notes.length];
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.055, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.26);
    setTimeout(() => ctx.close().catch(() => {}), 400);
  } catch {}
}

function CountUpMoney({
  symbol,
  target,
  compact = false,
  hidden = false,
  durationMs = 1350,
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
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setVal(target);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs, hidden]);

  if (hidden) {
    return <span className="tracking-widest opacity-85">{symbol}••••••</span>;
  }
  return <span className="tabular-nums">{formatWrapMoney(symbol, val, compact)}</span>;
}

function CountUpInt({ target, durationMs = 1100 }: { target: number; durationMs?: number }) {
  const [val, setVal] = React.useState(0);
  React.useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 4);
      setVal(Math.round(target * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
      else setVal(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return <span className="tabular-nums">{val.toLocaleString()}</span>;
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
  const [isPaused, setIsPaused] = React.useState(false);
  const [soundEnabled, setSoundEnabled] = React.useState(false);
  const [hideMoney, setHideMoney] = React.useState(false);
  const [selectedTarget, setSelectedTarget] = React.useState<number>(data.defaultTargetRevenue);
  const [isExportingPoster, setIsExportingPoster] = React.useState(false);
  const [progressKey, setProgressKey] = React.useState(0);
  const posterRef = React.useRef<HTMLDivElement | null>(null);
  const touchStartXRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    setSelectedTarget(data.defaultTargetRevenue);
    setSlide(0);
    setProgressKey((k) => k + 1);
  }, [data.year, data.defaultTargetRevenue]);

  const blueprint = React.useMemo(
    () => computeNextYearBlueprint(data, selectedTarget),
    [data, selectedTarget],
  );

  const goToSlide = React.useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(SLIDE_COUNT - 1, next));
      if (clamped === slide) return;
      setDirection(clamped > slide ? 1 : -1);
      setSlide(clamped);
      setProgressKey((k) => k + 1);
      if (soundEnabled) playSoftTransitionTone(clamped);
    },
    [slide, soundEnabled],
  );

  const nextSlide = React.useCallback(() => {
    if (slide < SLIDE_COUNT - 1) goToSlide(slide + 1);
  }, [slide, goToSlide]);

  const prevSlide = React.useCallback(() => {
    if (slide > 0) goToSlide(slide - 1);
  }, [slide, goToSlide]);

  // Auto-advance slides 0..4 (YouTube Recap rhythm); stop on Blueprint (5) & Poster (6) so user explores freely
  React.useEffect(() => {
    if (isPaused || isLoadingYear || !data.hasData || slide >= 5) return;
    const id = setTimeout(() => {
      nextSlide();
    }, AUTO_ADVANCE_MS);
    return () => clearTimeout(id);
  }, [slide, isPaused, isLoadingYear, data.hasData, nextSlide, progressKey]);

  // Keyboard shortcuts
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') nextSlide();
      else if (e.key === 'ArrowLeft') prevSlide();
      else if (e.key === ' ') {
        e.preventDefault();
        setIsPaused((p) => !p);
      } else if (e.key === 'Escape' && onClose) {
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
        backgroundColor: '#0A0A0E',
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
        description: 'Ready to post on WhatsApp Status, Instagram Stories, or LinkedIn!',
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
      : `💰 Revenue: ${formatWrapMoney(data.currencySymbol, data.totalRevenue, true)}\n`;
    const growthLine = data.growthMultiplier
      ? `🚀 Peak Growth: ${data.growthMultiplier.toFixed(1)}× surge (${data.firstActiveMonth?.label} → ${data.peakMonth?.label})\n`
      : '';
    const msg =
      `✨ *${data.businessName} — ${data.year} Year Wrapped on Zeneva*\n\n` +
      `🏆 Persona: *${data.persona.title}*\n` +
      revLine +
      growthLine +
      `🛒 ${data.totalOrders.toLocaleString()} orders · ${data.totalUnitsSold.toLocaleString()} units sold\n` +
      (data.peakMonth ? `🔥 Biggest Month: ${data.peakMonth.fullLabel}\n` : '') +
      (data.topProductsByRevenue[0] ? `⭐ #1 Best Seller: ${data.topProductsByRevenue[0].name}\n` : '') +
      `\n🎯 Next goal (${data.year + 1}): ${blueprint.targetLabel}!\nPowered by Zeneva POS — https://zeneva.space`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const maxMonthRev = Math.max(...data.months.map((m) => m.revenue), 1);

  const slideVariants = {
    enter: (dir: number) => ({
      opacity: 0,
      x: dir > 0 ? 48 : -48,
      scale: 0.985,
    }),
    center: {
      opacity: 1,
      x: 0,
      scale: 1,
      transition: { duration: 0.42, ease: [0.22, 1, 0.36, 1] as const },
    },
    exit: (dir: number) => ({
      opacity: 0,
      x: dir > 0 ? -48 : 48,
      scale: 0.985,
      transition: { duration: 0.28, ease: [0.4, 0, 1, 1] as const },
    }),
  };

  return (
    <div
      className={cn(
        'fixed inset-0 z-[80] flex flex-col text-white overflow-hidden select-none bg-gradient-to-br transition-colors duration-700 font-dm-sans',
        SLIDE_BACKGROUNDS[slide] || SLIDE_BACKGROUNDS[0],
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
      {/* Animated Cinematic Ambient Orbs + Subtle Film Grain Grid */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <motion.div
          animate={{
            x: [0, 40, -25, 0],
            y: [0, -30, 25, 0],
            scale: [1, 1.15, 0.95, 1],
          }}
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
          className={cn(
            'absolute -top-32 -left-24 h-[460px] w-[460px] rounded-full blur-[130px] opacity-35',
            slide === 5
              ? 'bg-emerald-500'
              : slide === 3
                ? 'bg-purple-500'
                : slide === 4
                  ? 'bg-sky-500'
                  : 'bg-[#F47125]',
          )}
        />
        <motion.div
          animate={{
            x: [0, -35, 30, 0],
            y: [0, 35, -20, 0],
          }}
          transition={{ duration: 19, repeat: Infinity, ease: 'easeInOut' }}
          className={cn(
            'absolute -bottom-40 -right-24 h-[520px] w-[520px] rounded-full blur-[140px] opacity-25',
            slide === 5 ? 'bg-amber-400' : 'bg-amber-500',
          )}
        />
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'radial-gradient(rgba(255,255,255,0.6) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
      </div>

      {/* Top Story Progress Bars & Controls */}
      <header className="relative z-20 px-4 sm:px-8 pt-4 pb-2 shrink-0 max-w-5xl w-full mx-auto">
        {/* Segmented Progress Track */}
        <div className="grid grid-cols-7 gap-1.5 mb-3.5">
          {Array.from({ length: SLIDE_COUNT }).map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => goToSlide(i)}
              aria-label={`Go to slide ${i + 1}`}
              className="h-1.5 rounded-full bg-white/15 overflow-hidden cursor-pointer group"
            >
              {i < slide ? (
                <div className="h-full w-full bg-[#F47125]" />
              ) : i === slide ? (
                slide >= 5 || isPaused || isLoadingYear || !data.hasData ? (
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
              ) : (
                <div className="h-full w-0 group-hover:w-full bg-white/30 transition-all" />
              )}
            </button>
          ))}
        </div>

        {/* Brand + Controls Bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-8 w-8 rounded-xl bg-[#F47125] text-white font-bricolage font-bold text-sm flex items-center justify-center shadow-lg shadow-orange-500/25 shrink-0">
              Z
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold tracking-tight truncate">
                {data.businessName}
              </p>
              <p className="text-[10px] uppercase tracking-widest text-white/55 font-semibold">
                Zeneva Wrapped · {data.year}
              </p>
            </div>

            {availableYears.length > 1 && onYearChange && (
              <div className="hidden sm:inline-flex items-center gap-1 ml-2 rounded-full bg-white/10 p-0.5 border border-white/10">
                {availableYears.map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => onYearChange(yr)}
                    className={cn(
                      'px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer',
                      yr === data.year
                        ? 'bg-[#F47125] text-white'
                        : 'text-white/65 hover:text-white',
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
              title={hideMoney ? 'Show exact amounts' : 'Hide exact amounts for public sharing'}
              className={cn(
                'h-8 px-2.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                hideMoney
                  ? 'bg-[#F47125] border-[#F47125] text-white'
                  : 'bg-white/10 border-white/15 text-white/80 hover:bg-white/15',
              )}
            >
              {hideMoney ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{hideMoney ? 'Amounts Hidden' : 'Privacy Mode'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPaused((p) => !p)}
              title={isPaused ? 'Resume auto-play' : 'Pause'}
              className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 inline-flex items-center justify-center cursor-pointer"
            >
              {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'Mute sound' : 'Enable sound'}
              className="h-8 w-8 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 inline-flex items-center justify-center cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                title="Close Year Wrapped"
                className="h-8 w-8 rounded-full bg-white/10 hover:bg-rose-500/80 border border-white/15 inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Story Stage */}
      <main className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-4 sm:px-10 py-4 overflow-y-auto">
        {isLoadingYear ? (
          <div className="flex flex-col items-center justify-center gap-4 text-center">
            <div className="h-14 w-14 rounded-2xl bg-[#F47125]/20 border border-[#F47125]/40 flex items-center justify-center">
              <Loader2 className="h-7 w-7 text-[#F47125] animate-spin" />
            </div>
            <div>
              <p className="font-bricolage text-xl font-bold">Building your {data.year} Story…</p>
              <p className="text-xs text-white/60 mt-1">
                Crunching all 12 months of sales, best sellers, and growth patterns
              </p>
            </div>
          </div>
        ) : !data.hasData ? (
          <div className="max-w-md text-center space-y-4 bg-white/5 border border-white/15 rounded-3xl p-8 backdrop-blur-xl">
            <Sparkles className="h-10 w-10 text-[#F47125] mx-auto" />
            <h2 className="font-bricolage text-2xl font-bold">
              No sales recorded in {data.year} yet
            </h2>
            <p className="text-sm text-white/65">
              Once your counter logs sales for {data.year}, your full cinematic Year Wrapped and next-year growth blueprint will unlock automatically.
            </p>
            {onClose && (
              <Button onClick={onClose} className="bg-[#F47125] hover:bg-[#E05E14] text-white">
                Back to Zeneva
              </Button>
            )}
          </div>
        ) : (
          <div className="w-full max-w-4xl mx-auto">
            <AnimatePresence mode="wait" custom={direction}>
              {/* ════════════ SLIDE 0: COVER INTRO ════════════ */}
              {slide === 0 && (
                <motion.div
                  key="slide-0"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="text-center flex flex-col items-center justify-center py-6 space-y-6"
                >
                  <motion.div
                    initial={{ scale: 0.7, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: 0.1, type: 'spring', stiffness: 200 }}
                    className="inline-flex items-center gap-2 rounded-full bg-[#F47125]/15 border border-[#F47125]/40 px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-[#FF9B62]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{data.year} Business Recap</span>
                  </motion.div>

                  <motion.h1
                    initial={{ y: 24, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    transition={{ delay: 0.18, duration: 0.55 }}
                    className="font-bricolage text-4xl sm:text-6xl lg:text-7xl font-bold tracking-tight leading-[0.98] max-w-3xl"
                  >
                    {data.businessName},{' '}
                    <span className="bg-gradient-to-r from-[#F47125] via-amber-300 to-orange-400 bg-clip-text text-transparent">
                      what a year.
                    </span>
                  </motion.h1>

                  <motion.p
                    initial={{ y: 18, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    transition={{ delay: 0.3, duration: 0.5 }}
                    className="text-base sm:text-lg text-white/70 max-w-xl leading-relaxed"
                  >
                    You showed up for <strong className="text-white">{data.activeDays} days</strong>, served{' '}
                    <strong className="text-white">{data.totalOrders.toLocaleString()} orders</strong>, and moved{' '}
                    <strong className="text-white">{data.totalUnitsSold.toLocaleString()} units</strong>. Let&apos;s replay your highlights — and map out your biggest year yet.
                  </motion.p>

                  <motion.div
                    initial={{ y: 20, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    transition={{ delay: 0.42 }}
                    className="pt-2 flex flex-col sm:flex-row items-center gap-3"
                  >
                    <Button
                      size="lg"
                      onClick={nextSlide}
                      className="rounded-full px-8 h-12 bg-[#F47125] hover:bg-[#E05E14] text-white font-bold text-sm shadow-xl shadow-orange-500/30 gap-2"
                    >
                      <span>Unwrap {data.year}</span>
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3.5 py-2 text-xs text-white/75">
                      <Crown className="h-3.5 w-3.5 text-amber-400" />
                      Persona: <strong className="text-white">{data.persona.title}</strong>
                    </span>
                  </motion.div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 1: THE MONEY REVEAL ════════════ */}
              {slide === 1 && (
                <motion.div
                  key="slide-1"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="text-center flex flex-col items-center space-y-6 py-4"
                >
                  <p className="text-xs uppercase tracking-[0.22em] font-bold text-[#FF9B62]">
                    Total Revenue Generated in {data.year}
                  </p>

                  <motion.div
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 160, damping: 16 }}
                    className="font-bricolage text-5xl sm:text-7xl lg:text-8xl font-extrabold tracking-tight bg-gradient-to-b from-white via-orange-50 to-orange-200 bg-clip-text text-transparent"
                  >
                    <CountUpMoney
                      symbol={data.currencySymbol}
                      target={data.totalRevenue}
                      hidden={hideMoney}
                    />
                  </motion.div>

                  {data.growthMultiplier && data.firstActiveMonth && data.peakMonth && (
                    <motion.div
                      initial={{ y: 12, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ delay: 0.35 }}
                      className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-4 py-1.5 text-xs sm:text-sm font-semibold text-emerald-300"
                    >
                      <TrendingUp className="h-4 w-4" />
                      <span>
                        You surged <strong>{data.growthMultiplier.toFixed(1)}×</strong> from{' '}
                        {data.firstActiveMonth.fullLabel} to {data.peakMonth.fullLabel}
                      </span>
                    </motion.div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full max-w-3xl pt-2">
                    {[
                      {
                        label: 'Gross Profit',
                        value: displayMoney(data.grossProfit, true),
                        sub: `${data.grossMarginPct.toFixed(1)}% margin`,
                        icon: Wallet,
                      },
                      {
                        label: 'Total Orders',
                        value: <CountUpInt target={data.totalOrders} />,
                        sub: `Avg ${displayMoney(data.avgOrderValue, true)}`,
                        icon: Trophy,
                      },
                      {
                        label: 'Units Moved',
                        value: <CountUpInt target={data.totalUnitsSold} />,
                        sub: 'Items sold',
                        icon: Package,
                      },
                      {
                        label: 'Longest Streak',
                        value: `${data.longestStreakDays} days`,
                        sub: `${data.activeDays} active days`,
                        icon: Flame,
                      },
                    ].map((card, i) => (
                      <motion.div
                        key={card.label}
                        initial={{ y: 20, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ delay: 0.25 + i * 0.08 }}
                        className="rounded-2xl bg-white/[0.07] border border-white/10 p-4 backdrop-blur-md text-left"
                      >
                        <card.icon className="h-4 w-4 text-[#F47125] mb-2" />
                        <p className="text-[11px] uppercase tracking-wider text-white/55 font-semibold">
                          {card.label}
                        </p>
                        <p className="font-bricolage text-xl sm:text-2xl font-bold mt-0.5">
                          {card.value}
                        </p>
                        <p className="text-[11px] text-white/55 mt-0.5">{card.sub}</p>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 2: MONTHLY MOMENTUM CHART (YOUTUBE RECAP STYLE) ════════════ */}
              {slide === 2 && (
                <motion.div
                  key="slide-2"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-6 py-2"
                >
                  <div className="text-center space-y-2">
                    <p className="text-xs uppercase tracking-[0.2em] font-bold text-[#FF9B62]">
                      Your {data.year} Momentum Curve
                    </p>
                    <h2 className="font-bricolage text-3xl sm:text-5xl font-bold tracking-tight">
                      {data.peakMonth ? (
                        <>
                          <span className="text-[#F47125]">{data.peakMonth.fullLabel}</span> was unstoppable.
                        </>
                      ) : (
                        'Your monthly rhythm'
                      )}
                    </h2>
                    {data.peakMonth && (
                      <p className="text-sm text-white/65">
                        Peak month: <strong className="text-white">{displayMoney(data.peakMonth.revenue, true)}</strong> across{' '}
                        <strong className="text-white">{data.peakMonth.orders.toLocaleString()} orders</strong>
                      </p>
                    )}
                  </div>

                  {/* Animated 12-Month Vertical Bar Stage */}
                  <div className="rounded-3xl bg-white/[0.06] border border-white/10 p-5 sm:p-7 backdrop-blur-md">
                    <div className="grid grid-cols-12 gap-1.5 sm:gap-2.5 items-end h-52 sm:h-60 pt-8">
                      {data.months.map((m, idx) => {
                        const isPeak = data.peakMonth?.monthIndex === m.monthIndex;
                        const heightPct = m.revenue > 0 ? Math.max(8, (m.revenue / maxMonthRev) * 100) : 3;
                        return (
                          <div
                            key={m.label}
                            className="flex flex-col items-center justify-end h-full gap-1.5 relative"
                          >
                            {isPeak && (
                              <motion.div
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.6 }}
                                className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#F47125] px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-white shadow-lg shadow-orange-500/40"
                              >
                                Peak
                              </motion.div>
                            )}
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: `${heightPct}%`, opacity: 1 }}
                              transition={{
                                delay: 0.1 + idx * 0.045,
                                type: 'spring',
                                stiffness: 150,
                                damping: 16,
                              }}
                              title={`${m.fullLabel}: ${displayMoney(m.revenue)} (${m.orders} orders)`}
                              className={cn(
                                'w-full rounded-t-lg sm:rounded-t-xl transition-all',
                                isPeak
                                  ? 'bg-gradient-to-t from-[#F47125] to-amber-300 shadow-[0_0_24px_rgba(244,113,37,0.55)]'
                                  : m.revenue > 0
                                    ? 'bg-gradient-to-t from-[#F47125]/70 to-[#F47125]/95 hover:brightness-110'
                                    : 'bg-white/10',
                              )}
                            />
                            <span
                              className={cn(
                                'text-[10px] sm:text-xs font-semibold',
                                isPeak ? 'text-[#FF9B62] font-bold' : 'text-white/55',
                              )}
                            >
                              {m.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Time Rhythm Callouts */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-4 flex items-center gap-3.5">
                      <div className="h-10 w-10 rounded-xl bg-[#F47125]/20 text-[#FF9B62] flex items-center justify-center shrink-0">
                        <Calendar className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-white/50 font-semibold">
                          Power Day of Week
                        </p>
                        <p className="font-bricolage font-bold text-base truncate">
                          {data.busiestDayOfWeek?.name || '—'}
                        </p>
                        {data.busiestDayOfWeek && (
                          <p className="text-[11px] text-white/55">
                            {data.busiestDayOfWeek.sharePct.toFixed(0)}% of yearly sales
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-4 flex items-center gap-3.5">
                      <div className="h-10 w-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                        <Clock className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-white/50 font-semibold">
                          Peak Rush Window
                        </p>
                        <p className="font-bricolage font-bold text-base truncate">
                          {data.peakHourWindow?.label || '—'}
                        </p>
                        {data.peakHourWindow && (
                          <p className="text-[11px] text-white/55">
                            {data.peakHourWindow.orders.toLocaleString()} orders in this window
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-4 flex items-center gap-3.5">
                      <div className="h-10 w-10 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
                        <Flame className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-white/50 font-semibold">
                          Biggest Single Day
                        </p>
                        <p className="font-bricolage font-bold text-base truncate">
                          {data.biggestSingleDay ? displayMoney(data.biggestSingleDay.revenue, true) : '—'}
                        </p>
                        {data.biggestSingleDay && (
                          <p className="text-[11px] text-white/55">
                            {data.biggestSingleDay.dateLabel} · {data.biggestSingleDay.orders} orders
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 3: TOP PRODUCTS / MVP CHAMPIONS ════════════ */}
              {slide === 3 && (
                <motion.div
                  key="slide-3"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-6 py-2"
                >
                  <div className="text-center space-y-2">
                    <p className="text-xs uppercase tracking-[0.2em] font-bold text-purple-300">
                      Your #1 Money-Makers
                    </p>
                    <h2 className="font-bricolage text-3xl sm:text-5xl font-bold tracking-tight">
                      Your Top 5 drove{' '}
                      <span className="text-amber-300">{data.top5RevenueSharePct.toFixed(0)}%</span> of {data.year}.
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                    {/* #1 Hero Product Card */}
                    {data.topProductsByRevenue[0] && (
                      <motion.div
                        initial={{ scale: 0.92, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: 0.15 }}
                        className="lg:col-span-5 rounded-3xl bg-gradient-to-br from-[#F47125]/25 via-purple-500/15 to-white/[0.05] border border-[#F47125]/40 p-6 flex flex-col justify-between gap-4"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 text-slate-950 px-3 py-1 text-[11px] font-extrabold uppercase">
                            <Crown className="h-3.5 w-3.5" />
                            #1 Best Seller
                          </span>
                          <span className="text-xs font-bold text-amber-200 tabular-nums">
                            {data.topProductsByRevenue[0].sharePct.toFixed(1)}% of sales
                          </span>
                        </div>

                        <div className="flex items-center gap-4 my-2">
                          <div className="h-20 w-20 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center overflow-hidden p-2 shrink-0">
                            {data.topProductsByRevenue[0].imageUrl ? (
                              <img
                                src={data.topProductsByRevenue[0].imageUrl}
                                alt={data.topProductsByRevenue[0].name}
                                className="max-h-full max-w-full object-contain"
                              />
                            ) : (
                              <Package className="h-9 w-9 text-amber-300/80" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-bricolage text-xl font-bold leading-snug line-clamp-2">
                              {data.topProductsByRevenue[0].name}
                            </h3>
                            <p className="text-xs text-white/65 mt-1">
                              {data.topProductsByRevenue[0].units.toLocaleString()} units sold
                            </p>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-white/15 flex items-baseline justify-between">
                          <span className="text-xs text-white/60">Total Generated</span>
                          <span className="font-bricolage text-2xl font-extrabold text-amber-300 tabular-nums">
                            {displayMoney(data.topProductsByRevenue[0].revenue, true)}
                          </span>
                        </div>
                      </motion.div>
                    )}

                    {/* Top 5 Ranked Bars */}
                    <div className="lg:col-span-7 rounded-3xl bg-white/[0.06] border border-white/10 p-5 sm:p-6 space-y-3.5">
                      <p className="text-xs uppercase tracking-wider text-white/55 font-bold">
                        Top 5 Products Leaderboard
                      </p>
                      {data.topProductsByRevenue.map((prod, idx) => {
                        const topRev = data.topProductsByRevenue[0]?.revenue || 1;
                        const pct = Math.max(10, (prod.revenue / topRev) * 100);
                        return (
                          <motion.div
                            key={`${prod.productId}-${idx}`}
                            initial={{ x: 24, opacity: 0 }}
                            animate={{ x: 0, opacity: 1 }}
                            transition={{ delay: 0.15 + idx * 0.08 }}
                            className="space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                              <span className="font-semibold truncate">
                                <span className="text-amber-300 font-mono mr-2">0{idx + 1}</span>
                                {prod.name}
                              </span>
                              <span className="font-mono font-bold text-white/90 shrink-0 tabular-nums">
                                {displayMoney(prod.revenue, true)}{' '}
                                <span className="text-[11px] text-white/50 font-normal">
                                  ({prod.units.toLocaleString()})
                                </span>
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${pct}%` }}
                                transition={{ delay: 0.25 + idx * 0.08, duration: 0.7 }}
                                className={cn(
                                  'h-full rounded-full',
                                  idx === 0
                                    ? 'bg-gradient-to-r from-[#F47125] to-amber-300'
                                    : 'bg-gradient-to-r from-purple-400 to-fuchsia-400',
                                )}
                              />
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 4: VIPS, TEAM & PAYMENT STYLE ════════════ */}
              {slide === 4 && (
                <motion.div
                  key="slide-4"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-6 py-2"
                >
                  <div className="text-center space-y-2">
                    <p className="text-xs uppercase tracking-[0.2em] font-bold text-sky-300">
                      Your Community &amp; Counter
                    </p>
                    <h2 className="font-bricolage text-3xl sm:text-5xl font-bold tracking-tight">
                      The people behind every receipt.
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* #1 VIP Customer */}
                    <motion.div
                      initial={{ y: 20, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ delay: 0.15 }}
                      className="rounded-3xl bg-white/[0.06] border border-white/10 p-6 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs uppercase tracking-wider font-bold text-sky-300 flex items-center gap-1.5">
                          <Users className="h-4 w-4" />
                          #1 Most Loyal Customer
                        </span>
                        <span className="text-xs text-white/55">
                          {data.repeatCustomerRatePct.toFixed(0)}% repeat rate
                        </span>
                      </div>
                      <h3 className="font-bricolage text-2xl sm:text-3xl font-bold truncate">
                        {data.topCustomer?.name || 'Walk-in Community'}
                      </h3>
                      <p className="text-sm text-white/70">
                        {data.topCustomer ? (
                          <>
                            Came back <strong className="text-white">{data.topCustomer.orders} times</strong> and spent{' '}
                            <strong className="text-sky-300">{displayMoney(data.topCustomer.spent, true)}</strong> in {data.year}.
                          </>
                        ) : (
                          <>Attach customer names at checkout next year to unlock automatic VIP retention &amp; loyalty alerts.</>
                        )}
                      </p>
                    </motion.div>

                    {/* Top Cashier / Staff */}
                    <motion.div
                      initial={{ y: 20, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ delay: 0.25 }}
                      className="rounded-3xl bg-white/[0.06] border border-white/10 p-6 space-y-3"
                    >
                      <span className="text-xs uppercase tracking-wider font-bold text-amber-300 flex items-center gap-1.5">
                        <Award className="h-4 w-4" />
                        Counter MVP
                      </span>
                      <h3 className="font-bricolage text-2xl sm:text-3xl font-bold truncate">
                        {data.topCashier?.name || data.businessName}
                      </h3>
                      <p className="text-sm text-white/70">
                        {data.topCashier ? (
                          <>
                            Processed <strong className="text-white">{data.topCashier.orders.toLocaleString()} checkouts</strong> totaling{' '}
                            <strong className="text-amber-300">{displayMoney(data.topCashier.revenue, true)}</strong>.
                          </>
                        ) : (
                          <>Every single transaction tracked cleanly with zero lost offline sales.</>
                        )}
                      </p>
                    </motion.div>
                  </div>

                  {/* Payment Method Breakdown */}
                  <div className="rounded-3xl bg-white/[0.06] border border-white/10 p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="text-xs uppercase tracking-wider text-white/60 font-bold">
                        How Your Customers Paid
                      </p>
                      {data.paymentMix[0] && (
                        <span className="text-xs font-semibold text-sky-300">
                          #1: {data.paymentMix[0].method} ({data.paymentMix[0].sharePct.toFixed(0)}%)
                        </span>
                      )}
                    </div>
                    <div className="h-4 rounded-full overflow-hidden flex bg-white/10">
                      {data.paymentMix.slice(0, 5).map((pm, idx) => {
                        const colors = [
                          'bg-[#F47125]',
                          'bg-sky-400',
                          'bg-emerald-400',
                          'bg-amber-400',
                          'bg-purple-400',
                        ];
                        return (
                          <motion.div
                            key={pm.method}
                            initial={{ width: 0 }}
                            animate={{ width: `${pm.sharePct}%` }}
                            transition={{ delay: 0.3 + idx * 0.08, duration: 0.7 }}
                            className={cn('h-full', colors[idx % colors.length])}
                            title={`${pm.method}: ${pm.sharePct.toFixed(1)}%`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap gap-3 pt-1">
                      {data.paymentMix.slice(0, 5).map((pm, idx) => {
                        const dots = [
                          'bg-[#F47125]',
                          'bg-sky-400',
                          'bg-emerald-400',
                          'bg-amber-400',
                          'bg-purple-400',
                        ];
                        return (
                          <div key={pm.method} className="inline-flex items-center gap-2 text-xs">
                            <span className={cn('h-2.5 w-2.5 rounded-full', dots[idx % dots.length])} />
                            <span className="font-semibold">{pm.method}</span>
                            <span className="text-white/55 tabular-nums">
                              {pm.sharePct.toFixed(0)}% ({displayMoney(pm.amount, true)})
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 5: THE 2027 BILLION BLUEPRINT (PATTERN PLAYBOOK) ════════════ */}
              {slide === 5 && (
                <motion.div
                  key="slide-5"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-5 py-1"
                >
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div className="space-y-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 border border-emerald-400/35 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-emerald-300">
                        <Rocket className="h-3.5 w-3.5" />
                        Your {blueprint.targetYear} Growth Blueprint
                      </span>
                      <h2 className="font-bricolage text-3xl sm:text-4xl font-bold tracking-tight">
                        How to hit{' '}
                        <span className="text-emerald-300">{blueprint.targetLabel}</span> in{' '}
                        {blueprint.targetYear}
                      </h2>
                      <p className="text-xs sm:text-sm text-white/65">
                        Derived directly from your {data.year} monthly pattern — pure math, zero guesswork.
                      </p>
                    </div>

                    {/* Interactive Goal Switcher (e.g. ₦500M vs ₦1 Billion) */}
                    {data.suggestedTargets.length > 1 && (
                      <div className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/15 p-1 shrink-0 self-start sm:self-auto">
                        {data.suggestedTargets.map((t) => (
                          <button
                            key={t.value}
                            type="button"
                            onClick={() => setSelectedTarget(t.value)}
                            className={cn(
                              'px-3 py-1 rounded-full text-xs font-bold transition-all cursor-pointer',
                              selectedTarget === t.value
                                ? 'bg-emerald-400 text-slate-950 shadow-sm'
                                : 'text-white/70 hover:text-white',
                            )}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Progress Gauge toward Next-Year Goal */}
                  <div className="rounded-2xl bg-white/[0.06] border border-emerald-400/25 p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-white/70">
                        {data.year} Actual: <strong className="text-white">{displayMoney(data.totalRevenue, true)}</strong>
                      </span>
                      <span className="font-bold text-emerald-300">
                        {blueprint.multipleNeeded.toFixed(1)}× to reach {blueprint.targetLabel}
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{
                          width: `${Math.min(100, Math.max(6, (data.totalRevenue / blueprint.targetRevenue) * 100))}%`,
                        }}
                        transition={{ duration: 0.8 }}
                        className="h-full rounded-full bg-gradient-to-r from-[#F47125] via-amber-400 to-emerald-400"
                      />
                    </div>
                  </div>

                  {/* 4 Exact Math-Backed Plays */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {blueprint.plays.map((play, idx) => (
                      <motion.div
                        key={play.id}
                        initial={{ y: 18, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ delay: 0.1 + idx * 0.08 }}
                        className="rounded-2xl bg-white/[0.06] border border-white/10 hover:border-emerald-400/40 p-4 sm:p-5 flex flex-col justify-between gap-2 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] uppercase tracking-widest font-bold text-emerald-300">
                            {play.eyebrow}
                          </span>
                          <span className="rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-200 tabular-nums shrink-0">
                            {hideMoney && play.id !== 'daily-target' ? 'High Impact' : play.impactLabel}
                          </span>
                        </div>
                        <h3 className="font-bricolage font-bold text-base sm:text-lg leading-snug">
                          {play.title}
                        </h3>
                        <p className="text-xs text-white/70 leading-relaxed">
                          {hideMoney
                            ? 'Switch off Privacy Mode above to reveal exact currency impact numbers for this lever.'
                            : play.detail}
                        </p>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}

              {/* ════════════ SLIDE 6: SHAREABLE STORY POSTER ════════════ */}
              {slide === 6 && (
                <motion.div
                  key="slide-6"
                  custom={direction}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center py-2"
                >
                  {/* Exportable 9:16 Story Card */}
                  <div className="md:col-span-6 flex justify-center">
                    <div
                      ref={posterRef}
                      className="w-full max-w-[330px] rounded-[28px] overflow-hidden border border-white/15 shadow-2xl bg-gradient-to-br from-[#111015] via-[#1B120E] to-[#09090D] p-6 text-white relative"
                    >
                      <div className="flex items-center justify-between mb-5">
                        <div className="flex items-center gap-2">
                          <span className="h-7 w-7 rounded-lg bg-[#F47125] text-white font-bricolage font-bold text-xs flex items-center justify-center">
                            Z
                          </span>
                          <span className="text-[11px] font-bold uppercase tracking-widest text-white/70">
                            Zeneva Wrapped
                          </span>
                        </div>
                        <span className="rounded-full bg-[#F47125]/20 border border-[#F47125]/40 px-2.5 py-0.5 text-[10px] font-extrabold text-[#FF9B62]">
                          {data.year}
                        </span>
                      </div>

                      <h3 className="font-bricolage text-xl font-bold leading-tight truncate">
                        {data.businessName}
                      </h3>
                      <p className="text-[11px] text-amber-300 font-semibold mt-0.5 flex items-center gap-1">
                        <Crown className="h-3 w-3" />
                        {data.persona.title}
                      </p>

                      {/* Main Stat Box */}
                      <div className="mt-4 rounded-2xl bg-white/[0.07] border border-white/10 p-4">
                        <p className="text-[10px] uppercase tracking-widest text-white/55 font-semibold">
                          {hideMoney ? 'Peak Growth Velocity' : `${data.year} Total Sales`}
                        </p>
                        <p className="font-bricolage text-3xl font-extrabold text-white mt-0.5 tabular-nums">
                          {hideMoney
                            ? data.growthMultiplier
                              ? `${data.growthMultiplier.toFixed(1)}× Surge`
                              : `${data.totalOrders.toLocaleString()} Orders`
                            : formatWrapMoney(data.currencySymbol, data.totalRevenue, true)}
                        </p>
                        {/* Mini 12-Month Sparkline */}
                        <div className="grid grid-cols-12 gap-1 items-end h-12 mt-3">
                          {data.months.map((m) => {
                            const isPeak = data.peakMonth?.monthIndex === m.monthIndex;
                            const h = m.revenue > 0 ? Math.max(14, (m.revenue / maxMonthRev) * 100) : 8;
                            return (
                              <div
                                key={m.label}
                                style={{ height: `${h}%` }}
                                className={cn(
                                  'rounded-t-sm',
                                  isPeak ? 'bg-amber-300' : m.revenue > 0 ? 'bg-[#F47125]' : 'bg-white/15',
                                )}
                              />
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 mt-3">
                        <div className="rounded-xl bg-white/[0.06] border border-white/10 p-3">
                          <p className="text-[9px] uppercase tracking-wider text-white/50 font-semibold">Orders</p>
                          <p className="font-bricolage font-bold text-base tabular-nums">
                            {data.totalOrders.toLocaleString()}
                          </p>
                        </div>
                        <div className="rounded-xl bg-white/[0.06] border border-white/10 p-3">
                          <p className="text-[9px] uppercase tracking-wider text-white/50 font-semibold">Peak Month</p>
                          <p className="font-bricolage font-bold text-base truncate text-[#FF9B62]">
                            {data.peakMonth?.fullLabel || '—'}
                          </p>
                        </div>
                        <div className="rounded-xl bg-white/[0.06] border border-white/10 p-3 col-span-2">
                          <p className="text-[9px] uppercase tracking-wider text-white/50 font-semibold">#1 Best Seller</p>
                          <p className="font-semibold text-xs truncate mt-0.5">
                            {data.topProductsByRevenue[0]?.name || '—'}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-[10px] text-white/55">
                        <span className="flex items-center gap-1 text-emerald-300 font-semibold">
                          <Target className="h-3 w-3" />
                          {blueprint.targetYear} Goal: {blueprint.targetLabel}
                        </span>
                        <span>zeneva.space</span>
                      </div>
                    </div>
                  </div>

                  {/* Share & Download Actions */}
                  <div className="md:col-span-6 space-y-5 text-center md:text-left">
                    <div className="space-y-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F47125]/15 border border-[#F47125]/35 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-[#FF9B62]">
                        <Sparkles className="h-3.5 w-3.5" />
                        Celebrate Your Win
                      </span>
                      <h2 className="font-bricolage text-3xl sm:text-4xl font-bold tracking-tight">
                        Share your {data.year} Wrap
                      </h2>
                      <p className="text-sm text-white/70 leading-relaxed">
                        Download your high-resolution story card for WhatsApp Status, Instagram, or LinkedIn — toggle <strong>Privacy Mode</strong> anytime if you want to hide exact {data.currencySymbol} figures.
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                      <Button
                        size="lg"
                        onClick={handleDownloadPoster}
                        disabled={isExportingPoster}
                        className="rounded-xl bg-[#F47125] hover:bg-[#E05E14] text-white font-bold gap-2 flex-1"
                      >
                        {isExportingPoster ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        Download Story PNG
                      </Button>

                      <Button
                        size="lg"
                        variant="outline"
                        onClick={handleShareWhatsApp}
                        className="rounded-xl bg-white/10 hover:bg-white/15 border-white/20 text-white font-bold gap-2 flex-1"
                      >
                        <Share2 className="h-4 w-4" />
                        Share to WhatsApp
                      </Button>
                    </div>

                    <button
                      type="button"
                      onClick={() => goToSlide(0)}
                      className="text-xs font-semibold text-white/60 hover:text-white underline underline-offset-4 cursor-pointer"
                    >
                      Replay {data.year} Wrapped from the start
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </main>

      {/* Bottom Navigation Dock */}
      {data.hasData && !isLoadingYear && (
        <footer className="relative z-20 px-4 sm:px-8 pb-5 pt-2 shrink-0 max-w-4xl w-full mx-auto flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={slide === 0}
            onClick={prevSlide}
            className="text-white/75 hover:text-white hover:bg-white/10 disabled:opacity-25 gap-1 rounded-full px-4"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Back</span>
          </Button>

          <span className="text-xs font-mono text-white/50 tabular-nums">
            {slide + 1} / {SLIDE_COUNT}
          </span>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={slide === SLIDE_COUNT - 1}
            onClick={nextSlide}
            className="text-white hover:text-white bg-white/10 hover:bg-[#F47125] disabled:opacity-25 gap-1 rounded-full px-4 transition-colors"
          >
            <span>{slide === 4 ? 'See 2027 Plan' : slide === 5 ? 'Get Poster' : 'Next'}</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </footer>
      )}
    </div>
  );
}
