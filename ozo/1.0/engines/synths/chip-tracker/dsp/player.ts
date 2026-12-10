// Plays a chip Song live: the sequencer runs on the main thread about 150 ms ahead and posts each tick to the
// AudioWorklet (processor.js) with its exact frame. Start and stop fade the output with the shared envelope helpers
// (engine/adsr.ts: the release holds the current level, so stopping mid-note never clicks).
import { type Adsr, releaseTail, scheduleAttack, scheduleRelease } from '../../engine/adsr';
import { Master } from '../../engine/master';
import { CHIPS } from './chips';
import type { Song } from './format';
import { SAMPLES, tableFrom } from './samples';
import { type ChanOut, Sequencer } from './sequencer';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);
const LOOKAHEAD = 0.15;
const FADE: Adsr = { attack: 0.01, decay: 0.01, sustain: 1, release: 0.08 };

export interface RowEvent { order: number; row: number; pattern: string }

/** What is sounding now: the tick's place in the song and every channel's state (for a playhead, meters, scopes). */
export interface Sounding { order: number; row: number; k: number; ch: ChanOut[] }

export class ChipPlayer {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private out: GainNode | null = null;
  private master: Master | null = null;
  private seq: Sequencer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private startedAt = 0;
  private loading: Promise<void> | null = null;
  private crush = { bits: -1, rate: -1 };
  private volume = 0.7;
  private mute: boolean[] = [];
  private once = false;
  /** Ticks posted but not yet sounding, oldest first, and the last one that sounded. */
  private pending: { at: number; s: Sounding }[] = [];
  private last: Sounding | null = null;
  /** Called as each row starts sounding. */
  onRow: ((e: RowEvent) => void) | null = null;

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get playing(): boolean { return this.timer !== null; }

  private async setup(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = new Master(this.ctx, this.volume);
      this.loading = this.ctx.audioWorklet.addModule(PROCESSOR_URL.href);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    await this.loading;
    return this.ctx;
  }

  /**
   * Start a song (call from a click: browsers need a gesture). `start` plays from an order and row (the tracker's play
   * from cursor); `once` stops after one pass instead of looping (note preview, a one-shot render check).
   */
  async play(song: Song, opts: { start?: { order: number; row: number }; once?: boolean } = {}): Promise<void> {
    const ctx = await this.setup();
    this.halt();
    const chip = CHIPS[song.chip];
    this.node?.disconnect();
    this.node = new AudioWorkletNode(ctx, 'chip-core', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { channels: chip.channels.length } });
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.node.connect(this.out).connect(this.master!.input);
    this.node.port.postMessage({ type: 'samples', samples: SAMPLES.map((s) => ({ kind: s.kind, data: s.data, rate: s.rate })) });
    if (song.samples?.length) this.node.port.postMessage({ type: 'samples', samples: [...SAMPLES.map((s) => ({ kind: s.kind, data: s.data, rate: s.rate })), ...song.samples.map((s) => ({ kind: s.kind, data: Float32Array.from(s.data), rate: s.rate }))] });
    song.instruments.forEach((i, id) => { if (i.table) this.node!.port.postMessage({ type: 'table', id, table: tableFrom(i.table) }); });
    const bits = this.crush.bits >= 0 ? this.crush.bits : chip.bits, rate = this.crush.rate >= 0 ? this.crush.rate : chip.rate;
    this.node.port.postMessage({ type: 'output', pans: chip.channels.map((c) => c.pan), bits, rate });
    this.seq = new Sequencer(song, opts.start);
    this.once = !!opts.once;
    this.node.port.postMessage({ type: 'mute', mask: this.mute });
    this.pending = []; this.last = null;
    this.startedAt = this.nextTime = ctx.currentTime + 0.05;
    scheduleAttack(this.out.gain, FADE, this.startedAt, 1);
    this.pump();
    this.timer = setInterval(() => this.pump(), 25);
  }

  private pump(): void {
    const ctx = this.ctx, seq = this.seq, node = this.node;
    if (!ctx || !seq || !node) return;
    while (this.nextTime < ctx.currentTime + LOOKAHEAD) {
      if (this.once && seq.loops > 0) { const at = this.nextTime; setTimeout(() => { if (this.seq === seq) this.stop(); }, Math.max(0, (at - ctx.currentTime) * 1000)); this.halt(); return; }
      const tick = seq.next();
      node.port.postMessage({ type: 'tick', frame: Math.round(this.nextTime * ctx.sampleRate), ch: tick.ch });
      this.pending.push({ at: this.nextTime, s: { order: tick.order, row: tick.row, k: tick.k, ch: tick.ch } });
      if (tick.k === 0 && this.onRow) {
        const e = { order: tick.order, row: tick.row, pattern: seq.song.order[tick.order]! };
        const cb = this.onRow;
        setTimeout(() => cb(e), Math.max(0, (this.nextTime - ctx.currentTime) * 1000));
      }
      this.nextTime += tick.dur;
    }
  }

  private halt(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Fade out and stop. */
  stop(): void {
    this.halt();
    const ctx = this.ctx, out = this.out, node = this.node;
    if (!ctx || !out || !node) return;
    const t = ctx.currentTime;
    scheduleRelease(out.gain, FADE, this.startedAt, t, 1);
    this.pending = []; this.last = null;
    setTimeout(() => { node.port.postMessage({ type: 'clear' }); node.disconnect(); }, releaseTail(FADE) * 1000 + 50);
    this.node = null;
  }

  /** Output character: bit depth (0 = off) and sample rate it's held to (0 = off); -1 = the chip's own. */
  setCrush(bits: number, rate: number): void {
    this.crush = { bits, rate };
    const chip = this.seq ? CHIPS[this.seq.song.chip] : null;
    this.node?.port.postMessage({ type: 'output', bits: bits >= 0 ? bits : chip?.bits ?? 0, rate: rate >= 0 ? rate : chip?.rate ?? 0 });
  }

  /** Silence channels (true = muted) at once: the worklet glides them to zero, so there is no lag and no click. */
  setMute(mask: readonly boolean[]): void {
    this.mute = [...mask];
    this.node?.port.postMessage({ type: 'mute', mask: this.mute });
  }

  /** The tick sounding now (null when stopped). Call it from an animation frame. */
  now(): Sounding | null {
    const ctx = this.ctx;
    if (!ctx || !this.node) return null;
    const t = ctx.currentTime;
    while (this.pending.length && this.pending[0]!.at <= t) this.last = this.pending.shift()!.s;
    return this.last;
  }

  /** Swap in an edited song while it plays (the position carries on; the edit is heard from the next tick posted). */
  update(song: Song): void {
    if (!this.seq || !this.node) return;
    if (song.chip !== this.seq.song.chip) return;
    this.seq.setSong(song);
    song.instruments.forEach((i, id) => { if (i.table) this.node!.port.postMessage({ type: 'table', id, table: tableFrom(i.table) }); });
  }

  /**
   * Jump to an order and row while playing, without a new node or a fade: queued ticks are dropped and the sequencer
   * restarts there (speed, tempo and instruments as they would be). Does nothing when stopped.
   */
  seek(song: Song, start: { order: number; row: number }): void {
    const ctx = this.ctx, node = this.node;
    if (!ctx || !node || !this.timer) return;
    node.port.postMessage({ type: 'flush' });
    this.seq = new Sequencer(song, start);
    this.pending = [];
    this.nextTime = ctx.currentTime + 0.02;
    this.pump();
  }

  setVolume(v: number): void {
    this.volume = v;
    this.master?.setVolume(v);
  }
}
