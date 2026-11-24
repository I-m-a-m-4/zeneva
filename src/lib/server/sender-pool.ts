import { FieldValue } from 'firebase-admin/firestore';
import { adminFirestore } from '@/firebase/admin';

export interface SenderInbox {
  id: string;
  email: string;
  fromName: string;
  host: string;
  port: number;
  pass?: string; // Stored server-side only; NEVER returned raw to client UI
  dailyCap: number;
  active: boolean;
  isEnvDefault?: boolean;
  sentToday: number;
  bouncesToday: number;
  bounceRate: number;
  lastSentAt?: string | null;
  pausedReason?: string | null;
  providerLabel: string;
}

export interface SafeSenderInbox extends Omit<SenderInbox, 'pass'> {
  hasPassword: boolean;
}

const SENDERS_COLLECTION = 'admin_autogtm_senders';
const BOUNCE_PAUSE_THRESHOLD_PCT = 5.0;
const BOUNCE_MIN_SAMPLE = 12;
const MAX_DAILY_HARD_BOUNCES = 3;

function todayKey(): string {
  return new Date().toISOString().split('T')[0];
}

export function getEnvDefaultSender(): SenderInbox | null {
  const user = (
    process.env.WORK_EMAIL_USER ||
    process.env.SMTP_USER ||
    process.env.GMAIL_USER ||
    ''
  )
    .trim()
    .toLowerCase();
  const pass = (
    process.env.WORK_EMAIL_PASS ||
    process.env.SMTP_PASS ||
    process.env.GMAIL_APP_PASS ||
    process.env.GMAIL_PASSWORD ||
    ''
  ).replace(/\s+/g, '');
  if (!user || !pass) return null;

  const host = process.env.WORK_EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.WORK_EMAIL_PORT || process.env.SMTP_PORT) || 465;

  return {
    id: 'env_default',
    email: user,
    fromName: 'Bello from Zeneva',
    host,
    port,
    pass,
    dailyCap: 200,
    active: true,
    isEnvDefault: true,
    sentToday: 0,
    bouncesToday: 0,
    bounceRate: 0,
    lastSentAt: null,
    pausedReason: null,
    providerLabel: user.endsWith('@gmail.com') ? 'Gmail SMTP (Primary)' : 'Work SMTP (Primary)',
  };
}

/**
 * List all sender inboxes (env default + any additional free Gmails or Work SMTP inboxes in Firestore).
 */
export async function listSenderInboxes(includeSecrets = false): Promise<SenderInbox[]> {
  const today = todayKey();
  const envDefault = getEnvDefaultSender();
  const result: SenderInbox[] = [];

  // Count today's actual dispatches & bounces per sender email from admin_outreach_emails
  const sentTodayBySender = new Map<string, number>();
  const bouncesTodayBySender = new Map<string, number>();

  if (adminFirestore) {
    try {
      const snap = await adminFirestore
        .collection('admin_outreach_emails')
        .where('sentAt', '>=', today)
        .select('senderEmail', 'bounced')
        .get();
      snap.forEach((doc: any) => {
        const d = doc.data();
        const senderEmail = String(d.senderEmail || envDefault?.email || '').toLowerCase().trim();
        if (!senderEmail) return;
        sentTodayBySender.set(senderEmail, (sentTodayBySender.get(senderEmail) || 0) + 1);
        if (d.bounced === true) {
          bouncesTodayBySender.set(senderEmail, (bouncesTodayBySender.get(senderEmail) || 0) + 1);
        }
      });
    } catch (_) {}
  }

  const seenEmails = new Set<string>();

  if (adminFirestore) {
    try {
      const snap = await adminFirestore.collection(SENDERS_COLLECTION).get();
      snap.docs.forEach((d: any) => {
        const data = d.data();
        const email = String(data.email || '').toLowerCase().trim();
        if (!email) return;
        seenEmails.add(email);
        const sentToday = sentTodayBySender.get(email) || 0;
        const bouncesToday = bouncesTodayBySender.get(email) || 0;
        const bounceRate = sentToday > 0 ? Math.round((bouncesToday / sentToday) * 1000) / 10 : 0;
        const passVal =
          data.isEnvDefault && envDefault && email === envDefault.email
            ? envDefault.pass
            : data.pass;

        result.push({
          id: d.id,
          email,
          fromName: data.fromName || 'Bello from Zeneva',
          host: data.host || (email.endsWith('@gmail.com') ? 'smtp.gmail.com' : 'smtp.gmail.com'),
          port: Number(data.port) || 465,
          ...(includeSecrets ? { pass: passVal } : {}),
          dailyCap: Number(data.dailyCap) || (email.endsWith('@gmail.com') ? 80 : 40),
          active: data.active !== false,
          isEnvDefault: Boolean(data.isEnvDefault),
          sentToday,
          bouncesToday,
          bounceRate,
          lastSentAt: data.lastSentAt || null,
          pausedReason: data.pausedReason || null,
          providerLabel:
            data.providerLabel || (email.endsWith('@gmail.com') ? 'Free Gmail SMTP' : 'Work Email SMTP'),
        });
      });
    } catch (err: any) {
      console.warn('[SenderPool] Fetch failed:', err?.code || err?.message || String(err));
    }
  }

  if (envDefault && !seenEmails.has(envDefault.email)) {
    const sentToday = sentTodayBySender.get(envDefault.email) || 0;
    const bouncesToday = bouncesTodayBySender.get(envDefault.email) || 0;
    const bounceRate = sentToday > 0 ? Math.round((bouncesToday / sentToday) * 1000) / 10 : 0;
    result.unshift({
      ...envDefault,
      ...(includeSecrets ? { pass: envDefault.pass } : { pass: undefined }),
      sentToday,
      bouncesToday,
      bounceRate,
    });
  }

  return result;
}

export async function listSafeSenderInboxes(): Promise<SafeSenderInbox[]> {
  const full = await listSenderInboxes(true);
  return full.map(({ pass, ...rest }) => ({
    ...rest,
    hasPassword: Boolean(pass),
  }));
}

/**
 * Picks the healthiest, lowest-load active sender inbox that is under its daily cap.
 */
export async function pickNextSenderInbox(): Promise<SenderInbox | null> {
  const all = await listSenderInboxes(true);
  const eligible = all.filter(
    (s) =>
      s.active &&
      Boolean(s.pass) &&
      s.sentToday < s.dailyCap &&
      s.bouncesToday < MAX_DAILY_HARD_BOUNCES &&
      !(s.sentToday >= BOUNCE_MIN_SAMPLE && s.bounceRate > BOUNCE_PAUSE_THRESHOLD_PCT),
  );
  if (eligible.length === 0) return null;

  // Balance load by lowest utilization ratio (sentToday / dailyCap)
  eligible.sort((a, b) => a.sentToday / a.dailyCap - b.sentToday / b.dailyCap);
  return eligible[0];
}

export async function addOrUpdateSenderInbox(input: {
  id?: string;
  email: string;
  fromName?: string;
  host?: string;
  port?: number;
  pass?: string;
  dailyCap?: number;
  active?: boolean;
}): Promise<SafeSenderInbox> {
  const email = String(input.email || '').trim().toLowerCase();
  if (!email.includes('@')) throw new Error('Valid email address is required.');

  const isGmail = email.endsWith('@gmail.com');
  const id = input.id || `sender_${email.replace(/[^a-z0-9]/g, '_')}`;
  const cleanPass = input.pass ? String(input.pass).replace(/\s+/g, '') : undefined;

  const docData: Record<string, any> = {
    email,
    fromName: (input.fromName || 'Bello from Zeneva').trim(),
    host: (input.host || (isGmail ? 'smtp.gmail.com' : 'smtp.zoho.com')).trim(),
    port: Number(input.port) || 465,
    dailyCap: Math.min(250, Math.max(10, Number(input.dailyCap) || (isGmail ? 80 : 40))),
    active: input.active !== false,
    pausedReason: null,
    providerLabel: isGmail ? 'Free Gmail SMTP' : 'Work Email SMTP',
    updatedAt: new Date().toISOString(),
  };

  if (cleanPass) {
    docData.pass = cleanPass;
  }

  if (adminFirestore) {
    await adminFirestore.collection(SENDERS_COLLECTION).doc(id).set(docData, { merge: true });
  }

  return {
    id,
    email: docData.email,
    fromName: docData.fromName,
    host: docData.host,
    port: docData.port,
    dailyCap: docData.dailyCap,
    active: docData.active,
    sentToday: 0,
    bouncesToday: 0,
    bounceRate: 0,
    lastSentAt: null,
    pausedReason: null,
    providerLabel: docData.providerLabel,
    hasPassword: Boolean(cleanPass),
  };
}

export async function toggleSenderInbox(senderId: string, active: boolean): Promise<void> {
  if (!adminFirestore || !senderId) return;
  if (senderId === 'env_default') {
    const envDef = getEnvDefaultSender();
    if (!envDef) return;
    await adminFirestore.collection(SENDERS_COLLECTION).doc('env_default').set(
      {
        email: envDef.email,
        fromName: envDef.fromName,
        host: envDef.host,
        port: envDef.port,
        dailyCap: envDef.dailyCap,
        isEnvDefault: true,
        active,
        pausedReason: active ? null : 'Paused by operator',
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
    return;
  }
  await adminFirestore.collection(SENDERS_COLLECTION).doc(senderId).set(
    {
      active,
      pausedReason: active ? null : 'Paused by operator',
      updatedAt: new Date().toISOString(),
    },
    { merge: true },
  );
}

export async function deleteSenderInbox(senderId: string): Promise<void> {
  if (!adminFirestore || !senderId || senderId === 'env_default') return;
  await adminFirestore.collection(SENDERS_COLLECTION).doc(senderId).delete();
}

/**
 * Records a hard bounce against a sender inbox and auto-pauses it if bounce rate exceeds 3%.
 */
export async function recordSenderBounceAndGuard(senderEmail: string): Promise<{ autoPaused: boolean; bounceRate: number }> {
  if (!adminFirestore || !senderEmail) return { autoPaused: false, bounceRate: 0 };
  const all = await listSenderInboxes(false);
  const sender = all.find((s) => s.email === senderEmail.toLowerCase().trim());
  if (!sender) return { autoPaused: false, bounceRate: 0 };

  const sent = Math.max(1, sender.sentToday);
  // Note: IMAP bounce sync already marks bounced:true in admin_outreach_emails BEFORE calling this guard,
  // so do NOT add +1 on top of sender.bouncesToday (that double-counted 1 bounce as 2!).
  const bounces = Math.max(1, sender.bouncesToday);
  const bounceRate = Math.round((bounces / sent) * 1000) / 10;

  if (bounces >= MAX_DAILY_HARD_BOUNCES || (sent >= BOUNCE_MIN_SAMPLE && bounceRate > BOUNCE_PAUSE_THRESHOLD_PCT)) {
    await adminFirestore.collection(SENDERS_COLLECTION).doc(sender.id).set(
      {
        email: sender.email,
        active: false,
        isEnvDefault: Boolean(sender.isEnvDefault),
        pausedReason: `Auto-paused: ${bounces} hard bounces (${bounceRate}%) triggered strict reputation guard`,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    ).catch(() => {});

    // If no other healthy active sender inbox remains, pause global autopilot immediately!
    const remainingHealthy = all.filter((s) => s.id !== sender.id && s.active && s.bouncesToday < MAX_DAILY_HARD_BOUNCES);
    if (remainingHealthy.length === 0) {
      await adminFirestore.collection('admin_autogtm_engine_state').doc('status').set(
        {
          autopilotEnabled: false,
          statusMessage: `Auto-paused by Bounce-Guard (${bounces} bounces on ${sender.email}). Add a warmed sender or fix verifier before resuming.`,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      ).catch(() => {});
    }
    return { autoPaused: true, bounceRate };
  }

  return { autoPaused: false, bounceRate };
}

export async function markSenderUsed(senderId: string): Promise<void> {
  if (!adminFirestore || !senderId) return;
  await adminFirestore
    .collection(SENDERS_COLLECTION)
    .doc(senderId)
    .set(
      {
        lastSentAt: new Date().toISOString(),
        totalSentLifetime: FieldValue.increment(1),
      },
      { merge: true },
    )
    .catch(() => {});
}

