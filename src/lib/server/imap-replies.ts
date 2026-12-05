import * as tls from 'tls';
import { adminFirestore } from '@/firebase/admin';
import { listSenderInboxes, recordSenderBounceAndGuard } from './sender-pool';
import { sendFounderHotAlert } from './gtm-lifecycle';

export type ReplySentiment = 'hot' | 'objection' | 'ooo' | 'unsubscribe' | 'neutral';

export interface ImapReplySyncResult {
  ok: boolean;
  configured: boolean;
  checked: number;
  matched: number;
  bounced: number;
  hotCount: number;
  matchedEmails: string[];
  bouncedEmails: string[];
  reason?: string;
}

const BOUNCE_SENDER_RE = /^(?:mailer-daemon|postmaster|bounce)@/i;
const IGNORE_AUTO_RE = /^(?:no-?reply|do-?not-?reply|notifications?|automated)@/i;

function formatImapDate(d: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

function extractEmailFromHeader(raw: string): string {
  const angled = /<([^>]+)>/.exec(raw);
  const candidate = (angled?.[1] || raw).trim().toLowerCase();
  const match = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(candidate);
  return match ? match[0].toLowerCase() : '';
}

function quoteImapString(str: string): string {
  return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function deriveImapHost(smtpHost: string, email: string): string {
  if (email.endsWith('@gmail.com') || smtpHost.includes('gmail')) return 'imap.gmail.com';
  if (smtpHost.includes('zoho')) return smtpHost.replace(/^smtp/i, 'imap');
  if (smtpHost.includes('titan')) return 'imap.titan.email';
  if (smtpHost.includes('hostinger')) return 'imap.hostinger.com';
  return smtpHost.replace(/^smtp\./i, 'imap.');
}

export function decodeEmailSnippet(raw: string): string {
  if (!raw) return '';
  let text = String(raw).trim();

  // 1. Detect and decode raw Base64-encoded MIME text bodies (e.g. Mailman / Exchange base64 chunks)
  const compact = text.replace(/\s+/g, '');
  if (
    compact.length >= 28 &&
    /^[A-Za-z0-9+/=]+$/.test(compact) &&
    !/[.,!?;:'"]/.test(compact) &&
    !/\s(the|and|for|you|your|from|with|this|have|will|hello|dear|hi)\s/i.test(` ${text} `)
  ) {
    try {
      const pad = compact.length % 4 === 0 ? compact : compact.slice(0, compact.length - (compact.length % 4));
      const decoded = Buffer.from(pad, 'base64').toString('utf8');
      if (decoded && /^[\x09\x0A\x0D\x20-\x7E\u00A0-\u024F\u2018-\u2022]+$/.test(decoded.slice(0, 120))) {
        text = decoded;
      }
    } catch (_) {}
  }

  // 2. Decode Quoted-Printable soft line breaks (`=\r\n`, `= `) and hex escapes (`=0D`, `=0A`, `=3D`, `=E2=80=99`)
  if (/=(?:[0-9A-Fa-f]{2}|\r?\n|\s)/.test(text)) {
    text = text
      .replace(/=\r?\n/g, '')
      .replace(/=\s+(?=[a-zA-Z])/g, '')
      .replace(/=0[Dd]/g, ' ')
      .replace(/=0[Aa]/g, ' ');
    try {
      const bytes: number[] = [];
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '=' && i + 2 < text.length && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
          bytes.push(parseInt(text.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          const buf = Buffer.from(text[i], 'utf8');
          for (const b of buf) bytes.push(b);
        }
      }
      text = Buffer.from(bytes).toString('utf8');
    } catch (_) {}
  }

  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isAutomatedAckOrModeration(subject: string, snippet: string): boolean {
  const decoded = decodeEmailSnippet(snippet);
  const text = `${subject} ${decoded}`.toLowerCase();
  return /\b(out of office|auto-?reply|automatic reply|auto-?response|on leave|vacation|away from (?:the )?office|thank you for contacting|thanks for contacting|we have received your (?:message|email|inquiry|enquiry)|your (?:message|email|mail) (?:has been received|is being held)|being held until the list moderator|awaiting moderator approval|list moderator|this is an automated|do not reply to this (?:email|message)|dear parent\/guardian|admissions team will|ticket\s*#|support ticket)\b/i.test(
    text,
  );
}

export function classifyReplySentiment(subject: string, snippet: string): ReplySentiment {
  const decoded = decodeEmailSnippet(snippet);
  const text = `${subject} ${decoded}`.toLowerCase();

  if (isAutomatedAckOrModeration(subject, decoded)) {
    return 'ooo';
  }
  if (/\b(unsubscribe|stop emailing|remove me|do not contact|not interested|take me off|no thanks|wrong person)\b/i.test(text)) {
    return 'unsubscribe';
  }
  if (
    /\b(i'?m interested|we'?re interested|very interested|sounds (?:good|great|interesting)|demo|walkthrough|pricing|how much|what'?s the cost|call me|whatsapp me|let'?s talk|yes please|yes,?\s*send|send (?:me|us|the|over)|set up|schedule a|book a|free test|sandbox)\b/i.test(
      text,
    )
  ) {
    return 'hot';
  }
  if (/\b(already using|already have|currently use|not right now|next month|later|budget|tell me more|question|does it)\b/i.test(text)) {
    return 'objection';
  }
  return 'neutral';
}

interface ScannedMessage {
  uid: string;
  from: string;
  subject: string;
  isBounce: boolean;
  snippet: string;
}

/**
 * Zero-dependency TLS IMAP scanner for Gmail & Work Mail (works with App Passwords).
 * - Checks recent From/Subject headers
 * - Parses DSN bounce notices from mailer-daemon@ to extract hard-bounced recipient addresses
 * - Reads short 350-char snippet ONLY for matched prospect replies to classify sentiment (Hot / Question / OOO / Unsub)
 */
async function scanMailboxViaImap(
  creds: { host: string; port: number; user: string; pass: string },
  knownRecipients: Set<string>,
  days = 14,
  maxMessages = 120,
): Promise<{
  ok: boolean;
  checked: number;
  replies: Array<{ sender: string; subject: string; snippet: string; sentiment: ReplySentiment }>;
  bouncedAddresses: Set<string>;
  error?: string;
}> {
  return new Promise((resolve) => {
    const replies: Array<{ sender: string; subject: string; snippet: string; sentiment: ReplySentiment }> = [];
    const bouncedAddresses = new Set<string>();
    let buffer = '';
    let tagCounter = 1;
    let settled = false;
    let currentTag = '';
    let pendingResolver: ((resp: string) => void) | null = null;
    let accumulated = '';

    const finish = (result: {
      ok: boolean;
      checked: number;
      replies: Array<{ sender: string; subject: string; snippet: string; sentiment: ReplySentiment }>;
      bouncedAddresses: Set<string>;
      error?: string;
    }) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_) {}
      resolve(result);
    };

    const socket = tls.connect({
      host: creds.host,
      port: creds.port,
      servername: creds.host,
      rejectUnauthorized: true,
    });
    socket.setTimeout(12000);

    socket.on('timeout', () => finish({ ok: false, checked: 0, replies, bouncedAddresses, error: 'IMAP connection timed out.' }));
    socket.on('error', (err) => finish({ ok: false, checked: 0, replies, bouncedAddresses, error: err.message }));

    const sendCommand = (cmd: string): Promise<string> =>
      new Promise((res) => {
        currentTag = `A${String(tagCounter++).padStart(3, '0')}`;
        accumulated = '';
        pendingResolver = res;
        socket.write(`${currentTag} ${cmd}\r\n`);
      });

    let greeted = false;

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!greeted) {
        if (buffer.includes('\r\n')) {
          greeted = true;
          buffer = '';
          runSession().catch((err) =>
            finish({ ok: false, checked: 0, replies, bouncedAddresses, error: err?.message || 'IMAP error' }),
          );
        }
        return;
      }

      accumulated += buffer;
      buffer = '';
      if (currentTag && pendingResolver) {
        const endRegex = new RegExp(`(?:^|\\r\\n)${currentTag} (?:OK|NO|BAD)[^\\r\\n]*\\r\\n`);
        if (endRegex.test(accumulated)) {
          const resolveFn = pendingResolver;
          pendingResolver = null;
          resolveFn(accumulated);
        }
      }
    });

    async function runSession() {
      const loginRes = await sendCommand(`LOGIN ${quoteImapString(creds.user)} ${quoteImapString(creds.pass)}`);
      if (!loginRes.includes(`${currentTag} OK`)) {
        return finish({
          ok: false,
          checked: 0,
          replies,
          bouncedAddresses,
          error: `IMAP login rejected for ${creds.user}.`,
        });
      }

      const selectRes = await sendCommand('EXAMINE INBOX');
      if (!selectRes.includes(`${currentTag} OK`)) {
        return finish({ ok: false, checked: 0, replies, bouncedAddresses, error: 'Could not open INBOX.' });
      }

      const sinceDate = new Date(Date.now() - days * 86400 * 1000);
      const searchRes = await sendCommand(`SEARCH SINCE ${formatImapDate(sinceDate)}`);
      const searchLine = searchRes.split('\r\n').find((line) => line.startsWith('* SEARCH'));
      const ids = searchLine
        ? searchLine
            .replace('* SEARCH', '')
            .trim()
            .split(/\s+/)
            .filter((id) => /^\d+$/.test(id))
        : [];

      if (ids.length === 0) {
        await sendCommand('LOGOUT').catch(() => {});
        return finish({ ok: true, checked: 0, replies, bouncedAddresses });
      }

      const recentIds = ids.slice(-maxMessages);
      const headerRes = await sendCommand(
        `FETCH ${recentIds.join(',')} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])`,
      );

      // Parse per-message blocks: `* 123 FETCH ...`
      const blocks = headerRes.split(/\r\n(?=\* \d+ FETCH )/g);
      const messages: ScannedMessage[] = [];
      for (const blk of blocks) {
        const idMatch = /^\* (\d+) FETCH /m.exec(blk);
        if (!idMatch) continue;
        const fromMatch = /^From:\s*(.+)$/im.exec(blk);
        const subjMatch = /^Subject:\s*(.+)$/im.exec(blk);
        const from = fromMatch ? extractEmailFromHeader(fromMatch[1]) : '';
        const subject = subjMatch ? subjMatch[1].trim() : '';
        if (!from || from === creds.user) continue;
        const isBounce =
          BOUNCE_SENDER_RE.test(from) ||
          /delivery status notification|undeliverable|mail delivery subsystem|address not found|message blocked|couldn'?t be delivered|delivery has failed|action required/i.test(subject);
        if (!isBounce && IGNORE_AUTO_RE.test(from)) continue;
        messages.push({ uid: idMatch[1], from, subject, isBounce, snippet: '' });
      }

      // 1. Batch-inspect bounce DSNs in ONE single IMAP FETCH (up to 60 most recent)
      const bounceMsgs = messages.filter((m) => m.isBounce).slice(-60);
      if (bounceMsgs.length > 0) {
        try {
          const bounceIds = bounceMsgs.map((b) => b.uid).join(',');
          const bodyRes = await sendCommand(`FETCH ${bounceIds} (BODY.PEEK[TEXT]<0.1800>)`);
          const foundEmails = bodyRes.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || [];
          for (const em of foundEmails) {
            const lower = em.toLowerCase();
            if (lower !== creds.user && knownRecipients.has(lower)) {
              bouncedAddresses.add(lower);
            }
          }
        } catch (_) {}
      }

      // 2. Batch-inspect ONLY matched prospect replies in ONE single IMAP FETCH (max 10)
      const knownDomains = new Set<string>();
      for (const r of knownRecipients) {
        const dom = r.split('@')[1] || '';
        if (dom && !/^(gmail|yahoo|outlook|hotmail|icloud|live|proton)\./i.test(dom)) {
          knownDomains.add(dom);
        }
      }

      const humanReplyMsgs = messages
        .filter((m) => {
          if (m.isBounce) return false;
          if (knownRecipients.has(m.from)) return true;
          const dom = m.from.split('@')[1] || '';
          return Boolean(dom && knownDomains.has(dom));
        })
        .slice(-10);

      const snippetByUid = new Map<string, string>();
      if (humanReplyMsgs.length > 0) {
        try {
          const replyIds = humanReplyMsgs.map((h) => h.uid).join(',');
          const textRes = await sendCommand(`FETCH ${replyIds} (BODY.PEEK[TEXT]<0.400>)`);
          const rBlocks = textRes.split(/\r\n(?=\* \d+ FETCH )/g);
          for (const rb of rBlocks) {
            const uidMatch = /^\* (\d+) FETCH /m.exec(rb);
            if (!uidMatch) continue;
            const rawPart = rb
              .replace(/^[\s\S]*?\}\r\n/, '')
              .replace(/\r\n\)[\s\S]*$/, '');
            const clean = decodeEmailSnippet(rawPart).slice(0, 320);
            snippetByUid.set(uidMatch[1], clean);
          }
        } catch (_) {}
      }

      for (const hm of humanReplyMsgs) {
        const snippet = snippetByUid.get(hm.uid) || '';
        const sentiment = classifyReplySentiment(hm.subject, snippet);
        replies.push({
          sender: hm.from,
          subject: hm.subject,
          snippet,
          sentiment,
        });
      }

      await sendCommand('LOGOUT').catch(() => {});
      return finish({ ok: true, checked: recentIds.length, replies, bouncedAddresses });
    }
  });
}

/**
 * Syncs replies AND hard bounces across ALL active inboxes in the Sender Pool via IMAP:
 * - Classifies replies into Hot / Question / OOO / Unsubscribe
 * - Auto-suppresses bounced & unsubscribed addresses permanently
 * - Auto-pauses any sender inbox whose bounce rate crosses 3%
 */
export async function syncImapReplies(
  options: { days?: number; maxMessages?: number } = {},
): Promise<ImapReplySyncResult> {
  const senders = (await listSenderInboxes(true)).filter((s) => Boolean(s.email && s.pass));
  if (senders.length === 0) {
    return {
      ok: false,
      configured: false,
      checked: 0,
      matched: 0,
      bounced: 0,
      hotCount: 0,
      matchedEmails: [],
      bouncedEmails: [],
      reason: 'No SMTP/IMAP sender credentials configured.',
    };
  }

  // Load all sent outreach emails once
  const sentDocs: Array<{ id: string; ref: any; data: any }> = [];
  const knownRecipients = new Set<string>();
  if (adminFirestore) {
    try {
      const snap = await adminFirestore.collection('admin_outreach_emails').get();
      snap.forEach((doc: any) => {
        const d = doc.data();
        const em = String(d.leadEmail || d.to || '').toLowerCase().trim();
        if (em) knownRecipients.add(em);
        sentDocs.push({ id: doc.id, ref: doc.ref, data: d });
      });
    } catch (_) {}
  }

  let totalChecked = 0;
  const matchedEmails: string[] = [];
  const bouncedEmails: string[] = [];
  let hotCount = 0;
  const errors: string[] = [];
  const nowIso = new Date().toISOString();

  // Scan all sender inboxes in parallel so 3 inboxes complete in ~5-12s instead of ~50s sequentially
  const scans = await Promise.all(
    senders.map(async (sender) => {
      const imapHost = deriveImapHost(sender.host, sender.email);
      const scan = await scanMailboxViaImap(
        { host: imapHost, port: 993, user: sender.email, pass: sender.pass! },
        knownRecipients,
        options.days ?? 14,
        options.maxMessages ?? 120,
      );
      return { sender, scan };
    }),
  );

  for (const { sender, scan } of scans) {

    if (!scan.ok) {
      errors.push(`${sender.email}: ${scan.error}`);
      continue;
    }

    totalChecked += scan.checked;

    // A) Process Hard Bounces + Auto-Pause Guard (ONLY trigger guard when a NEW bounce is recorded!)
    for (const bouncedAddr of scan.bouncedAddresses) {
      if (!bouncedEmails.includes(bouncedAddr)) bouncedEmails.push(bouncedAddr);
      if (adminFirestore) {
        const matchingSent = sentDocs.filter(
          ({ data }) => String(data.leadEmail || data.to || '').toLowerCase().trim() === bouncedAddr && !data.bounced,
        );
        if (matchingSent.length === 0) continue;

        for (const doc of matchingSent) {
          doc.data.bounced = true;
          await doc.ref
            .set(
              {
                bounced: true,
                bouncedAt: nowIso,
                status: 'bounced',
                deliveredCleanly: false,
                followUpStatus: 'blocked_bounced',
              },
              { merge: true },
            )
            .catch(() => {});
        }

        // Permanently quarantine the lead, add to global suppression list, and poison 30d verification cache
        const cacheDocId = bouncedAddr.replace(/[^a-z0-9._-]/g, '_').slice(0, 140);
        await Promise.all([
          adminFirestore
            .collection('admin_autogtm_suppressions')
            .doc(bouncedAddr.replace(/[^a-z0-9@._-]/g, '_'))
            .set({ email: bouncedAddr, reason: 'hard_bounce', createdAt: nowIso }, { merge: true })
            .catch(() => {}),
          adminFirestore
            .collection('admin_email_verification_cache')
            .doc(cacheDocId)
            .set(
              {
                email: bouncedAddr,
                canSend: false,
                status: 'invalid',
                subStatus: 'imap_hard_bounce',
                provider: 'Gmail IMAP Bounce-Guard',
                reason: 'Hard bounce confirmed via Gmail IMAP DSN — permanently blocked from outreach & follow-ups.',
                checkedAt: nowIso,
              },
              { merge: true },
            )
            .catch(() => {}),
        ]);

        const leadSnap = await adminFirestore
          .collection('admin_autogtm_leads')
          .where('email', '==', bouncedAddr)
          .get()
          .catch(() => null);
        if (leadSnap && !leadSnap.empty) {
          for (const d of leadSnap.docs) {
            await d.ref
              .set(
                {
                  verification: {
                    canSend: false,
                    status: 'invalid',
                    reason: 'Hard bounce detected in Gmail IMAP — permanently suppressed',
                  },
                  bounced: true,
                  updatedAt: nowIso,
                },
                { merge: true },
              )
              .catch(() => {});
          }
        }
        await recordSenderBounceAndGuard(sender.email).catch(() => {});
      }
    }

    // B) Process Human Replies with Sentiment Triage
    for (const rep of scan.replies) {
      const repDomain = rep.sender.split('@')[1] || '';
      const isPublic = /^(gmail|yahoo|outlook|hotmail|icloud|live|proton)\./i.test(repDomain);

      const matchingSent = sentDocs.filter(({ data }) => {
        if (data.replied === true) return false;
        const r = String(data.leadEmail || data.to || '').toLowerCase().trim();
        if (!r) return false;
        if (r === rep.sender) return true;
        return !isPublic && repDomain && r.endsWith(`@${repDomain}`);
      });

      if (matchingSent.length === 0) continue;

      if (rep.sentiment === 'hot') {
        hotCount++;
        const firstMatch = matchingSent[0]?.data;
        sendFounderHotAlert({
          alertKey: `hot_reply_${rep.sender}`,
          title: 'Hot Cold-Email Reply Received',
          company: firstMatch?.companyName || rep.sender,
          contactEmail: rep.sender,
          detail: `Replied to Offer ${firstMatch?.offerVariant || 'A'} (${firstMatch?.campaign || 'Outbound'}): "${rep.snippet.slice(0, 140)}"`,
          suggestedReply: `Hi ${firstMatch?.companyName || 'there'}, thanks for getting back! Happy to send a quick 2-min walkthrough or jump on WhatsApp — what time works best today?`,
        }).catch(() => {});
      }

      for (const doc of matchingSent) {
        const recipientAddr = String(doc.data.leadEmail || doc.data.to || '').toLowerCase().trim();
        if (!matchedEmails.includes(recipientAddr)) matchedEmails.push(recipientAddr);

        await doc.ref
          .set(
            {
              replied: true,
              repliedAt: nowIso,
              replySentiment: rep.sentiment,
              replySnippet: rep.snippet.slice(0, 180),
              replyReceivedInbox: sender.email,
              replyDetectedVia: 'gmail_imap',
            },
            { merge: true },
          )
          .catch(() => {});

        if (adminFirestore) {
          const leadSnap = await adminFirestore
            .collection('admin_autogtm_leads')
            .where('email', '==', recipientAddr)
            .get()
            .catch(() => null);
          if (leadSnap && !leadSnap.empty) {
            for (const d of leadSnap.docs) {
              await d.ref
                .set(
                  {
                    replied: true,
                    repliedAt: nowIso,
                    replySentiment: rep.sentiment,
                  },
                  { merge: true },
                )
                .catch(() => {});
            }
          }

          if (rep.sentiment === 'unsubscribe') {
            await adminFirestore
              .collection('admin_autogtm_suppressions')
              .doc(recipientAddr.replace(/[^a-z0-9@._-]/g, '_'))
              .set({ email: recipientAddr, reason: 'unsubscribe_reply', createdAt: nowIso }, { merge: true })
              .catch(() => {});
          }
        }
      }
    }
  }

  return {
    ok: errors.length < senders.length,
    configured: true,
    checked: totalChecked,
    matched: matchedEmails.length,
    bounced: bouncedEmails.length,
    hotCount,
    matchedEmails,
    bouncedEmails,
    reason:
      matchedEmails.length > 0 || bouncedEmails.length > 0
        ? `Scanned ${totalChecked} messages across ${senders.length} inbox(es): ${matchedEmails.length} replies (${hotCount} hot), ${bouncedEmails.length} bounces suppressed.`
        : errors.length > 0 && totalChecked === 0
          ? errors.join('; ')
          : `Scanned ${totalChecked} recent inbox headers across ${senders.length} inbox(es) — 0 new replies, 0 bounces.`,
  };
}
