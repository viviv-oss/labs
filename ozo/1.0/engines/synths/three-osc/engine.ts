// Three-oscillator subtractive synth: three OscillatorNodes (wave, octave, fine, level) into a resonant
// low-pass with its own envelope, then amp. No worklet — Web Audio oscillators are band-limited enough.
import { BendGroup } from '../engine/bend';
import { filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS, WAVE_TYPES } from './params';

export class ThreeOscSynth extends PolyEngine {
  readonly id = 'three-osc';
  readonly name = 'Three-osc';
  readonly params = PARAMS;
  readonly presets = PRESETS;
  readonly bend = new BendGroup();

  constructor(voices = 12) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  pitchBend(semitones: number): void { this.bend.set(semitones, this.context?.currentTime ?? 0); }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const oscs: { osc: OscillatorNode; gain: GainNode; n: number }[] = [];
    const bent = (n: number, semis: number) => this.values[`osc${n}.fine`]! + semis * 100;
    const unfollow = this.bend.follow((semis, at) => {
      for (const o of oscs) o.osc.detune.setTargetAtTime(bent(o.n, semis), at, 0.005);
    });
    const { input, voice } = filterAmpVoice(ctx, dest, {
      cutoff: v['filter.cutoff']!,
      res: v['filter.res']!,
      envOct: v['filter.env']!,
      amp: this.env('amp'),
      filt: this.env('filt'),
      velocity,
    }, t, (at) => {
      unfollow();
      for (const o of oscs) {
        try { o.osc.stop(at); } catch { /* already stopped */ }
      }
    }, (id, value, at) => {
      const m = /^osc(\d)\.(\w+)$/.exec(id);
      const o = m && oscs.find((x) => x.n === Number(m[1]));
      if (!o || !m) return;
      if (m[2] === 'level') o.gain.gain.setTargetAtTime(value, at, 0.01);
      else if (m[2] === 'fine') o.osc.detune.setTargetAtTime(value + this.bend.semis * 100, at, 0.01);
      else if (m[2] === 'oct') o.osc.frequency.setTargetAtTime(midiToHz(note + 12 * value), at, 0.005);
      else if (m[2] === 'wave') o.osc.type = WAVE_TYPES[value] ?? 'sawtooth';
    });
    for (const n of [1, 2, 3]) {
      const level = v[`osc${n}.level`]!;
      const osc = ctx.createOscillator();
      osc.type = WAVE_TYPES[v[`osc${n}.wave`]!] ?? 'sawtooth';
      osc.frequency.value = midiToHz(note + 12 * v[`osc${n}.oct`]!);
      osc.detune.value = bent(n, this.bend.semis);
      const gain = ctx.createGain();
      gain.gain.value = level;
      osc.connect(gain).connect(input);
      osc.start(t);
      oscs.push({ osc, gain, n });
    }
    return voice;
  }
}
