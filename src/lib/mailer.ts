import nodemailer from 'nodemailer';
import { Resend } from 'resend';

// Configure Outbound SMTP Transporter (Supports info@zeneva.space, Google Workspace, Zoho, or Gmail)
function getGmailTransporter() {
  const host = process.env.WORK_EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.WORK_EMAIL_PORT || process.env.SMTP_PORT) || 465;
  const user = process.env.WORK_EMAIL_USER || process.env.SMTP_USER || process.env.GMAIL_USER || 'info@zeneva.space';
  const pass = (process.env.WORK_EMAIL_PASS || process.env.SMTP_PASS || process.env.GMAIL_APP_PASS || process.env.GMAIL_PASSWORD || '').replace(/\s+/g, '');

  if (!pass) return null;

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user,
      pass,
    },
  });
}

export interface SenderOverride {
  host: string;
  port: number;
  user: string;
  pass: string;
  fromName?: string;
}

export interface SendEmailOptions {
  to: string;
  subject: string;
  html?: string;
  text?: string;
  fromName?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string;
  senderOverride?: SenderOverride;
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  senderEmail?: string;
  provider: 'gmail_smtp' | 'resend';
  error?: string;
}

/**
 * Direct Gmail / Work SMTP dispatch via App Password or custom SMTP credentials.
 * Replies go directly back to the authenticated sender mailbox (e.g. zenevapos@gmail.com)
 * unless an explicit `replyTo` override is supplied.
 */
export async function sendGmailSmtpEmail({
  to,
  subject,
  html,
  text,
  fromName = 'Zeneva',
  replyTo,
  inReplyTo,
  references,
  senderOverride,
}: SendEmailOptions): Promise<SendEmailResult> {
  const transporter = senderOverride
    ? nodemailer.createTransport({
        host: senderOverride.host,
        port: senderOverride.port,
        secure: senderOverride.port === 465,
        auth: {
          user: senderOverride.user,
          pass: senderOverride.pass.replace(/\s+/g, ''),
        },
      })
    : getGmailTransporter();

  const user =
    senderOverride?.user ||
    process.env.WORK_EMAIL_USER ||
    process.env.SMTP_USER ||
    process.env.GMAIL_USER ||
    'zenevapos@gmail.com';
  const effectiveFromName = senderOverride?.fromName || fromName;
  const customFrom = senderOverride
    ? `"${effectiveFromName}" <${user}>`
    : process.env.SMTP_FROM || `"${effectiveFromName}" <${user}>`;

  if (!transporter) {
    return {
      success: false,
      provider: 'gmail_smtp',
      error: 'SMTP credentials (WORK_EMAIL_PASS, SMTP_PASS, or GMAIL_APP_PASS) are not configured in .env.local',
    };
  }

  try {
    const info = await transporter.sendMail({
      from: customFrom,
      to,
      subject,
      text,
      html,
      ...(replyTo ? { replyTo } : {}),
      ...(inReplyTo ? { inReplyTo } : {}),
      ...(references ? { references } : {}),
    });

    console.log(`[SMTP SUCCESS] (${user}) ID: ${info.messageId} -> ${to}`);
    return {
      success: true,
      messageId: info.messageId,
      senderEmail: user,
      provider: 'gmail_smtp',
    };
  } catch (err: any) {
    console.error('[SMTP ERROR]', err.message);
    return {
      success: false,
      senderEmail: user,
      provider: 'gmail_smtp',
      error: err.message,
    };
  }
}

/**
 * Resend API dispatch
 */
export async function sendResendEmail({
  to,
  subject,
  html,
  fromName = 'Zeneva',
  replyTo,
}: SendEmailOptions): Promise<SendEmailResult> {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) {
    return {
      success: false,
      provider: 'resend',
      error: 'RESEND_API_KEY is not configured',
    };
  }

  try {
    const resend = new Resend(resendKey);
    const rawFrom = process.env.RESEND_FROM_EMAIL || 'info@zeneva.space';
    const fromAddress = rawFrom.includes('<') ? rawFrom : `"${fromName}" <${rawFrom}>`;

    const { data, error } = await resend.emails.send({
      from: fromAddress,
      to: [to],
      subject,
      html: html || '',
      replyTo: replyTo || 'info@zeneva.space',
    });

    if (error) {
      return {
        success: false,
        provider: 'resend',
        error: error.message,
      };
    }

    return {
      success: true,
      messageId: data?.id,
      provider: 'resend',
    };
  } catch (err: any) {
    return {
      success: false,
      provider: 'resend',
      error: err.message,
    };
  }
}

/**
 * High-Capacity Hybrid Outbound Engine (Gmail SMTP + Resend Waterfall):
 * Combines Gmail's 500/day limit + Resend's 200/day limit = 700 emails/day capacity!
 * Automatically falls over between providers if one hits quota limits.
 */
export async function sendEmail(options: SendEmailOptions): Promise<SendEmailResult> {
  const hasSmtpPass = Boolean(
    options.senderOverride?.pass ||
      process.env.WORK_EMAIL_PASS ||
      process.env.SMTP_PASS ||
      process.env.GMAIL_APP_PASS ||
      process.env.GMAIL_PASSWORD,
  );

  // 1. Prioritize direct SMTP (Rotated Sender Pool or Primary Gmail/Work SMTP)
  if (hasSmtpPass) {
    const gmailResult = await sendGmailSmtpEmail(options);
    if (gmailResult.success) {
      return gmailResult;
    }
    console.warn('[HYBRID MAILER] SMTP failed, falling over to Resend API...', gmailResult.error);
  }

  // 2. Fall over to Resend API
  const resendResult = await sendResendEmail(options);
  if (resendResult.success) {
    return resendResult;
  }

  if (!hasSmtpPass) {
    return {
      success: false,
      provider: 'resend',
      error: `Resend failed: ${resendResult.error}. (Tip: Add GMAIL_APP_PASS or add a sender inbox in ZenGTM Senders & API).`,
    };
  }

  return resendResult;
}

