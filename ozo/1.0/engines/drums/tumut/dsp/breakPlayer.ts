// Plays a rendered break as a seamless loop. A new render (an edit) takes over at the next loop boundary, so the
// groove never stutters while you chop; tempo changes take over at the boundary too.
import { Master } from '../../../synths/engine/master';
import type { Stereo } from './breaks';

export class BreakPlayer {
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private src: AudioBufferSourceNode | null = null;
  private t0 = 0;
  private dur = 0;
  private volume = 0.7;

  get context(): AudioContext | null { return this.ctx; }
  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get playing(): boolean { return this.src !== null; }

  start(): AudioContext {
    if (!this.ctx) { this.ctx = new AudioContext({ latencyHint: 'interactive' }); this.master = new Master(this.ctx, this.volume); }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setVolume(v: number): void { this.volume = v; this.master?.setVolume(v); }

  private buffer(a: Stereo): AudioBuffer {
    const ctx = this.start();
    const b = ctx.createBuffer(2, a.left.length, a.sampleRate);
    b.copyToChannel(a.left as Float32Array<ArrayBuffer>, 0);
    b.copyToChannel(a.right as Float32Array<ArrayBuffer>, 1);
    return b;
  }

  /** Start looping now (a few ms ahead). */
  play(a: Stereo): void {
    const ctx = this.start();
    this.stop();
    this.launch(this.buffer(a), ctx.currentTime + 0.03);
  }

  /** Swap in a new render at the next loop boundary (or start it if stopped). */
  update(a: Stereo): void {
    if (!this.src || !this.ctx) return;
    const now = this.ctx.currentTime;
    const k = Math.max(1, Math.ceil((now + 0.04 - this.t0) / this.dur));
    const at = this.t0 + k * this.dur;
    const old = this.src;
    old.stop(at);
    this.launch(this.buffer(a), at);
  }

  private launch(b: AudioBuffer, at: number): void {
    const s = this.ctx!.createBufferSource();
    s.buffer = b; s.loop = true;
    s.connect(this.master!.input);
    s.start(at);
    this.src = s; this.t0 = at; this.dur = b.duration;
  }

  stop(): void {
    if (!this.src || !this.ctx) return;
    // a 4 ms fade, then stop, so stopping mid-hit doesn't click
    const s = this.src, g = this.master!.input.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.004);
    s.stop(now + 0.006);
    g.setValueAtTime(this.volume, now + 0.008);
    this.src = null;
  }

  /** Where the loop is, 0..1 (null when stopped or before the start). */
  position(): number | null {
    if (!this.src || !this.ctx || !this.dur) return null;
    const t = this.ctx.currentTime - this.t0;
    return t < 0 ? null : (t % this.dur) / this.dur;
  }

  /** Play one slice of a render once (audition). */
  audition(a: Stereo, from: number, to: number): void {
    const ctx = this.start();
    const n = to - from;
    const cut: Stereo = { left: a.left.slice(from, to), right: a.right.slice(from, to), sampleRate: a.sampleRate };
    const f = Math.min(n >> 1, Math.round(0.002 * a.sampleRate));
    for (const ch of [cut.left, cut.right]) for (let i = 0; i < f; i++) { ch[n - 1 - i]! *= i / f; }
    const s = ctx.createBufferSource();
    s.buffer = this.buffer(cut);
    s.connect(this.master!.input);
    s.start();
  }
}
