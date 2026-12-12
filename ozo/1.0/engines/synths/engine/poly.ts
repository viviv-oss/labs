// The shared base for polyphonic engines: the AudioContext, master bus, voice allocation and stealing, params and
// presets. A subclass says what one voice is (makeVoice) and, if it needs it, loads things first (prepare).
import { type Adsr, releaseTail } from './adsr';
import { Master } from './master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from './types';
import { VoiceAllocator } from './voices';

export interface Voice {
  /** Key up at `t`: run the release. */
  release(t: number): void;
  /** Cut now with a few milliseconds' fade (stealing, all-notes-off). */
  kill(t: number): void;
  /** Drop this voice's audio nodes now. Session stop calls this after kill, before the slot is cleared. */
  disconnect?(): void;
  /** A param changed while this voice sounds (e.g. a cutoff knob turned). Optional. */
  update?(id: string, value: number, t: number): void;
}

/** A voice's place in the stereo field, -1..1. */
export type VoicePan = (slot: number, note: number, slots: number) => number;

export abstract class PolyEngine implements SynthEngine {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly params: readonly ParamSpec[];
  abstract readonly presets: readonly Preset[];

  protected ctx: AudioContext | null = null;
  protected master: Master | null = null;
  protected values: Record<string, number> = {};
  private alloc: VoiceAllocator;
  private live: (Voice | null)[];
  private volume = 0.7;
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  private isReady = false;
  /** Keys pressed before the engine was ready: they sound once it is, if still held. */
  private waiting = new Map<number, number>();
  private insert: AudioInsert | null = null;
  /** One stereo panner per voice slot (modules/space places each voice); empty where the context has none. */
  private pans: StereoPannerNode[] = [];
  private panFor: VoicePan | null = null;

  constructor(voices = 12) {
    this.alloc = new VoiceAllocator(voices);
    this.live = Array.from({ length: voices }, () => null);
  }

  /** Call at the end of the subclass constructor, once params exist. */
  protected init(): void { this.values = defaults(this.params); }

  /** What one note is, from note-on to silence. `dest` is the master input. */
  protected abstract makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice;
  /** The amp envelope, so the allocator knows how long a released voice still sounds. */
  protected abstract ampEnv(): Adsr;
  /** Load what the engine needs before it can sound (a worklet, tables). */
  protected async prepare(_ctx: AudioContext): Promise<void> {}

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  /** Voices sounding now, release tails included (the performance HUD reads it). */
  activeVoices(): number { return this.alloc.active(this.ctx?.currentTime ?? 0); }

  /**
   * Read-only view of the nodes this engine still holds.
   * Diagnostic only: does not kill voices or disconnect the graph.
   */
  holderSnapshot(): {
    liveOccupied: number;
    liveSlots: number;
    pans: number;
    master: { input: boolean; limiter: boolean; analyser: boolean } | null;
  } {
    let liveOccupied = 0;
    for (const v of this.live) if (v) liveOccupied += 1;
    return {
      liveOccupied,
      liveSlots: this.live.length,
      pans: this.pans.length,
      master: this.master ? this.master.pieces() : null,
    };
  }

  private host: { ctx: AudioContext; dest: AudioNode } | null = null;

  /**
   * Play inside another engine's AudioContext, into `dest`, instead of to the speakers: how the vocoder uses any
   * engine as its carrier (added 6 Dec 2026, optional). Call before start(); the engine keeps its own limiter.
   */
  hostIn(ctx: AudioContext, dest: AudioNode): void {
    if (this.ctx) throw new Error(`${this.name}: already started; host it before start()`);
    this.host = { ctx, dest };
  }

  start(): AudioContext {
    if (!this.ctx) {
      this.ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'interactive' });
      this.master = new Master(this.ctx, this.volume, this.host?.dest);
      if (this.insert) this.master.setInsert(this.insert);
      const ctx = this.ctx;
      if (typeof ctx.createStereoPanner === 'function') {
        this.pans = this.live.map(() => { const p = ctx.createStereoPanner(); p.connect(this.master!.input); return p; });
      }
      void this.prepare(this.ctx).then(() => {
        this.isReady = true;
        this.resolveReady();
        this.flushWaiting();
      }, (err: unknown) => console.error(`${this.name}: could not start`, err));
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.flushWaiting());
    }
    return this.ctx;
  }

  /** Notes queued before the context is running and the engine is ready. */
  private flushWaiting(): void {
    if (!this.isReady || !this.ctx || this.ctx.state !== 'running') return;
    const queued = [...this.waiting];
    this.waiting.clear();
    for (const [note, vel] of queued) this.sound(note, vel);
  }

  /** `at`: AudioContext time to play at (a lookahead scheduler); never earlier than just after now. */
  noteOn(note: number, velocity = 0.8, at?: number): void {
    const ctx = this.start();
    // Preload root cause: a note must not enter the graph until the context is running.
    // Queue it; start()/resume on page load is what makes the context running first.
    if (!this.isReady || ctx.state !== 'running') {
      this.waiting.set(note, velocity);
      return;
    }
    this.sound(note, velocity, at);
  }

  private sound(note: number, velocity = 0.8, at?: number): void {
    const ctx = this.ctx!;
    const t = Math.max(ctx.currentTime + 0.005, at ?? 0);
    const { slot, steal } = this.alloc.noteOn(note, t);
    if (steal) this.live[slot]?.kill(t);
    const pan = this.pans[slot];
    if (pan) pan.pan.setValueAtTime(this.panFor?.(slot, note, this.live.length) ?? 0, steal ? t + 0.006 : t);
    this.live[slot] = this.makeVoice(ctx, pan ?? this.master!.input, note, clamp(velocity, 0, 1), steal ? t + 0.006 : t);
  }

  noteOff(note: number, at?: number): void {
    this.waiting.delete(note);
    if (!this.ctx) return;
    const t = Math.max(this.ctx.currentTime + 0.005, at ?? 0);
    const slot = this.alloc.noteOff(note, t, releaseTail(this.ampEnv()));
    if (slot !== null) this.live[slot]?.release(t);
  }

  allOff(): void {
    this.waiting.clear();
    const t = this.ctx?.currentTime ?? 0;
    for (const v of this.live) v?.kill(t);
    this.live.fill(null);
    this.alloc.reset();
  }

  /**
   * Stop each sounding voice, disconnect it, then drop pans and master.
   * Slots are cleared only after those nodes are disconnected.
   */
  releaseGraph(): void {
    const t = this.ctx?.currentTime ?? 0;
    this.waiting.clear();
    for (const v of this.live) {
      if (!v) continue;
      try { v.kill(t); } catch { /* */ }
      try { v.disconnect?.(); } catch { /* */ }
    }
    for (const pan of this.pans) {
      try { pan.disconnect(); } catch { /* */ }
    }
    this.pans = [];
    this.live.fill(null);
    this.alloc.reset();
    this.master?.release();
    this.master = null;
  }

  /** Silent idle graph into `dest`. Voice slots stay empty. Same engine. */
  rehost(dest: AudioNode): void {
    if (!this.ctx) return;
    this.host = { ctx: this.ctx, dest };
    this.master = new Master(this.ctx, this.volume, dest);
    if (this.insert) this.master.setInsert(this.insert);
    const ctx = this.ctx;
    if (typeof ctx.createStereoPanner === 'function') {
      this.pans = this.live.map(() => {
        const p = ctx.createStereoPanner();
        p.connect(this.master!.input);
        return p;
      });
    }
  }

  setParam(id: string, value: number): void {
    const spec = this.params.find((p) => p.id === id);
    if (!spec) throw new Error(`${this.name}: no param ${id}`);
    const v = fit(spec, value);
    this.values[id] = v;
    const t = this.ctx?.currentTime ?? 0;
    for (const voice of this.live) voice?.update?.(id, v, t);
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`${this.name}: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = this.presets.find((x) => x.name === name);
    if (!p) throw new Error(`${this.name}: no preset ${name}`);
    const next = { ...defaults(this.params), ...p.values };
    for (const spec of this.params) this.setParam(spec.id, next[spec.id]!);
  }

  /** Where each new voice sits (-1..1), by slot and note: modules/space sets it (voice spread). Null centres them. */
  setVoicePan(f: VoicePan | null): void { this.panFor = f; }
  /** The per-slot panners, for modules/space's 4D motion (empty before start()). */
  voicePanners(): readonly StereoPannerNode[] { return this.pans; }

  /** Effects between the voices and the limiter (see Master.setInsert). Kept if called before start(). */
  setInsert(insert: AudioInsert | null): void {
    this.insert = insert;
    this.master?.setInsert(insert);
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }

  protected env(prefix: string): Adsr {
    const g = (k: string) => this.values[`${prefix}.${k}`]!;
    return { attack: g('attack'), decay: g('decay'), sustain: g('sustain'), release: g('release') };
  }
}

/** The four params of an ADSR, for an engine's schema. */
export function adsrParams(prefix: string, group: string, d: Adsr): ParamSpec[] {
  return [
    { id: `${prefix}.attack`, label: 'Attack', group, min: 0.001, max: 4, step: 0.001, default: d.attack, unit: 's', curve: 'log' },
    { id: `${prefix}.decay`, label: 'Decay', group, min: 0.01, max: 4, step: 0.001, default: d.decay, unit: 's', curve: 'log' },
    { id: `${prefix}.sustain`, label: 'Sustain', group, min: 0, max: 1, step: 0.01, default: d.sustain },
    { id: `${prefix}.release`, label: 'Release', group, min: 0.01, max: 6, step: 0.001, default: d.release, unit: 's', curve: 'log' },
  ];
}

/** Low-pass filter params shared by the engines: cutoff, resonance, envelope amount in octaves. */
export function filterParams(group = 'Filter', cutoff = 2000): ParamSpec[] {
  return [
    { id: 'filter.cutoff', label: 'Cutoff', group, min: 30, max: 18000, step: 1, default: cutoff, unit: 'Hz', curve: 'log' },
    { id: 'filter.res', label: 'Resonance', group, min: 0, max: 18, step: 0.1, default: 2, unit: 'dB' },
    { id: 'filter.env', label: 'Env amount', group, min: -4, max: 6, step: 0.05, default: 2, unit: 'oct' },
  ];
}
