import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';
import { logZenGtmActivity } from '@/lib/server/zengtm-campaigns';
import { sendFounderHotAlert } from '@/lib/server/gtm-lifecycle';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const slug = String(body.slug || '').trim().toLowerCase();
    const company = String(body.company || '').trim();
    const eventType = String(body.event || 'page_view').trim();
    const estimatedLeakage = Number(body.estimatedLeakage || 0);

    // Handle Lead → Signup Attribution Bridge (Stage 01 → Stage 02)
    if (eventType === 'lead_signup_attributed') {
      const businessId = String(body.businessId || '').trim();
      const refLead = String(body.refLead || '').trim();
      const refBiz = String(body.refBiz || '').trim();
      const utmSource = String(body.utmSource || '').trim();
      const refPost = String(body.refPost || body.utmContent || '').trim();
      const ctaSlot = String(body.ctaSlot || body.utmCampaign || '').trim();
      const userEmail = String(body.userEmail || '').trim().toLowerCase();

      if (adminFirestore && businessId && (refLead || refBiz || utmSource || refPost)) {
        const nowIso = new Date().toISOString();
        const resolvedSource =
          utmSource || (refPost ? 'blog' : refLead ? 'zengtm_outbound' : refBiz ? 'receipt_viral' : 'direct');

        await adminFirestore
          .collection('businessInstances')
          .doc(businessId)
          .set(
            {
              gtmAttribution: {
                refLead: refLead || null,
                refBiz: refBiz || null,
                refPost: refPost || null,
                ctaSlot: ctaSlot || null,
                source: resolvedSource,
                attributedAt: nowIso,
              },
            },
            { merge: true },
          )
          .catch(() => {});

        if (refPost) {
          const postDocId = refPost.toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 120);
          const safeSlotKey = ctaSlot ? ctaSlot.replace(/[^a-z0-9_]/gi, '_').slice(0, 64) : '';
          await adminFirestore
            .collection('admin_blog_attribution')
            .doc(postDocId)
            .set(
              {
                slug: refPost,
                signups: FieldValue.increment(1),
                lastSignupAt: nowIso,
                recentBusinesses: FieldValue.arrayUnion(businessId),
                ...(safeSlotKey ? { [`slots.${safeSlotKey}`]: FieldValue.increment(1) } : {}),
              },
              { merge: true },
            )
            .catch(() => {});
        }

        if (refLead) {
          await adminFirestore
            .collection('admin_autogtm_leads')
            .doc(refLead)
            .set({ convertedBusinessId: businessId, convertedAt: nowIso }, { merge: true })
            .catch(() => {});
        }

        await logZenGtmActivity({
          type: 'reply',
          campaignId: 'activate',
          summary: `🎉 Attributed Signup: ${userEmail || businessId}`,
          detail: `Source: ${resolvedSource}${refPost ? ` • Post: ${refPost}` : refLead ? ` • Lead: ${refLead}` : refBiz ? ` • Biz: ${refBiz}` : ''}`,
        });

        await sendFounderHotAlert({
          alertKey: `signup_${businessId}`,
          title: 'New Attributed GTM Signup',
          company: userEmail || businessId,
          contactEmail: userEmail || undefined,
          detail: `Signed up via ${resolvedSource} (${refPost || refLead || refBiz || 'direct'})`,
        });
      }
      return NextResponse.json({ ok: true });
    }

    if (!slug) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const nowIso = new Date().toISOString();

    if (adminFirestore) {
      const directRef = adminFirestore.collection('admin_autogtm_leads').doc(slug);
      const directSnap = await directRef.get().catch(() => null);
      let matchedLead: any = directSnap?.exists ? { id: directSnap.id, ref: directRef, data: directSnap.data() } : null;

      if (!matchedLead) {
        const allSnap = await adminFirestore.collection('admin_autogtm_leads').limit(400).get().catch(() => null);
        if (allSnap) {
          for (const d of allSnap.docs) {
            const data = d.data();
            const domSlug = String(data.domain || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            if (d.id.toLowerCase() === slug || domSlug === slug || d.id.toLowerCase().endsWith(`_${slug.replace(/-/g, '_')}`)) {
              matchedLead = { id: d.id, ref: d.ref, data };
              break;
            }
          }
        }
      }

      const displayCompany = matchedLead?.data?.company || company || slug;
      if (matchedLead) {
        await matchedLead.ref.set(
          {
            intentClicks: FieldValue.increment(1),
            lastIntentVisitAt: nowIso,
            lastIntentEvent: eventType,
            ...(estimatedLeakage > 0 ? { lastEstimatedLeakageNgn: estimatedLeakage } : {}),
          },
          { merge: true },
        ).catch(() => {});

        await logZenGtmActivity({
          type: 'reply',
          campaignId: matchedLead.data?.campaignId || 'all',
          summary: `🔥 Hot Intent: ${displayCompany} opened personalized audit`,
          detail: estimatedLeakage > 0 ? `Calculated ₦${estimatedLeakage.toLocaleString()}/mo leak` : eventType,
        });

        await sendFounderHotAlert({
          alertKey: `intent_${matchedLead.id}`,
          title: 'Prospect Opened Personalized Audit Page',
          company: displayCompany,
          contactEmail: matchedLead.data?.email || undefined,
          detail:
            estimatedLeakage > 0
              ? `Action: ${eventType} • Estimated ₦${estimatedLeakage.toLocaleString()}/mo leakage on calculator`
              : `Action: ${eventType} on /for/${matchedLead.id}`,
          suggestedReply: `Hi ${displayCompany} Team, saw you checked out the quick Zeneva snapshot — happy to jump on a 2-minute WhatsApp call or import a sample of your Excel stock sheet today!`,
        });
      }
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

