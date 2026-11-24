import { adminFirestore } from '@/firebase/admin';
import { CANONICAL_CAMPAIGNS, DAILY_OUTREACH_CAP, isBlockedDirectoryOrNewsDomain } from './zengtm-campaigns';
import { listSafeSenderInboxes } from './sender-pool';

export interface DailyOutreachPoint {
  date: string; // YYYY-MM-DD
  label: string; // e.g. Nov 21
  totalSent: number;
  day0Sent: number;
  followUpSent: number;
  replies: number;
  bounces: number;
  outreached: boolean;
}

export interface CampaignAnalyticsRow {
  id: string;
  title: string;
  icon: string;
  totalLeads: number;
  verifiedReady: number;
  unverified: number;
  broken: number;
  sent: number;
  replies: number;
  bounces: number;
  replyRate: number;
  bounceRate: number;
}

export interface OfferAnalyticsRow {
  variant: string;
  name: string;
  sent: number;
  replies: number;
  replyRate: number;
}

export interface ZenGtmAnalyticsSnapshot {
  generatedAt: string;
  totals: {
    totalDispatched: number;
    uniqueRecipients: number;
    sentToday: number;
    sentLast7d: number;
    sentLast30d: number;
    dailyCap: number;
    day0Total: number;
    followUpsTotal: number;
    followUpsScheduled: number;
    totalReplies: number;
    hotReplies: number;
    objectionReplies: number;
    oooReplies: number;
    unsubReplies: number;
    replyRatePct: number;
    totalBounces: number;
    bounceRatePct: number;
    activeOutreachStreakDays: number;
    daysActiveInLast14: number;
    lastSentAt: string | null;
    outreachedToday: boolean;
  };
  daily14d: DailyOutreachPoint[];
  byCampaign: CampaignAnalyticsRow[];
  byOffer: OfferAnalyticsRow[];
  verifierStatus: {
    m365HttpsActive: boolean;
    qevKeyCount: number;
    qevDailyFreeCap: number;
    reoonConfigured: boolean;
    zerobounceConfigured: boolean;
    remoteProxyConfigured: boolean;
    cacheDocsCount: number;
  };
  senders: Array<{
    email: string;
    active: boolean;
    sentToday: number;
    dailyCap: number;
    bouncesToday: number;
    bounceRate: number;
    pausedReason: string | null;
  }>;
}

export function getConfiguredQevKeys(): string[] {
  const keys = new Set<string>();
  const multi = (process.env.QEV_API_KEYS || '').split(/[,\s]+/).map((k) => k.trim()).filter(Boolean);
  for (const k of multi) keys.add(k);
  for (const name of [
    'QEV_API_KEY',
    'QUICKEMAILVERIFICATION_API_KEY',
    'QEV_API_KEY_1',
    'QEV_API_KEY_2',
    'QEV_API_KEY_3',
    'QEV_API_KEY_4',
  ]) {
    const val = (process.env[name] || '').trim();
    if (val) keys.add(val);
  }
  return Array.from(keys);
}

export async function getZenGtmAnalytics(): Promise<ZenGtmAnalyticsSnapshot> {
  const now = new Date();
  const todayKey = now.toISOString().split('T')[0];
  const ms7dAgo = now.getTime() - 7 * 86400 * 1000;
  const ms30dAgo = now.getTime() - 30 * 86400 * 1000;

  // Build exact 14-day calendar bucket map (oldest -> newest)
  const dayBuckets = new Map<string, DailyOutreachPoint>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400 * 1000);
    const key = d.toISOString().split('T')[0];
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    dayBuckets.set(key, {
      date: key,
      label,
      totalSent: 0,
      day0Sent: 0,
      followUpSent: 0,
      replies: 0,
      bounces: 0,
      outreached: false,
    });
  }

  const [outreachSnap, leadsSnap, cacheCountAgg, senders] = await Promise.all([
    adminFirestore
      ? adminFirestore
          .collection('admin_outreach_emails')
          .select(
            'leadEmail',
            'to',
            'campaignId',
            'offerVariant',
            'offerName',
            'sentAt',
            'followUpStep',
            'followUpStatus',
            'replied',
            'repliedAt',
            'replySentiment',
            'bounced',
            'status',
          )
          .get()
          .catch(() => null)
      : Promise.resolve(null),
    adminFirestore
      ? adminFirestore
          .collection('admin_autogtm_leads')
          .select('campaignId', 'archivedReason', 'domain', 'url', 'company', 'email', 'bounced', 'verification', 'sentStatus')
          .get()
          .catch(() => null)
      : Promise.resolve(null),
    adminFirestore
      ? adminFirestore.collection('admin_email_verification_cache').count().get().catch(() => null)
      : Promise.resolve(null),
    listSafeSenderInboxes().catch(() => []),
  ]);

  let totalDispatched = 0;
  let sentToday = 0;
  let sentLast7d = 0;
  let sentLast30d = 0;
  let day0Total = 0;
  let followUpsTotal = 0;
  let followUpsScheduled = 0;
  let totalReplies = 0;
  let hotReplies = 0;
  let objectionReplies = 0;
  let oooReplies = 0;
  let unsubReplies = 0;
  let totalBounces = 0;
  let lastSentAt: string | null = null;

  const uniqueRecipients = new Set<string>();
  const activeDatesAllTime = new Set<string>();
  const sentByCamp = new Map<string, { sent: number; replies: number; bounces: number }>();
  const offerStats = new Map<string, { variant: string; name: string; sent: number; replies: number }>();

  if (outreachSnap) {
    outreachSnap.forEach((doc: any) => {
      const d = doc.data();
      totalDispatched++;
      const em = String(d.leadEmail || d.to || '').toLowerCase().trim();
      if (em) uniqueRecipients.add(em);

      const sentAt = typeof d.sentAt === 'string' ? d.sentAt : '';
      const dateKey = sentAt.slice(0, 10);
      const sentMs = sentAt ? Date.parse(sentAt) : 0;
      if (sentAt && (!lastSentAt || sentAt > lastSentAt)) lastSentAt = sentAt;
      if (dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)) activeDatesAllTime.add(dateKey);

      const step = Number(d.followUpStep || 0);
      if (step > 0) followUpsTotal++;
      else day0Total++;

      if (dateKey === todayKey) sentToday++;
      if (sentMs >= ms7dAgo) sentLast7d++;
      if (sentMs >= ms30dAgo) sentLast30d++;

      const isBounced = d.bounced === true || d.status === 'bounced';
      const isReplied = d.replied === true;

      if (isBounced) totalBounces++;
      if (isReplied) {
        totalReplies++;
        const sent = String(d.replySentiment || 'neutral');
        if (sent === 'hot') hotReplies++;
        else if (sent === 'objection') objectionReplies++;
        else if (sent === 'ooo') oooReplies++;
        else if (sent === 'unsubscribe') unsubReplies++;
      } else if (!isBounced && step < 2 && d.followUpStatus === 'scheduled') {
        followUpsScheduled++;
      }

      const bucket = dayBuckets.get(dateKey);
      if (bucket) {
        bucket.totalSent++;
        bucket.outreached = true;
        if (step > 0) bucket.followUpSent++;
        else bucket.day0Sent++;
        if (isReplied) bucket.replies++;
        if (isBounced) bucket.bounces++;
      }

      const cId = d.campaignId || 'unassigned';
      const cStat = sentByCamp.get(cId) || { sent: 0, replies: 0, bounces: 0 };
      cStat.sent++;
      if (isReplied) cStat.replies++;
      if (isBounced) cStat.bounces++;
      sentByCamp.set(cId, cStat);

      const variant = d.offerVariant || 'Standard';
      const offerKey = `${variant}::${d.offerName || variant}`;
      const oStat = offerStats.get(offerKey) || {
        variant,
        name: d.offerName || (variant === 'Standard' ? 'Standard Pitch' : `Offer ${variant}`),
        sent: 0,
        replies: 0,
      };
      oStat.sent++;
      if (isReplied) oStat.replies++;
      offerStats.set(offerKey, oStat);
    });
  }

  // Calculate consecutive active outreach streak ending today or yesterday
  let activeOutreachStreakDays = 0;
  for (let offset = 0; offset < 60; offset++) {
    const checkKey = new Date(now.getTime() - offset * 86400 * 1000).toISOString().split('T')[0];
    if (activeDatesAllTime.has(checkKey)) {
      activeOutreachStreakDays++;
    } else if (offset === 0) {
      // Today hasn't sent yet — still check yesterday for active streak
      continue;
    } else {
      break;
    }
  }

  // Aggregate per-campaign lead funnel counts
  const leadCounts = new Map<string, { total: number; verified: number; unverified: number; broken: number }>();
  if (leadsSnap) {
    leadsSnap.forEach((doc: any) => {
      const d = doc.data();
      const cId = d.campaignId || '';
      if (!cId || d.archivedReason || isBlockedDirectoryOrNewsDomain(d.domain, d.url, d.company)) return;
      const cur = leadCounts.get(cId) || { total: 0, verified: 0, unverified: 0, broken: 0 };
      cur.total++;
      const isBroken = d.bounced === true || d.verification?.status === 'invalid';
      const isVerified =
        !isBroken &&
        d.verification?.status === 'verified' &&
        d.verification?.canSend === true &&
        d.verification?.subStatus !== 'mx_confirmed';
      if (isBroken) cur.broken++;
      else if (isVerified && d.sentStatus !== 'sent') cur.verified++;
      else if (Boolean(d.email) && !isVerified && d.sentStatus !== 'sent') cur.unverified++;
      leadCounts.set(cId, cur);
    });
  }

  const byCampaign: CampaignAnalyticsRow[] = CANONICAL_CAMPAIGNS.map((camp) => {
    const lc = leadCounts.get(camp.id) || { total: 0, verified: 0, unverified: 0, broken: 0 };
    const sc = sentByCamp.get(camp.id) || { sent: 0, replies: 0, bounces: 0 };
    return {
      id: camp.id,
      title: camp.title,
      icon: camp.icon,
      totalLeads: lc.total,
      verifiedReady: lc.verified,
      unverified: lc.unverified,
      broken: lc.broken,
      sent: sc.sent,
      replies: sc.replies,
      bounces: sc.bounces,
      replyRate: sc.sent > 0 ? Math.round((sc.replies / sc.sent) * 1000) / 10 : 0,
      bounceRate: sc.sent > 0 ? Math.round((sc.bounces / sc.sent) * 1000) / 10 : 0,
    };
  });

  const byOffer: OfferAnalyticsRow[] = Array.from(offerStats.values())
    .map((o) => ({
      ...o,
      replyRate: o.sent > 0 ? Math.round((o.replies / o.sent) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.replyRate - a.replyRate || b.sent - a.sent)
    .slice(0, 10);

  const daily14d = Array.from(dayBuckets.values());
  const daysActiveInLast14 = daily14d.filter((d) => d.outreached).length;
  const qevKeys = getConfiguredQevKeys();

  return {
    generatedAt: now.toISOString(),
    totals: {
      totalDispatched,
      uniqueRecipients: uniqueRecipients.size,
      sentToday,
      sentLast7d,
      sentLast30d,
      dailyCap: DAILY_OUTREACH_CAP,
      day0Total,
      followUpsTotal,
      followUpsScheduled,
      totalReplies,
      hotReplies,
      objectionReplies,
      oooReplies,
      unsubReplies,
      replyRatePct: totalDispatched > 0 ? Math.round((totalReplies / totalDispatched) * 1000) / 10 : 0,
      totalBounces,
      bounceRatePct: totalDispatched > 0 ? Math.round((totalBounces / totalDispatched) * 1000) / 10 : 0,
      activeOutreachStreakDays,
      daysActiveInLast14,
      lastSentAt,
      outreachedToday: sentToday > 0,
    },
    daily14d,
    byCampaign,
    byOffer,
    verifierStatus: {
      m365HttpsActive: true,
      qevKeyCount: qevKeys.length,
      qevDailyFreeCap: qevKeys.length * 100,
      reoonConfigured: Boolean((process.env.REOON_API_KEY || '').trim()),
      zerobounceConfigured: Boolean((process.env.ZEROBOUNCE_API_KEY || '').trim()),
      remoteProxyConfigured: Boolean((process.env.SMTP_VERIFIER_PROXY_URL || '').trim()),
      cacheDocsCount: cacheCountAgg?.data()?.count || 0,
    },
    senders: senders.map((s) => ({
      email: s.email,
      active: s.active,
      sentToday: s.sentToday,
      dailyCap: s.dailyCap,
      bouncesToday: s.bouncesToday,
      bounceRate: s.bounceRate,
      pausedReason: s.pausedReason || null,
    })),
  };
}

