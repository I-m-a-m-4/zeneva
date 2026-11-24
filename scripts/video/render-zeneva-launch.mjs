import 'dotenv/config';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { synthNarration, pickEngine } from '../record/narrate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const HTML_PATH = path.join(__dirname, 'zeneva-launch.html');
const OUT_DIR = path.join(ROOT, 'marketing-out');
const OUT_MP4 = path.join(OUT_DIR, 'zeneva-launch-motion.mp4');
const TMP_MUSIC_WAV = path.join(OUT_DIR, '.zeneva-launch-music.wav');
const TMP_FINAL_WAV = path.join(OUT_DIR, '.zeneva-launch-final-audio.wav');

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const DURATION = 46.5;
const TOTAL_FRAMES = Math.round(DURATION * FPS);

const BROWSER_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

function findBrowser() {
  const hit = BROWSER_CANDIDATES.find((p) => existsSync(p));
  if (!hit) throw new Error('Chrome/Edge executable not found.');
  return hit;
}

/**
 * Timed human voiceover script aligned scene-for-scene with the 46.5s film.
 */
const NARRATION_LINES = [
  { at: 6.6,  text: 'Ring up a sale in seconds.' },
  { at: 8.8,  text: 'Tap to add. Stock and totals update instantly.' },
  { at: 13.4, text: 'Variants, barcodes and per-branch counts are all on the same page.' },
  { at: 17.5, text: 'Inventory Health finds the problems first.' },
  { at: 21.8, text: 'Ask anything about your business.' },
  { at: 25.8, text: 'Zen AI proposes. Nothing is written until you approve it.' },
  { at: 30.5, text: 'One tap finalises it: receipt printed, stock deducted, books balanced.' },
  { at: 35.8, text: 'Revenue, order count and average order value over any period.' },
  { at: 40.0, text: 'It reads your live data. Never a guess.' },
];

/**
 * Synthesizes a 124 BPM electronic promo backing track with automatic ducking
 * windows during spoken voiceover lines so the human voice sits crisp on top.
 */
function synthesizeMusicWav(outPath, durationSec, spokenWindows = []) {
  const sampleRate = 48000;
  const numSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  const bpm = 124;
  const beatDur = 60 / bpm;
  const stepDur = beatDur / 4;

  const chords = [
    [146.83, 220.0, 261.63, 329.63],
    [116.54, 174.61, 220.0, 293.66],
    [174.61, 220.0, 261.63, 329.63],
    [130.81, 196.0, 246.94, 293.66],
  ];
  const bassNotes = [73.42, 58.27, 87.31, 65.41];
  const transitionHits = [6.55, 11.0, 16.0, 20.0, 26.0, 29.5, 35.5, 41.2, 44.95];

  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const barIdx = Math.floor(t / (beatDur * 4)) % chords.length;
    const beatPos = (t % beatDur) / beatDur;
    const stepIdx = Math.floor(t / stepDur) % 16;

    let masterEnv = 1.0;
    if (t < 0.8) masterEnv = t / 0.8;
    if (t > 44.95) masterEnv = Math.max(0, 1 - (t - 44.95) / 1.5);

    // Smoothly duck backing music to 38% when human voice is speaking
    let duck = 1.0;
    for (let w = 0; w < spokenWindows.length; w++) {
      const { start, end } = spokenWindows[w];
      if (t >= start - 0.18 && t <= end + 0.25) {
        const fadeIn = Math.min(1, Math.max(0, (t - (start - 0.18)) / 0.18));
        const fadeOut = Math.min(1, Math.max(0, ((end + 0.25) - t) / 0.25));
        const depth = Math.min(fadeIn, fadeOut);
        duck = Math.min(duck, 1.0 - depth * 0.62);
      }
    }

    const chord = chords[barIdx];
    let padL = 0, padR = 0;
    const padGain = t < 6.55 ? 0.13 : (t > 44.95 ? 0.12 : 0.08);
    const sidechain = t >= 6.55 && t < 44.95 ? 0.45 + 0.55 * Math.min(1, beatPos * 2.2) : 1.0;
    for (let c = 0; c < chord.length; c++) {
      const f = chord[c];
      padL += Math.sin(2 * Math.PI * (f * 0.999) * t) * 0.25;
      padR += Math.sin(2 * Math.PI * (f * 1.001) * t) * 0.25;
    }
    padL *= padGain * sidechain;
    padR *= padGain * sidechain;

    let kick = 0, hat = 0, bass = 0, pluck = 0;
    if (t >= 6.55 && t < 44.95) {
      const kt = t % beatDur;
      if (kt < 0.18) {
        const freq = 135 * Math.exp(-kt * 28) + 46;
        kick = Math.sin(2 * Math.PI * freq * kt) * Math.exp(-kt * 16) * 0.38;
      }
      const isOffbeat = stepIdx % 4 === 2;
      const isGhost = stepIdx % 2 === 1;
      if (isOffbeat || isGhost) {
        const ht = t % stepDur;
        hat = rand() * Math.exp(-ht * (isOffbeat ? 36 : 65)) * (isOffbeat ? 0.085 : 0.03);
      }
      const bassPattern = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0];
      if (bassPattern[stepIdx]) {
        const bt = t % stepDur;
        const bf = bassNotes[barIdx];
        bass = (Math.sin(2 * Math.PI * bf * t) * 0.75 + Math.sin(2 * Math.PI * bf * 2 * t) * 0.25) * Math.exp(-bt * 9.5) * 0.26;
      }
      const arpSteps = [0, 3, 6, 10, 12, 14];
      if (arpSteps.includes(stepIdx)) {
        const at = t % stepDur;
        const af = chord[stepIdx % chord.length] * 2;
        pluck = Math.sin(2 * Math.PI * af * t) * Math.exp(-at * 18) * 0.055;
      }
    }

    let fx = 0;
    for (let h = 0; h < transitionHits.length; h++) {
      const dt = t - transitionHits[h];
      if (dt >= -0.35 && dt < 0.0) {
        const p = (dt + 0.35) / 0.35;
        fx += rand() * p * p * 0.07;
      } else if (dt >= 0 && dt < 0.28) {
        fx += Math.sin(2 * Math.PI * (88 * Math.exp(-dt * 12)) * dt) * Math.exp(-dt * 12) * 0.22;
      }
    }

    const mixL = (padL + kick + hat * 0.9 + bass + pluck * 1.15 + fx) * masterEnv * duck;
    const mixR = (padR + kick + hat * 1.1 + bass + pluck * 0.85 + fx) * masterEnv * duck;

    left[i] = Math.tanh(mixL);
    right[i] = Math.tanh(mixR);
  }

  const dataSize = numSamples * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(left[i] * 32767))), offset);
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(right[i] * 32767))), offset + 2);
    offset += 4;
  }
  writeFileSync(outPath, buf);
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: 'inherit' });
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  // 1. Synthesize real human voiceover via Gemini TTS (with Windows SAPI fallback if needed)
  let engine = pickEngine();
  console.log(`1/4 Generating human voiceover narration (engine: ${engine})...`);
  let narration = await synthNarration({
    lines: NARRATION_LINES,
    dir: OUT_DIR,
    stamp: 'zeneva-launch-vo',
    engine: 'gemini',
    voice: 'Charon',
    duration: DURATION,
    log: (m) => console.log(`   [VO] ${m}`),
  });

  if (!narration && engine === 'gemini') {
    console.log('   [VO] Falling back to Windows voice engine...');
    narration = await synthNarration({
      lines: NARRATION_LINES,
      dir: OUT_DIR,
      stamp: 'zeneva-launch-vo',
      engine: 'windows',
      voice: 'David',
      duration: DURATION,
      log: (m) => console.log(`   [VO] ${m}`),
    });
  }

  const spokenWindows = narration
    ? narration.lines.map((l) => ({ start: l.at, end: l.at + (l.dur || 2.4) }))
    : [];

  // 2. Synthesize 124 BPM soundtrack with automatic ducking under voiceover
  console.log('2/4 Synthesizing ducked 124 BPM soundtrack & mixing with voiceover...');
  synthesizeMusicWav(TMP_MUSIC_WAV, DURATION, spokenWindows);

  if (narration?.file && existsSync(narration.file)) {
    await runFfmpeg([
      '-y',
      '-i', TMP_MUSIC_WAV,
      '-i', narration.file,
      '-filter_complex', '[0:a]volume=0.82[m];[1:a]highpass=f=85,equalizer=f=210:t=q:w=1.2:g=2.5,acompressor=threshold=-18dB:ratio=2.5,volume=1.55,pan=stereo|c0=c0|c1=c0[v];[m][v]amix=inputs=2:duration=first:normalize=0[out]',
      '-map', '[out]',
      '-ar', '48000',
      '-ac', '2',
      TMP_FINAL_WAV,
    ]);
  } else {
    writeFileSync(TMP_FINAL_WAV, Buffer.from(await import('node:fs/promises').then(fs => fs.readFile(TMP_MUSIC_WAV))));
  }

  // 3. Launch headless Chrome & render deterministic frames
  const browserPath = findBrowser();
  console.log(`3/4 Launching headless Chrome (${browserPath})...`);
  const browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      `--window-size=${WIDTH},${HEIGHT}`,
    ],
  });

  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });

  const url = `${pathToFileURL(HTML_PATH).href}?render=1`;
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  console.log(`4/4 Rendering ${TOTAL_FRAMES} frames (${DURATION}s @ ${FPS}fps, ${WIDTH}x${HEIGHT})...`);

  const ffmpeg = spawn('ffmpeg', [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-r', String(FPS),
    '-i', 'pipe:0',
    '-i', TMP_FINAL_WAV,
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '18',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    '-movflags', '+faststart',
    OUT_MP4,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });

  const startMs = Date.now();
  for (let frame = 0; frame < TOTAL_FRAMES; frame++) {
    const t = frame / FPS;
    await page.evaluate((time) => window.renderAt(time), t);
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 94 });
    if (!ffmpeg.stdin.write(jpeg)) {
      await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
    }
    if (frame % 150 === 0 || frame === TOTAL_FRAMES - 1) {
      const pct = (((frame + 1) / TOTAL_FRAMES) * 100).toFixed(0);
      const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
      console.log(`   Frame ${frame + 1}/${TOTAL_FRAMES} (${pct}%) — ${elapsed}s elapsed`);
    }
  }

  ffmpeg.stdin.end();
  await new Promise((resolve, reject) => {
    ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

  await browser.close();
  try { unlinkSync(TMP_MUSIC_WAV); } catch {}
  try { unlinkSync(TMP_FINAL_WAV); } catch {}

  console.log(`Done! Saved to: ${OUT_MP4}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
