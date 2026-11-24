import nodemailer from 'nodemailer';
import { adminFirestore } from '@/firebase/admin';
import { v4 as uuidv4 } from 'uuid';

const GMAIL_CLIENT_ID = process.env.GMAIL_CLIENT_ID;
const GMAIL_CLIENT_SECRET = process.env.GMAIL_CLIENT_SECRET;
const GMAIL_REFRESH_TOKEN = process.env.GMAIL_REFRESH_TOKEN;
const GMAIL_USER = process.env.GMAIL_SENDER_EMAIL; // The account used to send
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://zeneva.space';

export interface FollowUpParams {
  to: string;
  name: string;
  subject: string;
  body: string; // HTML body
  businessId?: string;
  type?: string;
}

/** True when every value needed to mint a Gmail access token is present. */
export function isGmailConfigured(): boolean {
  return Boolean(GMAIL_CLIENT_ID && GMAIL_CLIENT_SECRET && GMAIL_REFRESH_TOKEN && GMAIL_USER);
}

/**
 * Build a Gmail transport from the OAuth2 refresh token.
 *
 * Nodemailer refreshes the access token itself, so the client secret never has
 * to be exchanged by hand. The authenticated mailbox is also the envelope
 * sender: Gmail rejects (or rewrites) a `From` that is not a verified "send as"
 * alias on the account, so callers cannot choose an arbitrary address here.
 */
function createGmailTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      type: 'OAuth2',
      user: GMAIL_USER,
      clientId: GMAIL_CLIENT_ID,
      clientSecret: GMAIL_CLIENT_SECRET,
      refreshToken: GMAIL_REFRESH_TOKEN,
    },
  });
}

export interface GmailMessageParams {
  to: string;
  subject: string;
  html: string;
  text?: string;
  fromName?: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

/**
 * Low-level Gmail send used by any caller that already owns its own logging.
 *
 * Returns the provider message id. Throws on any failure so the caller decides
 * whether to retry, release a quota slot, or mark a lead invalid.
 */
export async function sendGmailMessage(params: GmailMessageParams): Promise<string> {
  if (!isGmailConfigured()) {
    throw new Error('Gmail API credentials are not fully configured in environment variables.');
  }

  const info = await createGmailTransport().sendMail({
    from: {
      name: params.fromName || process.env.OUTREACH_FROM_NAME || 'Zeneva',
      address: String(GMAIL_USER),
    },
    to: params.to,
    // Replies should land in the same mailbox the message came from unless the
    // caller explicitly routes them elsewhere.
    replyTo: params.replyTo || String(GMAIL_USER),
    subject: params.subject,
    html: params.html,
    ...(params.text ? { text: params.text } : {}),
    ...(params.headers ? { headers: params.headers } : {}),
  });

  return info.messageId || '';
}

/**
 * Sends a follow-up email via Gmail API with 1x1 tracking pixel.
 */
export async function sendGmailFollowUp(params: FollowUpParams, retryCount = 0): Promise<string> {
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN || !GMAIL_USER) {
    throw new Error('Gmail API credentials are not fully configured in environment variables.');
  }

  const trackId = uuidv4();
  
  // 1. Create Log document in Firestore (Start as pending)
  await adminFirestore.collection('follow_up_logs').doc(trackId).set({
    sentTo: params.to,
    recipientName: params.name,
    subject: params.subject,
    sentAt: new Date(),
    status: 'pending',
    businessId: params.businessId || 'unknown',
    type: params.type || 'follow-up',
    openCount: 0
  });

  // 2. Inject Tracking Pixel
  const trackingPixel = `<img src="${BASE_URL}/api/track?tid=${trackId}" width="1" height="1" style="display:none;" />`;
  const htmlWithPixel = `${params.body}${trackingPixel}`;

  try {
    // 3. Send Email
    const messageId = await sendGmailMessage({
      to: params.to,
      subject: params.subject,
      html: htmlWithPixel,
      fromName: 'Zeneva Success Team',
    });

    console.log('Email sent: %s', messageId);
    
    // Update log to sent on SUCCESS
    await adminFirestore.collection('follow_up_logs').doc(trackId).update({
      status: 'sent'
    });

    return trackId;

  } catch (error: any) {
    console.error(`Attempt ${retryCount + 1} failed sending email to ${params.to}:`, error.message);

    // DNS / Network Retry Logic
    if (retryCount < 3 && (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN' || error.syscall === 'getaddrinfo')) {
      const waitTime = Math.pow(2, retryCount) * 1000; // Exponential backoff
      await new Promise(resolve => setTimeout(resolve, waitTime));
      return sendGmailFollowUp(params, retryCount + 1);
    }

    // Update log to failed if final attempt
    await adminFirestore.collection('follow_up_logs').doc(trackId).update({
      status: 'failed',
      error: error.message
    });

    throw error;
  }
}
