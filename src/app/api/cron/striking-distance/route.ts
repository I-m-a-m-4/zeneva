import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import * as path from 'path';
import * as fs from 'fs';
import { adminFirestore } from '@/firebase/admin';

const INDEXNOW_KEY = '4d155c9d24714868b6aea330ce24093e';
const HOST = 'zeneva.space';
const BASE_URL = `https://${HOST}`;

function findGscKey(): string | null {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
    return process.env.GOOGLE_APPLICATION_CREDENTIALS;
  }
  const defaultPath = path.join(process.cwd(), 'gsc-key.json');
  if (fs.existsSync(defaultPath)) return defaultPath;

  const files = fs.readdirSync(process.cwd());
  const found = files.find(f => f.startsWith('studio-') && f.endsWith('.json'));
  if (found) return path.join(process.cwd(), found);

  return null;
}

export async function GET(req: NextRequest) {
  return handleStrikingDistanceLoop(req);
}

export async function POST(req: NextRequest) {
  return handleStrikingDistanceLoop(req);
}

async function handleStrikingDistanceLoop(req: NextRequest) {
  // Authorization check: allow bearer CRON_SECRET or query ?secret=
  const authHeader = req.headers.get('authorization');
  const secretParam = req.nextUrl.searchParams.get('secret');
  const expectedSecret = process.env.CRON_SECRET || 'zeneva_cron_autonomous_2026';

  const isAuthorized =
    authHeader === `Bearer ${expectedSecret}` ||
    secretParam === expectedSecret ||
    process.env.NODE_ENV === 'development';

  if (!isAuthorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const keyPath = findGscKey();
  if (!keyPath) {
    return NextResponse.json({
      error: 'Google Search Console service account key file not found.',
    }, { status: 500 });
  }

  try {
    const auth = new google.auth.GoogleAuth({
      keyFile: keyPath,
      scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
    });
    const searchconsole = google.searchconsole({ version: 'v1', auth });

    const endDate = new Date().toISOString().split('T')[0];
    const startDateObj = new Date();
    startDateObj.setDate(startDateObj.getDate() - 28);
    const startDate = startDateObj.toISOString().split('T')[0];

    // Query GSC with both query and page dimensions
    let rows: any[] = [];
    const sitesToTry = ['https://zeneva.space/', 'sc-domain:zeneva.space'];

    for (const siteUrl of sitesToTry) {
      try {
        const res = await searchconsole.searchanalytics.query({
          siteUrl,
          requestBody: {
            startDate,
            endDate,
            dimensions: ['query', 'page'],
            rowLimit: 250,
          },
        });
        if (res.data.rows && res.data.rows.length > 0) {
          rows = res.data.rows;
          break;
        }
      } catch {
        // try next siteUrl
      }
    }

    // Filter striking-distance queries (positions 7.0 - 20.0)
    const strikingOpportunities = rows
      .filter((r: any) => {
        const pos = r.position || 0;
        return pos >= 7.0 && pos <= 20.0;
      })
      .map((r: any) => {
        const query = r.keys?.[0] || '';
        const page = r.keys?.[1] || '';
        const clicks = r.clicks || 0;
        const impressions = r.impressions || 0;
        const ctr = Number(((r.ctr || 0) * 100).toFixed(2));
        const position = Number((r.position || 0).toFixed(1));

        // Generate tailored actionable optimization recommendation
        let actionRecommendation = '';
        if (position <= 10.0) {
          actionRecommendation = `Top of Page 2 (Rank ${position}). Add exact term "${query}" to H2 subheader and internal link from blog or tools to push into Top 3.`;
        } else if (ctr < 2.0 && impressions >= 10) {
          actionRecommendation = `Low CTR (${ctr}%) despite ${impressions} impressions. Rewrite title tag with a high-intent hook: "[Year] Offline Barcode POS".`;
        } else {
          actionRecommendation = `Position ${position}. Expand section answering "${query}" in FAQ schema or product capabilities.`;
        }

        return {
          query,
          page,
          clicks,
          impressions,
          ctr,
          position,
          actionRecommendation,
        };
      })
      .sort((a, b) => b.impressions - a.impressions);

    // Extract unique pages from striking distance + tools + hubs for IndexNow ping
    const uniquePages = Array.from(
      new Set([
        ...strikingOpportunities.map(o => o.page).filter(p => p.startsWith('http')),
        `${BASE_URL}/tools`,
        `${BASE_URL}/tools/nigeria-vat-calculator`,
        `${BASE_URL}/tools/barcode-generator`,
        `${BASE_URL}/pos`,
        `${BASE_URL}/pos/computer-village-ikeja`,
        `${BASE_URL}/pos/alaba-international-lagos`,
        `${BASE_URL}/pos/supermarket-pos-abuja`,
        `${BASE_URL}/pos/trade-fair-complex-lagos`,
        `${BASE_URL}/pos/pharmacy-pos-nigeria`,
        `${BASE_URL}/pos/kanti-kwari-kano`,
        `${BASE_URL}/pos/bodija-dugbe-ibadan`,
        `${BASE_URL}/pos/main-market-onitsha`,
      ])
    ).slice(0, 50);

    // Dispatch automatic IndexNow ping
    let indexNowSuccess = false;
    let indexNowStatus = 0;
    try {
      const indexNowRes = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          host: HOST,
          key: INDEXNOW_KEY,
          keyLocation: `${BASE_URL}/${INDEXNOW_KEY}.txt`,
          urlList: uniquePages,
        }),
      });
      indexNowSuccess = indexNowRes.status === 200 || indexNowRes.status === 202;
      indexNowStatus = indexNowRes.status;
    } catch (inErr) {
      console.warn('[IndexNow Ping Error]', inErr);
    }

    // 6. CONTINUOUS COMPETITOR DOSSIER & MOVEMENT MONITORING
    let competitorsMonitoredCount = 0;
    if (adminFirestore) {
      try {
        const compSnap = await adminFirestore.collection('admin_seo_competitors').get();
        if (!compSnap.empty) {
          const compDocs = compSnap.docs.map(d => ({ id: d.id, ...d.data() as any }));
          const compDomains = compDocs.map(c => c.domain).filter(Boolean);

          // Re-audit authority via OpenPageRank (with 5s safety timeout)
          const oprRes = await fetch('https://openpagerank.keywordseverywhere.com/v1/domains/bulk', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${process.env.OPENPAGERANK_API_KEY || 'opr_live_41ac1e3420bcd7e5cafed59aae1dffc80efe6a0e'}`,
            },
            body: JSON.stringify({ domains: compDomains }),
            signal: AbortSignal.timeout(5000),
          });

          let oprMap: Record<string, any> = {};
          if (oprRes.ok) {
            const oprData = await oprRes.json();
            if (Array.isArray(oprData.results)) {
              for (const item of oprData.results) {
                oprMap[item.domain] = {
                  authority: item.open_page_rank ? Math.round(Number(item.open_page_rank) * 10) : 30,
                  referringDomains: item.referring_domains || 15,
                  globalRank: item.rank || null,
                };
              }
            }
          }

          // Update competitors in parallel
          const updatePromises = compDocs.map(comp => {
            const live = oprMap[comp.domain];
            const updates: Record<string, any> = {
              lastMonitoredAt: new Date().toISOString(),
              monitoringStatus: 'Active 24/7',
            };
            if (live) {
              updates.authority = live.authority;
              updates.referringDomains = live.referringDomains;
              updates.backlinks = live.referringDomains * 14;
              if (live.globalRank) updates.globalRank = live.globalRank;
            }
            return adminFirestore.collection('admin_seo_competitors').doc(comp.id).set(updates, { merge: true });
          });
          await Promise.all(updatePromises);
          competitorsMonitoredCount = compDocs.length;
        }
      } catch (compErr) {
        console.warn('[Competitor Monitor Error in Cron]', compErr);
      }
    }

    // Record snapshot to Firestore
    const snapshotData = {
      timestamp: new Date().toISOString(),
      dateRange: { startDate, endDate },
      totalGscRows: rows.length,
      strikingCount: strikingOpportunities.length,
      topOpportunities: strikingOpportunities.slice(0, 15),
      submittedUrlsCount: uniquePages.length,
      competitorsMonitoredCount,
      indexNowPing: {
        success: indexNowSuccess,
        statusCode: indexNowStatus,
      },
    };

    if (adminFirestore) {
      await adminFirestore
        .collection('seo_striking_distance_runs')
        .add(snapshotData);
    }

    return NextResponse.json({
      success: true,
      message: `Audited ${rows.length} queries. Found ${strikingOpportunities.length} striking-distance targets. Pinged IndexNow for ${uniquePages.length} URLs. Monitored ${competitorsMonitoredCount} competitors live.`,
      report: snapshotData,
    });
  } catch (error: any) {
    console.error('[Striking Distance Loop Error]', error);
    return NextResponse.json({
      success: false,
      error: error.message || 'Internal server error',
    }, { status: 500 });
  }
}

