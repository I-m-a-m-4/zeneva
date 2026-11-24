import { NextRequest, NextResponse } from 'next/server';
import { renderPathToMarkdown } from '@/lib/server/markdown-pages';

const SITE_URL = 'https://zeneva.space';

export async function GET(req: NextRequest) {
  const requestedPath = req.nextUrl.searchParams.get('path') || '/';
  const result = renderPathToMarkdown(requestedPath);

  if (!result) {
    return new NextResponse('# 404 — Page Not Found\n\nSee https://zeneva.space/llms.txt for all public Zeneva documentation and buying guides.', {
      status: 404,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'X-Robots-Tag': 'noindex',
      },
    });
  }

  return new NextResponse(result.markdown, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'X-Robots-Tag': 'noindex',
      Link: `<${SITE_URL}${result.canonicalPath}>; rel="canonical", <${SITE_URL}/llms.txt>; rel="alternate"; type="text/markdown"`,
      Vary: 'Accept',
    },
  });
}

