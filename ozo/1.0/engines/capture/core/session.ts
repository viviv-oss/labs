// Capture: a look-back buffer for any Web Audio node plus the MIDI that played it, like a DAW's Capture MIDI but for
// the sound too. Mount one per page: point it at the nodes to listen to (an engine's output after its limiter), feed
// it MIDI, and call capture() to get a trimmed, normalised WAV, a .mid on the same clock and a JSON sidecar, which
// a sink (staging, a download, anything) saves. The audio buffer is off until setSeconds(n); MIDI is kept (a few
// minutes, in memory) unless turned off. Nothing is written anywhere by this file. No app imports, no React.
import { type Stereo, encodeWav, mixEndAligned, normalise, peakOf, gainToDb, trimSilence, type TrimOptions } from './audio';
import { MidiLog, encodeMidi, lastTake, sliceMidi } from './midi';

const TAP_URL = new URL('./tap-processor.js', import.meta.url);
/** Overview columns a second (the tap's PeakColumns; kept here so the main thread never imports the worklet file). */
export const PEAKS_PER_SECOND = 8;

/** A ring of min/max columns, oldest first: what the floating capture tool draws as the buffer's waveform. */
export class PeakRing {
  readonly lo: Float32Array;
  readonly hi: Float32Array;
  count = 0;
  private pos = 0;
  private flatLo: Float32Array;
  private flatHi: Float32Array;
  constructor(readonly capacity: number) {
    this.lo = new Float32Array(capacity); this.hi = new Float32Array(capacity);
    this.flatLo = new Float32Array(capacity); this.flatHi = new Float32Array(capacity);
  }
  /** Append columns given as [lo, hi, lo, hi…]. */
  push(pairs: ArrayLike<number>): void {
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      this.lo[this.pos] = pairs[i]!; this.hi[this.pos] = pairs[i + 1]!;
      this.pos = (this.pos + 1) % this.capacity;
      if (this.count < this.capacity) this.count++;
    }
  }
  /** Oldest first, in reused arrays (no garbage per frame). */
  ordered(): { lo: Float32Array; hi: Float32Array; count: number } {
    const n = this.count, start = (this.pos - n + this.capacity) % this.capacity;
    for (let i = 0; i < n; i++) { const j = (start + i) % this.capacity; this.flatLo[i] = this.lo[j]!; this.flatHi[i] = this.hi[j]!; }
    return { lo: this.flatLo, hi: this.flatHi, count: n };
  }
  clear(): void { this.count = 0; this.pos = 0; }
}
const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

/** One tap on one node: an AudioWorklet ring in the node's own context. */
export class AudioTap {
  private snapshots = new Map<number, (s: Stereo & { endFrame: number }) => void>();
  private nextId = 1;
  /** Frames held now (updated about four times a second). */
  frames = 0;
  /** The overview waveform: min/max columns, oldest first (PEAKS_PER_SECOND a second), and the newest peak. */
  readonly peaks: PeakRing;
  level = 0;

  private constructor(readonly source: AudioNode, private readonly node: AudioWorkletNode, seconds: number) {
    this.peaks = new PeakRing(Math.max(1, Math.round(seconds * PEAKS_PER_SECOND)));
    node.port.onmessage = (e: MessageEvent) => {
      const m = e.data as { type: string; id?: number; frames?: number; left?: Float32Array; right?: Float32Array; endFrame?: number; sampleRate?: number; peaks?: number[]; level?: number };
      if (m.type === 'held') { this.frames = m.frames ?? 0; if (m.peaks) this.peaks.push(m.peaks); this.level = m.level ?? 0; }
      else if (m.type === 'snapshot' && m.id !== undefined) {
        this.snapshots.get(m.id)?.({ left: m.left!, right: m.right!, sampleRate: m.sampleRate!, endFrame: m.endFrame! });
        this.snapshots.delete(m.id);
      }
    };
    source.connect(node);
  }

  get context(): BaseAudioContext { return this.source.context; }
  get seconds(): number { return this.frames / this.source.context.sampleRate; }

  static async attach(source: AudioNode, seconds: number): Promise<AudioTap> {
    const ctx = source.context;
    let p = loaded.get(ctx);
    if (!p) { p = ctx.audioWorklet.addModule(TAP_URL.href); loaded.set(ctx, p); }
    await p;
    const node = new AudioWorkletNode(ctx, 'capture-tap', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { seconds } });
    return new AudioTap(source, node, seconds);
  }

  snapshot(): Promise<Stereo & { endFrame: number }> {
    const id = this.nextId++;
    return new Promise((r) => { this.snapshots.set(id, r); this.node.port.postMessage({ type: 'snapshot', id }); });
  }

  detach(): void {
    try { this.source.disconnect(this.node); } catch { /* already gone */ }
    this.node.port.postMessage({ type: 'clear' });
    this.node.port.onmessage = null;
    this.frames = 0;
    this.peaks.clear();
    this.level = 0;
  }
}

export interface CaptureMeta {
  /** Who made the sound: an engine id and its public name. */
  source: { id: string; name: string };
  preset?: string;
  /** Params that differ from the preset or defaults. */
  changed?: Record<string, number>;
  /** Tempo in BPM, when the page knows it (sets the .mid's grid). */
  tempo?: number | null;
  /** The app writing it (e.g. its public name), for the sidecar. */
  app?: string;
  /** The tool it came from (an app's own id for the page or engine). */
  tool?: string;
  /** Musical key, when the tool knows it ("B harmonic minor"). */
  key?: string | null;
  /** The genre or genre blend, when known. */
  genre?: string | readonly string[] | null;
  /** Extra tags for the library. */
  tags?: readonly string[];
}

export interface CaptureFile { name: string; type: string; data: Uint8Array | Blob }

export interface CaptureResult {
  /** File stem shared by every file: "<source> capture 2026-12-06 101500". */
  base: string;
  files: CaptureFile[];
  info: Record<string, unknown>;
}

export interface CaptureSettings extends TrimOptions {
  /** Peak ceiling, dBFS. Default -1. */
  ceilingDb?: number;
  /** MIDI-only takes end at a gap this long with nothing held. Default 10 s. */
  midiGapSeconds?: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'capture';

export class CaptureSession {
  readonly midi = new MidiLog();
  private taps: AudioTap[] = [];
  private sources: AudioNode[] = [];
  private seconds = 0;
  private gen = 0;
  private clockCtx: BaseAudioContext | null = null;

  constructor(private settings: CaptureSettings = {}) {}

  /** Seconds the audio buffer keeps; 0 turns it off and clears it. */
  async setSeconds(n: number): Promise<void> {
    if (n === this.seconds) return;
    this.seconds = Math.max(0, n);
    await this.rebuild();
  }
  get windowSeconds(): number { return this.seconds; }

  /** The nodes to listen to (null entries skipped). The first one's context is the clock MIDI is stamped on.
   *  Changing them clears the buffer: a new engine starts a fresh take. */
  async setSources(nodes: readonly (AudioNode | null | undefined)[]): Promise<void> {
    const next = nodes.filter((n): n is AudioNode => !!n);
    if (next.length === this.sources.length && next.every((n, i) => n === this.sources[i])) return;
    this.sources = next;
    this.clockCtx = next[0]?.context ?? null;
    await this.rebuild();
  }

  /** A clock to stamp MIDI on even when the audio buffer is off (the engine's context). */
  setClock(ctx: BaseAudioContext | null | undefined): void { if (ctx) this.clockCtx = ctx; }

  private async rebuild(): Promise<void> {
    const g = ++this.gen;
    for (const t of this.taps) t.detach();
    this.taps = [];
    if (!this.seconds || !this.sources.length) return;
    const taps = await Promise.all(this.sources.map((s) => AudioTap.attach(s, this.seconds)));
    if (g !== this.gen) { for (const t of taps) t.detach(); return; }
    this.taps = taps;
  }

  /** Memory the audio rings hold while on (two float channels per tap), bytes. */
  bytes(): number { return this.taps.reduce((n, t) => n + Math.round(this.seconds * t.context.sampleRate) * 8, 0); }

  /** The buffer's overview waveform (the first tap; null when off), oldest first, and its capacity in columns. */
  overview(): { lo: Float32Array; hi: Float32Array; count: number } | null { return this.taps[0]?.peaks.ordered() ?? null; }
  overviewCapacity(): number { return Math.max(1, Math.round(this.seconds * PEAKS_PER_SECOND)); }
  /** The newest peak (0..1) over every tap, for a meter. */
  level(): number { return this.taps.reduce((m, t) => Math.max(m, t.level), 0); }

  /** Seconds of audio held now (0 when off). */
  heldSeconds(): number { return this.taps.length ? Math.min(this.seconds, Math.max(...this.taps.map((t) => t.seconds))) : 0; }

  private now(): { ctx: number | null; perf: number } {
    const c = this.clockCtx;
    return { ctx: c && c.state !== 'closed' ? c.currentTime : null, perf: performance.now() };
  }
  /** Raw MIDI bytes as the engine was told them. */
  logMidi(data: ArrayLike<number>): void { const t = this.now(); this.midi.push(data, t.ctx, t.perf); }
  /** A note from a computer key or an on-screen key (velocity 0..1). */
  logNote(on: boolean, note: number, velocity = 0.8, channel = 0): void { const t = this.now(); this.midi.note(on, note, velocity, t.ctx, t.perf, channel); }

  /** Forget what the buffers hold (page hidden, engine swapped). MIDI too when `midi`. */
  async clear(midi = false): Promise<void> { await this.rebuild(); if (midi) this.midi.clear(); }

  dispose(): void { this.gen++; for (const t of this.taps) t.detach(); this.taps = []; this.sources = []; }

  /** What the buffer holds now, raw (every tap mixed, end-aligned, untrimmed), with the frame its last sample sounded
   *  on and that tap's context; null when off. For tools that loop what was just played (lopol's retro). */
  async snapshot(): Promise<(Stereo & { endFrame: number; context: BaseAudioContext }) | null> {
    if (!this.taps.length) return null;
    const snaps = await Promise.all(this.taps.map((t) => t.snapshot()));
    const mixed = mixEndAligned(snaps);
    return mixed && mixed.left.length ? { ...mixed, endFrame: snaps[0]!.endFrame, context: this.taps[0]!.context } : null;
  }

  /**
   * Build the files for what was just played: with the audio buffer on, the trimmed and normalised WAV plus the MIDI
   * that falls inside it; with it off, the last MIDI take alone. Null when there is nothing to keep.
   */
  async capture(meta: CaptureMeta): Promise<CaptureResult | null> {
    const snaps = this.taps.length ? await Promise.all(this.taps.map((t) => t.snapshot())) : [];
    return this.assemble(snaps, meta);
  }

  /** capture() after the snapshots are in (tests feed their own). Each snapshot ends at its endFrame, on the clock
   *  of the first one (the clock MIDI is stamped on). */
  assemble(snaps: readonly (Stereo & { endFrame: number })[], meta: CaptureMeta, when = new Date()): CaptureResult | null {
    const s = this.settings;
    const base = `${safeName(meta.source.name)} capture ${stamp(when)}`;
    const info: Record<string, unknown> = {
      kind: 'capture', app: meta.app ?? null, tool: meta.tool ?? null, source: meta.source, preset: meta.preset ?? null, changed: meta.changed ?? {},
      key: meta.key ?? null, tempo: meta.tempo ?? null, genre: meta.genre ?? null,
      tags: [...new Set(['capture', ...(meta.tool ? [meta.tool] : []), meta.source.id, ...(typeof meta.genre === 'string' ? [meta.genre] : meta.genre ?? []), ...(meta.tags ?? [])])],
      capturedAt: when.toISOString(),
    };
    const files: CaptureFile[] = [];
    if (snaps.length) {
      const mixed = mixEndAligned(snaps);
      const trimmed = mixed && trimSilence(mixed, s);
      if (trimmed) {
        const rawPeak = peakOf(trimmed);
        const gainDb = normalise(trimmed, s.ceilingDb ?? -1);
        const sr = trimmed.sampleRate;
        // where the trimmed audio sits on the first tap's clock (the one MIDI is stamped on)
        const endFrame = snaps[0]!.endFrame;
        const startSec = (endFrame - mixed!.left.length + trimmed.start) / sr;
        const endSec = startSec + trimmed.left.length / sr;
        const events = sliceMidi(this.midi.all(), startSec, endSec, 'ctx');
        files.push({ name: `${base}.wav`, type: 'audio/wav', data: encodeWav(trimmed) });
        if (events.length) files.push({ name: `${base}.mid`, type: 'audio/midi', data: encodeMidi(events, { bpm: meta.tempo ?? undefined, name: meta.source.name }) });
        Object.assign(info, {
          audio: true, seconds: Number((trimmed.left.length / sr).toFixed(3)), sampleRate: sr, bits: 24, channels: 2,
          peakDbBefore: Number(gainToDb(rawPeak).toFixed(2)), gainDb: Number(gainDb.toFixed(2)), ceilingDb: s.ceilingDb ?? -1,
          trim: { thresholdDb: s.thresholdDb ?? -60, prerollMs: s.prerollMs ?? 50, tailMs: s.tailMs ?? 150 },
          window: this.seconds, midiEvents: events.length, layers: snaps.length,
        });
      }
    }
    if (!files.length) {
      const take = lastTake(this.midi.all(), s.midiGapSeconds ?? 10);
      if (!take) return null;
      const events = sliceMidi(this.midi.all(), take[0], take[1], 'perf');
      if (!events.length) return null;
      files.push({ name: `${base}.mid`, type: 'audio/midi', data: encodeMidi(events, { bpm: meta.tempo ?? undefined, name: meta.source.name }) });
      Object.assign(info, { audio: false, seconds: Number((take[1] - take[0]).toFixed(3)), midiEvents: events.length, note: 'MIDI only: the audio buffer was off or silent' });
    }
    files.push({ name: `${base}.json`, type: 'application/json', data: new TextEncoder().encode(JSON.stringify(info, null, 2)) });
    return { base, files, info };
  }
}
