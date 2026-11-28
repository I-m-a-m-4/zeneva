import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';

const execFileAsync = promisify(execFile);

export type WhatsAppPackage = 'com.whatsapp.w4b' | 'com.whatsapp';

export interface AdbPhoneStatus {
  adbFound: boolean;
  adbPath: string | null;
  connected: boolean;
  unauthorized: boolean;
  serial: string | null;
  model: string | null;
  packages: {
    business: boolean;
    personal: boolean;
  };
  preferredPackage: WhatsAppPackage | null;
  screenAwake: boolean;
  helpMessage: string;
}

export interface NormalizedPhoneResult {
  valid: boolean;
  digits: string;
  reason?: string;
}

export interface AdbWhatsAppResult {
  ok: boolean;
  status:
    | 'sent'
    | 'staged_on_phone'
    | 'valid_on_whatsapp'
    | 'not_on_whatsapp'
    | 'invalid_format'
    | 'no_phone'
    | 'phone_unauthorized'
    | 'whatsapp_not_installed'
    | 'phone_locked_or_unready'
    | 'safety_halt'
    | 'error';
  validWhatsApp?: boolean;
  normalizedPhone?: string;
  sentVia?: WhatsAppPackage;
  emergencyStop?: boolean;
  reason: string;
}

/**
 * Finds the installed Android Debug Bridge (adb) binary on Windows/macOS/Linux.
 */
export function findAdbBinary(): string | null {
  const candidates = [
    process.env.ADB_PATH,
    'C:\\Users\\Public\\Android\\Sdk\\platform-tools\\adb.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe')
      : null,
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe')
      : null,
    'C:\\platform-tools\\adb.exe',
    '/usr/local/bin/adb',
    '/usr/bin/adb',
  ].filter(Boolean) as string[];

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch (_) {}
  }
  return 'adb';
}

async function runAdb(
  args: string[],
  timeoutMs = 10000,
): Promise<{ ok: boolean; stdout: string; stderr: string; adbPath: string }> {
  const adbPath = findAdbBinary() || 'adb';
  try {
    const { stdout, stderr } = await execFileAsync(adbPath, args, {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || ''), adbPath };
  } catch (err: any) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || 'ADB command failed'),
      adbPath,
    };
  }
}

/**
 * Strictly cleans and pre-validates scraped phone numbers BEFORE touching the phone.
 * Fixes common Nigerian formatting bugs (e.g. `234080...` -> `23480...`, `080...` -> `23480...`)
 * and rejects obvious placeholders, landlines, or truncated numbers immediately.
 */
export function normalizeWhatsAppPhone(raw: string, location?: string): NormalizedPhoneResult {
  const cleaned = String(raw || '').trim();
  if (!cleaned) {
    return { valid: false, digits: '', reason: 'No phone or WhatsApp number on this lead.' };
  }

  let digits = cleaned.replace(/[^0-9]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);

  // Fix Nigerian double-zero prefix: 23408012345678 -> 2348012345678
  if (/^2340[789][01]\d{8}$/.test(digits)) {
    digits = `234${digits.slice(4)}`;
  }

  // Convert local 11-digit Nigerian mobile (070/080/081/090/091) -> 234...
  if (/^0[789][01]\d{8}$/.test(digits)) {
    digits = `234${digits.slice(1)}`;
  }

  // Convert 10-digit Nigerian mobile without leading 0 when lead is in Nigeria
  if (/^[789][01]\d{8}$/.test(digits) && /nigeria|lagos|abuja|ibadan|kano|port harcourt|lekki|ikeja/i.test(String(location || ''))) {
    digits = `234${digits}`;
  }

  // Reject impossible lengths
  if (digits.length < 10 || digits.length > 15) {
    return { valid: false, digits, reason: `Invalid length (${digits.length} digits) — not a valid international WhatsApp number.` };
  }

  // Reject all-repeating or dummy test numbers
  if (/^(\d)\1{7,}$/.test(digits) || /(?:12345678|01234567|98765432)/.test(digits)) {
    return { valid: false, digits, reason: 'Placeholder/dummy phone number detected.' };
  }

  // Strict check for Nigerian numbers: must be 13 digits starting with 2347/2348/2349 (rejects 01 Lagos landlines & typos!)
  if (digits.startsWith('234') && !/^234[789][01]\d{8}$/.test(digits)) {
    return {
      valid: false,
      digits,
      reason: `Malformed Nigerian number (${digits}) — expected 13-digit mobile (23470/80/81/90/91...).`,
    };
  }

  // Reject bare local numbers still starting with 0 (missing country code)
  if (digits.startsWith('0')) {
    return {
      valid: false,
      digits,
      reason: `Missing international country code (${digits}).`,
    };
  }

  return { valid: true, digits };
}

/**
 * Inspects whether a USB-debugging Android phone is plugged in and has WhatsApp Business installed.
 */
export async function getAdbPhoneStatus(): Promise<AdbPhoneStatus> {
  const res = await runAdb(['devices', '-l'], 7000);
  if (!res.ok && /ENOENT|not recognized/i.test(res.stderr)) {
    return {
      adbFound: false,
      adbPath: null,
      connected: false,
      unauthorized: false,
      serial: null,
      model: null,
      packages: { business: false, personal: false },
      preferredPackage: null,
      screenAwake: false,
      helpMessage: 'ADB binary not found on this laptop. Install Android Platform Tools or set ADB_PATH.',
    };
  }

  const lines = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('List of devices') && !l.startsWith('*'));

  let serial: string | null = null;
  let model: string | null = null;
  let unauthorized = false;

  for (const line of lines) {
    const parts = line.split(/\s+/);
    const devSerial = parts[0];
    const state = parts[1];
    const modelMatch = line.match(/model:([^\s]+)/i);
    if (state === 'device') {
      serial = devSerial;
      model = modelMatch ? modelMatch[1].replace(/_/g, ' ') : devSerial;
      break;
    }
    if (state === 'unauthorized') {
      serial = devSerial;
      unauthorized = true;
    }
  }

  if (!serial) {
    return {
      adbFound: true,
      adbPath: res.adbPath,
      connected: false,
      unauthorized: false,
      serial: null,
      model: null,
      packages: { business: false, personal: false },
      preferredPackage: null,
      screenAwake: false,
      helpMessage: 'No Android phone detected over USB. Plug in your USB data cable with USB Debugging ON and click Detect Phone.',
    };
  }

  if (unauthorized) {
    return {
      adbFound: true,
      adbPath: res.adbPath,
      connected: false,
      unauthorized: true,
      serial,
      model: null,
      packages: { business: false, personal: false },
      preferredPackage: null,
      screenAwake: false,
      helpMessage: 'Phone detected but waiting for permission — tap "Always allow from this computer" on your phone screen!',
    };
  }

  // Check installed WhatsApp packages & screen wake state in parallel
  const [pkgRes, powerRes] = await Promise.all([
    runAdb(['-s', serial, 'shell', 'pm', 'list', 'packages', 'whatsapp'], 6000),
    runAdb(['-s', serial, 'shell', 'dumpsys', 'power'], 5000),
  ]);

  const pkgOut = pkgRes.stdout.toLowerCase();
  const hasBusiness = pkgOut.includes('package:com.whatsapp.w4b');
  const hasPersonal = pkgOut.includes('package:com.whatsapp\r') || pkgOut.includes('package:com.whatsapp\n') || pkgOut.trim().endsWith('package:com.whatsapp');
  const preferredPackage: WhatsAppPackage | null = hasBusiness ? 'com.whatsapp.w4b' : hasPersonal ? 'com.whatsapp' : null;
  const screenAwake = /mWakefulness=Awake|Display Power:\s*state=ON/i.test(powerRes.stdout);

  return {
    adbFound: true,
    adbPath: res.adbPath,
    connected: true,
    unauthorized: false,
    serial,
    model: model || serial,
    packages: { business: hasBusiness, personal: hasPersonal },
    preferredPackage,
    screenAwake,
    helpMessage: preferredPackage
      ? `Connected to ${model || serial} • ${hasBusiness ? 'WhatsApp Business (w4b)' : 'WhatsApp'} ready over USB.`
      : `Connected to ${model || serial}, but neither WhatsApp Business nor WhatsApp was detected.`,
  };
}

/**
 * Dumps the active Android UI hierarchy XML so we can reliably verify whether a phone number
 * exists on WhatsApp Business AND locate the exact Send button bounds (never blind-tapping!).
 */
async function dumpAndroidUiXml(serial: string): Promise<string> {
  // Approach 1: Dump to /sdcard/zengtm_wa_ui.xml then cat (most reliable across Samsung/Tecno/Infinix/Xiaomi/Pixel)
  const dumpPath = '/sdcard/zengtm_wa_ui.xml';
  await runAdb(['-s', serial, 'shell', 'uiautomator', 'dump', dumpPath], 8000);
  const readRes = await runAdb(['-s', serial, 'shell', 'cat', dumpPath], 5000);
  if (readRes.ok && readRes.stdout.includes('<hierarchy')) {
    return readRes.stdout;
  }

  // Approach 2: Fallback to exec-out /dev/tty
  const ttyRes = await runAdb(['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], 8000);
  return ttyRes.stdout || '';
}

function parseCenterFromBounds(boundsStr: string): { x: number; y: number } | null {
  const m = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!m) return null;
  const x1 = Number(m[1]);
  const y1 = Number(m[2]);
  const x2 = Number(m[3]);
  const y2 = Number(m[4]);
  if (!Number.isFinite(x1) || !Number.isFinite(x2) || x2 <= x1 || y2 <= y1) return null;
  // Add tiny ±3px organic human variance
  const jitterX = Math.floor(Math.random() * 7) - 3;
  const jitterY = Math.floor(Math.random() * 7) - 3;
  return {
    x: Math.round((x1 + x2) / 2) + jitterX,
    y: Math.round((y1 + y2) / 2) + jitterY,
  };
}

function findNodeBounds(xml: string, matcher: (nodeAttrs: string) => boolean): { x: number; y: number } | null {
  const nodes = xml.match(/<node\b[^>]*>/gi) || [];
  for (const node of nodes) {
    if (matcher(node)) {
      const bm = node.match(/bounds="(\[\d+,\d+\]\[\d+,\d+\])"/i);
      if (bm) {
        const pt = parseCenterFromBounds(bm[1]);
        if (pt) return pt;
      }
    }
  }
  return null;
}

const INVALID_WA_POPUP_RE =
  /isn['’]t on whatsapp|not on whatsapp|phone number shared via url is invalid|couldn['’]t find.*whatsapp|invite .* to whatsapp|not a valid whatsapp|invalid phone number/i;

const SAFETY_HALT_POPUP_RE =
  /this account (?:is not allowed|can no longer) use whatsapp|temporarily banned|account has been banned|verify your phone number|suspicious activity|agree and continue/i;

/**
 * Opens a lead's phone number directly inside WhatsApp Business on the user's USB-connected phone,
 * auto-detects invalid / non-WhatsApp numbers via UI XML inspection, and optionally taps Send cleanly.
 */
export async function dispatchWhatsAppViaAdb(params: {
  phone: string;
  message: string;
  mode: 'check_only' | 'stage_on_phone' | 'auto_send';
  packageName?: WhatsAppPackage;
  location?: string;
}): Promise<AdbWhatsAppResult> {
  // 1. Pre-validate & normalize phone format before touching the phone
  const norm = normalizeWhatsAppPhone(params.phone, params.location);
  if (!norm.valid) {
    return {
      ok: false,
      status: 'invalid_format',
      validWhatsApp: false,
      normalizedPhone: norm.digits,
      reason: norm.reason || 'Invalid WhatsApp phone format',
    };
  }

  // 2. Confirm phone is connected & unlocked via USB ADB
  const phoneStatus = await getAdbPhoneStatus();
  if (!phoneStatus.connected || !phoneStatus.serial) {
    return {
      ok: false,
      status: phoneStatus.unauthorized ? 'phone_unauthorized' : 'no_phone',
      normalizedPhone: norm.digits,
      reason: phoneStatus.helpMessage,
    };
  }

  const pkg: WhatsAppPackage | null =
    params.packageName === 'com.whatsapp.w4b' && phoneStatus.packages.business
      ? 'com.whatsapp.w4b'
      : params.packageName === 'com.whatsapp' && phoneStatus.packages.personal
        ? 'com.whatsapp'
        : phoneStatus.preferredPackage;

  if (!pkg) {
    return {
      ok: false,
      status: 'whatsapp_not_installed',
      normalizedPhone: norm.digits,
      reason: 'WhatsApp Business (com.whatsapp.w4b) is not installed on the connected Android device.',
    };
  }

  const serial = phoneStatus.serial;

  // 3. Gently wake screen if dim/asleep
  if (!phoneStatus.screenAwake) {
    await runAdb(['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 4000);
    await new Promise((r) => setTimeout(r, 500));
  }

  // 4. Launch WhatsApp Business directly to this phone number via deep-link Intent
  // Safely single-quote the URL inside adb shell so Android's /bin/sh never splits on `&text=`!
  const encodedText = encodeURIComponent(params.message || '');
  const waUrl =
    params.mode === 'check_only'
      ? `https://api.whatsapp.com/send?phone=${norm.digits}`
      : `https://api.whatsapp.com/send?phone=${norm.digits}&text=${encodedText}`;
  const safeShellUrl = waUrl.replace(/'/g, '%27');

  const launchCmd = `am start -a android.intent.action.VIEW -d '${safeShellUrl}' ${pkg}`;
  const launchRes = await runAdb(['-s', serial, 'shell', launchCmd], 8000);
  if (!launchRes.ok) {
    return {
      ok: false,
      status: 'error',
      normalizedPhone: norm.digits,
      reason: `Failed to open ${pkg} via USB ADB: ${launchRes.stderr.slice(0, 160)}`,
    };
  }

  // Wait for WhatsApp Business to look up the number on WhatsApp's servers & render the chat or error dialog
  await new Promise((r) => setTimeout(r, 2700));

  // 5. Inspect live screen hierarchy via UIAutomator XML
  let xml = await dumpAndroidUiXml(serial);
  // If WhatsApp is still showing the "Searching..." spinner, wait 1.8s and re-dump once
  if (xml && /searching|looking up|loading/i.test(xml) && !xml.includes(':id/send') && !INVALID_WA_POPUP_RE.test(xml)) {
    await new Promise((r) => setTimeout(r, 1800));
    xml = await dumpAndroidUiXml(serial);
  }

  if (!xml || !xml.includes('<hierarchy')) {
    return {
      ok: false,
      status: 'phone_locked_or_unready',
      normalizedPhone: norm.digits,
      reason: 'Could not read phone screen UI — keep your Android screen unlocked and awake while running USB outreach.',
    };
  }

  // 6A. EMERGENCY ANTI-BAN SAFETY CHECK
  if (SAFETY_HALT_POPUP_RE.test(xml)) {
    return {
      ok: false,
      status: 'safety_halt',
      emergencyStop: true,
      normalizedPhone: norm.digits,
      reason: 'WhatsApp verification/warning screen detected on phone — halted immediately to protect your account!',
    };
  }

  // 6B. AUTO-DETECT WRONG / NON-WHATSAPP NUMBERS!
  if (INVALID_WA_POPUP_RE.test(xml)) {
    // Auto-dismiss the "isn't on WhatsApp" OK dialog cleanly so the queue never gets stuck!
    const okBtn = findNodeBounds(
      xml,
      (n) => /text="(?:OK|Ok|Dismiss|Close)"/i.test(n) && /clickable="true"/i.test(n),
    );
    if (okBtn) {
      await runAdb(['-s', serial, 'shell', 'input', 'tap', String(okBtn.x), String(okBtn.y)], 4000);
    } else {
      await runAdb(['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], 4000);
    }
    return {
      ok: false,
      status: 'not_on_whatsapp',
      validWhatsApp: false,
      normalizedPhone: norm.digits,
      sentVia: pkg,
      reason: `Number +${norm.digits} is not on WhatsApp (auto-detected & flagged so you never retry it).`,
    };
  }

  // Confirm we are actually inside the WhatsApp chat screen (entry field or send button present)
  const hasComposer =
    xml.includes(`${pkg}:id/entry`) ||
    xml.includes(`${pkg}:id/send`) ||
    xml.includes('com.whatsapp:id/entry') ||
    xml.includes('com.whatsapp:id/send');

  if (!hasComposer) {
    return {
      ok: false,
      status: 'phone_locked_or_unready',
      normalizedPhone: norm.digits,
      sentVia: pkg,
      reason: 'WhatsApp chat composer did not open — unlock your phone screen and ensure WhatsApp Business is logged in.',
    };
  }

  // 6C. CHECK-ONLY MODE (Verified live on WhatsApp Business without sending!)
  if (params.mode === 'check_only') {
    await runAdb(['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], 4000);
    return {
      ok: true,
      status: 'valid_on_whatsapp',
      validWhatsApp: true,
      normalizedPhone: norm.digits,
      sentVia: pkg,
      reason: `Confirmed +${norm.digits} is active on WhatsApp Business!`,
    };
  }

  // 6D. STAGE-ON-PHONE MODE (Pre-filled in WhatsApp Business — operator taps Send manually)
  if (params.mode === 'stage_on_phone') {
    return {
      ok: true,
      status: 'staged_on_phone',
      validWhatsApp: true,
      normalizedPhone: norm.digits,
      sentVia: pkg,
      reason: `Opened & pre-filled chat for +${norm.digits} on your phone — review and tap Send!`,
    };
  }

  // 6E. AUTO-SEND MODE (Locate exact Send button in XML bounds, tap cleanly, and VERIFY dispatch!)
  const findSendButton = (uiXml: string): { x: number; y: number } | null => {
    // Priority 1: Exact WhatsApp / WhatsApp Business Send resource-id with clickable="true"
    const exactClickable = findNodeBounds(
      uiXml,
      (n) =>
        (n.includes(`resource-id="${pkg}:id/send"`) ||
          n.includes('resource-id="com.whatsapp:id/send"') ||
          n.includes(':id/send"')) &&
        /clickable="true"/i.test(n) &&
        !/enabled="false"/i.test(n),
    );
    if (exactClickable) return exactClickable;

    // Priority 2: Exact Send resource-id even when clickable="true" sits on its parent FrameLayout
    const exactId = findNodeBounds(
      uiXml,
      (n) =>
        (n.includes(`resource-id="${pkg}:id/send"`) ||
          n.includes('resource-id="com.whatsapp:id/send"') ||
          n.includes(':id/send_container"') ||
          n.includes(':id/send_button"')) &&
        !/enabled="false"/i.test(n),
    );
    if (exactId) return exactId;

    // Priority 3: Accessible content-desc="Send" / "Send message"
    return findNodeBounds(
      uiXml,
      (n) =>
        /content-desc="(?:Send|Send message)"/i.test(n) &&
        !/enabled="false"/i.test(n),
    );
  };

  // Long pre-filled messages can take an extra 1–2s for WhatsApp to finish populating
  // the composer and swap the microphone icon to the Send button — retry dump up to 2x.
  let sendBtn = findSendButton(xml);
  for (let retry = 0; retry < 2 && !sendBtn; retry++) {
    await new Promise((r) => setTimeout(r, 1400));
    const freshXml = await dumpAndroidUiXml(serial);
    if (freshXml && freshXml.includes('<hierarchy')) {
      xml = freshXml;
      sendBtn = findSendButton(xml);
    }
  }

  if (!sendBtn) {
    return {
      ok: false,
      status: 'phone_locked_or_unready',
      validWhatsApp: true,
      normalizedPhone: norm.digits,
      sentVia: pkg,
      reason: 'Chat opened on phone, but Send button did not appear — check if the message was pre-filled and tap Send manually.',
    };
  }

  const tapSendOnce = async (pt: { x: number; y: number }) =>
    runAdb(['-s', serial, 'shell', 'input', 'tap', String(pt.x), String(pt.y)], 5000);

  let tapRes = await tapSendOnce(sendBtn);
  if (!tapRes.ok) {
    return {
      ok: false,
      status: 'error',
      validWhatsApp: true,
      normalizedPhone: norm.digits,
      sentVia: pkg,
      reason: `Failed to tap Send button on phone: ${tapRes.stderr.slice(0, 120)}`,
    };
  }

  // Verify the message actually left the composer (guards against soft-keyboard layout shift
  // moving the Send button between XML dump and tap). If Send is still visible, re-dump & tap once more.
  await new Promise((r) => setTimeout(r, 1200));
  const postTapXml = await dumpAndroidUiXml(serial);
  if (postTapXml && postTapXml.includes('<hierarchy')) {
    const stillHasSend = findSendButton(postTapXml);
    if (stillHasSend) {
      tapRes = await tapSendOnce(stillHasSend);
      await new Promise((r) => setTimeout(r, 1100));
      const postRetryXml = await dumpAndroidUiXml(serial);
      if (postRetryXml && postRetryXml.includes('<hierarchy') && findSendButton(postRetryXml)) {
        return {
          ok: false,
          status: 'phone_locked_or_unready',
          validWhatsApp: true,
          normalizedPhone: norm.digits,
          sentVia: pkg,
          reason:
            'WhatsApp chat opened with message ready, but Android ignored the USB tap. On Xiaomi/Redmi/Poco/Tecno/Infinix phones, enable "USB debugging (Security settings)" in Developer Options (or tap Send manually).',
        };
      }
    }
  }

  // Press Back once so the phone visibly returns to the WhatsApp chat list during cooldown.
  await runAdb(['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], 3500).catch(() => {});

  return {
    ok: true,
    status: 'sent',
    validWhatsApp: true,
    normalizedPhone: norm.digits,
    sentVia: pkg,
    reason: `Sent cleanly via USB ${pkg === 'com.whatsapp.w4b' ? 'WhatsApp Business' : 'WhatsApp'} to +${norm.digits}!`,
  };
}

