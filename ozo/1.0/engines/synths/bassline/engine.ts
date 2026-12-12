// Resonant bassline: saw or square into a 24 dB low-pass (two biquads), a decay envelope, and an accent
// that opens the filter and lifts the level. Descriptive labs engine — not a product port, no trademarked name.
import { cutNow, filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS } from './params';

export class BasslineSynth extends PolyEngine {
  readonly id = 'bassline';
  readonly name = 'Bassline';
  readonly params = PARAMS;
  readonly presets = PRESETS;

  constructor(voices = 4) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const accented = velocity >= 0.75;
    const accent = accented ? v['env.accent']! : 0;
    const osc = ctx.createOscillator();
    osc.type = v['osc.wave']! >= 1 ? 'square' : 'sawtooth';
    osc.frequency.setValueAtTime(midiToHz(note), t);
    osc.detune.setValueAtTime(v['osc.tune']!, t);

    const cutoff = v['filter.cutoff']!;
    const res = v['filter.res']!;
    const slope = ctx.createBiquadFilter();
    slope.type = 'lowpass';
    slope.frequency.setValueAtTime(cutoff, t);
    slope.Q.setValueAtTime(res, t);

    const filt = {
      attack: 0.001,
      decay: Math.max(0.01, v['env.decay']! * (accented ? 0.65 : 1)),
      sustain: 0,
      release: 0.02,
    };
    const { input, voice } = filterAmpVoice(ctx, dest, {
      cutoff,
      res,
      envOct: v['filter.env']! + accent * 3,
      amp: this.env('amp'),
      filt,
      velocity: Math.min(1, velocity * (1 + accent * 0.35)),
    }, t, (at) => {
      try { osc.stop(at); } catch { /* already stopped */ }
      const ms = Math.max(0, (at - ctx.currentTime) * 1000) + 30;
      setTimeout(() => { try { osc.disconnect(); slope.disconnect(); } catch { /* */ } }, ms);
    }, (id, value, at) => {
      if (id === 'filter.cutoff') slope.frequency.setTargetAtTime(value, at, 0.01);
      else if (id === 'filter.res') slope.Q.setTargetAtTime(value, at, 0.01);
      else if (id === 'osc.tune') osc.detune.setTargetAtTime(value, at, 0.01);
      else if (id === 'osc.wave') osc.type = value >= 1 ? 'square' : 'sawtooth';
    });

    osc.connect(slope);
    slope.connect(input);
    osc.start(t);
    const prev = voice.disconnect?.bind(voice);
    voice.disconnect = () => {
      cutNow([osc, slope]);
      prev?.();
    };
    return voice;
  }
}
