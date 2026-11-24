'use client';

import * as React from 'react';
import {
  Sparkles, Bot, Search, ExternalLink, Copy, Check, Filter,
  CheckCircle2, Circle, ArrowUpRight, Award, Zap, Layers,
  Compass, Share2, Eye, ShieldCheck, ChevronDown, ChevronUp,
  RefreshCw, BookmarkCheck, BarChart3, HelpCircle
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';

export interface PlaybookTopic {
  id: string;
  tier: 'S' | 'A' | 'B' | 'C' | 'D';
  title: string;
  description?: string;
  tactics: string[];
}

export const PLAYBOOK_DATA: PlaybookTopic[] = [
  // ==========================================
  // S TIER
  // ==========================================
  {
    id: 's-keywords',
    tier: 'S',
    title: 'Find keywords that bring customers',
    description: 'High-intent commercial discovery to find what buyers actually type when ready to purchase.',
    tactics: [
      'Read sales calls and support questions to find the words buyers use.',
      'Filter buying queries in Search Console to find demand you reach.',
      'Search Google autocomplete to find specific problems buyers want solved.',
      'Rank keywords by buying intent to prioritize likely customers.',
      'Check the live search results to choose the page format buyers expect.',
      'Group searches needing the same answer to keep them on one useful page.',
      'Target a specific buyer and use case to compete for a narrower search.',
    ],
  },
  {
    id: 's-build-pages',
    tier: 'S',
    title: 'Build the pages buyers need',
    description: 'Conversion-oriented landing assets answering pricing, comparison, and switching criteria.',
    tactics: [
      'Put prices and plan limits on one pricing page to answer budget questions.',
      'Compare products on the same criteria to help buyers choose between them.',
      'Explain switching reasons to help buyers choose an alternative.',
      'Show trial terms beside signup to help visitors get started.',
      'Publish discount terms to explain what shoppers will actually pay.',
      'Demonstrate features and integrations to answer purchase objections.',
      'Write migration guides to help customers move from a competitor.',
      'Add a relevant trial or demo button to turn interest into action.',
    ],
  },
  {
    id: 's-topical-authority',
    tier: 'S',
    title: 'Build topical authority',
    description: 'Establish comprehensive topic hubs that prove domain depth to Google and LLM crawlers.',
    tactics: [
      'Choose a product page first to give each topic a commercial purpose.',
      'List related buyer questions to plan complete topic coverage.',
      'Write one broad guide to help readers understand the whole task.',
      'Give detailed questions their own pages to explain the full answer.',
      'Reuse existing answers to fill topic gaps without duplicate pages.',
      'Link broad guides and detailed pages to help readers continue.',
      'Cover the same buyer\'s next problem to expand into another relevant topic.',
    ],
  },
  {
    id: 's-information-gain',
    tier: 'S',
    title: 'Add information gain',
    description: 'Original research, data calculations, and firsthand proofs that AI cannot synthesize from regurgitated copy.',
    tactics: [
      'Read the top ten Google results to see which answers already exist.',
      'Read YouTube transcripts to find demonstrations the articles missed.',
      'Collect forum and review complaints to find unanswered questions.',
      'Compare buyer questions with existing answers to find a research gap.',
      'Let Claude interview you to collect firsthand examples for articles.',
      'Analyze your records to answer a question only your data can resolve.',
      'Count review complaints to show recurring problems in your sample.',
      'Test the same task across products to give buyers a firsthand comparison.',
      'Save observations and calculations to make your findings checkable.',
      'Put evidence beside findings to make the answers easy to verify.',
    ],
  },
  {
    id: 's-improve-content',
    tier: 'S',
    title: 'Improve content you already have',
    description: 'Prune decaying assets and update near-page-one queries into high-converting winners.',
    tactics: [
      'Find pages losing search clicks to choose which answers to update.',
      'Compare seasonal periods to distinguish recurring dips from new ones.',
      'Find relevant pages near page one to choose content worth updating.',
      'Match unanswered queries to existing pages to add missing answers.',
      'Refresh old prices and screenshots to make the instructions usable again.',
      'Compare overlapping pages to find answers that should share one URL.',
      'Merge duplicate answers and redirect old URLs to consolidate pages.',
      'Rewrite weak search titles to explain why someone should open the page.',
    ],
  },
  {
    id: 's-internal-links',
    tier: 'S',
    title: 'Add internal links people will use',
    description: 'Strategic contextual internal routing to guide bot crawls and keep prospects moving toward signups.',
    tactics: [
      'Link articles to relevant product pages to help readers try the tool.',
      'Link to pages with no incoming links to make them discoverable.',
      'Link from established pages to help readers find pages near page one.',
      'Put links beside the questions they answer to give readers a reason to click.',
      'Describe the destination in the linked words to show what opens next.',
      'Vary linked words with the sentence to describe the destination naturally.',
      'Add guides and product pages to your footer to keep them easy to find.',
      'Measure internal-link clicks to find links worth keeping or rewriting.',
    ],
  },

  // ==========================================
  // A TIER
  // ==========================================
  {
    id: 'a-roundup-lists',
    tier: 'A',
    title: 'Get into the lists buyers read',
    description: 'Roundup inclusion in category guides and AI answer sources that drive direct qualified sales.',
    tactics: [
      'Find competitor roundups to locate publishers covering your category.',
      'Check AI\'s cited roundups to find sources used in buying answers.',
      'Find a missing buyer need to give list authors a reason to add you.',
      'Send a tested feature or fresh example to support your proposed addition.',
      'Send the author your exact addition to make the edit easy to assess.',
      'Refresh your roundup entries to keep the product details accurate.',
    ],
  },
  {
    id: 'a-recover-links',
    tier: 'A',
    title: 'Recover links you already earned',
    description: 'Reclaim 404s, brand mentions, and stolen graphic credits to capture zero-friction link equity.',
    tactics: [
      'Find unlinked brand mentions to ask editors to link readers to the source.',
      'Search for reused charts and quotes to find missing source credits.',
      'Restore removed pages with live backlinks to make those links useful.',
      'Redirect old URLs to equivalent replacements to restore reader access.',
    ],
  },
  {
    id: 'a-competitor-links',
    tier: 'A',
    title: 'Find link opportunities through competitors',
    description: 'Reverse-engineer why publishers cited rivals and pitch the missing proof or update.',
    tactics: [
      'Inspect competitors\' linked pages to find resources publishers cite.',
      'Read the sentence around each link to learn why the author added it.',
      'Add missing evidence to give those publishers a useful new source.',
      'Pitch the specific missing answer to show what your resource adds.',
    ],
  },
  {
    id: 'a-replace-broken-resources',
    tier: 'A',
    title: 'Replace broken and outdated resources',
    description: 'Find dead competitor URLs and shutdown tools to offer modern, functional replacements.',
    tactics: [
      'Find dead competitor URLs with backlinks to locate broken references.',
      'Read archived pages to learn what readers expected from the dead URL.',
      'Publish a matching replacement to give editors a working source.',
      'Send the broken link and replacement to make the repair easy.',
      'Find guides naming closed tools to offer a current replacement.',
    ],
  },
  {
    id: 'a-publish-stats',
    tier: 'A',
    title: 'Publish statistics people can cite',
    description: 'Original benchmarks and data studies that turn your domain into an authoritative industry primary source.',
    tactics: [
      'Choose a question your buyers need answered to make the research useful.',
      'Publish original statistics to give writers a source they can cite.',
      'Explain the sample and method to make each statistic checkable.',
      'Write each finding as a complete sentence to make it easy to quote.',
      'Keep research URLs stable to preserve links when findings change.',
      'Link research to relevant product pages to help readers try the tool.',
    ],
  },
  {
    id: 'a-journalist-requests',
    tier: 'A',
    title: 'Answer journalist requests',
    description: 'Earn high-tier news citations and press links through Qwoted and responsive expert commentary.',
    tactics: [
      'Show real experience in your profile to help reporters assess you.',
      'Check Qwoted requests to find reporters who need your knowledge.',
      'Filter by topic and deadline to find requests you can answer.',
      'Lead with a direct answer to give the journalist a usable quote.',
      'Add an original number or firsthand example to support the quote.',
      'Include your research page to let the journalist verify the answer.',
      'Log requests and replies to avoid pitching the same request twice.',
    ],
  },
  {
    id: 'a-missing-visuals',
    tier: 'A',
    title: 'Build the visual an article is missing',
    description: 'Provide high-quality custom graphics and diagrams for third-party guides that lack illustrations.',
    tactics: [
      'Find text-heavy guides to locate explanations that need a visual.',
      'Offer a graphic for a named section to give the author a clear use.',
      'Ask before making graphics to spend time on interested publishers.',
      'Use the author\'s checked facts to make a graphic they can trust.',
      'Send the image and embed code to make publishing and source credit easy.',
    ],
  },
  {
    id: 'a-article-to-video',
    tier: 'A',
    title: 'Turn another author\'s article into a video',
    description: 'Create concise product demo recordings to embed directly into text-only third-party guides.',
    tactics: [
      'Find guides missing a demo to offer a video their readers could use.',
      'Pitch a short video for one section to explain exactly what you will make.',
      'Record the steps after the author agrees to produce something they want.',
      'Send the finished video with source-credit wording to make adding it easy.',
    ],
  },
  {
    id: 'a-free-tools',
    tier: 'A',
    title: 'Build free tools that earn links',
    description: 'Embeddable calculators, interactive generators, and utility apps that naturally attract inbound links.',
    tactics: [
      'Find a repeated buyer calculation to choose a useful free tool to build.',
      'Ask Claude to build a calculator to answer the buyer\'s question.',
      'Test normal and unusual inputs to check the tool\'s answers work.',
      'Give the tool a permanent page to give publishers a place to link.',
      'Offer the tool to relevant guides to give their readers a shortcut.',
    ],
  },
  {
    id: 'a-editorial-links',
    tier: 'A',
    title: 'Exchange relevant editorial links',
    description: 'High-relevance collaborative content co-marketing with non-competing complementary software vendors.',
    tactics: [
      'Join a relevant business network to find editorial link partners.',
      'Match links with the surrounding topic to make each reference useful.',
      'Link to the answer readers need to give each placement a purpose.',
      'Log published sources and destinations to track delivered links.',
    ],
  },

  // ==========================================
  // B TIER
  // ==========================================
  {
    id: 'b-programmatic-pages',
    tier: 'B',
    title: 'Build useful programmatic pages',
    description: 'Scalable data-driven pages for multi-location, multi-industry, or inventory matrix terms without spam.',
    tactics: [
      'Combine categories and real buyer needs to find distinct page ideas.',
      'Merge combinations needing the same answer to avoid duplicate pages.',
      'Add specific facts to each page to answer its particular question.',
      'Store verified facts in a spreadsheet to reuse them across templates.',
      'Review a small draft batch to fix the template before scaling.',
      'Link each page to the matching offer to give buyers a next action.',
    ],
  },
  {
    id: 'b-parasite-seo',
    tier: 'B',
    title: 'Use parasite SEO',
    description: 'Leverage established high-authority domains to capture immediate search real estate for ultra-competitive head terms.',
    tactics: [
      'Check which platforms rank for your query to choose where to publish.',
      'Publish complete answers there to reach buyers using those platforms.',
      'Put the search topic in the headline to make the page\'s subject clear.',
      'Answer the question in the opening to make the page useful at once.',
      'Adapt each article\'s format to fit how the platform\'s readers use it.',
      'Link to a relevant next step to bring interested readers to your site.',
    ],
  },
  {
    id: 'b-ai-gaps',
    tier: 'B',
    title: 'Find gaps in AI recommendations',
    description: 'Audit Perplexity, ChatGPT, and Gemini query citations to reverse-engineer missed mentions.',
    tactics: [
      'Save real buying questions to make AI visibility checks repeatable.',
      'Test each AI separately to see where your brand gets recommended.',
      'Record brands and citations separately to identify missing sources.',
      'Find prompts naming competitors to choose answers to investigate.',
      'Read repeated citation sources to learn which evidence those answers use.',
      'Improve your answer or pitch the cited page to address the gap.',
      'Repeat the same checks after edits to see if recommendations changed.',
    ],
  },
  {
    id: 'b-youtube-answers',
    tier: 'B',
    title: 'Publish YouTube answers buyers search for',
    description: 'Visual demonstration search optimization capturing Google Video pack real estate and transcript citations.',
    tactics: [
      'Check for videos in search results to choose a useful video topic.',
      'Target a specific product question to help buyers make a decision.',
      'Record the product completing the task to prove the instructions work.',
      'Name the task in the video title to show searchers what the video answers.',
      'Add captions and chapters to help viewers find the answer they need.',
      'Answer buyer questions in the description to explain the demo.',
      'Embed videos beside written answers to let readers watch the steps.',
    ],
  },
  {
    id: 'b-local-visibility',
    tier: 'B',
    title: 'Improve local search visibility',
    description: 'Connect software entity presence with regional retail commerce hubs, reviews, and Google Maps entities.',
    tactics: [
      'Choose the specific business category to describe the service you sell.',
      'Match business names and contact details to help customers identify you.',
      'Link your profile to the matching service page to show the right offer.',
      'Complete contact and booking details to help customers reach you.',
      'Ask for honest reviews after each job to collect recent feedback.',
      'Reply with relevant public details to answer reviewers personally.',
      'Upload real job photos to show customers the work your business does.',
      'Publish current offers to give profile visitors a reason to act.',
    ],
  },
  {
    id: 'b-author-transparency',
    tier: 'B',
    title: 'Show who is behind the content',
    description: 'E-E-A-T trust signals that validate author identity, credentials, and real operational software testing.',
    tactics: [
      'Add a real author byline to let readers check who wrote the advice.',
      'Link bylines to relevant experience to explain the author\'s knowledge.',
      'Show firsthand tests to support the author\'s recommendations.',
      'Publish a factual About us page to help readers identify the business.',
      'Keep company facts consistent to make your business easy to recognize.',
    ],
  },
  {
    id: 'b-page-accessibility',
    tier: 'B',
    title: 'Make important pages accessible',
    description: 'Crawlability and indexation verification to ensure Googlebot and AI web fetchers render critical content.',
    tactics: [
      'Inspect URLs in Search Console to check whether Google can index them.',
      'Fix unintended blocks and noindex tags to make intended pages accessible.',
      'Add pages to navigation and sitemaps to help search engines find them.',
      'Use working, crawlable links to let search engines follow them.',
      'Correct canonical URLs to identify your preferred page version.',
      'Check rendered pages to confirm readers and crawlers can see the answer.',
    ],
  },

  // ==========================================
  // C TIER
  // ==========================================
  {
    id: 'c-timely-topics',
    tier: 'C',
    title: 'Find timely topics',
    description: 'Capitalize on fast-moving industry regulatory updates, fiscal tax laws, and software migration panics.',
    tactics: [
      'Filter Google Trends by category and country to find rising searches.',
      'Check trend history to distinguish seasonal demand from a short spike.',
      'Cover relevant rising questions to reach buyers asking something new.',
      'Read the original news announcement to explain what changed accurately.',
      'Explain news using your expertise to help readers understand its effect.',
      'Share the timely finding with relevant reporters to offer a useful source.',
    ],
  },
  {
    id: 'c-vendor-case-studies',
    tier: 'C',
    title: 'Earn links through tools you use',
    description: 'Pitch case studies and testimonials to developer and infrastructure vendors you pay for.',
    tactics: [
      'List software you use to find vendors that could feature your story.',
      'Document your workflow and result to give vendors a customer story.',
      'Send the case study to the right editor to propose a customer feature.',
    ],
  },
  {
    id: 'c-business-listings',
    tier: 'C',
    title: 'Claim relevant business listings',
    description: 'Foundational citations in government registers, commercial business registries, and supplier directories.',
    tactics: [
      'Find eligible supplier directories to make your business discoverable.',
      'Complete eligible government profiles to help buyers find your business.',
      'Add your website where allowed to help directory visitors reach you.',
      'Keep listing details consistent to help people recognize your business.',
    ],
  },
  {
    id: 'c-reviews-coverage',
    tier: 'C',
    title: 'Get customer reviews and independent coverage',
    description: 'High-trust software comparison site profiles (G2, Capterra) heavily weighted in LLM training corpora.',
    tactics: [
      'Complete G2 and Capterra profiles to help buyers compare your product.',
      'Ask customers for real reviews to give buyers firsthand evidence.',
      'Give reviewers access and current facts to help them test your product.',
      'Answer relevant community questions to help people researching a purchase.',
    ],
  },
  {
    id: 'c-cross-platform',
    tier: 'C',
    title: 'Reuse research across platforms',
    description: 'Siphon traffic and build brand entity prominence across Reddit, Quora, Medium, and Substack.',
    tactics: [
      'Turn articles into YouTube demos to reach people who want to watch.',
      'Share original findings on Reddit to answer questions with evidence.',
      'Answer existing Quora questions to reach people seeking those answers.',
      'Adapt research for Medium or Substack to reach their readers.',
      'Work with complementary creators to reach buyers who follow them.',
    ],
  },
  {
    id: 'c-linkedin-seo',
    tier: 'C',
    title: 'Publish LinkedIn articles people can find',
    description: 'Rank for high-intent B2B search terms directly in Google search with LinkedIn domain authority.',
    tactics: [
      'Choose queries LinkedIn already ranks for to target suitable topics.',
      'Put the query early in the headline to make the search topic clear.',
      'Check your headline before publishing to get a relevant article URL.',
      'Lead with an answer and example to make the article useful at once.',
      'Link from relevant pages on your site to help readers find the article.',
    ],
  },
  {
    id: 'c-carousels-short-videos',
    tier: 'C',
    title: 'Turn articles into carousels and short videos',
    description: 'Bite-sized visual snippets for social channels with clear backlinks to canonical product pages.',
    tactics: [
      'Put one answer on each carousel slide to make the steps easy to follow.',
      'Write descriptive captions and alt text to explain each slide.',
      'Cut a product demo into short answers to reuse the parts buyers ask about.',
      'Show the product or result immediately to make the video clear.',
      'Repeat formats bringing relevant enquiries to build a useful routine.',
      'Offer a related guide at the end to give viewers a clear next step.',
    ],
  },
  {
    id: 'c-claude-repeatable-job',
    tier: 'C',
    title: 'Give Claude a repeatable SEO job',
    description: 'Automate content updates, prompt-engineered drafts, and GSC log verification via Claude & Distribb.',
    tactics: [
      'Connect Search Console and your CMS to let Claude prepare page edits.',
      'Save product facts and writing examples to give Claude accurate context.',
      'Save instructions and finished examples to make Claude\'s job repeatable.',
      'Save corrections in the playbook to stop the same mistake recurring.',
      'Schedule page and citation checks to turn fresh data into useful edits.',
      'Open each published URL to confirm the intended change appeared.',
      'Log finished jobs and failed attempts to resume without duplicate posts.',
    ],
  },
  {
    id: 'c-track-revenue',
    tier: 'C',
    title: 'Track the actions that produce customers',
    description: 'Attribute inbound revenue to specific content pieces and distribution channels.',
    tactics: [
      'Save starting metrics and page edits to compare results after changes.',
      'Track sales by landing page to find content bringing customers.',
      'Tag distribution links to find platforms sending interested visitors.',
      'Track profile calls and bookings to measure local enquiries.',
    ],
  },

  // ==========================================
  // D TIER
  // ==========================================
  {
    id: 'd-search-sharing-previews',
    tier: 'D',
    title: 'Improve search and sharing previews',
    description: 'High CTR SERP snippets, OpenGraph image cards, and consistent headline promises.',
    tactics: [
      'Write specific meta descriptions to explain why someone should visit.',
      'Match the title and main heading to keep the page\'s promise consistent.',
      'Set a useful sharing image and title to make shared links understandable.',
    ],
  },
  {
    id: 'd-structured-data',
    tier: 'D',
    title: 'Add accurate structured data',
    description: 'Schema.org JSON-LD markup allowing Google Rich Results and LLMs to parse product specifications.',
    tactics: [
      'Add supported structured data to describe your content for search engines.',
      'Match structured data to visible facts to keep both versions accurate.',
      'Run Google\'s Rich Results Test to find supported structured data errors.',
    ],
  },
  {
    id: 'd-page-friction',
    tier: 'D',
    title: 'Remove page friction',
    description: 'Technical page speed, script pruning, mobile accessibility, and crawler indexing via llms.txt.',
    tactics: [
      'Compress oversized images to reduce what visitors need to download.',
      'Remove unnecessary scripts to reduce work the browser must do.',
      'Fix broken mobile interactions to help visitors complete the next action.',
      'Add llms.txt for compatible agents to give them an index of your pages.',
    ],
  },
];

export function AiVisibilityPlaybook() {
  const { toast } = useToast();
  const [selectedTier, setSelectedTier] = React.useState<'ALL' | 'S' | 'A' | 'B' | 'C' | 'D'>('ALL');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [expandedTopics, setExpandedTopics] = React.useState<Record<string, boolean>>({});
  const [checkedTactics, setCheckedTactics] = React.useState<Record<string, boolean>>({});
  const [copiedTopicId, setCopiedTopicId] = React.useState<string | null>(null);

  // Load progress from localStorage
  React.useEffect(() => {
    try {
      const stored = localStorage.getItem('zeneva_ai_visibility_playbook_v1');
      if (stored) {
        setCheckedTactics(JSON.parse(stored));
      }
    } catch (e) {
      // ignore
    }
  }, []);

  // Save progress
  const toggleTactic = (tacticKey: string) => {
    setCheckedTactics((prev) => {
      const next = { ...prev, [tacticKey]: !prev[tacticKey] };
      try {
        localStorage.setItem('zeneva_ai_visibility_playbook_v1', JSON.stringify(next));
      } catch (e) {
        // ignore
      }
      return next;
    });
  };

  const toggleTopicExpand = (topicId: string) => {
    setExpandedTopics((prev) => ({ ...prev, [topicId]: !prev[topicId] }));
  };

  // Expand all / collapse all
  const handleToggleAll = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    PLAYBOOK_DATA.forEach((t) => {
      next[t.id] = expand;
    });
    setExpandedTopics(next);
  };

  // Calculate totals
  const totalTactics = React.useMemo(() => {
    return PLAYBOOK_DATA.reduce((acc, t) => acc + t.tactics.length, 0);
  }, []);

  const completedTacticsCount = React.useMemo(() => {
    return Object.values(checkedTactics).filter(Boolean).length;
  }, [checkedTactics]);

  const completionPercentage = Math.round((completedTacticsCount / totalTactics) * 100) || 0;

  // Filtered topics
  const filteredTopics = React.useMemo(() => {
    return PLAYBOOK_DATA.filter((topic) => {
      if (selectedTier !== 'ALL' && topic.tier !== selectedTier) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const titleMatch = topic.title.toLowerCase().includes(q);
        const descMatch = topic.description?.toLowerCase().includes(q) || false;
        const tacticMatch = topic.tactics.some((t) => t.toLowerCase().includes(q));
        return titleMatch || descMatch || tacticMatch;
      }
      return true;
    });
  }, [selectedTier, searchQuery]);

  const copyClaudePrompt = (topic: PlaybookTopic) => {
    const prompt = `You are an elite SEO & AEO (AI Engine Optimization) growth engineer for Zeneva (https://zeneva.space) — an industrial-grade, local-first retail POS & ERP software for modern retail stores with offline SQLite sync, laser barcode scanning, and multi-store inventory.

Using the Distribb SEO connector, my website facts, and Search Console data, execute the following tactical playbook topic:

TOPIC: ${topic.title} (Tier: ${topic.tier})
GOAL: Maximize brand citation frequency and rank top across Google SERPs and LLM answer engines (OpenAI ChatGPT, Google Gemini, Perplexity).

Please work through each of these bullet tactics systematically and provide actionable outputs for zeneva.space:
${topic.tactics.map((t, idx) => `${idx + 1}. ${t}`).join('\n')}

Format your output with:
1. Exact keyword & page targets
2. Content outline & technical markup recommendations
3. Firsthand data/evidence required
4. Next execution steps`;

    navigator.clipboard.writeText(prompt);
    setCopiedTopicId(topic.id);
    toast({
      title: 'Claude Prompt Copied!',
      description: `Tactical prompt for "${topic.title}" ready to paste into Claude.`,
    });
    setTimeout(() => setCopiedTopicId(null), 2500);
  };

  const copyAllPlaybookMarkdown = () => {
    let md = `# 10/10 AI Visibility Growth with Fable 5.2\n(232 tactics behind 170,000 AI mentions. RANKED)\nThese are the SEO tactics you need to be found on Google and in AI answers in 2027.\n\n`;
    ['S', 'A', 'B', 'C', 'D'].forEach((tier) => {
      md += `## ${tier} Tier\n\n`;
      PLAYBOOK_DATA.filter((t) => t.tier === tier).forEach((t) => {
        md += `### ${t.title}\n`;
        t.tactics.forEach((bullet) => {
          md += `- ${bullet}\n`;
        });
        md += `\n`;
      });
    });
    navigator.clipboard.writeText(md);
    toast({
      title: 'Full Playbook Copied as Markdown',
      description: 'All 232 tactics formatted and ready to share or archive.',
    });
  };

  const getTierBadgeColor = (tier: string) => {
    switch (tier) {
      case 'S':
        return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800';
      case 'A':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800';
      case 'B':
        return 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-800';
      case 'C':
        return 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-800';
      case 'D':
      default:
        return 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800';
    }
  };

  return (
    <div className="space-y-6 font-sans">
      {/* HERO BANNER: 10/10 AI VISIBILITY GROWTH */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white p-6 sm:p-8 border border-slate-800 shadow-xl">
        <div className="absolute top-0 right-0 w-96 h-96 bg-purple-600/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-1/3 w-80 h-80 bg-orange-600/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-orange-400" /> Fable 5.2 Framework
            </span>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5 text-purple-400" /> 232 Tactics · 170,000 AI Mentions
            </span>
            <span className="px-3 py-1 rounded-full text-xs font-mono font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              2027 AEO Benchmark
            </span>
          </div>

          <div className="max-w-4xl space-y-2">
            <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-white">
              10/10 AI Visibility Growth with Fable 5.2
            </h1>
            <p className="text-sm sm:text-base text-slate-300 font-medium leading-relaxed">
              These are the ranked SEO and AEO tactics you need to be found on Google and in AI answers in 2027.
              Give Claude your website (<code className="text-orange-300 font-mono text-xs">zeneva.space</code>), the Distribb connector, your product facts, and Search Console data. Pick one topic below and ask it to work through the bullets.
            </p>
          </div>

          {/* CONNECTOR & TOOLS INTEGRATION BAR */}
          <div className="pt-2 flex flex-wrap items-center gap-3">
            <a
              href="https://claude.ai/directory/distribb"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-md transition-all group"
            >
              <Bot className="w-4 h-4" />
              <span>Connect Distribb to Claude</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
            </a>

            <a
              href="https://distribb.io/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs border border-slate-700 shadow-sm transition-all group"
            >
              <Zap className="w-4 h-4 text-orange-400" />
              <span>DISTRIBB.IO Official Platform</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
            </a>

            <Button
              variant="outline"
              size="sm"
              onClick={copyAllPlaybookMarkdown}
              className="bg-transparent hover:bg-white/10 text-white border-white/20 text-xs font-semibold gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Full Playbook (Markdown)
            </Button>
          </div>

          {/* PROGRESS METRICS & QUICK HOW-TO */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-3">
            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800/80">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Execution Progress
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-black text-white">{completedTacticsCount}</span>
                <span className="text-xs text-slate-400">/ {totalTactics} tactics ({completionPercentage}%)</span>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full mt-2 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-emerald-500 transition-all duration-500"
                  style={{ width: `${completionPercentage}%` }}
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800/80">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Tier Breakdown
              </span>
              <div className="flex items-center gap-1.5 text-xs font-mono font-bold mt-1">
                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">S: 6</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">A: 10</span>
                <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300">B: 7</span>
                <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300">C: 9</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-500/20 text-slate-300">D: 3</span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1.5">35 comprehensive topic areas</p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800/80 md:col-span-2 flex flex-col justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Workflow Instructions
              </span>
              <p className="text-xs text-slate-300 leading-relaxed">
                Connect the <strong className="text-white">Distribb Claude Connector</strong>, pick any topic below, click <strong className="text-orange-300">&ldquo;Copy Claude Prompt&rdquo;</strong>, and paste directly into your Claude workspace to execute the tactical bullets with live Search Console data.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* FILTER & CONTROL TOOLBAR */}
      <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        {/* Tier Buttons */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider mr-1">Filter Tier:</span>
          {(['ALL', 'S', 'A', 'B', 'C', 'D'] as const).map((tier) => (
            <button
              key={tier}
              onClick={() => setSelectedTier(tier)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                selectedTier === tier
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {tier === 'ALL' ? 'All Tiers (35)' : `${tier} Tier (${PLAYBOOK_DATA.filter((t) => t.tier === tier).length})`}
            </button>
          ))}
        </div>

        {/* Search input & bulk collapse */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-[220px] sm:min-w-[280px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search 232 tactics or topics..."
              className="pl-9 h-9 text-xs bg-slate-50 dark:bg-slate-900"
            />
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleToggleAll(true)}
            className="text-xs h-9 text-slate-600 dark:text-slate-400"
          >
            Expand All
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleToggleAll(false)}
            className="text-xs h-9 text-slate-600 dark:text-slate-400"
          >
            Collapse
          </Button>
        </div>
      </div>

      {/* TOPICS & TACTICS GRID */}
      <div className="grid grid-cols-1 gap-4">
        {filteredTopics.map((topic, topicIndex) => {
          const isExpanded = expandedTopics[topic.id] ?? (topic.tier === 'S' || selectedTier !== 'ALL');
          const topicTacticsDone = topic.tactics.filter((t) => checkedTactics[`${topic.id}-${t}`]).length;
          const isFullyDone = topicTacticsDone === topic.tactics.length;

          return (
            <div
              key={topic.id}
              className={`rounded-2xl border transition-all duration-200 bg-white dark:bg-slate-950 shadow-sm ${
                isFullyDone
                  ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/20 dark:bg-emerald-950/10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {/* Card Header / Summary */}
              <div className="p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div
                  className="flex items-start gap-3 flex-1 cursor-pointer select-none"
                  onClick={() => toggleTopicExpand(topic.id)}
                >
                  <span
                    className={`px-2.5 py-1 rounded-md text-xs font-black border font-mono shrink-0 ${getTierBadgeColor(
                      topic.tier
                    )}`}
                  >
                    {topic.tier} TIER
                  </span>

                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                        {topic.title}
                      </h3>
                      {isFullyDone && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" /> Complete
                        </span>
                      )}
                    </div>
                    {topic.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {topic.description}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right controls: Progress + Prompt button + Collapse trigger */}
                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  <span className="text-xs font-mono font-bold text-slate-400 mr-1">
                    {topicTacticsDone}/{topic.tactics.length} done
                  </span>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      copyClaudePrompt(topic);
                    }}
                    className="h-8 text-xs font-bold gap-1.5 border-purple-300 dark:border-purple-800 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950"
                  >
                    {copiedTopicId === topic.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied Prompt!</span>
                      </>
                    ) : (
                      <>
                        <Bot className="w-3.5 h-3.5 text-purple-600" />
                        <span>Copy Claude Prompt</span>
                      </>
                    )}
                  </Button>

                  <button
                    onClick={() => toggleTopicExpand(topic.id)}
                    className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-900"
                  >
                    {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* TACTIC BULLETS ACCORDION */}
              {isExpanded && (
                <div className="px-4 sm:px-5 pb-5 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="space-y-2.5 pt-3">
                    {topic.tactics.map((tactic, tIdx) => {
                      const tacticKey = `${topic.id}-${tactic}`;
                      const isDone = !!checkedTactics[tacticKey];

                      return (
                        <div
                          key={tIdx}
                          onClick={() => toggleTactic(tacticKey)}
                          className={`flex items-start gap-3 p-3 rounded-xl border text-xs sm:text-sm cursor-pointer select-none transition-all ${
                            isDone
                              ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900 text-slate-700 dark:text-slate-300'
                              : 'bg-slate-50/60 dark:bg-slate-900/40 border-slate-200/70 dark:border-slate-800/70 hover:bg-slate-100/60 dark:hover:bg-slate-900 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <div className="pt-0.5 shrink-0">
                            {isDone ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 hover:text-slate-400" />
                            )}
                          </div>
                          <span className={`flex-1 leading-relaxed ${isDone ? 'line-through text-slate-400 dark:text-slate-500' : ''}`}>
                            {tactic}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Topic Action Footer */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/60 flex flex-wrap items-center justify-between text-xs text-slate-400 gap-2">
                    <span className="flex items-center gap-1.5 font-medium">
                      <BookmarkCheck className="w-3.5 h-3.5 text-orange-600" />
                      Topic ID: <code className="font-mono text-slate-500">{topic.id}</code>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          const promptText = topic.tactics.join('\n- ');
                          navigator.clipboard.writeText(`- ${promptText}`);
                          toast({ title: 'Bullets copied to clipboard' });
                        }}
                        className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 underline font-medium"
                      >
                        Copy raw bullets
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* FOOTER CALLOUT: DISTRIBB REPLICATION & ATTRIBUTION */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#FAF9F5] dark:bg-slate-900/60 p-6 sm:p-8 space-y-4 text-center">
        <div className="inline-flex items-center justify-center p-3 rounded-2xl bg-orange-100 dark:bg-orange-950 text-orange-600 mb-1">
          <Bot className="w-7 h-7" />
        </div>
        <div className="max-w-2xl mx-auto space-y-2">
          <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
            Ready to Replicate These Results for Zeneva?
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            This is the full playbook behind 170,000 AI mentions. Connect the{' '}
            <a
              href="https://distribb.io/"
              target="_blank"
              rel="noreferrer"
              className="text-orange-600 dark:text-orange-400 font-bold hover:underline"
            >
              DISTRIBB.IO
            </a>{' '}
            SEO connector to your Claude workspace and let it replicate these 232 tactics for{' '}
            <code className="text-slate-800 dark:text-slate-200 font-bold">zeneva.space</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <a
            href="https://claude.ai/directory/distribb"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs shadow-md transition-all"
          >
            <Sparkles className="w-4 h-4" />
            <span>Open Distribb Connector in Claude Directory</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <a
            href="https://distribb.io/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-bold text-xs border border-slate-200 dark:border-slate-700 shadow-sm transition-all"
          >
            <span>Visit Distribb.io</span>
            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
          </a>
        </div>

        <p className="text-[11px] text-slate-400 pt-2 italic">
          Playbook curated by Borja (Distribb.io) — Native integration for Zeneva Enterprise AEO Engine.
        </p>
      </div>
    </div>
  );
}
