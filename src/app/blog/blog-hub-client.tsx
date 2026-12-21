'use client';

import * as React from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import {
  ArrowRight,
  Search,
  LayoutGrid,
  List,
  Clock,
  Sparkles,
  Barcode,
  Package,
  Box,
  Tag,
  Receipt,
  Calculator,
  Layers,
  MapPin,
  Compass,
  CheckCircle2,
  Download,
} from 'lucide-react';
import { motion } from 'framer-motion';
import MarketingHeader from '@/components/layout/marketing-header';
import MarketingFooter from '@/components/layout/marketing-footer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ThemeProvider } from '@/components/theme-provider';
import { InteractiveGrid } from '@/components/interactive-grid';
import {
  BLOG_INTENT_TRACKS,
  BlogIntentTrack,
  buildBlogAttributionUrl,
} from '@/lib/blog-data';

export interface BlogHubPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  authorName: string;
  dateIso: string;
  readingMinutes: number;
  featured: boolean;
  directAnswer?: string;
}

const FREE_TOOL_SHORTCUTS = [
  {
    title: '7.5% VAT & Profit Calculator',
    description: 'Compute FIRS VAT-inclusive/exclusive prices, WHT, and net retail margins.',
    href: '/tools/nigeria-vat-calculator',
    badge: 'Free Tool',
    icon: Calculator,
  },
  {
    title: 'Code-128 Barcode & Sticker Maker',
    description: 'Print A4 24-up/30-up sticker sheets and 58mm/80mm thermal price labels.',
    href: '/tools/barcode-generator',
    badge: 'Free Tool',
    icon: Barcode,
  },
  {
    title: 'Zeneva vs Competitors Matrix',
    description: 'Compare Zeneva against Loyverse, Bumpa, Square, and QuickBooks POS.',
    href: '/compare',
    badge: 'Comparison',
    icon: Layers,
  },
  {
    title: 'Nigerian Market Hardware Hubs',
    description: 'Printer, scanner & offline ROI playbooks for Lagos, Abuja, Kano & Onitsha.',
    href: '/pos',
    badge: 'Local Hubs',
    icon: MapPin,
  },
];

function formatDateSafe(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Apr 19, 2026';
  return format(parsed, 'MMM d, yyyy');
}

export default function BlogHubClient({ posts }: { posts: BlogHubPost[] }) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [selectedTrack, setSelectedTrack] = React.useState<'ALL' | BlogIntentTrack>('ALL');
  const [viewMode, setViewMode] = React.useState<'grid' | 'list'>('grid');

  const trackCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const track of BLOG_INTENT_TRACKS) counts[track.id] = 0;
    for (const post of posts) {
      counts[post.category] = (counts[post.category] || 0) + 1;
    }
    return counts;
  }, [posts]);

  const featuredPosts = React.useMemo(
    () => posts.filter((p) => p.featured),
    [posts],
  );

  const activeTrackMeta = React.useMemo(
    () => BLOG_INTENT_TRACKS.find((t) => t.id === selectedTrack) || null,
    [selectedTrack],
  );

  const filteredPosts = React.useMemo(() => {
    let list = posts;
    if (selectedTrack !== 'ALL') {
      list = list.filter((post) => post.category === selectedTrack);
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (post) =>
        post.title.toLowerCase().includes(q) ||
        post.excerpt.toLowerCase().includes(q) ||
        post.category.toLowerCase().includes(q) ||
        (post.directAnswer || '').toLowerCase().includes(q),
    );
  }, [posts, selectedTrack, searchQuery]);

  const showPinnedSection = selectedTrack === 'ALL' && !searchQuery.trim() && featuredPosts.length > 0;

  return (
    <ThemeProvider forcedTheme="light">
      <div className="min-h-screen selection:bg-slate-900 selection:text-white bg-[#F9F8F6] relative">
        <div className="fixed inset-0 grid-lines w-full h-full top-[var(--tauri-title-height,0)] pointer-events-none z-0" />
        <div className="relative z-10">
          <MarketingHeader />

          <main className="min-h-screen">
            {/* Hero */}
            <section className="relative flex items-center justify-center px-6 pt-32 pb-10 md:pt-40 md:pb-14 overflow-hidden bg-transparent">
              <div className="absolute inset-0 z-0">
                <InteractiveGrid />
                <div className="aura-background" />

                <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-20">
                  <motion.div
                    animate={{ y: [0, -20, 0], rotate: [0, 5, 0] }}
                    transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
                    className="absolute top-[25%] left-[18%]"
                  >
                    <Barcode className="w-12 h-12 text-slate-400" />
                  </motion.div>
                  <motion.div
                    animate={{ y: [0, 20, 0], rotate: [0, -10, 0] }}
                    transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut', delay: 1 }}
                    className="absolute top-[35%] right-[18%]"
                  >
                    <Package className="w-10 h-10 text-slate-400" />
                  </motion.div>
                  <motion.div
                    animate={{ y: [0, -15, 0], scale: [1, 1.1, 1] }}
                    transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut', delay: 0.5 }}
                    className="absolute bottom-[30%] left-[22%]"
                  >
                    <Box className="w-8 h-8 text-slate-400" />
                  </motion.div>
                  <motion.div
                    animate={{ y: [0, 25, 0], rotate: [0, 15, 0] }}
                    transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut', delay: 1.5 }}
                    className="absolute bottom-[25%] right-[22%]"
                  >
                    <Tag className="w-14 h-14 text-slate-400" />
                  </motion.div>
                  <motion.div
                    animate={{ opacity: [0.3, 0.6, 0.3], y: [0, -10, 0] }}
                    transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                    className="absolute top-[52%] left-[14%]"
                  >
                    <Receipt className="w-10 h-10 text-slate-400" />
                  </motion.div>
                </div>
              </div>

              <div className="max-w-4xl mx-auto text-center space-y-5 relative z-10">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-orange-200 bg-white shadow-sm">
                  <Sparkles className="h-3.5 w-3.5 text-orange-600" />
                  <span className="text-xs font-bold tracking-tight text-slate-900 uppercase">
                    Retail Buying Guides &amp; Playbooks
                  </span>
                </div>

                <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-black tracking-tight leading-[1.05] text-slate-950 font-bricolage">
                  Buying Guides, POS Comparisons{' '}
                  <span className="text-orange-600">&amp; Retail Playbooks</span>
                </h1>

                <p className="text-base md:text-lg text-slate-600 max-w-2xl mx-auto font-medium leading-relaxed">
                  Real POS pricing in Nigeria, honest Bumpa &amp; Loyverse comparisons, Excel migration checklists, and mathematical loss-prevention playbooks — built around actual store decisions.
                </p>
              </div>
            </section>

            <div className="mx-auto max-w-6xl px-6 pb-24 pt-4 space-y-14">
              {/* Pinned Commercial Buying-Decision Guides */}
              {showPinnedSection && (
                <section aria-labelledby="start-here-heading" className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                    <div>
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-orange-600 mb-1">
                        <Compass className="h-3.5 w-3.5" />
                        <span>Start Here</span>
                      </div>
                      <h2
                        id="start-here-heading"
                        className="text-2xl sm:text-3xl font-black tracking-tight text-slate-950 font-bricolage"
                      >
                        Buying &amp; Switching Decisions
                      </h2>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-500 font-medium">
                      Choosing a POS, comparing fees, or leaving spreadsheets? Read these first.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {featuredPosts.map((post) => (
                      <article key={post.slug} className="flex flex-col h-full">
                        <Link
                          href={`/blog/${post.slug}`}
                          className="group relative flex flex-1 flex-col p-6 bg-white border-2 border-dashed border-orange-200/80 hover:border-orange-400 rounded-2xl overflow-hidden transition-all duration-300 isolate shadow-sm hover:shadow-md"
                          aria-label={`Read buying guide: ${post.title}`}
                        >
                          <div className="absolute inset-0 w-0 group-hover:w-full transition-all duration-500 ease-out bg-[#FFF7ED]/80 -z-10" />
                          <div className="absolute top-3.5 right-3.5 h-3 w-3 border-t-2 border-r-2 border-orange-300 pointer-events-none" />
                          <div className="absolute bottom-3.5 left-3.5 h-3 w-3 border-b-2 border-l-2 border-orange-300 pointer-events-none" />

                          <div className="flex items-center justify-between gap-2 mb-3">
                            <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100 border-none px-2.5 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider">
                              {post.category}
                            </Badge>
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                              <Clock className="h-3 w-3" />
                              {post.readingMinutes} min
                            </span>
                          </div>

                          <h3 className="text-lg font-extrabold leading-snug tracking-tight text-slate-950 group-hover:text-orange-700 transition-colors mb-2.5">
                            {post.title}
                          </h3>

                          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed line-clamp-3 mb-5">
                            {post.directAnswer || post.excerpt}
                          </p>

                          <div className="mt-auto pt-3.5 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-orange-600">
                            <span className="inline-flex items-center gap-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Direct Answer + Checklist
                            </span>
                            <ArrowRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
                          </div>
                        </Link>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* Free Manual Tools Strip */}
              <section
                aria-labelledby="free-tools-heading"
                className="rounded-3xl border border-slate-200 bg-white/90 p-6 sm:p-8 shadow-sm"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-700 mb-1">
                      Try the Manual Version Free
                    </p>
                    <h2
                      id="free-tools-heading"
                      className="text-xl sm:text-2xl font-black tracking-tight text-slate-950 font-bricolage"
                    >
                      Free Retail Calculators, Barcodes &amp; Comparison Tools
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <a
                      href="/templates/zeneva-retail-stocktake-import-template.csv"
                      download
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-950 text-white hover:bg-slate-800 text-xs font-bold transition-colors"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Stocktake CSV
                    </a>
                    <Link
                      href="/tools"
                      className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-orange-600 hover:text-orange-700"
                    >
                      All Free Utilities <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {FREE_TOOL_SHORTCUTS.map((tool) => {
                    const Icon = tool.icon;
                    return (
                      <Link
                        key={tool.href}
                        href={tool.href}
                        className="group flex flex-col p-4 rounded-2xl border border-slate-200/90 bg-[#F9F8F6] hover:bg-white hover:border-orange-300 hover:shadow-sm transition-all"
                      >
                        <div className="flex items-center justify-between mb-3">
                          <div className="w-9 h-9 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center">
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                            {tool.badge}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-950 group-hover:text-orange-600 transition-colors mb-1">
                          {tool.title}
                        </h3>
                        <p className="text-xs text-slate-500 leading-relaxed mb-3">
                          {tool.description}
                        </p>
                        <span className="mt-auto inline-flex items-center gap-1 text-[11px] font-bold text-slate-900 group-hover:text-orange-600">
                          Open <ArrowRight className="h-3 w-3 group-hover:translate-x-0.5 transition-transform" />
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>

              {/* 5-Track Buyer-Intent Filter Bar + Search */}
              <section aria-label="Filter retail guides" className="space-y-6">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedTrack('ALL')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border ${
                      selectedTrack === 'ALL'
                        ? 'bg-slate-950 text-white border-slate-950 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-950'
                    }`}
                  >
                    All Guides ({posts.length})
                  </button>
                  {BLOG_INTENT_TRACKS.map((track) => {
                    const active = selectedTrack === track.id;
                    const count = trackCounts[track.id] || 0;
                    return (
                      <button
                        key={track.id}
                        type="button"
                        onClick={() => setSelectedTrack(track.id)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border ${
                          active
                            ? 'bg-orange-600 text-white border-orange-600 shadow-sm'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300 hover:text-slate-950'
                        }`}
                      >
                        {track.label} ({count})
                      </button>
                    );
                  })}
                </div>

                {activeTrackMeta && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-orange-200 bg-orange-50/70 px-5 py-4">
                    <div>
                      <p className="text-sm font-bold text-slate-950">{activeTrackMeta.label}</p>
                      <p className="text-xs text-slate-600">{activeTrackMeta.description}</p>
                    </div>
                    <Link
                      href={activeTrackMeta.ctaHref}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-950 text-white text-xs font-bold hover:bg-slate-800 transition-colors shrink-0"
                    >
                      {activeTrackMeta.ctaLabel}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}

                <div className="flex flex-col md:flex-row items-center gap-4">
                  <div className="relative flex-1 w-full group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 group-focus-within:text-slate-950 transition-colors" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by question, competitor (Bumpa, Loyverse, Square), or topic (VAT, IMEI, theft)..."
                      className="h-13 py-3.5 w-full rounded-2xl border border-slate-200 bg-white pl-12 pr-4 text-sm sm:text-base text-slate-950 placeholder:text-slate-400 outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100/70 transition-all shadow-sm"
                    />
                  </div>

                  <div className="flex items-center gap-3 ml-auto w-full md:w-auto justify-between md:justify-end">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">
                      Showing {filteredPosts.length} {filteredPosts.length === 1 ? 'article' : 'articles'}
                    </p>
                    <div className="inline-flex p-1 bg-slate-200/70 rounded-xl" role="group" aria-label="Toggle layout">
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        aria-label="Grid view"
                        className={`p-2 rounded-lg transition-all ${
                          viewMode === 'grid'
                            ? 'bg-white shadow-sm text-slate-950'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        <LayoutGrid className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('list')}
                        aria-label="List view"
                        className={`p-2 rounded-lg transition-all ${
                          viewMode === 'list'
                            ? 'bg-white shadow-sm text-slate-950'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        <List className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Posts Grid / List — All posts rendered in SSR HTML on default load */}
                <div
                  className={
                    viewMode === 'grid'
                      ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
                      : 'flex flex-col gap-4'
                  }
                >
                  {filteredPosts.length > 0 ? (
                    filteredPosts.map((post) => (
                      <article key={post.id} className="flex flex-col h-full">
                        <Link
                          href={`/blog/${post.slug || post.id}`}
                          className={`group relative flex flex-1 ${
                            viewMode === 'grid' ? 'flex-col' : 'flex-col md:flex-row md:items-center md:justify-between gap-4'
                          } rounded-2xl border-2 border-dashed border-slate-200 bg-white p-6 shadow-sm hover:shadow-md hover:border-orange-300 transition-all duration-300 overflow-hidden isolate`}
                          aria-label={`Read article: ${post.title}`}
                        >
                          <div className="absolute inset-0 w-0 group-hover:w-full transition-all duration-500 ease-out bg-[#FFF7ED]/50 -z-10" />
                          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-orange-500/70 via-amber-400/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />

                          <div className="flex flex-col flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2.5 mb-3">
                              <Badge
                                variant="secondary"
                                className="bg-slate-100 text-slate-900 border-none px-2.5 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider"
                              >
                                {post.category || 'Buying Guides & Pricing'}
                              </Badge>
                              <div className="flex items-center gap-1 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                                <Clock className="h-3 w-3" />
                                <span>{post.readingMinutes} min read</span>
                              </div>
                            </div>

                            <h2 className="text-lg font-bold leading-snug tracking-tight text-slate-950 group-hover:text-orange-700 transition-colors mb-2 line-clamp-2">
                              {post.title}
                            </h2>

                            <p className="text-slate-500 text-xs sm:text-sm leading-relaxed line-clamp-2 mb-5 font-medium">
                              {post.excerpt}
                            </p>

                            <div className="mt-auto pt-4 border-t border-slate-100 flex items-center justify-between">
                              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                                <span className="text-slate-900">{post.authorName}</span>
                                <span className="text-slate-300">·</span>
                                <time dateTime={post.dateIso} className="text-slate-400">
                                  {formatDateSafe(post.dateIso)}
                                </time>
                              </div>
                              <ArrowRight className="h-4 w-4 text-slate-300 group-hover:text-orange-600 group-hover:translate-x-1 transition-all shrink-0" />
                            </div>
                          </div>
                        </Link>
                      </article>
                    ))
                  ) : (
                    <div className="col-span-full py-24 text-center rounded-3xl border border-dashed border-slate-200 bg-white">
                      <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-slate-50 mb-4">
                        <Search className="h-8 w-8 text-slate-300" />
                      </div>
                      <h3 className="text-xl font-bold text-slate-950 mb-2">No matching guides found.</h3>
                      <p className="text-slate-500 max-w-sm mx-auto text-sm font-medium">
                        Clear your search or switch intent track to browse all {posts.length} retail guides.
                      </p>
                      <Button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSelectedTrack('ALL');
                        }}
                        className="mt-6 rounded-xl bg-slate-950 text-white hover:bg-slate-800"
                      >
                        Reset Filters
                      </Button>
                    </div>
                  )}
                </div>
              </section>
            </div>

            {/* Honest Footer CTA */}
            <section className="bg-slate-50 py-20 mb-0 border-t border-slate-200/70">
              <div className="container mx-auto px-6">
                <div className="max-w-5xl mx-auto rounded-[2rem] bg-gradient-to-l from-[#f1dfd1] to-white border border-[#f1dfd1] p-10 md:p-14 text-center shadow-sm">
                  <h3 className="text-2xl md:text-4xl font-black tracking-tight text-slate-950 mb-4 font-bricolage">
                    Try Zeneva Pro free for 14 days
                  </h3>
                  <p className="text-slate-600 text-base md:text-lg font-medium mb-8 max-w-2xl mx-auto">
                    Start your free 14-day Pro trial — offline POS, up to 1,500 products, thermal &amp; WhatsApp receipts, and margin tracking included. No credit card required.
                  </p>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                    <Link href={buildBlogAttributionUrl('/signup', 'blog-hub', 'hub_footer_cta')}>
                      <Button className="h-12 px-8 rounded-full bg-[#ea580c] text-white font-bold hover:bg-[#c2410c] transition-all text-sm sm:text-base shadow-md hover:shadow-lg">
                        Start Free Account
                      </Button>
                    </Link>
                    <Link href={buildBlogAttributionUrl('/pricing', 'blog-hub', 'hub_footer_pricing')}>
                      <Button
                        variant="outline"
                        className="h-12 px-8 rounded-full border-slate-200 bg-white text-slate-900 font-bold hover:bg-slate-50 transition-all text-sm sm:text-base shadow-sm"
                      >
                        View Pricing
                      </Button>
                    </Link>
                    <Link href="/about/our-mission">
                      <Button
                        variant="ghost"
                        className="h-12 px-6 rounded-full text-slate-700 font-bold hover:text-slate-950 text-sm"
                      >
                        Our Mission
                      </Button>
                    </Link>
                  </div>
                </div>
              </div>
            </section>
          </main>

          <MarketingFooter />
        </div>
      </div>
    </ThemeProvider>
  );
}
