// Simple stereo-ish pad: two detuned oscillators into a soft low-pass and long amp/filter envelopes.
// Labs greenfield for session/DAW pad tracks — not a product port.
import { cutNow, filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS, WAVE_TYPES } from './params';

export class PadSynth extends PolyEngine {
  readonly id = 'pad-synth';
  readonly name = 'Pad';
  readonly params = PARAMS;
  readonly presets = PRESETS;

  constructor(voices = 8) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const wave = WAVE_TYPES[v['osc.wave']!] ?? 'sawtooth';
    const detune = v['osc.detune']!;
    const oscs: OscillatorNode[] = [];
    const gains: GainNode[] = [];

    const { input, voice } = filterAmpVoice(ctx, dest, {
      cutoff: v['filter.cutoff']!,
      res: v['filter.res']!,
      envOct: v['filter.env']!,
      amp: this.env('amp'),
      filt: this.env('filt'),
      velocity,
    }, t, (at) => {
      for (const osc of oscs) {
        try { osc.stop(at); } catch { /* already stopped */ }
      }
    }, (id, value, at) => {
      if (id === 'osc.detune') {
        oscs[0]?.detune.setTargetAtTime(-value, at, 0.02);
        oscs[1]?.detune.setTargetAtTime(value, at, 0.02);
      } else if (id === 'osc.wave') {
        const w = WAVE_TYPES[value] ?? 'sawtooth';
        for (const osc of oscs) osc.type = w;
      }
    });

    for (const cents of [-detune, detune]) {
      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(midiToHz(note), t);
      osc.detune.setValueAtTime(cents, t);
      const gain = ctx.createGain();
      gain.gain.value = 0.5;
      osc.connect(gain).connect(input);
      osc.start(t);
      oscs.push(osc);
      gains.push(gain);
    }
    const prev = voice.disconnect?.bind(voice);
    voice.disconnect = () => {
      cutNow([...oscs, ...gains]);
      prev?.();
    };
    return voice;
  }
}
