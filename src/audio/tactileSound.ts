/**
 * Procedural mechanical click engine (Web Audio, zero assets).
 *
 *  tick  — detent: 2 ms filtered noise burst through a resonant band-pass (≈3.2 kHz)
 *  thock — switch / snap: short sine body with a fast pitch drop + low-passed noise
 *  clack — toggle switch: two ticks 18 ms apart (lever travel + seat)
 *
 * Rate-limited so dragging fast across many detents stays crisp rather than buzzing.
 */

type Kind = 'tick' | 'thock' | 'clack' | 'soft';

class TactileSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted = true;
  private lastTick = 0;

  setMuted(m: boolean): void {
    this.muted = m;
    if (!m) this.ensure();
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    }
    const Ctor: typeof AudioContext | undefined =
      typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);
    const len = Math.floor(this.ctx.sampleRate * 0.08);
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = this.noise.getChannelData(0);
    // Deterministic noise (LCG) so every click sounds identical.
    let s = 0x2f6b1d;
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      ch[i] = (s / 4294967296) * 2 - 1;
    }
    return this.ctx;
  }

  play(kind: Kind, intensity = 1): void {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noise) return;
    const now = ctx.currentTime;
    if (kind === 'tick') {
      if (now - this.lastTick < 0.018) return;
      this.lastTick = now;
    }
    switch (kind) {
      case 'tick':
        this.burst(now, 3200 + Math.random() * 180, 9, 0.002, 0.028, 0.32 * intensity);
        break;
      case 'soft':
        this.burst(now, 1800, 4, 0.002, 0.04, 0.16 * intensity);
        break;
      case 'thock':
        this.body(now, 180, 70, 0.09, 0.42 * intensity);
        this.burst(now, 900, 1.2, 0.001, 0.035, 0.22 * intensity);
        break;
      case 'clack':
        this.burst(now, 2600, 6, 0.001, 0.03, 0.34 * intensity);
        this.burst(now + 0.018, 1500, 3, 0.001, 0.05, 0.3 * intensity);
        this.body(now + 0.018, 140, 60, 0.07, 0.25 * intensity);
        break;
    }
  }

  private burst(t: number, freq: number, q: number, attack: number, decay: number, gain: number): void {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(bp).connect(g).connect(this.master as GainNode);
    src.start(t);
    src.stop(t + attack + decay + 0.01);
  }

  private body(t: number, f0: number, f1: number, dur: number, gain: number): void {
    const ctx = this.ctx as AudioContext;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master as GainNode);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}

export const tactile = new TactileSound();
