// The page side of dilid's pop: a stereo node around the 'dilid-pop' worklet (worklet.ts) with a wet/dry mix, a soft
// start and a safety limiter. It is three things at once:
//   - an insert (LiveInsert) the mixer can put on any channel or bus, as type 'dilid' (registered here), which is how
//     the pop works on whatever is playing: it sits on the master;
//   - a player for a held buffer (a capture, a dropped file), through loadHeld;
//   - a portable Playground node (Patchable): in, out, and a mix input.
// Every live node follows the pop's settings (`dilidValues`), so a node the mixer rebuilds starts where the pop is.
import { registerInsert, type LiveInsert } from '../bus/inserts';
import { STRETCH_PARAMS } from '../fx/effects/stretch';
import { fit } from '../synths/engine/types';
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import type { DilidMsg } from './worklet';
import workletUrl from './worklet.ts?worker&url';

export const DILID_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  { id: 'mix', label: 'Mix', dir: 'in', signal: 'mod', param: 'mix' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

/** The stretch settings every dilid node follows (only what differs from the defaults is needed). */
export const dilidValues: Record<string, number> = Object.fromEntries(STRETCH_PARAMS.map((p) => [p.id, p.default]));
/** Wet/dry, 0..1. */
export const dilidMix = { value: 1 };

const live = new Set<DilidNode>();
export const liveDilids = (): readonly DilidNode[] => [...live];

/** Set a stretch param on every live node (clamped to its range). */
export function setDilid(id: string, v: number): void {
  const spec = STRETCH_PARAMS.find((p) => p.id === id);
  if (!spec) return;
  dilidValues[id] = fit(spec, v);
  for (const n of live) if (!(n.role === 'held' && (id === 'source' || id === 'capture'))) n.send({ t: 'set', id, v: dilidValues[id]! });
}
export function setDilidMix(v: number): void { dilidMix.value = Math.min(1, Math.max(0, v)); for (const n of live) n.mix(dilidMix.value); }
export function setDilidTempo(bpm: number): void { for (const n of live) n.send({ t: 'tempo', bpm }); }

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export interface DilidReport { position: number; held: number; write: number; rate: number }

export class DilidNode implements LiveInsert, Patchable {
  readonly ports = DILID_PORTS;
  readonly input: GainNode;
  readonly output: GainNode;
  readonly latency = 0;
  readonly tail = 3;
  readonly ready: Promise<void>;
  private node: AudioWorkletNode | null = null;
  private queue: DilidMsg[] = [];
  private readonly wet: GainNode;
  private readonly dry: GainNode;
  private readonly safe: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly mixIn: GainNode;
  private disposed = false;
  report: DilidReport = { position: 0, held: 0, write: 0, rate: 48000 };
  onReport: ((r: DilidReport) => void) | null = null;

  /** `insert`: follows the pop's source (live input or held bars). `held`: always plays its loaded buffer. */
  constructor(readonly ctx: BaseAudioContext, readonly role: 'insert' | 'held' = 'insert') {
    const c = ctx;
    this.input = c.createGain(); this.output = c.createGain();
    this.wet = c.createGain(); this.dry = c.createGain(); this.safe = c.createGain();
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -1; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002; this.limiter.release.value = 0.15;
    this.mixIn = c.createGain(); this.mixIn.gain.value = 0.5; this.mixIn.connect(this.wet.gain);
    this.report.rate = c.sampleRate;
    const m = role === 'held' ? 1 : dilidMix.value;
    this.wet.gain.value = 0; this.dry.gain.value = 1 - m;
    // Until the worklet is in, the dry path carries the sound (an insert never goes silent while loading).
    this.input.connect(this.dry).connect(this.output);
    this.wet.connect(this.safe).connect(this.limiter).connect(this.output);
    this.safe.gain.value = 0;
    let p = loaded.get(c);
    if (!p) { p = c.audioWorklet.addModule(workletUrl); loaded.set(c, p); }
    this.ready = p.then(() => {
      if (this.disposed) return;
      const values = { ...dilidValues, ...(role === 'held' ? { source: 1, capture: 0 } : {}) };
      const node = new AudioWorkletNode(c, 'dilid-pop', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { values } });
      node.port.onmessage = (e: MessageEvent) => {
        const d = e.data as { t: string; position?: number; held?: number; write?: number; length?: number };
        if (d.t === 'pos') { this.report = { ...this.report, position: d.position ?? 0, held: d.held ?? 0, write: d.write ?? 0 }; this.onReport?.(this.report); }
        if (d.t === 'loaded') { this.report = { ...this.report, held: d.length ?? 0, position: 0 }; this.onReport?.(this.report); }
      };
      for (const q of this.queue.splice(0)) node.port.postMessage(q);
      this.input.connect(node).connect(this.wet);
      this.node = node;
      const t = c.currentTime;
      // Soft start: the stretched sound fades in over about a second.
      this.wet.gain.setTargetAtTime(m, t, 0.05);
      this.safe.gain.setTargetAtTime(1, t, 0.35);
    });
    live.add(this);
  }

  send(m: DilidMsg, transfer: Transferable[] = []): void { if (this.node) this.node.port.postMessage(m, transfer); else this.queue.push(m); }

  /** Wet/dry, 0..1 (a held player is always fully wet). */
  mix(v: number): void {
    if (this.role === 'held') return;
    const t = this.ctx.currentTime;
    if (this.node) this.wet.gain.setTargetAtTime(v, t, 0.03);
    this.dry.gain.setTargetAtTime(1 - v, t, 0.03);
  }

  /** A buffer as the held source (copied; the caller's arrays are kept). */
  loadHeld(l: Float32Array, r: Float32Array = l): void {
    const a = l.slice(), b = r === l ? a.slice() : r.slice();
    this.send({ t: 'held', l: a, r: b }, [a.buffer, b.buffer]);
  }

  port(id: string): PortTarget | null {
    if (id === 'in') return { node: this.input, index: 0 };
    if (id === 'out') return { node: this.output, index: 0 };
    if (id === 'mix') return { node: this.mixIn, index: 0 };
    return null;
  }

  dispose(): void {
    this.disposed = true;
    live.delete(this);
    this.node?.port.postMessage({ t: 'end' } satisfies DilidMsg);
    this.node?.disconnect();
    for (const n of [this.input, this.dry, this.wet, this.safe, this.limiter, this.mixIn]) n.disconnect();
  }
}

export const createDilidNode = (ctx: BaseAudioContext, role: 'insert' | 'held' = 'insert'): DilidNode => new DilidNode(ctx, role);

// The mixer can put dilid on any channel or bus (its Console lists every registered insert type).
registerInsert('dilid', { name: 'dilid time stretch', create: (ctx) => createDilidNode(ctx, 'insert') });
