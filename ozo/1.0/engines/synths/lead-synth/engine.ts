// Simple monophonic-leaning lead: two slightly detuned oscillators, bright filter bite, snappy amp.
// Labs greenfield for session/DAW lead lines — not a product port.
import { filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS, WAVE_TYPES } from './params';

export class LeadSynth extends PolyEngine {
  readonly id = 'lead-synth';
  readonly name = 'Lead';
  readonly params = PARAMS;
  readonly presets = PRESETS;

  constructor(voices = 6) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const wave = WAVE_TYPES[v['osc.wave']!] ?? 'sawtooth';
    const unison = v['osc.unison']!;
    const oscs: OscillatorNode[] = [];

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
      if (id === 'osc.unison') {
        oscs[0]?.detune.setTargetAtTime(-value, at, 0.01);
        oscs[1]?.detune.setTargetAtTime(value, at, 0.01);
      } else if (id === 'osc.wave') {
        const w = WAVE_TYPES[value] ?? 'sawtooth';
        for (const osc of oscs) osc.type = w;
      }
    });

    for (const cents of [-unison, unison]) {
      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(midiToHz(note + 12 * v['osc.oct']!), t);
      osc.detune.setValueAtTime(cents, t);
      const gain = ctx.createGain();
      gain.gain.value = 0.55;
      osc.connect(gain).connect(input);
      osc.start(t);
      oscs.push(osc);
    }
    return voice;
  }
}
