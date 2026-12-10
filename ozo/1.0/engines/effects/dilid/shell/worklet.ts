// dilid's own AudioWorklet ('dilid-pop'): one StretchDsp (modules/fx/effects/stretch.ts, the same DSP as kerek's
// Stretch slot) on a stereo in/out, plus a buffer load (a capture or a file as the held source) that the rack's slot has
// no message for. Loaded by node.ts through Vite's `?worker&url`.
import { StretchDsp } from '../fx/effects/stretch';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;

export type DilidMsg =
  | { t: 'set'; id: string; v: number }
  | { t: 'tempo'; bpm: number }
  | { t: 'held'; l: Float32Array; r: Float32Array }
  | { t: 'end' };

class DilidPop extends AudioWorkletProcessor {
  private dsp = new StretchDsp(sampleRate);
  private l = new Float32Array(128);
  private r = new Float32Array(128);
  private blocks = 0;
  private ended = false;

  constructor(options?: { processorOptions?: { values?: Record<string, number> } }) {
    super(options);
    for (const [id, v] of Object.entries(options?.processorOptions?.values ?? {})) this.dsp.setParam(id, v);
    this.dsp.snap();
    this.port.onmessage = (e: MessageEvent<DilidMsg>) => {
      const m = e.data;
      if (m.t === 'set') this.dsp.setParam(m.id, m.v);
      else if (m.t === 'tempo') this.dsp.setTempo(m.bpm);
      else if (m.t === 'held') { this.dsp.loadHeld(m.l, m.r); this.port.postMessage({ t: 'loaded', length: this.dsp.heldLength, rate: sampleRate }); }
      else if (m.t === 'end') this.ended = true;
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.ended) return false;
    const out = outputs[0]!;
    const n = out[0]?.length ?? 128;
    if (this.l.length < n) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
    const inp = inputs[0] ?? [];
    const a = inp[0], b = inp[1] ?? inp[0];
    if (a) this.l.set(a); else this.l.fill(0);
    if (b) this.r.set(b); else this.r.fill(0);
    this.dsp.process(this.l, this.r, n);
    out[0]?.set(this.l.subarray(0, n));
    out[1]?.set(this.r.subarray(0, n));
    // Where the play head is, about ten times a second (the pop's position line).
    if (++this.blocks % 37 === 0) this.port.postMessage({ t: 'pos', position: this.dsp.position, held: this.dsp.heldLength, write: this.dsp.writeHead });
    return true;
  }
}

registerProcessor('dilid-pop', DilidPop);
