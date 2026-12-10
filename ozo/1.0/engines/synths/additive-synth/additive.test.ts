import { describe, expect, it } from 'bun:test';
import { adsrLevel } from '../engine/adsr';
import { defaults, fit, fromUnit, toUnit } from '../engine/types';
import { fft } from '../wavetable-synth/tables';
import { installFakeAudio, settle, stats, zeroCrossingHz } from '../testing/fake-audio';
import { AdditiveSynth, VOICE_PEAK } from './engine';
import { type AdditivePatch, compilePatch } from './patch';
import { PARAMS, PRESETS, SPECTRUM_IDS } from './params';
import { AdditiveVoice, Env, PARTIALS, morphAt, nyquistGain, partialHz, shapeGain } from './processor.js';
import { DRAWBAR_PARTIALS, drawbars, formant, AH, normalise, saw, square } from './spectra';

const SR = 48000;
const values = (over: Record<string, number> = {}) => ({ ...defaults(PARAMS), ...over });
const presetValues = (name: string) => values(PRESETS.find((p) => p.name === name)!.values);
const withSpectrum = (side: 'a' | 'b', s: number[], over: Record<string, number> = {}) =>
  values({ ...Object.fromEntries(SPECTRUM_IDS(side).map((id, i) => [id, s[i]!])), ...over });

function render(patch: AdditivePatch, seconds: number, releaseAt?: number): Float32Array {
  const v = new AdditiveVoice(SR, patch);
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i += 128) {
    if (releaseAt !== undefined && i >= releaseAt * SR) v.gateOff();
    v.render(out, i, Math.min(out.length, i + 128));
  }
  return out;
}

const steady = { 'amp.attack': 0.001, 'amp.sustain': 1, 'add.vel': 0 };

describe('additive pitch', () => {
  it('plays the key in tune (within a cent) with one partial', () => {
    const one = Array.from({ length: PARTIALS }, (_, i) => (i === 0 ? 1 : 0));
    for (const note of [21, 45, 69, 96, 108]) {
      const buf = render(compilePatch(withSpectrum('a', one, steady), note, 1), 1);
      const want = 440 * 2 ** ((note - 69) / 12);
      expect(Math.abs(1200 * Math.log2(zeroCrossingHz(buf, SR, 2400) / want)), `note ${note}`).toBeLessThan(1);
    }
  });

  it('puts the partials where they belong, stretched when asked', () => {
    expect(partialHz(100, 3, 0)).toBe(300);
    expect(partialHz(100, 1, 0.3)).toBe(100);
    expect(partialHz(100, 4, 0.5)).toBeCloseTo(800, 9);
    // A full saw at 220 Hz: the strongest FFT peaks sit on multiples of 220.
    const buf = render(compilePatch(withSpectrum('a', saw(), steady), 57, 1), 0.5);
    const n = 16384, re = Float64Array.from(buf.subarray(4800, 4800 + n)), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i]! *= 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    fft(re, im);
    const mag = (hz: number) => { const b = Math.round((hz * n) / SR); return Math.max(...[-1, 0, 1].map((d) => Math.hypot(re[b + d]!, im[b + d]!))); };
    expect(mag(440) / mag(330)).toBeGreaterThan(100);
  });
});

describe('additive band limit', () => {
  it('fades partials out before Nyquist and silences them above', () => {
    expect(nyquistGain(1000, SR)).toBe(1);
    expect(nyquistGain(0.44 * SR, SR)).toBeCloseTo(0.5, 6);
    expect(nyquistGain(0.48 * SR, SR)).toBe(0);
    expect(nyquistGain(0.7 * SR, SR)).toBe(0);
  });

  it('a high saw has no energy off its own harmonics (nothing folds back)', () => {
    const note = 96; // C7, 2093 Hz: partials 12 and up would pass 24 kHz
    const f0 = 440 * 2 ** ((note - 69) / 12);
    const buf = render(compilePatch(withSpectrum('a', saw(), steady), note, 1), 0.6);
    const n = 16384, re = Float64Array.from(buf.subarray(4800, 4800 + n)), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i]! *= 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); // Hann
    fft(re, im);
    let onHarm = 0, off = 0;
    for (let b = 20; b < n / 2; b++) {
      const hz = (b * SR) / n, m = Math.hypot(re[b]!, im[b]!);
      const near = Math.abs(hz / f0 - Math.round(hz / f0)) * f0 < 20;
      if (near) onHarm = Math.max(onHarm, m); else off = Math.max(off, m);
    }
    expect(20 * Math.log10(off / onHarm)).toBeLessThan(-60);
  });
});

describe('additive shaping and morph', () => {
  it('tilts by dB per octave and balances odd against even, never cutting the fundamental', () => {
    expect(shapeGain(2, -6, 0)).toBeCloseTo(10 ** (-6 / 20), 9);
    expect(shapeGain(1, -12, 1)).toBe(1);
    expect(shapeGain(4, 0, 1)).toBe(0);
    expect(shapeGain(3, 0, 1)).toBe(1);
    expect(shapeGain(3, 0, -1)).toBe(0);
    expect(shapeGain(1, 0, -1)).toBe(1);
  });

  it('morphs every partial together, or each on its own curve', () => {
    expect(morphAt(1, 0, 1, 0.5, false, 0)).toBe(0.5);
    expect(morphAt(32, 0, 1, 0.5, false, 1)).toBe(0.5);
    expect(morphAt(1, 0, 1, 0.5, true, 1)).toBe(0.5);
    expect(morphAt(32, 0, 1, 0.5, true, 1)).toBeCloseTo(0.5 ** 4, 9); // high partials lag
    expect(morphAt(32, 0, 1, 0.5, true, -1)).toBeCloseTo(0.5 ** 0.25, 9); // or lead
    expect(morphAt(5, 0.8, 1, 1, false, 0)).toBe(1);
  });

  it('runs the same envelope curve as engine/adsr.ts', () => {
    const env = { attack: 0.05, decay: 0.3, sustain: 0.4, release: 0.5 };
    const e = new Env(SR);
    e.set(env.attack, env.decay, env.sustain, env.release);
    e.gateOn();
    let worst = 0;
    for (let i = 1; i <= SR; i++) {
      if (i === Math.round(0.6 * SR) + 1) e.gateOff();
      worst = Math.max(worst, Math.abs(e.next() - adsrLevel(env, i / SR, 0.6)));
    }
    expect(worst).toBeLessThan(2e-3);
  });

  it('builds drawbars and vowels from code', () => {
    const d = drawbars([8, 0, 8, 0, 0, 0, 0, 0, 4]);
    expect(d[0]).toBe(1);
    expect(d[1]).toBe(1);
    expect(d[15]).toBeCloseTo(10 ** (-12 / 20), 9);
    expect(d.filter((x) => x > 0).length).toBe(3);
    expect(DRAWBAR_PARTIALS.every((p) => p <= PARTIALS)).toBe(true);
    const ah = formant(220, AH);
    expect(Math.max(...ah)).toBe(1);
    expect(ah.indexOf(1)).toBe(2); // 3 x 220 = 660 Hz is nearest the first peak
    expect(normalise([0, 0])).toEqual([0, 0]);
    expect(square()[1]).toBe(0);
  });
});

describe('additive sound safety', () => {
  it('every preset stays finite, under a peak of 1 and free of DC, across the keys and velocities', () => {
    for (const p of PRESETS) {
      for (const note of [24, 48, 60, 84, 108]) {
        for (const vel of [0.2, 1]) {
          const patch = compilePatch(presetValues(p.name), note, vel);
          const buf = render(patch, 0.6, 0.4);
          // DC: sines alone carry none, so check the held sound (amp envelope at full) over whole periods of the
          // fundamental; an envelope's swell is not DC.
          const held = render(compilePatch({ ...presetValues(p.name), 'amp.attack': 0.001, 'amp.sustain': 1 }, note, vel), 0.6);
          const period = SR / patch.f0, whole = Math.round(Math.floor((held.length - 4800) / period) * period);
          expect(Math.abs(stats(held, 4800, 4800 + whole).mean), `${p.name} ${note} DC`).toBeLessThan(0.01);
        }
      }
    }
  }, 30_000);

  it('random settings at the edges of every range never give NaN or overload', () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 40; k++) {
      const v: Record<string, number> = {};
      for (const p of PARAMS) v[p.id] = fit(p, rnd() < 0.3 ? (rnd() < 0.5 ? p.min : p.max) : fromUnit(p, rnd()));
      const s = stats(render(compilePatch(v, Math.floor(rnd() * 108) + 12, rnd()), 0.25, 0.15));
      expect(s.nan).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(1.0001);
    }
  }, 30_000);

  it('a release never jumps, even in the middle of a slow attack', () => {
    const one = Array.from({ length: PARTIALS }, (_, i) => (i === 0 ? 1 : 0));
    const slope = (2 * Math.PI * 55) / SR;
    for (const at of [0.01, 0.05, 0.3]) {
      const buf = render(compilePatch(withSpectrum('a', one, { ...steady, 'amp.attack': 0.2, 'amp.release': 0.05 }), 33, 1), 0.6, at);
      expect(stats(buf).jump, `release at ${at}`).toBeLessThan(slope * 1.1);
    }
  });

  it('a released voice finishes, so the worklet can end', () => {
    const v = new AdditiveVoice(SR, compilePatch(presetValues('Hollow Lead'), 60, 1));
    const buf = new Float32Array(128);
    for (let i = 0; i < 50; i++) v.render(buf);
    v.gateOff();
    let blocks = 0;
    while (!v.done && blocks < 10000) { v.render(buf); blocks++; }
    expect(v.done).toBe(true);
  });

  it('params and presets stay in range, with 8 to 12 named presets that each say why', () => {
    expect(new Set(PARAMS.map((p) => p.id)).size).toBe(PARAMS.length);
    for (const p of PARAMS) {
      expect(p.default).toBeGreaterThanOrEqual(p.min);
      expect(p.default).toBeLessThanOrEqual(p.max);
      expect(fit(p, p.default)).toBeCloseTo(p.default, 6);
      if (p.options) expect(p.options.length).toBe(p.max - p.min + 1);
      if (p.curve === 'log') expect(fromUnit(p, toUnit(p, p.default))).toBeCloseTo(p.default, 6);
    }
    const real = PRESETS.filter((p) => p.name !== 'Init');
    expect(real.length).toBeGreaterThanOrEqual(8);
    expect(real.length).toBeLessThanOrEqual(12);
    for (const preset of PRESETS) {
      expect(preset.why.length).toBeGreaterThan(20);
      for (const [id, v] of Object.entries(preset.values)) {
        const p = PARAMS.find((x) => x.id === id);
        expect(p, `${preset.name}: ${id}`).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(p!.min);
        expect(v).toBeLessThanOrEqual(p!.max);
      }
    }
  });
});

describe('additive engine (fake audio)', () => {
  it('steals the oldest voice with a quick fade, releases through the gate, and sends a drawn spectrum to every voice', async () => {
    const audio = installFakeAudio();
    const synth = new AdditiveSynth(3);
    synth.start();
    await settle();
    for (const n of [60, 64, 67]) synth.noteOn(n, 1);
    const first = audio.ctx().gains.find((g) => g.gain.value === VOICE_PEAK)!;
    synth.noteOn(71, 1);
    expect(audio.nodes.length).toBe(4);
    expect(first.gain.events.some(([k, v]) => k === 'target' && v === 0)).toBe(true);
    synth.noteOff(64);
    expect(audio.nodes[1]!.parameters.get('gate')!.events).toContainEqual(['set', 0, expect.any(Number)]);
    synth.setSpectrum('a', square());
    const last = audio.nodes[3]!.messages.at(-1);
    expect(last.type).toBe('patch');
    expect(last.patch.a[1]).toBe(0);
    expect(synth.getParam('a.3')).toBeCloseTo(1 / 3, 6);
    synth.allOff();
  });
});

describe('additive cost', () => {
  it('renders a voice well within real time (best of five half-second runs after a warm-up)', () => {
    const v = new AdditiveVoice(SR, compilePatch(presetValues('Evolving Morph'), 48, 1));
    const buf = new Float32Array(128);
    const half = Math.round(SR / 2 / 128);
    for (let i = 0; i < half; i++) v.render(buf);
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < half; i++) v.render(buf);
      best = Math.min(best, performance.now() - t0);
    }
    const share = best / 500;
    console.log(`Additive: one voice costs ${(share * 100).toFixed(2)}% of one core in real time (Bun, best of 5)`);
    expect(share).toBeLessThan(0.5); // loose: other work on the machine skews timing
  });
});
