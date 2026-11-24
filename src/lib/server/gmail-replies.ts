import { isGmailConfigured } from './gmail';
import { listReplyCandidates, markReplied } from './leads-store';

/**
 * Reply detection for the outbound sequence.
 *
 * Without this, the only way a sequence stops is for a human to open the CRM and
 * change a status. A prospect who answers "not interested" would keep receiving
 * scheduled follow-ups, which is the fastest way to turn a cold list into a
 * complaint list.
 *
 * The mailbox is read through the Gmail REST API rather than `googleapis`: the
 * project already has no dependency on that package, and three HTTP calls do not
 * justify adding it back. Only headers are requested. Message bodies are never
 * fetched, parsed, or stored — the CRM records that a reply arrived, not what it
 * said.
 */

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface ReplySyncResult {
  ok: boolean;
  configured: boolean;
  checked: number;
  matched: number;
  errors: string[];
  reason?: string;
}

interface CachedToken {
  value: string;
  expiresAt: number;
}

let cachedToken: CachedToken | null = null;

function credentials() {
  return {
    clientId: process.env.GMAIL_CLIENT_ID || '',
    clientSecret: process.env.GMAIL_CLIENT_SECRET || '',
    refreshToken: process.env.GMAIL_REFRESH_TOKEN || '',
    user: (process.env.GMAIL_SENDER_EMAIL || '').toLowerCase(),
  };
}

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;

  const { clientId, clientSecret, refreshToken } = credentials();
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data: any = await response.json().catch(() => ({}));
  if (!response.ok || !data?.access_token) {
    throw new Error(data?.error_description || data?.error || 'Gmail token exchange failed.');
  }

  cachedToken = {
    value: String(data.access_token),
    expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000,
  };
  return cachedToken.value;
}

async function gmailGet(path: string, token: string): Promise<any> {
  const response = await fetch(`${GMAIL_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `Gmail request failed (${response.status}).`);
  }
  return data;
}

const AUTOMATED_SENDERS = [
  /^mailer-daemon@/i,
  /^postmaster@/i,
  /^no-?reply@/i,
  /^do-?not-?reply@/i,
  /^notifications?@/i,
  /^bounce/i,
  /^automated@/i,
];

export function senderFromHeader(value: string): string {
  const text = String(value || '');
  const angled = /<([^>]+)>/.exec(text);
  const candidate = (angled?.[1] || text).trim().toLowerCase();
  const email = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.exec(candidate);
  return email ? email[0] : '';
}

function headerValue(headers: any[], name: string): string {
  const found = (headers || []).find(
    (header) => String(header?.name || '').toLowerCase() === name.toLowerCase(),
  );
  return String(found?.value || '');
}

/**
 * Look for replies to any contacted lead in the last `days` days.
 *
 * Matching is by sender address against contacted leads. A sender that is not in
 * the pipeline is ignored: the mailbox may receive unrelated mail, and guessing
 * which unknown sender is a prospect would attach a reply to the wrong record.
 */
export async function syncGmailReplies(options: { days?: number; limit?: number } = {}): Promise<ReplySyncResult> {
  const errors: string[] = [];
  if (!isGmailConfigured()) {
    return {
      ok: false,
      configured: false,
      checked: 0,
      matched: 0,
      errors,
      reason: 'Gmail credentials are not configured.',
    };
  }

  if (String(process.env.OUTREACH_TRANSPORT || '').toLowerCase() === 'resend') {
    return {
      ok: true,
      configured: true,
      checked: 0,
      matched: 0,
      errors,
      reason: 'Outreach is pinned to Resend; Gmail replies are not read.',
    };
  }

  if (String(process.env.GMAIL_REPLY_SYNC || '').toLowerCase() === 'off') {
    return {
      ok: true,
      configured: true,
      checked: 0,
      matched: 0,
      errors,
      reason: 'Reply sync is disabled by GMAIL_REPLY_SYNC=off.',
    };
  }

  const days = Math.min(Math.max(Number(options.days) || 14, 1), 30);
  const limit = Math.min(Math.max(Number(options.limit) || 40, 1), 100);
  const { user: ourAddress } = credentials();

  let candidates;
  try {
    candidates = await listReplyCandidates(500);
  } catch (error: any) {
    return {
      ok: false,
      configured: true,
      checked: 0,
      matched: 0,
      errors: [error?.message || 'Could not load contacted leads.'],
    };
  }

  const byEmail = new Map<string, (typeof candidates)[number][]>();
  for (const lead of candidates) {
    const email = String(lead.email || '').trim().toLowerCase();
    if (!email) continue;
    const existing = byEmail.get(email);
    if (existing) existing.push(lead);
    else byEmail.set(email, [lead]);
  }

  if (byEmail.size === 0) {
    return { ok: true, configured: true, checked: 0, matched: 0, errors };
  }

  let token: string;
  try {
    token = await accessToken();
  } catch (error: any) {
    return {
      ok: false,
      configured: true,
      checked: 0,
      matched: 0,
      errors: [error?.message || 'Gmail token exchange failed.'],
    };
  }

  const query = encodeURIComponent(`in:inbox -in:chats newer_than:${days}d`);
  let messageIds: string[] = [];
  try {
    const listing = await gmailGet(`/messages?q=${query}&maxResults=${limit}`, token);
    messageIds = (listing?.messages || [])
      .map((message: any) => String(message?.id || ''))
      .filter(Boolean)
      .slice(0, limit);
  } catch (error: any) {
    return {
      ok: false,
      configured: true,
      checked: 0,
      matched: 0,
      errors: [error?.message || 'Gmail message listing failed.'],
    };
  }

  let matched = 0;
  let checked = 0;

  // Small batches: Gmail's per-user throughput is generous, but this runs inside
  // the same 60-second cron request as discovery and dispatch.
  for (let index = 0; index < messageIds.length; index += 5) {
    const batch = messageIds.slice(index, index + 5);
    const metas = await Promise.all(
      batch.map(async (id) => {
        try {
          return await gmailGet(
            `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
            token,
          );
        } catch (error: any) {
          errors.push((error?.message || 'Message metadata failed.').slice(0, 160));
          return null;
        }
      }),
    );

    for (const meta of metas) {
      if (!meta) continue;
      checked += 1;
      const headers = meta?.payload?.headers || [];
      const from = senderFromHeader(headerValue(headers, 'From'));
      if (!from || from === ourAddress) continue;
      if (AUTOMATED_SENDERS.some((pattern) => pattern.test(from))) continue;

      const leads = byEmail.get(from);
      if (!leads?.length) continue;

      const subject = headerValue(headers, 'Subject').slice(0, 200);
      for (const lead of leads) {
        const updated = await markReplied(lead.id, {
          subject,
          messageId: String(meta.id || ''),
        }).catch(() => false);

        if (updated) {
          matched += 1;
          console.log(
            `[gmail-replies] reply matched ${from} → ${lead.id}${subject ? ` — ${subject.slice(0, 80)}` : ''}`,
          );
        }
      }
      byEmail.delete(from);
    }
  }

  return {
    ok: errors.length === 0,
    configured: true,
    checked,
    matched,
    errors: errors.slice(0, 5),
  };
}
