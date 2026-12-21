
'use client';

import * as React from 'react';
import { useParams, useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { 
  getDoc, 
  doc, 
  collection, 
  query, 
  where, 
  limit,
  getDocs
} from 'firebase/firestore';
import { useFirestore } from '@/firebase';
import type { BlogPost } from '@/types';
import MarketingHeader from '@/components/layout/marketing-header';
import MarketingFooter from '@/components/layout/marketing-footer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { 
  ArrowLeft, 
  Calendar, 
  User, 
  Share2, 
  Twitter, 
  Linkedin, 
  Link as LinkIcon,
  BookOpen,
  ChevronRight,
  TrendingUp,
  MessageCircle,
  Clock,
  Briefcase,
  ExternalLink,
  ChevronLeft,
  ArrowRight,
  Wrench,
  Layers,
  List,
  Download,
  ShieldCheck
} from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useToast } from '@/hooks/use-toast';
import { ThemeProvider } from '@/components/theme-provider';
import {
  allBlogPosts,
  buildBlogAttributionUrl,
  getContextualToolForPost,
  getPostDate,
  getReadingMinutes,
  getRelatedPosts,
} from '@/lib/blog-data';

// Plan promo shown at the end of every article.
//
// The numbers are copied from two places and must be changed with them, not
// guessed at here: the limits come from `PRODUCT_LIMITS` / `STAFF_LIMITS` /
// `AI_MONTHLY_LIMITS` in `src/lib/plan.ts`, the prices from the constants at
// the top of `src/app/pricing/pricing-content.tsx`. Both currencies are printed
// because this page has no locale detection — the pricing page picks one by
// timezone, a static article cannot.
//
// Zen AI is metered in credits, not questions: one credit funds a cheap turn,
// and a heavier analysis can draw more than one. The allowance is monthly.
//
// Deliberately absent: any "join thousands of retailers" line and any
// "free forever" claim. The block this replaced stated product caps the
// product does not enforce and a customer count nothing in the codebase can
// support, which is the kind of copy that costs more trust than it wins.
const PLAN_PROMO = [
  {
    name: 'Pro',
    price: '₦13,000 / $10 a month',
    detail: 'Starts with a free 14-day Pro trial. Up to 1,500 products, up to 3 staff, 1 branch, offline POS, Smart Bulk Import, Online Storefront & 150 Zen AI credits/month.',
  },
  {
    name: 'Growth',
    price: '₦22,000 / $20 a month',
    detail: 'Everything in Pro, plus up to 5,000 products, up to 10 staff (RBAC), up to 3 branches, dual-screen customer display, debt ledger & partial payments, FEFO expiry, loss prevention forensics & 300 Zen AI credits/month.',
    highlight: true,
  },
  {
    name: 'Business',
    price: '₦33,000 / $30 a month',
    detail: 'Everything in Growth, with unlimited products, staff & branches, ABC velocity, AI Business Rating, Integrated Zeneva Terminal & 600 Zen AI credits/month.',
  },
];

export default function BlogPostClient({ initialPostData }: { initialPostData?: any }) {
  const params = useParams();
  const id = params?.id as string || (initialPostData ? initialPostData.slug : '');
  const firestore = useFirestore();
  const { toast } = useToast();
  const router = useRouter();

  const getInitialPost = () => {
    if (!initialPostData) return null;
    return {
      id: initialPostData.slug,
      title: initialPostData.title,
      slug: initialPostData.slug,
      content: initialPostData.content || `## ${initialPostData.title}\n\n${initialPostData.excerpt}\n\n${initialPostData.directAnswer || ''}`,
      excerpt: initialPostData.excerpt,
      imageUrl: initialPostData.imageUrl,
      authorId: 'admin',
      authorName: initialPostData.authorName || 'Zeneva Editorial',
      published: true,
      category: initialPostData.category,
      directAnswer: initialPostData.directAnswer,
      heroStats: initialPostData.heroStats,
      evidenceCards: initialPostData.evidenceCards,
      methodology: initialPostData.methodology,
      faq: initialPostData.faq,
      tableData: initialPostData.tableData,
      publishedAt: initialPostData.publishedAt,
      createdAt: { toDate: () => getPostDate(initialPostData) },
      updatedAt: { toDate: () => getPostDate(initialPostData) }
    } as any;
  };

  const [post, setPost] = React.useState<BlogPost | null>(getInitialPost());
  const [isLoading, setIsLoading] = React.useState(!initialPostData);
  const [activeSection, setActiveSection] = React.useState<string>('');
  const [evidenceFilter, setEvidenceFilter] = React.useState<string>('All');

  const headings = React.useMemo(() => {
    if (!post?.content) return [];
    const h2s = post.content.match(/^## (.*$)/gm);
    if (!h2s) return [];
    return h2s.map(h => h.replace('## ', '').trim());
  }, [post?.content]);

  React.useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        });
      },
      { rootMargin: '-20% 0% -35% 0%' }
    );

    headings.forEach((heading) => {
      const id = heading.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, '-');
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    });

    return () => observer.disconnect();
  }, [post, headings]);

  // Related posts come from the static catalogue, not Firestore.
  //
  // This used to subscribe to `blogPosts` where published == true. Every one of
  // the 26 articles lives in `blog-data.ts`, and that collection is empty, so
  // the subscription returned nothing and both the sidebar "Related" list and
  // any end-of-article link rendered blank on every post — a dead end for the
  // reader and a missing internal link for crawlers. `getRelatedPosts` reads
  // the same catalogue the page itself was built from, prefers the current
  // post's category, backfills across categories so the strip is never short,
  // and is seeded off the slug so server and client agree (no hydration
  // mismatch) and a crawl sees a stable link graph.
  //
  // It also drops a live collection listener from a public marketing page,
  // which was billing reads on every visit for results nobody could see.
  const relatedPosts = React.useMemo(() => getRelatedPosts(id, 3), [id]);

  const postDate = React.useMemo(() => {
    const value = post?.createdAt as any;
    const date = typeof value?.toDate === 'function' ? value.toDate() : null;
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : getPostDate({});
  }, [post]);

  React.useEffect(() => {
    if (!firestore || !id) return;
    if (initialPostData && initialPostData.slug === id) return;

    const fetchPost = async () => {
      setIsLoading(true);
      try {
        const docRef = doc(firestore, 'blogPosts', id);
        const docSnap = await getDoc(docRef);
        
        if (docSnap.exists() && docSnap.data().published) {
          setPost({ id: docSnap.id, ...docSnap.data() } as BlogPost);
        } else {
          // Slug lookup
          const slugQuery = query(
            collection(firestore, 'blogPosts'), 
            where('slug', '==', id),
            where('published', '==', true),
            limit(1)
          );
          const slugSnap = await getDocs(slugQuery);
          if (!slugSnap.empty) {
            const d = slugSnap.docs[0];
            setPost({ id: d.id, ...d.data() } as BlogPost);
          } else {
            // Static Fallback
            const staticPost = allBlogPosts.find(p => p.slug === id);
            if (staticPost) {
              setPost({
                id: staticPost.slug,
                title: staticPost.title,
                slug: staticPost.slug,
                content: staticPost.content || `## ${staticPost.title}\n\n${staticPost.excerpt}\n\n${staticPost.directAnswer || ''}`,
                excerpt: staticPost.excerpt,
                imageUrl: staticPost.imageUrl,
                authorId: 'admin',
                authorName: staticPost.authorName || 'Zeneva Editorial',
                published: true,
                category: staticPost.category,
                directAnswer: staticPost.directAnswer,
                // @ts-ignore
                faq: staticPost.faq,
                // @ts-ignore
                tableData: staticPost.tableData,
                publishedAt: staticPost.publishedAt,
                createdAt: { toDate: () => getPostDate(staticPost) },
                updatedAt: { toDate: () => getPostDate(staticPost) }
              } as any);
            } else {
              router.push('/blog');
            }
          }
        }
      } catch (error) {
        console.error("Error fetching blog post:", error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchPost();
  }, [firestore, id, router]);

  const contextualTool = React.useMemo(
    () =>
      getContextualToolForPost({
        slug: post?.slug || id,
        category: post?.category,
      }),
    [post?.slug, post?.category, id],
  );

  const activeSlug = post?.slug || id;

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    toast({ title: 'Link Copied', description: 'Article link added to clipboard.' });
  };

  const shareOnX = () => {
    const url = encodeURIComponent(window.location.href);
    const text = encodeURIComponent(post?.title || 'Zeneva Retail Guide');
    window.open(`https://twitter.com/intent/tweet?text=${text}&url=${url}`, '_blank', 'noopener,noreferrer');
  };

  const shareOnWhatsApp = () => {
    const message = encodeURIComponent(`${post?.title || 'Zeneva Retail Guide'}\n${window.location.href}`);
    window.open(`https://wa.me/?text=${message}`, '_blank', 'noopener,noreferrer');
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-white">
        <MarketingHeader />
        <main className="pt-40 container mx-auto px-6">
          <div className="max-w-4xl mx-auto space-y-8">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="aspect-video w-full rounded-[2.5rem]" />
          </div>
        </main>
      </div>
    );
  }

  if (!post) return null;

  return (
    <ThemeProvider forcedTheme="light">
      <div className="min-h-screen bg-white selection:bg-slate-900 selection:text-white">
        <MarketingHeader />
        
        <main className="min-h-screen">
          {/* New Hero Section */}
          <section className="relative w-full pt-56 pb-32 md:pt-72 md:pb-48 min-h-[55vh] overflow-hidden flex flex-col justify-end lg:justify-center items-center">
            {/* Background Image with Dark Overlay.
                Was a CSS background pointing at a 2.1 MB PNG, which the browser
                could not discover until the stylesheet applied — every article
                paid full LCP cost for it. The WebP is 110 KB and `priority`
                preloads it. alt="" because the title beneath it carries the
                meaning. */}
            <Image
              src="/zeneva-blog-hero.webp"
              alt=""
              fill
              priority
              sizes="100vw"
              className="z-0 object-cover object-center"
            />
            <div className="absolute inset-0 z-0 bg-black/80" /> {/* Dark overlay */}

            <div className="relative z-10 w-full max-w-4xl mx-auto px-6 text-center text-white">
              {/* Breadcrumbs */}
              <nav className="mb-6 text-[11px] font-medium text-white/60 flex flex-wrap items-center justify-center gap-2 tracking-widest">
                <Link href="/blog" className="hover:text-white transition-colors uppercase">Blog</Link>
                <span className="text-white/40">/</span>
                <span className="text-white max-w-full truncate">{post.title}</span>
              </nav>

              <h1 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-medium tracking-tight mb-6 leading-tight text-white">
                 {post.title}
              </h1>
              
              <div className="flex flex-wrap items-center justify-center gap-4 text-[12px] font-normal text-white/70 tracking-wide">
                 <div className="flex items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5 text-white/50" />
                    <span className="text-white">{post.category || 'Operational Mastery'}</span>
                 </div>
                 <span className="text-white/30">•</span>
                 <time dateTime={postDate.toISOString()} className="text-white">
                   {format(postDate, 'MMMM d, yyyy')}
                 </time>
                 <span className="text-white/30">•</span>
                 <div className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-white/50" />
                    <span className="text-white">{getReadingMinutes(post.content)} min read</span>
                 </div>
              </div>
            </div>
          </section>

          <div className="mx-auto max-w-6xl px-6 pb-16 pt-16 sm:px-6 sm:pb-24 lg:grid lg:grid-cols-[minmax(0,1fr)_220px] lg:gap-12 lg:pb-24 xl:gap-16">
            <article className="min-w-0">
              {/* Main Content Area */}
              <div className="max-w-none 
                [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold 
                [&_h1]:tracking-tight [&_h2]:tracking-tight [&_h3]:tracking-tight [&_h4]:tracking-tight 
                [&_h1]:text-slate-900 [&_h2]:text-slate-900 [&_h3]:text-slate-900 [&_h4]:text-slate-900 
                [&_h2]:text-2xl [&_h2]:sm:text-3xl [&_h3]:text-xl [&_h3]:sm:text-2xl [&_h4]:text-lg [&_h4]:sm:text-xl
                [&_h1]:mt-12 [&_h2]:mt-12 [&_h3]:mt-12 [&_h4]:mt-12 
                [&_h1]:mb-6 [&_h2]:mb-6 [&_h3]:mb-6 [&_h4]:mb-6
                [&_p]:text-slate-600 [&_p]:text-base [&_p]:leading-loose [&_p]:mb-8
                [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-8 [&_ul]:space-y-2.5
                [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-8 [&_ol]:space-y-2.5
                [&_li]:text-slate-600 [&_li]:text-base [&_li]:leading-relaxed
                [&_strong]:text-slate-900 [&_strong]:font-semibold
                [&_a]:text-orange-600 [&_a]:no-underline hover:[&_a]:underline [&_a]:transition-all
                [&_blockquote]:my-8 [&_blockquote]:rounded-2xl [&_blockquote]:border [&_blockquote]:border-slate-200 [&_blockquote]:border-l-4 [&_blockquote]:border-l-orange-500 [&_blockquote]:bg-[#F9F8F6] [&_blockquote]:px-6 [&_blockquote]:py-5 [&_blockquote]:not-italic [&_blockquote]:text-slate-700 [&_blockquote_p]:mb-3 [&_blockquote_p:last-child]:mb-0 [&_blockquote_ul]:mb-0 [&_blockquote_ul]:mt-3
                [&_img]:rounded-2xl [&_img]:border [&_img]:border-slate-200 [&_img]:bg-white [&_img]:p-1.5 [&_img]:shadow-sm [&_img]:my-8 [&_img]:w-full [&_img]:h-auto
                [&_hr]:border-slate-100 [&_hr]:my-16
                [&_table]:w-full [&_table]:my-8 [&_table]:border-collapse [&_th]:text-left [&_th]:font-semibold [&_th]:text-slate-900 [&_th]:bg-slate-50 [&_th]:px-4 [&_th]:py-3 [&_td]:px-4 [&_td]:py-3.5 [&_td]:text-sm [&_td]:text-slate-600 [&_td]:border-t [&_td]:border-slate-100
              ">
                {/* The straight answer was authored for all 37 posts but never
                    rendered, so answer engines had to infer it from 2,000 words
                    of prose. Keeping it above the body is the single biggest
                    AI-citation lever on these pages. */}
                {(post as any).directAnswer && (
                  <div className="mb-8 rounded-2xl border border-orange-200 bg-orange-50/60 p-6">
                    <p className="mb-2 text-[11px] font-black uppercase tracking-widest text-orange-700">
                      Quick answer
                    </p>
                    <p className="text-lg font-medium leading-relaxed text-slate-800 !mb-0">
                      {(post as any).directAnswer}
                    </p>
                  </div>
                )}

                {/* Forensic KPI Stat Strip (AdLemur-grade proof metrics) */}
                {Array.isArray((post as any).heroStats) && (post as any).heroStats.length > 0 && (
                  <div className="mb-10 grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    {(post as any).heroStats.map((stat: { value: string; label: string }, idx: number) => (
                      <div
                        key={idx}
                        className="relative rounded-2xl border-2 border-dashed border-slate-200 bg-[#F9F8F6] p-4 sm:p-5 transition-colors hover:border-orange-300"
                      >
                        <div className="text-2xl sm:text-3xl font-black tracking-tight text-slate-950 font-bricolage leading-none mb-2">
                          {stat.value}
                        </div>
                        <p className="text-xs font-medium text-slate-600 leading-snug !mb-0">
                          {stat.label}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Collapsible Mobile Table of Contents (75%+ Nigerian traffic is mobile) */}
                {headings.length > 0 && (
                  <details className="lg:hidden mb-10 rounded-2xl border border-slate-200 bg-slate-50/80 px-5 py-4 group">
                    <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-black uppercase tracking-widest text-slate-800">
                      <span className="inline-flex items-center gap-2">
                        <List className="h-3.5 w-3.5 text-orange-600" />
                        On this page ({headings.length} sections)
                      </span>
                      <ChevronRight className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-90" />
                    </summary>
                    <nav className="mt-4 pt-3 border-t border-slate-200/80 flex flex-col gap-2.5">
                      {headings.map((heading) => {
                        const hid = heading.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, '-');
                        return (
                          <button
                            key={hid}
                            type="button"
                            onClick={() => {
                              const el = document.getElementById(hid);
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="text-left text-xs font-semibold text-slate-600 hover:text-orange-600 transition-colors"
                          >
                            {heading}
                          </button>
                        );
                      })}
                    </nav>
                  </details>
                )}

                <ReactMarkdown 
                  remarkPlugins={[remarkGfm]}
                  components={{
                    h1: ({node, ...props}) => null, // Strip H1 from markdown to prevent duplicates
                    h2: ({node, children, ...props}) => {
                      const id = String(children).toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, '-');
                      return <h2 id={id} {...props}>{children}</h2>
                    }
                  }}
                >
                  {post.content}
                </ReactMarkdown>

                {/* Optional Table Data Rendering */}
                {(post as any).tableData && (
                  <div className="mt-16 overflow-hidden rounded-3xl border border-slate-100 bg-slate-50/50 p-1">
                    <div className="bg-white rounded-[1.4rem] overflow-hidden border border-slate-100">
                      <div className="p-6 border-b border-slate-100 bg-slate-50/50">
                        <h4 className="font-black text-slate-900 tracking-tight">{(post as any).tableData.title}</h4>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-slate-50/50 text-slate-400 font-bold uppercase tracking-widest text-[10px]">
                            <tr>
                              {(post as any).tableData.headers.map((h: string, i: number) => (
                                <th key={i} className="px-6 py-4">{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(post as any).tableData.rows.map((row: string[], i: number) => {
                              const isZeneva = row[0]?.toLowerCase().includes('zeneva');
                              return (
                                <tr 
                                  key={i} 
                                  className={cn(
                                    "transition-colors",
                                    isZeneva ? "bg-orange-50/70 border-l-4 border-l-primary font-medium" : "hover:bg-slate-50/30"
                                  )}
                                >
                                  {row.map((cell: string, j: number) => (
                                    <td key={j} className={cn("px-6 py-4 font-medium", isZeneva && j === 0 ? "font-bold text-slate-950" : "text-slate-600")}>
                                      {j === 0 && isZeneva ? (
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span>{cell}</span>
                                          <span className="text-[10px] font-bold uppercase tracking-wider bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full">
                                            Recommended
                                          </span>
                                        </div>
                                      ) : cell}
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Quick-Action Callout Card directly under comparison table */}
                    <div className="mt-4 p-5 sm:p-6 bg-gradient-to-br from-orange-50/90 via-amber-50/60 to-orange-50/90 border border-orange-200/90 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left shadow-sm">
                      <div>
                        <div className="flex items-center justify-center sm:justify-start gap-2 mb-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider bg-primary text-white px-2 py-0.5 rounded-full">14-Day Free Pro Trial</span>
                          <span className="text-xs text-slate-600 font-medium">• No credit card needed</span>
                        </div>
                        <h5 className="font-bold text-slate-950 text-base sm:text-lg">Ready to test Zeneva on your shop counter?</h5>
                        <p className="text-slate-600 text-xs sm:text-sm mt-0.5">Works 100% offline, tracks costs and margins, and prints receipts on any thermal printer or WhatsApp.</p>
                      </div>
                      <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto shrink-0">
                        <Link 
                          href={buildBlogAttributionUrl('/signup', activeSlug, 'table_cta')} 
                          className="w-full sm:w-auto px-6 py-2.5 bg-primary hover:bg-orange-600 active:scale-95 text-white rounded-xl font-bold text-xs shadow-sm transition-all whitespace-nowrap text-center"
                        >
                          Create Free Account &rarr;
                        </Link>
                        <Link 
                          href={buildBlogAttributionUrl('/download', activeSlug, 'table_download')} 
                          className="w-full sm:w-auto px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl font-semibold text-xs shadow-sm transition-all whitespace-nowrap text-center"
                        >
                          Download App
                        </Link>
                      </div>
                    </div>
                  </div>
                )}

                {/* Free Manual Utility / Comparison Bridge */}
                <div className="mt-14 rounded-2xl border-2 border-dashed border-slate-200 bg-[#F9F8F6] p-6 sm:p-8">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="space-y-2 max-w-xl">
                      <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-orange-700 bg-orange-100 px-2.5 py-1 rounded-full">
                        <Wrench className="h-3 w-3" />
                        <span>{contextualTool.badge}</span>
                      </div>
                      <h4 className="text-lg sm:text-xl font-black text-slate-950 tracking-tight !mt-2 !mb-1">
                        {contextualTool.title}
                      </h4>
                      <p className="text-sm text-slate-600 leading-relaxed !mb-0">
                        {contextualTool.description}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row md:flex-col gap-2.5 shrink-0">
                      <Link
                        href={contextualTool.href}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 !text-white font-bold text-xs whitespace-nowrap transition-colors no-underline"
                      >
                        {contextualTool.ctaLabel}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                      {contextualTool.templateHref && (
                        <a
                          href={contextualTool.templateHref}
                          download
                          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 !text-emerald-900 font-bold text-xs whitespace-nowrap transition-colors no-underline"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {contextualTool.templateLabel || 'Download Stocktake CSV'}
                        </a>
                      )}
                      <Link
                        href={buildBlogAttributionUrl(contextualTool.secondaryHref, activeSlug, 'tool_bridge')}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-orange-50 border border-slate-200 !text-slate-900 font-bold text-xs whitespace-nowrap transition-colors no-underline"
                      >
                        {contextualTool.secondaryLabel}
                      </Link>
                    </div>
                  </div>
                </div>

                {/* Browseable Primary-Source Evidence & Proof Library */}
                {Array.isArray((post as any).evidenceCards) && (post as any).evidenceCards.length > 0 && (() => {
                  const cards = (post as any).evidenceCards as {
                    category: string;
                    meta: string;
                    quote: string;
                    sourceLabel: string;
                    url: string;
                  }[];
                  const categories = ['All', ...Array.from(new Set(cards.map((c) => c.category)))];
                  const visibleCards = evidenceFilter === 'All' ? cards : cards.filter((c) => c.category === evidenceFilter);
                  return (
                    <section className="mt-16 pt-12 border-t border-slate-100">
                      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
                        <div>
                          <p className="text-[11px] font-black uppercase tracking-widest text-orange-600 !mb-1">
                            Verified Proof Library
                          </p>
                          <h3 className="text-2xl font-black text-slate-950 tracking-tight font-bricolage !mt-0 !mb-1">
                            Browse Collected Primary Sources ({cards.length})
                          </h3>
                          <p className="text-sm text-slate-500 !mb-0">
                            Every card links directly to the live pricing page, support doc, store listing, or regulatory filing inspected during this audit.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 mb-6">
                        {categories.map((cat) => {
                          const count = cat === 'All' ? cards.length : cards.filter((c) => c.category === cat).length;
                          const active = evidenceFilter === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setEvidenceFilter(cat)}
                              className={cn(
                                'px-3.5 py-1.5 rounded-full text-xs font-bold transition-all border',
                                active
                                  ? 'bg-slate-950 text-white border-slate-950'
                                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                              )}
                            >
                              {cat} ({count})
                            </button>
                          );
                        })}
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {visibleCards.map((card, idx) => (
                          <a
                            key={idx}
                            href={card.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 hover:border-orange-300 hover:bg-[#FFF7ED]/40 hover:shadow-sm transition-all !no-underline"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 mb-2.5">
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-800 group-hover:bg-orange-100 group-hover:text-orange-800">
                                  {card.category}
                                </span>
                                <span className="text-[11px] font-medium text-slate-400 truncate">
                                  {card.meta}
                                </span>
                              </div>
                              <p className="text-sm text-slate-700 leading-relaxed !mb-4">
                                {card.quote}
                              </p>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs font-bold text-orange-600">
                              <span className="truncate">{card.sourceLabel}</span>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                            </div>
                          </a>
                        ))}
                      </div>
                    </section>
                  );
                })()}

                {/* Transparent Methodology Box ("How we collected this") */}
                {(post as any).methodology && (
                  <div className="mt-12 rounded-2xl border border-slate-200 bg-slate-50/80 p-6">
                    <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 !mb-2">
                      How we collected this
                    </p>
                    <p className="text-sm text-slate-600 leading-relaxed !mb-0">
                      {(post as any).methodology}
                    </p>
                  </div>
                )}

                {/* FAQ Section */}
                <div className="mt-24 pt-16 border-t border-slate-100">
                  <h3 className="text-2xl font-black text-slate-950 mb-8 tracking-tight font-bricolage">Operational FAQ</h3>
                  <Accordion type="multiple" className="w-full">
                    {((post as any).faq || [
                      {
                        question: "How does Zeneva calculate gross profit and margin?",
                        answer: "Zeneva compares the cost price recorded on each product against the selling price on every completed receipt. Reports show gross margin per item, category, and branch — provided cost prices are entered and updated when supplier prices move."
                      },
                      {
                        question: "What makes Zeneva different from generic cloud inventory tools?",
                        answer: "Two things: an embedded local SQLite engine on desktop (and IndexedDB on mobile) so the till keeps selling and printing receipts during internet outages, and pure-arithmetic peer-median forensics that flag unusual cashier voids, discounts, and price overrides without guessing."
                      },
                      {
                        question: "Does Zeneva work when the internet goes down?",
                        answer: "Yes. Cash and card-terminal sales, barcode scanning, and 58mm/80mm ESC/POS thermal receipt printing continue locally offline. All queued mutations sync automatically through the offline reconciliation queue once connectivity returns."
                      },
                      {
                        question: "Can I manage multiple branches from one account?",
                        answer: "Yes. You can scope cashier logins to a single branch, record inter-branch stock transfers with a mandatory receiving confirmation so goods do not vanish in transit, and compare margin percentage, stock turn, and shrinkage across locations."
                      },
                      {
                        question: "Can Zen AI modify my prices or stock without permission?",
                        answer: "No. Zen AI never writes directly to your database. Every action it suggests — restock orders, price adjustments, or dead-stock markdowns — is presented as a proposal card that an authorized manager or owner must review and approve first."
                      }
                    ]).map((item: any, index: number) => (
                      <AccordionItem key={index} value={`item-${index}`} className="border-slate-100">
                        <AccordionTrigger className="text-left font-bold text-slate-900 hover:text-orange-600 transition-all py-4 text-base">
                          {item.question}
                        </AccordionTrigger>
                        <AccordionContent className="text-slate-500 text-base leading-relaxed pb-4">
                          {item.answer}
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                </div>

                {/* Verified E-E-A-T Editorial & Technical Review Credential Box */}
                <div className="mt-14 rounded-2xl border border-slate-200 bg-slate-50/70 p-6 flex flex-col sm:flex-row items-start gap-4">
                  <div className="h-11 w-11 rounded-xl bg-slate-950 text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="h-5 w-5 text-orange-400" />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-black text-slate-950 !mb-0">
                        Authored &amp; Technically Reviewed by Zeneva Retail Engineering
                      </p>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        CAC Reg: BN 9673520
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed !mb-0">
                      Every pricing breakdown, offline SQLite procedure, and loss-prevention formula in this guide is verified against Zeneva&apos;s production POS codebase and published Nigerian vendor tiers. Built in Lagos for physical retail stores across West Africa.
                    </p>
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] font-bold">
                      <Link href="/about/our-mission" className="text-orange-600 hover:underline">
                        Our Mission &amp; Team
                      </Link>
                      <Link href="/compare" className="text-slate-700 hover:text-slate-950 hover:underline">
                        Live Competitor Matrix
                      </Link>
                      <Link href="/status" className="text-slate-700 hover:text-slate-950 hover:underline">
                        System Uptime Observatory
                      </Link>
                    </div>
                  </div>
                </div>
              </div>

              {/* Continue reading.
                  The sidebar version of this is hidden below `lg`, so on a
                  phone — where most of this traffic lands — the article used to
                  end with a pricing pitch and no next article at all. */}
              {relatedPosts.length > 0 && (
                <div className="mt-24 pt-10 border-t border-slate-100">
                  <div className="flex items-baseline justify-between mb-8">
                    <p className="text-[11px] font-bold uppercase tracking-widest text-slate-400">Continue reading</p>
                    <Link href="/blog" className="text-[11px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-900 transition-colors">
                      All articles
                    </Link>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    {relatedPosts.map((p) => (
                      <Link
                        key={p.slug}
                        href={`/blog/${p.slug}`}
                        className="group flex flex-col rounded-2xl border border-slate-200 bg-white p-6 hover:border-slate-300 hover:shadow-sm transition-all"
                      >
                        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-3">
                          {p.category}
                        </span>
                        <h3 className="text-base font-bold leading-snug text-slate-900 mb-3">
                          {p.title}
                        </h3>
                        <p className="text-sm text-slate-500 leading-relaxed line-clamp-3 mb-6">
                          {p.excerpt}
                        </p>
                        <div className="mt-auto flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-900 group-hover:gap-2.5 transition-all">
                          Read · {getReadingMinutes(p.content)} min
                          <ArrowRight className="h-3 w-3" />
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {/* Plans */}
              <div className="mt-24 rounded-[2.5rem] bg-slate-100 text-slate-900 p-8 md:p-16 relative overflow-hidden border border-dashed border-slate-200">
                <div className="absolute inset-0 grid-lines opacity-10 pointer-events-none"></div>
                <div className="relative z-10">
                  <div className="max-w-2xl mb-10">
                    <h3 className="text-3xl md:text-4xl font-black tracking-tight mb-4 leading-tight text-slate-950">
                      Run this on Zeneva
                    </h3>
                    <p className="text-slate-600 font-medium text-lg">
                      Stock, sales, staff and receipts in one place — on the shop PC, on your phone, and offline when the network drops. Start free and move up only when the shop outgrows the caps.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3 mb-10">
                    {PLAN_PROMO.map((plan) => (
                      <div
                        key={plan.name}
                        className={cn(
                          'rounded-2xl p-6 border bg-white',
                          plan.highlight ? 'border-slate-900 shadow-sm' : 'border-slate-200'
                        )}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <p className="text-[10px] font-black uppercase tracking-widest text-slate-950">{plan.name}</p>
                          {plan.highlight && (
                            <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500 bg-slate-100 rounded-full px-2 py-0.5">
                              Most picked
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-slate-900 mb-3">{plan.price}</p>
                        <p className="text-xs text-slate-500 leading-relaxed">{plan.detail}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-4 sm:items-center">
                    <Link href={buildBlogAttributionUrl('/signup', activeSlug, 'footer_plans')} className="hover:bg-[#0f172a] transition-colors text-sm font-medium text-white tracking-tight font-dm-sans bg-[#1e293b] rounded-md pt-2.5 pr-8 pb-2.5 pl-8 shadow-sm text-center">Start free</Link>
                    <Link href={buildBlogAttributionUrl('/pricing', activeSlug, 'footer_plans_pricing')} className="transition-colors text-sm font-medium bg-[#ffffff] border rounded-md px-8 py-2.5 font-dm-sans tracking-tight hover:text-slate-600 text-slate-900 border-stone-200 shadow-sm text-center">Compare plans</Link>
                    <p className="text-xs text-slate-500 font-medium sm:ml-2">No card needed for Starter.</p>
                  </div>
                </div>
              </div>

              {/* Share */}
              <div className="mt-24 pt-10 border-t border-slate-100 flex items-center justify-between">
                 <div className="flex items-center gap-6">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400">Share</span>
                    <div className="flex gap-4">
                      <button type="button" onClick={copyLink} aria-label="Copy article link" title="Copy link" className="text-slate-400 hover:text-slate-900 transition-colors">
                        <Share2 className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={shareOnX} aria-label="Share on X" title="Share on X" className="text-slate-400 hover:text-slate-900 transition-colors">
                        <Twitter className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={shareOnWhatsApp} aria-label="Share on WhatsApp" title="Share on WhatsApp" className="text-slate-400 hover:text-emerald-600 transition-colors">
                        <MessageCircle className="h-4 w-4" />
                      </button>
                    </div>
                 </div>
                 
                 <Button asChild variant="link" className="text-slate-400 hover:text-slate-900 p-0 h-auto text-[11px] font-bold uppercase tracking-widest no-underline">
                    <Link href="/blog" className="flex items-center gap-2">
                      <ChevronLeft className="h-3 w-3" />
                      All articles
                    </Link>
                 </Button>
              </div>
            </article>

            {/* Sidebar / On this page */}
            <aside className="hidden lg:block">
              <div className="sticky top-40 space-y-12">
                 <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 mb-6">On this page</p>
                    <div className="space-y-6">
                       <p className="text-sm font-medium text-slate-500 leading-relaxed border-l-2 border-slate-100 pl-4 mb-4">
                         {post.excerpt || "Strategic breakdown of mission-critical retail operations."}
                       </p>
                       <nav className="flex flex-col gap-4">
                         {headings.map((heading) => {
                           const id = heading.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, '-');
                           return (
                             <button 
                               key={id}
                               onClick={() => {
                                 const el = document.getElementById(id);
                                 if (el) el.scrollIntoView({ behavior: 'smooth' });
                               }}
                               className={cn(
                                 "text-left text-xs font-bold transition-all duration-300",
                                 activeSection === id ? "text-orange-600 pl-2" : "text-slate-500 hover:text-slate-900"
                               )}
                             >
                               {heading}
                             </button>
                           );
                         })}
                       </nav>
                    </div>
                 </div>

                  <div className="pt-10 border-t border-slate-100">
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 mb-4 font-mono">Take Action</p>
                    <div className="flex flex-col gap-3 p-5 rounded-2xl bg-[#FFF7ED]/80 border-2 border-dashed border-orange-200 shadow-sm">
                      <span className="text-[10px] font-black uppercase tracking-widest text-orange-700">
                        Free 1-Till Starter Plan
                      </span>
                      <p className="text-sm font-extrabold text-slate-950 leading-snug">
                        Test Zeneva offline on your shop counter
                      </p>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Up to 1,500 products on your 14-day free Pro trial, thermal &amp; WhatsApp receipts, and margin tracking. No card required.
                      </p>
                      <Link
                        href={buildBlogAttributionUrl('/signup', activeSlug, 'sidebar_cta')}
                        className="mt-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold transition-colors"
                      >
                        Start Free on 1 Till <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={contextualTool.href}
                        className="inline-flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-orange-300 text-slate-800 text-[11px] font-bold transition-colors"
                      >
                        <span className="truncate">{contextualTool.ctaLabel}</span>
                        <Wrench className="h-3 w-3 text-orange-600 shrink-0 ml-1" />
                      </Link>
                      <Link
                        href={buildBlogAttributionUrl('/compare', activeSlug, 'sidebar_compare')}
                        className="inline-flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-slate-300 text-slate-700 text-[11px] font-bold transition-colors"
                      >
                        <span>Compare POS Systems</span>
                        <Layers className="h-3 w-3 text-slate-500 shrink-0 ml-1" />
                      </Link>
                    </div>
                  </div>

                  <div className="pt-10 border-t border-slate-100">
                     <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 mb-6 font-mono">Related</p>
                    <div className="flex flex-col gap-8">
                       {relatedPosts.map(p => (
                         <Link key={p.slug} href={`/blog/${p.slug}`} className="group block">
                            <h4 className="text-sm font-bold leading-snug text-slate-600 group-hover:text-slate-900 transition-colors mb-2">
                               {p.title}
                            </h4>
                            <div className="flex items-center gap-2 text-[10px] font-bold text-slate-300 uppercase tracking-widest">
                               <span>{p.category}</span>
                               <span>·</span>
                               <span>{getReadingMinutes(p.content)} MIN</span>
                            </div>
                         </Link>
                       ))}
                    </div>
                 </div>
              </div>
            </aside>
          </div>
        </main>
        
        {/* Sticky Mobile Floating Conversion Bar for Readers */}
        <aside aria-label="Quick sign-up" className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 px-4 py-2.5 sm:hidden shadow-[0_-4px_25px_rgba(0,0,0,0.08)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
              <p className="text-xs font-bold text-slate-950 truncate">Zeneva Retail POS</p>
            </div>
            <p className="text-[10px] text-slate-500 truncate">14-day free Pro trial &bull; Works offline</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href={buildBlogAttributionUrl('/signup', activeSlug, 'mobile_bar')}
              className="px-4 py-2 bg-primary hover:bg-orange-600 active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition-transform"
            >
              Start Free &rarr;
            </Link>
          </div>
        </aside>

        <MarketingFooter />
      </div>
    </ThemeProvider>
  );
}
