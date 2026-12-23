import * as React from 'react';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import './globals.css';
import { Toaster } from "@/components/ui/toaster";
import { cn } from '@/lib/utils';
import { FirebaseClientProvider } from '@/firebase/client-provider';
import Loader from '@/components/ui/loader';
import { NavigationEvents } from '@/components/ui/navigation-events';
import { POSProvider } from '@/context/pos-context';
import { BranchProvider } from '@/context/branch-context';
import { I18nProvider } from '@/context/i18n-context';
import { LocaleSync } from '@/components/shared/locale-sync';
import { UserActivityTracker } from '@/components/UserActivityTracker';
import { GlobalAnnouncement } from '@/components/GlobalAnnouncement';
import { PromoToastWindow } from '@/components/marketing/promo-toast-window';
import InstallPrompt from '@/components/pwa/install-prompt';
import { TauriUpdater } from '@/components/TauriUpdater';
import { WindowsInstallCoordinator } from '@/components/windows-install-coordinator';
import { UpdatePrompt } from '@/components/update-prompt';
import { DesktopTitleBar } from '@/components/desktop/TitleBar';
import { DesktopLauncher } from '@/components/desktop/DesktopLauncher';
import { TauriLayoutWrapper } from '@/components/desktop/TauriWrapper';
import { ShadowMigrationWatcher } from '@/components/ShadowMigrationWatcher';
import { ChunkErrorListener } from '@/components/shared/chunk-error-listener';
import { FirestoreRecovery } from '@/components/shared/firestore-recovery';
import { ClientSideInitializer } from '@/components/shared/client-initializer';
import { GlobalErrorCatcher } from '@/components/shared/global-error-catcher';
import { LaunchTelemetry } from '@/components/shared/launch-telemetry';
import { PushClickTracker } from '@/components/shared/push-click-tracker';
import { NativeNotificationListener } from '@/components/shared/native-notification-listener';
import { PWAProvider } from '@/context/pwa-context';
import { SplashScreen } from '@/components/shared/splash-screen';
import { PostHogClientProvider, PostHogUserIdentify } from '@/components/shared/posthog-provider';
import { MetaPixelProvider } from '@/components/shared/meta-pixel-provider';

import { ThemeProvider } from '@/components/theme-provider';
import { DM_Sans, Plus_Jakarta_Sans, Inter } from 'next/font/google';

const dmSans = DM_Sans({
  subsets: ['latin'],
  variable: '--font-dm-sans',
  display: 'swap',
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-jakarta',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const siteUrl = 'https://zeneva.space';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  // Deliberately no `alternates` here. Next merges metadata shallowly, so a
  // canonical set on the root layout is inherited by every page that does not
  // set its own — which told Google that /legal/*, /help-center/guides and the
  // standalone blog post were all duplicates of the homepage. Each route owns
  // its canonical; `metadataBase` above lets them be relative.
  //
  // There is no hreflang either, and that is correct as things stand: the 11
  // locales in src/lib/i18n/config.ts are switched client-side from
  // localStorage and are not URL-addressable, so there is no per-language URL
  // to point an alternate at. If locale ever moves into the path or a query
  // param, add hreflang then — claiming it now would point every language at
  // the same English HTML.
  title: {
    default: 'Zeneva - Advanced Inventory Management & Global POS Operating System',
    template: '%s | Zeneva'
  },
  description: 'Zeneva is the operating system for serious retail—combining POS, inventory, storefront, CRM, and AI to predict demand and maximize profit. Built for modern retail. Works offline. Scales online. Powered by Zen AI.',
  keywords: [
    'inventory management software', 
    'retail pos system', 
    'offline capable point of sale',
    'cloud pos nigeria', 
    'multi-currency billing', 
    'usd payment gateway for retail', 
    'pharmacy inventory software', 
    'supermarket pos system',
    'boutique management system', 
    'business analytics dashboard', 
    'global retail OS',
    'pos for mini-marts',
    'free retail pos',
    'loyverse alternative',
    'square pos alternative',
    'zeneva vs quickbooks pos',
    'pos with whatsapp receipt',
    'thermal receipt printer pos software'
  ],
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  applicationName: 'Zeneva',
  authors: [{ name: 'Zeneva Team' }],
  generator: 'Next.js',
  publisher: 'Zeneva',
  referrer: 'origin-when-cross-origin',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/icon-pwa.png', type: 'image/png', sizes: '512x512' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [
      { url: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Zeneva',
  },
  openGraph: {
    title: 'Zeneva - Advanced Inventory Management & Global POS',
    description: 'Zeneva is the operating system for serious retail—combining POS, inventory, storefront, CRM, and AI to predict demand and maximize profit. Works offline. Scales online.',
    url: siteUrl,
    siteName: 'Zeneva',
    images: [
      {
        url: `${siteUrl}/zeneva-og-image.png?v=5`,
        width: 1200,
        height: 630,
        type: 'image/png',
        alt: 'Zeneva Retail Operating System',
      },
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Zeneva - Global Retail OS & POS Platform',
    description: 'Never Lose a Sale. Never Waste Stock. The operating system for serious retail—combining POS, inventory, storefront, and AI demand forecasting.',
    images: [`${siteUrl}/zeneva-og-image.png?v=5`],
    creator: '@zeneva_retail',
  }
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${siteUrl}/#website`,
      'url': siteUrl,
      'name': 'Zeneva',
      'potentialAction': {
        '@type': 'SearchAction',
        'target': `${siteUrl}/help-center?q={search_term_string}`,
        'query-input': 'required name=search_term_string'
      }
    },
    {
      '@type': 'Organization',
      '@id': `${siteUrl}/#organization`,
      name: 'Zeneva',
      url: siteUrl,
      logo: `${siteUrl}/zeneva-og-image.png?v=5`,
      // Machine-readable form of the CAC badge the footer already renders. The
      // badge is an image plus sr-only text; this is what actually gives the
      // registration a chance of being treated as an entity signal.
      legalName: 'Zeneva',
      identifier: {
        '@type': 'PropertyValue',
        name: 'Corporate Affairs Commission (CAC) Business Number',
        value: 'BN 9673520',
      },
      address: {
        '@type': 'PostalAddress',
        addressCountry: 'NG',
      },
      // The product UI ships in these locales (src/lib/i18n/config.ts). Stated
      // here rather than as hreflang because the locales are switched
      // client-side and have no distinct URLs to point an alternate at.
      availableLanguage: [
        'en', 'fr', 'es', 'pt', 'de', 'it', 'ar', 'zh-Hans', 'ja', 'ko', 'hi',
      ],
      sameAs: [
        'https://x.com/zeneva_retail',
        'https://www.instagram.com/zeneva_pos/',
        'https://www.tiktok.com/@zeneva_retail',
        'https://www.youtube.com/@ZenevaPos',
        'https://apps.microsoft.com/detail/9nvn0f8njwmj?hl=en-US&gl=NG',
        'https://play.google.com/store/apps/details?id=com.zeneva.app',
        'https://whop.com/zeneva/zeneva-pos-inventory',
      ]
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${siteUrl}/#software`,
      name: 'Zeneva Retail OS',
      alternateName: 'Zeneva POS',
      url: siteUrl,
      downloadUrl: `${siteUrl}/download`,
      installUrl: [
        'https://apps.microsoft.com/detail/9nvn0f8njwmj?hl=en-US&gl=NG',
        'https://play.google.com/store/apps/details?id=com.zeneva.app',
      ],
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Point of Sale & Retail ERP',
      operatingSystem: 'Windows 10, Windows 11, macOS, Android, iOS, Web',
      description: 'Zeneva is the local-first retail operating system for supermarkets, pharmacies, boutiques, gadget shops, and multi-branch stores — combining offline SQLite POS, ESC/POS thermal printing, live bank transfer verification (Zeneva Terminal), peer-median cashier theft forensics, and Zen AI.',
      publisher: {
        '@id': `${siteUrl}/#organization`,
      },
      featureList: [
        'Local SQLite offline-first POS (zeneva.db) with automatic cloud sync',
        'ESC/POS thermal receipt printing (58mm/80mm USB, Bluetooth & LAN)',
        '1D/2D laser barcode & IMEI/serial number scanning',
        'Zeneva Terminal live bank transfer alert verification at the counter',
        'One-click itemized WhatsApp digital receipt dispatch',
        'Pure-arithmetic peer-median cashier loss prevention forensics',
        'Multi-branch inventory with three-state stock transfer confirmation',
        'Zen AI proposal-only demand & inventory assistant',
        'Multi-currency checkout & reporting (NGN ₦ and USD $)'
      ],
      offers: [
        {
          '@type': 'Offer',
          name: 'Pro Plan',
          price: '13000',
          priceCurrency: 'NGN',
          description: '₦13,000 / $10 per month (₦132,600 / $100 yearly). Starts with a free 14-day Pro trial. Up to 1,500 products, 3 staff accounts, 1 branch, unlimited offline sales & POS, Smart Bulk Import, Online Storefront, and 150 Zen AI credits/month.',
          url: `${siteUrl}/pricing`,
        },
        {
          '@type': 'Offer',
          name: 'Growth Plan',
          price: '22000',
          priceCurrency: 'NGN',
          description: '₦22,000 / $20 per month (₦224,400 / $200 yearly). Up to 10 staff accounts (RBAC), up to 3 branches, debt ledger & partial payments, FEFO batch expiry, loss prevention forensics, Pro reports, email receipts, and 300 Zen AI credits/month.',
          url: `${siteUrl}/pricing`,
        },
        {
          '@type': 'Offer',
          name: 'Business Plan',
          price: '33000',
          priceCurrency: 'NGN',
          description: '₦33,000 / $30 per month (₦336,600 / $300 yearly). Unlimited staff & branches, ABC velocity, AI Business Rating, CRM+, Integrated Zeneva Terminal, and 600 Zen AI credits/month.',
          url: `${siteUrl}/pricing`,
        },
      ],
    },
    {
      // This was a BreadcrumbList. It is not one: a breadcrumb describes where
      // the *current* page sits in the hierarchy, and this is a fixed list of
      // top-level pages emitted from the root layout onto every route.
      // SiteNavigationElement is the correct type for a global nav.
      '@type': 'SiteNavigationElement',
      '@id': `${siteUrl}/#nav`,
      'name': ['Home', 'Pricing', 'Download', 'Compare', 'Zeneva Terminal', 'Zen AI', 'Free Retail Tools', 'Market POS Hubs', 'Blog', 'Use Cases', 'Help Center', 'Our Mission'],
      'url': [
        siteUrl,
        `${siteUrl}/pricing`,
        `${siteUrl}/download`,
        `${siteUrl}/compare`,
        `${siteUrl}/terminal`,
        `${siteUrl}/zen-ai`,
        `${siteUrl}/tools`,
        `${siteUrl}/pos`,
        `${siteUrl}/blog`,
        `${siteUrl}/use-cases`,
        `${siteUrl}/help-center`,
        `${siteUrl}/about/our-mission`,
      ]
    }
  ]
};

import Script from 'next/script';

/**
 * Browser auto-translate mutates React-owned text nodes (wrapping them in
 * `<font>` elements), which makes React's commit throw
 * `NotFoundError: insertBefore` and takes the whole route down with the error
 * screen. The static HTML is always `lang="en"`, so Arabic/other-locale users
 * get offered translation before the client i18n provider runs. Setting
 * `translate="no"` / the notranslate meta blocks that, and this script applies
 * the real locale's lang/dir before first paint so the document never
 * advertises English to a non-English user.
 */
const localeBootScript = `
(function () {
  try {
    var codes = ['en', 'fr', 'es', 'pt', 'de', 'it', 'ar', 'zh', 'ja', 'ko', 'hi'];
    var raw = '';
    try { raw = (localStorage.getItem('zeneva_locale') || '').trim().toLowerCase(); } catch (e) {}
    if (codes.indexOf(raw) === -1) {
      raw = '';
      var candidates = [navigator.language, navigator.languages && navigator.languages[0]];
      for (var i = 0; i < candidates.length; i++) {
        var base = String(candidates[i] || '').toLowerCase().split(/[-_]/)[0];
        if (codes.indexOf(base) !== -1) { raw = base; break; }
      }
    }
    if (raw && codes.indexOf(raw) !== -1) {
      document.documentElement.lang = raw;
      document.documentElement.dir = raw === 'ar' ? 'rtl' : 'ltr';
    }
  } catch (e) {}
})();
`;

/**
 * If a deploy replaces chunks while a client still has the old document (or a
 * stale service worker serves a mix), the app can fail before React hydrates.
 * In that window no error boundary exists, so users get a blank page. This
 * script catches asset-load failures only and paints the same crash screen
 * inline. `ClientSideInitializer` removes it once React is alive, at which
 * point the real boundaries take over.
 */
const bootErrorFallbackScript = `
(function () {
  if (window.__zenevaBootFallback) return;
  window.__zenevaBootFallback = true;
  var shown = false;
  // A browser extension that wraps window.fetch owns its own failures. Left
  // alone, one of its background requests rejecting shows a full-screen error
  // overlay over a page that is working. Registered before any framework
  // listener so the event never reaches it.
  function isExtensionFrame(value) {
    return /(chrome|moz|safari|safari-web|ms-browser)-extension:\\/\\//i.test(String(value || ''));
  }
  window.addEventListener('unhandledrejection', function (e) {
    var reason = e && e.reason;
    if (isExtensionFrame(reason && (reason.stack || reason.message))) {
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener('error', function (e) {
    if (isExtensionFrame(e && e.filename) || isExtensionFrame(e && e.message)) {
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    }
  }, true);
  function showBootError() {
    if (shown || window.__ZENEVA_READY__) return;
    if (document.getElementById('zeneva-boot-error')) return;
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', showBootError, { once: true });
      return;
    }
    shown = true;
    // No React and no Firebase yet, so queue the log for the next successful
    // launch; ClientSideInitializer flushes failed_logs on mount.
    try {
      var queue = JSON.parse(localStorage.getItem('failed_logs') || '[]');
      queue.push({
        payload: {
          message: 'App assets failed to load before Zeneva booted (stale cache or failed deploy)',
          stack: 'Boot fallback: ' + location.href,
          url: location.href,
          userAgent: navigator.userAgent,
          userId: 'unknown',
          businessId: 'unknown',
          type: 'window',
          createdAt: new Date().toISOString()
        },
        error: 'boot-asset-load-failed',
        timestamp: Date.now()
      });
      localStorage.setItem('failed_logs', JSON.stringify(queue.slice(-20)));
    } catch (e) {}
    var el = document.createElement('div');
    el.id = 'zeneva-boot-error';
    el.setAttribute('role', 'alert');
    el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#f9f8f6;color:#1e293b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center';
    el.innerHTML = '<div style="max-width:420px">' +
      '<div style="width:56px;height:56px;border-radius:9999px;background:rgba(239,68,68,.1);margin:0 auto 16px;display:flex;align-items:center;justify-content:center;font-size:26px;line-height:1">\\u26A0</div>' +
      '<h1 style="font-size:1.5rem;margin:0 0 8px">Something went wrong</h1>' +
      '<p style="color:#64748b;font-size:.9rem;line-height:1.5;margin:0 0 24px">We&#39;ve automatically logged this issue and our team will investigate it. Please try refreshing the page or navigating back.</p>' +
      '<button id="zeneva-boot-reload" style="padding:12px 20px;border-radius:12px;border:0;background:#f47125;color:#fff;font-weight:600;font-size:.9rem;cursor:pointer">Reload Page</button>' +
      '</div>';
    document.body.appendChild(el);
    document.getElementById('zeneva-boot-reload').addEventListener('click', function () {
      window.location.reload();
    });
  }
  window.addEventListener('error', function (e) {
    var target = e && e.target;
    if (target && target.tagName === 'SCRIPT' && /_next\\/static|chunks/.test(target.src || '')) {
      showBootError();
      return;
    }
    var message = (e && (e.message || (e.error && e.error.message))) || '';
    if (/ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(message)) {
      showBootError();
    }
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var reason = e && e.reason;
    var text = (reason && (reason.name + ' ' + reason.message)) || String(reason || '');
    if (/ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(text)) {
      showBootError();
    }
  });
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" dir="ltr" translate="no" prefix="og: http://ogp.me/ns#" className={cn('notranslate', dmSans.variable, jakarta.variable, inter.variable)} suppressHydrationWarning>
      <head>
        <meta name="google" content="notranslate" />
        <script dangerouslySetInnerHTML={{ __html: localeBootScript }} />
        <meta name="google-site-verification" content="QGYrHkSlC71065ymk6dZc6DFesm14JeSPw-myjzZVso" />
        <link rel="alternate" type="text/markdown" href="https://zeneva.space/llms.txt" title="Zeneva LLM Context" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://fonts.googleapis.com" />
        <link rel="dns-prefetch" href="https://fonts.gstatic.com" />
        <link rel="dns-prefetch" href="https://code.iconify.design" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000&family=Inter:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:ital,wght@0,200..800;1,200..800&family=Bricolage+Grotesque:opsz,wght@12..96,200..800&display=swap"
        />
        {/* Dark status bar on Android Chrome and desktop browsers */}
        <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#0f0f0f" media="(prefers-color-scheme: dark)" />
        <script dangerouslySetInnerHTML={{ __html: bootErrorFallbackScript }} />
        <Script src="https://code.iconify.design/iconify-icon/2.1.0/iconify-icon.min.js" strategy="afterInteractive" />
        
        {/* Google Analytics */}
        {process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID && (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}`}
              strategy="afterInteractive"
            />
            <Script id="google-analytics" strategy="afterInteractive">
              {`
                window.dataLayer = window.dataLayer || [];
                function gtag(){dataLayer.push(arguments);}
                gtag('js', new Date());
                gtag('config', '${process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}');
              `}
            </Script>
          </>
        )}

        {/* Smartsupp Chat */}
        {process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_SMARTSUPP_KEY && (
          <Script id="smartsupp-chat" strategy="lazyOnload">
            {`
              var _smartsupp = _smartsupp || {};
              _smartsupp.key = '${process.env.NEXT_PUBLIC_SMARTSUPP_KEY}';
              window.smartsupp||(function(d){
              var s=d.getElementsByTagName('script')[0],c=d.createElement('script');
              c.type='text/javascript';c.charset='utf-8';c.async=true;
              c.src='https://www.smartsuppchat.com/loader.js?';s.parentNode.insertBefore(c,s);
              })(document);
            `}
          </Script>
        )}

        {/* Meta Pixel (Zeneva POS Web Pixel — Dataset ID 994105346803834) */}
        {process.env.NODE_ENV === 'production' && (
          <Script id="meta-pixel" strategy="afterInteractive">
            {`
              (function() {
                if (window.__TAURI_INTERNALS__ || window.location.protocol === 'tauri:' || window.location.hostname === 'tauri.localhost') return;
                !function(f,b,e,v,n,t,s)
                {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
                n.callMethod.apply(n,arguments):n.queue.push(arguments)};
                if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
                n.queue=[];t=b.createElement(e);t.async=!0;
                t.src=v;s=b.getElementsByTagName(e)[0];
                s.parentNode.insertBefore(t,s)}(window, document,'script',
                'https://connect.facebook.net/en_US/fbevents.js');
                fbq('init', '${process.env.NEXT_PUBLIC_META_PIXEL_ID || '994105346803834'}');
                fbq('track', 'PageView');
              })();
            `}
          </Script>
        )}

        {/* Tiktok Pixel */}
        {process.env.NODE_ENV === 'production' && (
          <Script id="tiktok-pixel" strategy="afterInteractive">
            {`
               !function (w, d, t) {
                 w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","detach","updateConfig"],ttq.setAndLog=function(t,e){return function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq[ttq.methods[i]]=ttq.setAndLog(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)e[ttq.methods[n]]=ttq.setAndLog(e,ttq.methods[n]);return e},ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=i,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript",o.async=!0,o.src=i+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};
                ttq.load('D2GLT5BC77U9B02LVDL0');
                ttq.page();
              }(window, document, 'ttq');
            `}
          </Script>
        )}

        {/* Twitter Pixel */}
        {process.env.NODE_ENV === 'production' && (
          <Script id="twitter-pixel" strategy="afterInteractive">
            {`
              !function(e,t,n,s,u,a){e.twq||(s=e.twq=function(){s.exe?s.exe.apply(s,arguments):s.queue.push(arguments);
              },s.version='1.1',s.queue=[],u=t.createElement(n),u.async=!0,u.src='https://static.ads-twitter.com/uwt.js',
              a=t.getElementsByTagName(n)[0],a.parentNode.insertBefore(u,a))}(window,document,'script');
              twq('config','ohv59');
            `}
          </Script>
        )}
      </head>
      <body className={cn('font-body antialiased bg-background text-foreground')} suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
          <PostHogClientProvider>
            <MetaPixelProvider />
            <I18nProvider>
            <SplashScreen />
            <ClientSideInitializer />
            <GlobalErrorCatcher />
            {/* Outside FirebaseClientProvider on purpose — it measures people who
                never sign in, and it has to keep reporting on a build where the
                Firebase config itself is the fault. */}
            <LaunchTelemetry />
            <ChunkErrorListener />
            <FirestoreRecovery />
            <FirebaseClientProvider>
              <PWAProvider>
                <UserActivityTracker />
                {/* Inside the Firebase provider on purpose: attributing a tapped
                    push needs the signed-in uid, and it has to cover every route
                    because a notification can deep-link anywhere. */}
                <PushClickTracker />
                <NativeNotificationListener />
                <GlobalAnnouncement />
                <PromoToastWindow />
                <Loader />
                <InstallPrompt />
                <TauriUpdater />
                <WindowsInstallCoordinator />
                <UpdatePrompt />
                <BranchProvider>
                  <POSProvider>
                    <PostHogUserIdentify />
                    <LocaleSync />
                    <TauriLayoutWrapper>
                       <DesktopTitleBar />
                       <ShadowMigrationWatcher />
                       <DesktopLauncher />
                       <Suspense>
                         <NavigationEvents />
                       </Suspense>
                       {children}
                    </TauriLayoutWrapper>
                  </POSProvider>
                </BranchProvider>
              </PWAProvider>
            </FirebaseClientProvider>
            </I18nProvider>
          </PostHogClientProvider>
        </ThemeProvider>
        <Toaster />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </body>
    </html>
  );
}
