import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function middleware(req: NextRequest) {
    const url = req.nextUrl;
    const pathname = url.pathname;

    // Stamp the edge-resolved ISO-2 country code into a short-lived cookie on
    // HTML requests so pricing & billing pages know Nigeria (NG -> NGN) vs Global
    // (USD) on the very first paint without flashing the wrong currency or
    // waiting on third-party IP APIs.
    const rawEdgeCountry = (
        req.headers.get("x-vercel-ip-country") ||
        req.headers.get("cf-ipcountry") ||
        req.headers.get("cloudfront-viewer-country") ||
        ""
    ).trim().toUpperCase();
    const edgeCountry = /^[A-Z]{2}$/.test(rawEdgeCountry) && rawEdgeCountry !== "XX" && rawEdgeCountry !== "T1"
        ? rawEdgeCountry
        : null;
    const withGeoCookie = (res: NextResponse): NextResponse => {
        if (edgeCountry && req.cookies.get("zeneva_geo_country")?.value !== edgeCountry) {
            res.cookies.set("zeneva_geo_country", edgeCountry, {
                path: "/",
                maxAge: 1800,
                sameSite: "lax",
                httpOnly: false,
            });
        }
        return res;
    };

    // Handle CORS for all API routes (to support Tauri desktop apps)
    //
    // The origin is reflected rather than allow-listed because the native
    // shells call the hosted API from origins that vary by platform
    // (tauri://localhost, https://tauri.localhost, capacitor://…).
    //
    // `Access-Control-Allow-Credentials` is deliberately NOT set. Every API
    // route here authenticates from the `Authorization` header, never an
    // ambient cookie, so credentials are unnecessary — and reflecting an
    // arbitrary origin *with* credentials would let any site a logged-in user
    // visits make authenticated cross-origin calls and read the responses.
    // src/app/api/admin/_guard.ts makes the same choice for the same reason.
    if (pathname.startsWith("/api/")) {
        const origin = req.headers.get("origin") || "*";

        // Handle preflight OPTIONS request
        if (req.method === "OPTIONS") {
            return new NextResponse(null, {
                status: 204,
                headers: {
                    "Access-Control-Allow-Origin": origin,
                    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
                    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, Accept",
                    "Vary": "Origin",
                },
            });
        }

        // Proceed to the API route, and append CORS headers to the response
        const res = NextResponse.next();
        res.headers.set("Access-Control-Allow-Origin", origin);
        res.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, Accept");
        res.headers.set("Vary", "Origin");
        return res;
    }

    // Get hostname (e.g. zeneva.space, shop.zeneva.space, localhost:3000)
    const hostname = req.headers.get("host") || "";

    // Remove port if present
    const domain = hostname.split(":")[0];

    // Define restricted subdomains that should NOT be rewritten to /store
    const restrictedSubdomains = ["www", "app", "localhost"];

    // Logic for zeneva.space subdomains
    if (domain.endsWith(".zeneva.space") && domain !== "zeneva.space") {
        const subdomain = domain.replace(".zeneva.space", "");

        // If it's a restricted subdomain (like www.zeneva.space), let it pass through (don't rewrite to store)
        if (restrictedSubdomains.includes(subdomain)) {
            return NextResponse.next();
        }

        // Rewrite to the store path
        // e.g. zeneva-shop.zeneva.space/cart -> zeneva.space/store/zeneva-shop/cart
        console.log(`[Middleware] Rewriting subdomain ${subdomain} to /store/${subdomain}`);
        url.pathname = `/store/${subdomain}${url.pathname}`;
        return NextResponse.rewrite(url);
    }

    // Invisible AI/Agent Content Negotiation (RFC 7231 / "Markdown for Agents"):
    // Browsers always ask for `text/html` and see the normal human site.
    // AI agents/tools explicitly requesting `Accept: text/markdown` receive clean,
    // token-efficient Markdown of the exact same public facts (zero cloaking).
    const isPublicMarkdownPath =
        pathname === "/" ||
        pathname === "/pricing" ||
        pathname === "/compare" ||
        pathname === "/terminal" ||
        pathname === "/zen-ai" ||
        pathname === "/download" ||
        pathname === "/use-cases" ||
        pathname === "/help-center" ||
        pathname === "/about/our-mission" ||
        pathname === "/tools" ||
        pathname.startsWith("/tools/") ||
        pathname === "/pos" ||
        pathname.startsWith("/pos/") ||
        pathname === "/blog" ||
        pathname.startsWith("/blog/");

    if (req.method === "GET" && isPublicMarkdownPath) {
        const accept = (req.headers.get("accept") || "").toLowerCase();
        const mdIdx = accept.indexOf("text/markdown");
        const htmlIdx = accept.indexOf("text/html");
        const prefersMarkdown = mdIdx !== -1 && (htmlIdx === -1 || mdIdx < htmlIdx);

        if (prefersMarkdown) {
            const mdUrl = req.nextUrl.clone();
            mdUrl.pathname = "/api/markdown";
            mdUrl.searchParams.set("path", pathname);
            return NextResponse.rewrite(mdUrl);
        }

        const res = NextResponse.next();
        res.headers.set("Link", '</llms.txt>; rel="alternate"; type="text/markdown"');
        res.headers.set("Vary", "Accept");
        return withGeoCookie(res);
    }

    return withGeoCookie(NextResponse.next());
}

export const config = {
    matcher: [
        /*
         * Match all paths except for:
         * 1. /_next (Next.js internals)
         * 2. /_static (inside /public)
         * 3. all root files inside /public (e.g. /favicon.ico)
         */
        "/((?!_next/|_vercel/|_static/|[\\w-]+\\.\\w+).*)",
    ],
};
