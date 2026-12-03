import { UNSUBSCRIBE_TOKEN } from '@/lib/email-templates';
import { escapeHtml, sanitizeSubject } from './outreach-copy';

export interface RetailOutreachEmailData {
  businessName: string;
  category: string;
  recipientEmail: string;
  recipientName?: string;
  location?: string;
  /** Zero-based touch in the sequence. 0 is the first cold email. */
  step?: number;
  /** Page the business was found on, shown as provenance in the first touch. */
  sourceUrl?: string;
  /** Verbatim snippet from the source page. Never generated. */
  evidence?: string;
}

const STYLES = `
    body { margin: 0; padding: 0; background-color: #F9F8F6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b; }
    .wrapper { width: 100%; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; margin-top: 24px; margin-bottom: 24px; }
    .header { padding: 32px 32px 24px; border-bottom: 1px solid #f1f5f9; background: linear-gradient(180deg, #FFF7ED 0%, #FFFFFF 100%); }
    .logo-badge { display: inline-flex; align-items: center; gap: 8px; font-weight: 800; font-size: 16px; color: #F47125; letter-spacing: 0.1em; }
    .content { padding: 32px; line-height: 1.6; font-size: 15px; color: #334155; }
    .feature-card { background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 20px 0; }
    .feature-item { margin-bottom: 12px; }
    .feature-title { font-weight: 700; color: #0f172a; margin-bottom: 4px; }
    .source-card { background-color: #FFF7ED; border: 1px solid #fed7aa; border-radius: 8px; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #7c2d12; }
    .source-card a { color: #c2410c; }
    .btn-primary { display: inline-block; background-color: #F47125; color: #ffffff !important; padding: 14px 28px; border-radius: 8px; font-weight: 600; text-decoration: none; text-align: center; font-size: 15px; margin: 16px 0 8px; }
    .footer { padding: 24px 32px; background-color: #f8fafc; border-top: 1px solid #f1f5f9; font-size: 12px; color: #64748b; line-height: 1.5; text-align: center; }
    .footer a { color: #64748b; text-decoration: underline; }
`;

function safeSourceLabel(sourceUrl?: string): { label: string; href?: string } {
  if (!sourceUrl) return { label: '' };
  try {
    const parsed = new URL(sourceUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { label: '' };
    return {
      label: parsed.hostname.replace(/^www\./, ''),
      href: parsed.toString(),
    };
  } catch {
    return { label: '' };
  }
}

function categoryPillarFor(category: string): string {
  const lowerCat = category.toLowerCase();
  if (lowerCat.includes('electric') || lowerCat.includes('gadget') || lowerCat.includes('phone')) {
    return 'Serial number tracking, variant matrices, and cashier-level audit trails when stock goes missing.';
  }
  if (lowerCat.includes('supermarket') || lowerCat.includes('grocer') || lowerCat.includes('market')) {
    return 'Fast barcode checkout, real-time shelf stock deduction, and automatic end-of-day cash & inventory reconciliation across every lane.';
  }
  if (
    lowerCat.includes('pharmacy') ||
    lowerCat.includes('drug') ||
    lowerCat.includes('health') ||
    lowerCat.includes('chem')
  ) {
    return 'Automated batch expiry reminders, supplier purchase tracking, and prescription debt accounting.';
  }
  if (lowerCat.includes('cosmetic') || lowerCat.includes('skin') || lowerCat.includes('beauty')) {
    return 'Customer purchase history, digital WhatsApp receipts, and multi-branch inventory routing.';
  }
  if (lowerCat.includes('fashion') || lowerCat.includes('boutique') || lowerCat.includes('cloth')) {
    return 'SKU variant matrices (size, color, brand) with instant barcode label printing and debt tracking.';
  }
  return 'Lightning-fast barcode scanning and instant end-of-day sales reconciliation without server timeouts.';
}

export function generateRetailOutreachHtml(
  data: RetailOutreachEmailData,
): { subject: string; html: string; text: string; bodyText: string } {
  const { category, recipientName } = data;
  const location = data.location || 'Nigeria';
  const step = Math.max(0, Math.floor(Number(data.step) || 0));

  // Every one of these values can originate from a scraped page title, so they
  // are escaped before they reach the HTML body. A title containing markup must
  // render as text, not become part of the document.
  const rawName = recipientName ? recipientName.split(' ')[0] : 'there';
  const rawBiz = data.businessName.split(/[-–|]/)[0].trim() || 'your retail storefront';
  const cleanName = escapeHtml(rawName);
  const displayBiz = escapeHtml(rawBiz);
  const safeCategory = escapeHtml(category);
  const safeLocation = escapeHtml(location);
  const categoryPillar = categoryPillarFor(category);
  const source = safeSourceLabel(data.sourceUrl);
  const evidence = data.evidence
    ? escapeHtml(data.evidence.replace(/\s+/g, ' ').trim().slice(0, 220))
    : '';

  const sourceCard =
    step === 0 && (source.label || evidence)
      ? `<div class="source-card">
          ${
            evidence
              ? `<div style="font-weight: 700; margin-bottom: 4px;">Where I found you</div>
                 <div style="font-style: italic;">&ldquo;${evidence}&rdquo;</div>`
              : ''
          }
          ${
            source.label
              ? `<div style="margin-top: ${evidence ? '6px' : '0'};">Listed on <a href="${source.href}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.label)}</a>.</div>`
              : ''
          }
        </div>`
      : '';

  const stepContent = (() => {
    if (step === 1) {
      return {
        headline: `Following up on checkout and stock accuracy at ${displayBiz}.`,
        html: `
        <p>Hi ${cleanName},</p>

        <p>I wanted to follow up once on my note about checkout speed at ${displayBiz}, then I&apos;ll leave it with you.</p>

        <p>The owners who reply usually care about one thing first: <strong>having live, accurate control over their store stock, sales, and staff without manual spreadsheets</strong>. Zeneva ties every checkout, stock count, and branch transfer into one simple daily view.</p>

        <p>For ${safeCategory} specifically, that also means: ${escapeHtml(categoryPillar)}</p>

        <div style="text-align: center; margin: 28px 0 12px;">
          <a href="https://zeneva.space/sales/pos" class="btn-primary" target="_blank">
            Try the POS Demo in Your Browser →
          </a>
        </div>

        <p style="font-size: 14px; color: #64748b; text-align: center; margin-top: 0;">
          No sign-up or card required.
        </p>

        <p>If it is not a priority right now, just reply &ldquo;not now&rdquo; and I&apos;ll close the loop.</p>
        `,
        text: `Hi ${rawName},

I wanted to follow up once on my note about checkout speed at ${rawBiz}, then I'll leave it with you.

The owners who reply usually care about one thing first: having live, accurate control over their store stock, sales, and staff without manual spreadsheets. Zeneva ties every checkout, stock count, and branch transfer into one simple daily view.

For ${category}: ${categoryPillar}

Try the POS demo in your browser: https://zeneva.space/sales/pos

If it is not a priority right now, just reply "not now" and I'll close the loop.`,
      };
    }

    if (step >= 2) {
      return {
        headline: `Last note from me about ${displayBiz}.`,
        html: `
        <p>Hi ${cleanName},</p>

        <p>This is my last note so I&apos;m not cluttering your inbox. If checkout speed or end-of-day stock reconciliation becomes a priority at ${displayBiz}, the interactive demo stays open:</p>

        <div style="text-align: center; margin: 28px 0 12px;">
          <a href="https://zeneva.space/sales/pos" class="btn-primary" target="_blank">
            Open the Zeneva POS Demo →
          </a>
        </div>

        <p>Reply to this email any time and I&apos;ll pick it up from there.</p>
        `,
        text: `Hi ${rawName},

This is my last note so I'm not cluttering your inbox. If checkout speed or end-of-day stock reconciliation becomes a priority at ${rawBiz}, the interactive demo stays open:

https://zeneva.space/sales/pos

Reply to this email any time and I'll pick it up from there.`,
      };
    }

    return {
      headline: `Make store management and live inventory tracking effortless at ${displayBiz}.`,
      html: `
        <p>Hi ${cleanName},</p>

        <p>I came across ${displayBiz} while looking at high-performing retail businesses in ${safeLocation}.</p>

        ${sourceCard}

        <p>From our work with growing storefronts, owners consistently tell us their two biggest day-to-day headaches are:</p>

        <ol style="padding-left: 20px; margin: 16px 0;">
          <li style="margin-bottom: 8px;"><strong>Keeping inventory accurate across shelves and branches</strong> without spending hours reconciling spreadsheets every week.</li>
          <li><strong>Discrepancies at the end of the day or month</strong> between physical stock on shelves, recorded register sales, and cashier shifts.</li>
        </ol>

        <p>We engineered <strong>Zeneva (zeneva.space)</strong> to make managing stores and tracking inventory seamless for businesses like yours:</p>

        <div class="feature-card">
          <div class="feature-item">
            <div class="feature-title">📦 Tailored for ${safeCategory}</div>
            <div style="font-size: 14px; color: #475569;">${escapeHtml(categoryPillar)}</div>
          </div>
          <div class="feature-item">
            <div class="feature-title">⚡ Fast Checkout &amp; Multi-Branch Sync</div>
            <div style="font-size: 14px; color: #475569;">Scan barcodes, print thermal receipts or send WhatsApp invoices, and watch stock update live across every branch — with built-in offline support so checkout stays reliable.</div>
          </div>
          <div class="feature-item">
            <div class="feature-title">🛡️ Mathematical Loss Prevention</div>
            <div style="font-size: 14px; color: #475569;">Instant anomaly audits on cashier voids, price overrides, and cash drawer discrepancies before they eat into your net margin.</div>
          </div>
          <div class="feature-item" style="margin-bottom: 0;">
            <div class="feature-title">📸 AI Visual Stock Take</div>
            <div style="font-size: 14px; color: #475569;">Scan physical shelves with your smartphone camera to audit in-store inventory counts from your phone.</div>
          </div>
        </div>

        <p>Zeneva puts your sales, live inventory, branch stock, and daily cash into one clean record you can check from anywhere.</p>

        <div style="text-align: center; margin: 28px 0 20px;">
          <a href="https://zeneva.space/sales/pos" class="btn-primary" target="_blank">
            Test Drive Interactive POS Demo →
          </a>
        </div>

        <p style="font-size: 14px; color: #64748b; text-align: center; margin-top: 0;">
          (No sign-up or credit card required — test the cashier workflow instantly in your browser)
        </p>

        <p style="margin-top: 28px;">
          Would you be open to a brief 5-minute video walkthrough or a trial on one of your checkout terminals this week?
          Feel free to reply directly to this email or chat with our growth team on WhatsApp at
          <a href="https://wa.me/2348146049223?text=Hi%20Zeneva%2C%20I%20would%20like%20to%20learn%20more%20about%20the%20POS%20for%20${encodeURIComponent(rawBiz)}" style="color: #25D366; font-weight: 600; text-decoration: none;">+234 814 604 9223</a>.
        </p>

        <p style="margin-top: 20px; font-size: 14px; color: #475569;">
          <strong>P.S.</strong> If this is not relevant to ${displayBiz}, reply &ldquo;not now&rdquo; and I&apos;ll close the loop — no follow-ups.
        </p>
        `,
      text: `Hi ${rawName},

I came across ${rawBiz} while looking at high-performing retail businesses in ${location}.
${source.label ? `\nSource: ${source.label}${data.sourceUrl ? ` (${data.sourceUrl})` : ''}` : ''}${data.evidence ? `\nNoticed there: "${data.evidence}"` : ''}

From our work with growing storefronts, owners consistently tell us their two biggest day-to-day headaches are:
1. Keeping inventory accurate across shelves and branches without manual spreadsheet work.
2. Discrepancies at the end of the day or month between physical stock on shelves, recorded register sales, and cashier shifts.

We engineered Zeneva (zeneva.space) to make managing stores and tracking inventory seamless for ${rawBiz}:
- Tailored for ${category}: ${categoryPillar}
- Fast Checkout & Multi-Branch Sync: Scan barcodes, send thermal or WhatsApp receipts, and keep branch stock updated live (with offline continuity built in).
- Loss Prevention Forensics: Instant anomaly audits on cashier voids and cash drawer discrepancies.
- AI Visual Stock Take: Scan physical shelves with your smartphone camera to audit in-store inventory counts.

You can test drive our interactive live demo directly in your browser:
https://zeneva.space/sales/pos

Would you be open to a brief 5-minute walkthrough or a trial on one of your checkout terminals this week? Feel free to reply directly to this email or reach us on WhatsApp at +234 814 604 9223.

P.S. If this is not relevant to ${rawBiz}, reply "not now" and I'll close the loop — no follow-ups.`,
    };
  })();

  const subject = sanitizeSubject(
    step === 1
      ? `Following up on checkout speed at ${rawBiz}`
      : step >= 2
        ? `Last note about ${rawBiz}`
        : `Quick question regarding checkout & inventory speed at ${rawBiz}`,
  );

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
  <style>${STYLES}</style>
</head>
<body>
  <div style="background-color: #F9F8F6; padding: 20px 10px;">
    <div class="wrapper">
      <div class="header">
        <div class="logo-badge">
          <span style="font-size: 20px;">🌌</span> ZENEVA RETAIL OS
        </div>
        <h1 style="margin: 16px 0 0; font-size: 22px; color: #0f172a; line-height: 1.3;">
          ${stepContent.headline}
        </h1>
      </div>

      <div class="content">
        ${stepContent.html}

        <p style="margin-top: 24px; margin-bottom: 0;">
          Warm regards,<br>
          <strong>Bello Imam</strong><br>
          <span style="color: #64748b; font-size: 13px;">Founder & Engineering Lead, Zeneva</span><br>
          <span style="color: #64748b; font-size: 13px;">hello@zeneva.space | <a href="https://zeneva.space" style="color: #F47125; text-decoration: none;">zeneva.space</a></span>
        </p>
      </div>

      <div class="footer">
        <p style="margin: 0 0 8px;">
          Zeneva Retail Technologies • Victoria Island, Lagos, Nigeria
        </p>
        <p style="margin: 0;">
          You received this message because ${displayBiz} operates in retail in ${safeLocation}.<br>
          If you prefer not to receive growth insights from us, you can <a href="${UNSUBSCRIBE_TOKEN}">unsubscribe here</a>.
        </p>
      </div>
    </div>
  </div>
</body>
</html>`;

  const bodyText = `${stepContent.text}

Warm regards,
Bello Imam
Founder & Engineering Lead, Zeneva
hello@zeneva.space | https://zeneva.space`;

  const text = `${bodyText}

Unsubscribe: ${UNSUBSCRIBE_TOKEN}`;

  return { subject, html, text, bodyText };
}

export interface AuthoredOutreachEmailData extends RetailOutreachEmailData {
  subject: string;
  headline: string;
  /** Plain-text paragraphs from the model. Escaped here, never trusted as HTML. */
  paragraphs: string[];
}

/**
 * Render model-written paragraphs inside the same branded shell as the template.
 *
 * The model never sees the footer, the tracking pixel or the unsubscribe URL, so
 * a generated draft cannot omit the opt-out either.
 */
export function renderAuthoredOutreachHtml(
  data: AuthoredOutreachEmailData,
): { subject: string; html: string; text: string; bodyText: string } {
  const subject = sanitizeSubject(data.subject);
  const step = Math.max(0, Math.floor(Number(data.step) || 0));
  const location = data.location || 'Nigeria';
  const rawBiz = data.businessName.split(/[-–|]/)[0].trim() || 'your retail storefront';
  const displayBiz = escapeHtml(rawBiz);
  const safeLocation = escapeHtml(location);
  const headline = escapeHtml(data.headline);
  const source = safeSourceLabel(data.sourceUrl);
  const evidence = data.evidence
    ? escapeHtml(data.evidence.replace(/\s+/g, ' ').trim().slice(0, 220))
    : '';

  const sourceCard =
    step === 0 && (source.label || evidence)
      ? `<div class="source-card">
          ${
            evidence
              ? `<div style="font-weight: 700; margin-bottom: 4px;">Where I found you</div>
                 <div style="font-style: italic;">&ldquo;${evidence}&rdquo;</div>`
              : ''
          }
          ${
            source.label
              ? `<div style="margin-top: ${evidence ? '6px' : '0'};">Listed on <a href="${source.href}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.label)}</a>.</div>`
              : ''
          }
        </div>`
      : '';

  const paragraphs = (data.paragraphs || [])
    .map((paragraph) => escapeHtml(paragraph).replace(/\n/g, '<br />'))
    .filter(Boolean);

  const bodyHtml = paragraphs
    .map((paragraph, index) => {
      const card = index === 0 ? sourceCard : '';
      return `<p style="margin: 0 0 16px;">${paragraph}</p>${card}`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
  <style>${STYLES}</style>
</head>
<body>
  <div style="background-color: #F9F8F6; padding: 20px 10px;">
    <div class="wrapper">
      <div class="header">
        <div class="logo-badge">
          <span style="font-size: 20px;">🌌</span> ZENEVA RETAIL OS
        </div>
        <h1 style="margin: 16px 0 0; font-size: 22px; color: #0f172a; line-height: 1.3;">
          ${headline}
        </h1>
      </div>

      <div class="content">
        ${bodyHtml}

        <div style="text-align: center; margin: 28px 0 12px;">
          <a href="https://zeneva.space/sales/pos" class="btn-primary" target="_blank">
            Try the POS Demo in Your Browser →
          </a>
        </div>

        <p style="font-size: 14px; color: #64748b; text-align: center; margin-top: 0;">
          No sign-up or card required.
        </p>

        <p style="margin-top: 24px; margin-bottom: 0;">
          Warm regards,<br>
          <strong>Bello Imam</strong><br>
          <span style="color: #64748b; font-size: 13px;">Founder & Engineering Lead, Zeneva</span><br>
          <span style="color: #64748b; font-size: 13px;">hello@zeneva.space | <a href="https://zeneva.space" style="color: #F47125; text-decoration: none;">zeneva.space</a></span>
        </p>
      </div>

      <div class="footer">
        <p style="margin: 0 0 8px;">
          Zeneva Retail Technologies • Victoria Island, Lagos, Nigeria
        </p>
        <p style="margin: 0;">
          You received this message because ${displayBiz} operates in retail in ${safeLocation}.<br>
          If you prefer not to receive growth insights from us, you can <a href="${UNSUBSCRIBE_TOKEN}">unsubscribe here</a>.
        </p>
      </div>
    </div>
  </div>
</body>
</html>`;

  const bodyText = `${paragraphs.join('\n\n')}

Try the POS demo in your browser: https://zeneva.space/sales/pos

Warm regards,
Bello Imam
Founder & Engineering Lead, Zeneva
hello@zeneva.space | https://zeneva.space`;

  const text = `${bodyText}

Unsubscribe: ${UNSUBSCRIBE_TOKEN}`;

  return { subject, html, text, bodyText };
}
