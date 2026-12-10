// vovov for Generate: the same VoxSynth the vox module's worklet runs (modules/vox/dsp/synth.ts), with notes that
// carry an AudioContext time so they land on Generate's clock to the sample. The block is rendered in pieces split
// at each timed note. Loaded through Vite's `?worker&url`, so its imports are bundled into one worklet module.
import { VoxSynth, type SynthControls } from '../../vocal/formant-synth/dsp/synth';
import type { StyleJson, VoiceParams } from '../../vocal/formant-synth/dsp/types';

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

export type TimedVoxMessage =
  | { type: 'style'; style: StyleJson }
  | { type: 'params'; values: Partial<VoiceParams> }
  | { type: 'controls'; values: Partial<SynthControls> }
  | { type: 'syllables'; list: string[]; own: boolean }
  | { type: 'on'; key: number; vel: number; at: number }
  | { type: 'off'; key: number; at: number }
  | { type: 'alloff' };

type Note = Extract<TimedVoxMessage, { type: 'on' | 'off' }>;

class TimedVox extends AudioWorkletProcessor {
  private synth = new VoxSynth(sampleRate);
  private due: { frame: number; m: Note }[] = [];
  private blocks = 0;
  private acc = 0;
  private accN = 0;
  private peak = 0;
  /** Busy time: milliseconds spent rendering per report, for the CPU readout. */
  private busy = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<TimedVoxMessage>) => {
      const m = e.data, s = this.synth;
      try {
        switch (m.type) {
          case 'style': s.setStyle(m.style); break;
          case 'params': s.setParams(m.values); break;
          case 'controls': s.setControls(m.values); break;
          case 'syllables': s.setSyllables(m.list); s.useOwnSyllables(m.own); break;
          case 'alloff': this.due = []; s.allOff(); break;
          case 'on': case 'off': {
            const frame = Math.max(currentFrame, Math.round(m.at * sampleRate));
            let i = this.due.length;
            while (i > 0 && this.due[i - 1]!.frame > frame) i--;
            this.due.splice(i, 0, { frame, m });
            break;
          }
        }
      } catch (err) {
        this.port.postMessage({ type: 'error', message: String(err) });
      }
    };
  }

  private apply(m: Note): void {
    try {
      if (m.type === 'on') this.synth.noteOn(m.key, m.vel); else this.synth.noteOff(m.key);
    } catch (err) {
      this.port.postMessage({ type: 'error', message: String(err) });
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const L = out[0], R = out[1] ?? new Float32Array(L.length);
    let done = 0;
    while (this.due.length && this.due[0]!.frame < currentFrame + L.length) {
      const at = Math.max(done, this.due[0]!.frame - currentFrame);
      if (at > done) { this.synth.process(L.subarray(done, at), R.subarray(done, at)); done = at; }
      this.apply(this.due.shift()!.m);
    }
    if (done < L.length) this.synth.process(L.subarray(done), R.subarray(done));
    if (typeof performance !== 'undefined') this.busy += performance.now() - t0;
    this.acc += this.synth.rms ** 2; this.accN++;
    this.peak = Math.max(this.peak, this.synth.peak);
    if (++this.blocks % 37 === 0) {
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.acc / this.accN), peak: this.peak, voices: this.synth.activeVoices, busyMs: this.busy, blocks: 37, frames: L.length });
      this.acc = 0; this.accN = 0; this.peak = 0; this.busy = 0;
    }
    return true;
  }
}

registerProcessor('vox-timed', TimedVox);
