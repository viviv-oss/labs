// The vox AudioWorklet processor: a thin shell around VoxSynth (dsp/synth.ts), which does all the DSP. The engine
// (engine.ts) loads this file through Vite's `?worker&url`, so its imports are bundled into one worklet module.
// Messages in: style, params, controls, syllables, pad, on, off, alloff. Out: a level report about 10 times a second.
import { VoxSynth } from './dsp/synth';
import type { StyleJson, VoiceParams } from './dsp/types';
import type { SynthControls } from './dsp/synth';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

export type VoxMessage =
  | { type: 'style'; style: StyleJson }
  | { type: 'params'; values: Partial<VoiceParams> }
  | { type: 'controls'; values: Partial<SynthControls> }
  | { type: 'syllables'; list: string[]; own: boolean }
  | { type: 'pad'; F: number[] | null }
  | { type: 'on'; key: number; vel: number }
  | { type: 'off'; key: number }
  | { type: 'alloff' }
  | { type: 'bend'; semis: number };

class VoxProcessor extends AudioWorkletProcessor {
  private synth = new VoxSynth(sampleRate);
  private blocks = 0;
  private acc = 0;
  private accN = 0;
  private peak = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<VoxMessage>) => {
      const m = e.data, s = this.synth;
      try {
        switch (m.type) {
          case 'style': s.setStyle(m.style); break;
          case 'params': s.setParams(m.values); break;
          case 'controls': s.setControls(m.values); break;
          case 'syllables': s.setSyllables(m.list); s.useOwnSyllables(m.own); break;
          case 'pad': s.setPad(m.F); s.useOwnSyllables(true); break;
          case 'on': s.noteOn(m.key, m.vel); break;
          case 'off': s.noteOff(m.key); break;
          case 'alloff': s.allOff(); break;
          case 'bend': s.setBend(m.semis); break;
        }
      } catch (err) {
        this.port.postMessage({ type: 'error', message: String(err) });
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const L = out[0], R = out[1] ?? new Float32Array(L.length);
    this.synth.process(L, R);
    this.acc += this.synth.rms ** 2; this.accN++;
    this.peak = Math.max(this.peak, this.synth.peak);
    if (++this.blocks % 37 === 0) {
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.acc / this.accN), peak: this.peak, voices: this.synth.activeVoices });
      this.acc = 0; this.accN = 0; this.peak = 0;
    }
    return true;
  }
}

registerProcessor('vox-synth', VoxProcessor);
