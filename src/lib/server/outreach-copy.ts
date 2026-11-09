import { UNSUBSCRIBE_TOKEN } from '@/lib/email-templates';

/**
 * Shared outreach copy.
 *
 * Every claim here has to be something the product actually does. Earlier drafts
 * quoted "60% faster checkout" and "virtually eliminated shrinkage" — numbers no
 * dataset in this repository supports. A cold recipient has no way to check them,
 * which is exactly why quoting them erodes trust and invites spam complaints.
 */

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Strip CR/LF so a scraped title cannot inject email headers. */
export function sanitizeSubject(value: unknown): string {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 180);
}

function businessNameFrom(title: string): string {
  return (title || '').split(/[-–|]/)[0].trim() || 'Retail Partner';
}

export function generatePitchPlaybook(title: string, category: string, summary: string) {
  const bizName = businessNameFrom(title);

  let valueProp = 'offline-first cashier checkout, live stock counts, and thermal receipt printing';
  const cat = (category || '').toLowerCase();
  if (cat.includes('electric') || cat.includes('gadget')) {
    valueProp = 'tracking high-value SKU variants, warranty receipts, and stock movements across shifts';
  } else if (cat.includes('supermarket') || cat.includes('grocer')) {
    valueProp = 'barcode checkout that keeps selling offline and end-of-day sales reconciliation';
  } else if (cat.includes('pharmacy') || cat.includes('health')) {
    valueProp = 'batch expiry visibility, supplier purchase records, and customer debt ledgers';
  } else if (cat.includes('cosmetic') || cat.includes('skincare')) {
    valueProp = 'customer purchase history, WhatsApp receipts, and multi-branch stock transfers';
  }

  const whatsappMessage = `Good day ${bizName}! 👋

I came across your storefront and wanted to reach out.

We built Zeneva (zeneva.space) for retail shops in Nigeria: a till that keeps ringing up sales and printing receipts when the network drops, then syncs when it comes back.

Stock, sales, staff and receipts all reconcile in one place, so the end-of-day total is a record rather than a reconstruction.

Would you be open to a 5-minute walkthrough this week?`;

  const emailSubject = sanitizeSubject(`Quick question regarding checkout & inventory at ${bizName}`);
  const emailBody = `Hi ${bizName} Team,

I came across your retail operations and wanted to reach out.

Two things stall a busy till: the network dropping mid-sale, and stock drifting from the records between counts.

Zeneva is built around both:
1. Offline-first checkout that keeps selling and printing receipts, then syncs.
2. Barcode checkout and stock deduction on every sale.
3. Receipts by thermal printer or WhatsApp.
4. Loss-prevention reports that flag voids, overrides and stock adjustments for review.

You can try the cashier flow at https://zeneva.space. Would you be open to a short walkthrough for your store?

Warm regards,
Zeneva Growth Team
growth@outreach.zeneva.space`;

  return {
    pitchAngle: `High-fit prospect for ${valueProp}.`,
    whatsappMessage,
    emailDraft: { subject: emailSubject, body: emailBody },
  };
}

/**
 * Wrap a plain-text body in the branded outreach shell.
 *
 * Used when the operator edits the message in the studio. The unsubscribe token
 * is part of the shell, not of the body, so an edited message can never ship
 * without an opt-out link.
 */
export function plainTextToHtml(text: string): string {
  const paragraphs = String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 16px;">${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('\n');

  return wrapOutreachHtml(paragraphs);
}

export function wrapOutreachHtml(innerHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Zeneva</title>
</head>
<body style="margin:0;padding:0;background-color:#F9F8F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <div style="background-color:#F9F8F6;padding:20px 10px;">
    <div style="width:100%;max-width:600px;margin:0 auto 24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="padding:28px 32px 20px;border-bottom:1px solid #f1f5f9;background:linear-gradient(180deg,#FFF7ED 0%,#FFFFFF 100%);">
        <div style="font-weight:800;font-size:16px;color:#F47125;letter-spacing:0.1em;">ZENEVA RETAIL OS</div>
      </div>
      <div style="padding:32px;line-height:1.6;font-size:15px;color:#334155;">
        ${innerHtml}
      </div>
      <div style="padding:24px 32px;background:#f8fafc;border-top:1px solid #f1f5f9;font-size:12px;color:#64748b;line-height:1.5;text-align:center;">
        <p style="margin:0 0 8px;">Zeneva Retail Technologies • Victoria Island, Lagos, Nigeria</p>
        <p style="margin:0;">If you prefer not to receive growth insights from us, you can <a href="${UNSUBSCRIBE_TOKEN}" style="color:#64748b;text-decoration:underline;">unsubscribe here</a>.</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}
