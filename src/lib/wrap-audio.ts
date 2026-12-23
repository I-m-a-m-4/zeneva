'use client';

/**
 * 100% offline procedural Web Audio soundtrack & UI sound-FX engine
 * for Zeneva Year Wrapped (warm electric-piano chord progression + soft
 * rhythmic pulse + tactile slide transition chimes).
 */
class YearWrapAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private isPlaying = false;
  private isMuted = false;
  private step = 0;

  // Warm uplifting Major-9 / Maj7 progression (Fmaj9 -> G6 -> Em7 -> Am9)
  private readonly chords: number[][] = [
    [174.61, 220.0, 261.63, 329.63, 392.0], // Fmaj9
    [196.0, 246.94, 293.66, 329.63, 440.0], // G6/9
    [164.81, 196.0, 246.94, 293.66, 392.0], // Em7
    [220.0, 261.63, 329.63, 392.0, 493.88], // Am9
  ];

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.isMuted ? 0 : 0.32;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public startMusic(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.step = 0;
    this.playBeat();
    // 108 BPM eighth-note pulse (~555ms per beat)
    this.loopTimer = setInterval(() => {
      if (!this.isPlaying || this.isMuted) return;
      this.playBeat();
    }, 555);
  }

  public stopMusic(): void {
    this.isPlaying = false;
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      const t = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(t);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.32, t, 0.04);
    }
    if (!muted && !this.isPlaying) {
      this.startMusic();
    }
  }

  private playBeat(): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const barStep = this.step % 4;
    const chordIdx = Math.floor(this.step / 4) % this.chords.length;
    const chord = this.chords[chordIdx];

    // Warm electric-piano pad chord on beat 0 of every bar
    if (barStep === 0) {
      chord.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(i === 0 ? 0.12 : 0.065, now + 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.15);
        osc.connect(gain);
        gain.connect(master);
        osc.start(now);
        osc.stop(now + 2.2);
      });
    }

    // Soft sub kick pulse on beats 0 & 2
    if (barStep === 0 || barStep === 2) {
      const kick = ctx.createOscillator();
      const kGain = ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(115, now);
      kick.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      kGain.gain.setValueAtTime(0.0001, now);
      kGain.gain.exponentialRampToValueAtTime(0.22, now + 0.01);
      kGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      kick.connect(kGain);
      kGain.connect(master);
      kick.start(now);
      kick.stop(now + 0.2);
    }

    // Light melodic bell pluck on beat 2 & 3
    if (barStep === 2 || barStep === 3) {
      const note = chord[(barStep + chordIdx) % chord.length] * 2;
      const pluck = ctx.createOscillator();
      const pGain = ctx.createGain();
      pluck.type = 'sine';
      pluck.frequency.setValueAtTime(note, now);
      pGain.gain.setValueAtTime(0.0001, now);
      pGain.gain.exponentialRampToValueAtTime(0.05, now + 0.015);
      pGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      pluck.connect(pGain);
      pGain.connect(master);
      pluck.start(now);
      pluck.stop(now + 0.38);
    }

    this.step += 1;
  }

  /** Crisp audible transition chime when switching slides. */
  public playSlideChime(slideIndex: number): void {
    if (this.isMuted) return;
    const ctx = this.ensureContext();
    const master = this.masterGain;
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 987.77, 1046.5, 1174.66];
    const f1 = scale[slideIndex % scale.length];
    const f2 = f1 * 1.25; // clean major third lift

    [f1, f2].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.07 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 0.32);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.35);
    });
  }

  public dispose(): void {
    this.stopMusic();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}

export const wrapAudio = new YearWrapAudioEngine();
