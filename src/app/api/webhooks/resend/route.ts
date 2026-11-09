import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { findLeadsByEmail, markInvalid } from '@/lib/server/leads-store';
import { suppressEmail } from '@/lib/server/suppression';

/**
 * Resend delivery webhooks.
 *
 * A hard bounce and a spam complaint are the two signals that decide whether the
 * outreach domain keeps its reputation. Both must remove the address from future
 * sends immediately, not on the next manual cleanup.
 *
 * Resend signs webhooks with Svix, so the signature is verified here with Node's
 * HMAC rather than trusting the payload body. The signature covers the raw
 * request body, which is why this route reads text before parsing JSON.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const TOLERANCE_SECONDS = 5 * 60;

function verifySvix(rawBody: string, headers: Headers, secret: string): boolean {
  const id = headers.get('svix-id');
  const timestamp = headers.get('svix-timestamp');
  const signature = headers.get('svix-signature');
  if (!id || !timestamp || !signature) return false;

  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) return false;
  if (Math.abs(Date.now() / 1000 - timestampNumber) > TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');

  const expectedBuffer = Buffer.from(expected);
  return signature.split(' ').some((part) => {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value) return false;
    const valueBuffer = Buffer.from(value);
    if (valueBuffer.length !== expectedBuffer.length) return false;
    return crypto.timingSafeEqual(valueBuffer, expectedBuffer);
  });
}

function recipientsOf(data: any): string[] {
  const to = data?.to;
  if (Array.isArray(to)) return to.filter((value) => typeof value === 'string');
  if (typeof to === 'string') return [to];
  return [];
}

export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    // Refuse rather than accept unsigned events: otherwise anyone could suppress
    // arbitrary addresses by posting a fake complaint.
    return NextResponse.json(
      { ok: false, error: 'RESEND_WEBHOOK_SECRET is not configured.' },
      { status: 503 },
    );
  }

  const rawBody = await req.text();
  if (!verifySvix(rawBody, req.headers, secret)) {
    return NextResponse.json({ ok: false, error: 'Invalid signature.' }, { status: 401 });
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON.' }, { status: 400 });
  }

  const type = String(event?.type || '');
  const data = event?.data || {};
  const recipients = recipientsOf(data);

  const handled: string[] = [];

  for (const email of recipients) {
    if (type === 'email.bounced') {
      // A transient bounce (full mailbox, greylisting) says nothing about whether
      // the address is good. Only a permanent bounce earns a suppression, or one
      // bad afternoon at the recipient's mail server would blacklist a live lead.
      const bounceType = String(data?.bounce?.type || '');
      if (bounceType === 'Transient') {
        handled.push(`${email}:transient-bounce`);
        continue;
      }
      await suppressEmail(email, {
        reason: 'bounce',
        source: 'resend-webhook',
        detail: data?.bounce?.subType || data?.bounce?.message || 'bounced',
      });
      const leads = await findLeadsByEmail(email).catch(() => []);
      for (const lead of leads) {
        if (lead.status === 'converted') continue;
        await markInvalid(lead.id, 'Hard bounce reported by Resend.').catch(() => {});
      }
      handled.push(`${email}:bounced`);
    } else if (type === 'email.complained') {
      await suppressEmail(email, {
        reason: 'complaint',
        source: 'resend-webhook',
        detail: 'Spam complaint reported by the recipient.',
      });
      handled.push(`${email}:complained`);
    }
  }

  return NextResponse.json({ ok: true, type, handled });
}
