import { describe, expect, it, setDefaultTimeout } from 'bun:test';

// These run many seconds of oversampled audio; the machine is often loaded by other agents, so allow time.
setDefaultTimeout(120_000);
import { fit } from '../../synths/engine/types';
import { BLOCK, SR, effectContract, finite, make, maxSecondDiff, mean, noise, peak, run, sine } from '../testkit';
import { tone, zeroCrossHz } from './crushmeasure';
import { cpuTimePercent } from './distortmeasure';
import { DF_MODELS, DRIVEFILTER, DRIVEFILTER_PRESETS, DriveFilterDsp, type DriveFilterOptions, VOWELS, formantsAt, snapToNote } from './drivefilter';

effectContract(DRIVEFILTER);

function dsp(values: Record<string, number>, opts: DriveFilterOptions = {}): DriveFilterDsp {
  const d = new DriveFilterDsp(SR, opts);
  for (const p of DRIVEFILTER.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}
/** Impulse response (small, so the saturators stay linear). */
function ir(values: Record<string, number>, n = SR): Float32Array {
  const x = new Float32Array(n); x[0] = 0.02;
  return run(dsp(values), x).l;
}
/** Frequency of the largest response between lo and hi (Hz), scanned in 0.1% steps. */
function peakHz(y: Float32Array, lo: number, hi: number): number {
  let best = lo, m = -1;
  for (let f = lo; f <= hi; f *= 1.001) { const a = tone(y, f); if (a > m) { m = a; best = f; } }
  return best;
}

describe('drive filter', () => {
  it('stays bounded, finite and DC-free in every model and placement at max drive and resonance', () => {
    for (let model = 0; model < DF_MODELS.length; model++) for (const placement of [0, 1]) {
      for (const cutoff of [40, 1000, 18000]) {
        const v = { model, placement, drive: 36, resonance: 1, cutoff, envAmount: 2, morph: 2.5 };
        const y = run(dsp(v), noise(SR, 1, 9), noise(SR, 1, 10));
        expect(finite(y.l) && finite(y.r)).toBe(true);
        expect(Math.max(peak(y.l), peak(y.r))).toBeLessThan(1); // auto gain on: under 0 dBFS
        const raw = run(dsp({ ...v, autoGain: 0 }), noise(SR, 1, 9)).l;
        expect(finite(raw)).toBe(true);
        expect(peak(raw)).toBeLessThan(8);
      }
      const s = run(dsp({ model, placement, drive: 24, resonance: 0.6 }), sine(SR * 2, 110, 0.5)).l;
      expect(Math.abs(mean(s.subarray(SR)))).toBeLessThan(0.005);
    }
  });

  it('the ladder self-oscillates at full resonance, stays bounded, and its pitch tracks the cutoff', () => {
    const out: string[] = [];
    let worst = 0;
    for (const placement of [0, 1]) for (const cutoff of [110, 220, 440, 880, 1760, 3520]) {
      const x = new Float32Array(SR * 2); x.set(noise(2048, 0.2, 5));
      const y = run(dsp({ model: 0, placement, drive: 0, resonance: 1, cutoff, autoGain: 0 }), x).l;
      const tail = y.subarray(SR * 1.5);
      const hz = zeroCrossHz(tail), err = Math.abs(hz / cutoff - 1);
      worst = Math.max(worst, err);
      out.push(`${DF_MODELS[0]}/${placement ? 'Inside' : 'Pre'} ${cutoff} Hz -> ${hz.toFixed(1)} Hz (peak ${peak(tail).toFixed(2)})`);
      expect(peak(tail)).toBeGreaterThan(0.05); // still ringing: it self-oscillates
      expect(peak(y)).toBeLessThan(4);
    }
    console.log(`ladder self-oscillation: ${out.join('; ')}; worst pitch error ${(worst * 100).toFixed(2)}%`);
    expect(worst).toBeLessThan(0.04);
  });

  it('the ladder loses bass as resonance rises, like the hardware', () => {
    const lvl = (resonance: number): number => tone(run(dsp({ model: 0, placement: 0, drive: 0, resonance, cutoff: 2000, autoGain: 0 }), sine(SR, 100, 0.05)).l.subarray(SR / 2), 100);
    const drop = 20 * Math.log10(lvl(0.9) / lvl(0));
    console.log(`ladder pass band at 100 Hz, resonance 0.9 vs 0: ${drop.toFixed(1)} dB`);
    expect(drop).toBeLessThan(-2);
    expect(drop).toBeGreaterThan(-9);
  });

  it('ladder slope: each stage takes about 6 dB more per octave above the cutoff (Sub 37 style)', () => {
    const at = (slope: number) => { const y = ir({ model: 0, placement: 0, drive: 0, resonance: 0, cutoff: 500, slope, autoGain: 0 }); return 20 * Math.log10(tone(y, 8000) / tone(y, 4000)); };
    const per = [0, 1, 2, 3].map(at); // dB from 4 to 8 kHz: one octave, well above the 500 Hz cutoff
    for (let i = 0; i < 4; i++) expect(Math.abs(per[i]! + 6 * (i + 1))).toBeLessThan(2.5);
    // An unset slope is the 24 dB ladder it always was.
    expect(DRIVEFILTER.params.find((p) => p.id === 'slope')!.default).toBe(3);
  });

  it('the comb rings at its tuned pitch, and Note tuning snaps to the nearest note', () => {
    const out: string[] = [];
    for (const cutoff of [55, 110, 261.6, 440, 1000, 2500]) {
      const y = ir({ model: 2, placement: 0, drive: 0, resonance: 0.9, cutoff, autoGain: 0 });
      const hz = peakHz(y, cutoff * 0.93, cutoff * 1.07);
      out.push(`${cutoff} -> ${hz.toFixed(1)}`);
      expect(Math.abs(hz / fit(DRIVEFILTER.params[3]!, cutoff) - 1)).toBeLessThan(0.01);
    }
    console.log(`comb tuning (Hz set -> spectral peak): ${out.join(', ')}`);
    expect(snapToNote(450)).toBeCloseTo(440, 6);
    const y = ir({ model: 2, placement: 0, drive: 0, resonance: 0.9, cutoff: 450, tuning: 1, autoGain: 0 });
    expect(Math.abs(peakHz(y, 400, 480) / 440 - 1)).toBeLessThan(0.01);
  });

  it('the formant filter peaks near the vowel table frequencies', () => {
    const out: string[] = [];
    for (const [morph, vowel] of [[0, 'a'], [2, 'i'], [4, 'u']] as const) {
      const y = ir({ model: 3, placement: 0, drive: 0, resonance: 0.8, cutoff: 1000, morph, autoGain: 0 });
      const table = VOWELS.find((v) => v.name === vowel)!.f;
      const found = table.map((f) => peakHz(y, f * 0.88, f * 1.12));
      out.push(`${vowel}: ${table.map((f, i) => `${f}->${found[i]!.toFixed(0)}`).join(' ')}`);
      table.forEach((f, i) => expect(Math.abs(found[i]! / f - 1)).toBeLessThan(0.05));
    }
    console.log(`formant peaks (table -> measured): ${out.join('; ')}`);
    // Morph halfway between a and e glides in log frequency.
    expect(formantsAt(0.5).f[0]).toBeCloseTo(Math.sqrt(730 * 530), 6);
  });

  it('2x oversampling cuts the aliases of a driven 5 kHz sine', () => {
    const x = sine(SR, 5000, 0.5);
    const alias = (y: Float32Array): number => [3000, 7000, 13000, 17000].reduce((s, f) => s + tone(y.subarray(SR / 4), f) ** 2, 0);
    const out: string[] = [];
    for (const [model, placement] of [[0, 0], [0, 1], [1, 1], [3, 0]] as const) {
      const v = { model, placement, drive: 24, cutoff: 20000, resonance: 0, autoGain: 0 };
      const p1 = alias(run(dsp(v, { forceOs: 1 }), x).l), p2 = alias(run(dsp(v, { forceOs: 2 }), x).l);
      const db = 10 * Math.log10(p1 / p2);
      out.push(`${DF_MODELS[model]}/${placement ? 'Inside' : 'Pre'} ${db.toFixed(1)} dB`);
      expect(db).toBeGreaterThan(20);
    }
    console.log(`drive filter alias reduction at 2x (5 kHz sine, drive 24 dB, open filter): ${out.join(', ')}`);
  });

  it('drive and cutoff changes glide: no zipper, unlike an unsmoothed twin', () => {
    const x = sine(SR / 2, 110, 0.5);
    const z = (ms: number, model: number, id: string, from: number, to: number): { during: number; steady: number } => {
      const d = dsp({ model, drive: id === 'drive' ? from : 6, cutoff: id === 'cutoff' ? from : 1000, autoGain: 0, output: -6 }, { ms });
      const y = run(d, x, x, (b) => { if (b === 60) d.setParam(id, to); }).l;
      const during = maxSecondDiff(y.subarray(60 * BLOCK - 2, 60 * BLOCK + 2400));
      const steady = Math.max(maxSecondDiff(y.subarray(40 * BLOCK, 60 * BLOCK)), maxSecondDiff(y.subarray(150 * BLOCK)));
      return { during, steady };
    };
    const out: string[] = [];
    for (const model of [0, 1, 3]) for (const [id, from, to] of [['drive', 0, 24], ['cutoff', 300, 3000]] as const) {
      const s = z(20, model, id, from, to), u = z(0, model, id, from, to);
      out.push(`${DF_MODELS[model]} ${id}: ${s.during.toExponential(2)} (held ${s.steady.toExponential(2)}, unsmoothed ${u.during.toExponential(2)})`);
      expect(s.during).toBeLessThanOrEqual(s.steady + 0.01 * 0.5);
    }
    console.log(`drive filter zipper (max second difference): ${out.join('; ')}`);
  });

  it('reset clears the state', () => {
    for (let model = 0; model < DF_MODELS.length; model++) {
      const v = { model, drive: 12, resonance: 0.7 };
      const x = noise(8192, 0.5, 4);
      const f = dsp(v); run(f, noise(8192, 0.9, 11)); f.reset();
      expect(Array.from(run(f, x).l)).toEqual(Array.from(run(dsp(v), x).l));
    }
  });

  it('has 5-8 presets, each in range with a reason', () => {
    expect(DRIVEFILTER_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(DRIVEFILTER_PRESETS.length).toBeLessThanOrEqual(8);
    expect(new Set(DRIVEFILTER_PRESETS.map((p) => p.name)).size).toBe(DRIVEFILTER_PRESETS.length);
    for (const p of DRIVEFILTER_PRESETS) {
      expect(p.why.length).toBeGreaterThan(10);
      for (const [id, v] of Object.entries(p.values)) {
        const spec = DRIVEFILTER.params.find((s) => s.id === id);
        expect(spec).toBeDefined();
        expect(fit(spec!, v)).toBe(v);
      }
      const y = run(make(DRIVEFILTER, p.values), noise(SR / 2, 0.9, 2));
      expect(finite(y.l)).toBe(true);
      expect(peak(y.l)).toBeLessThan(1);
    }
  });

  it('prints CPU per model at defaults and at max', () => {
    const rows: string[] = [];
    for (let model = 0; model < DF_MODELS.length; model++) {
      const max = { model, drive: 36, resonance: 1, envAmount: 4, morph: 2.5 };
      rows.push(`${DF_MODELS[model]} ${cpuTimePercent(DRIVEFILTER, { model }).toFixed(2)}% / ${cpuTimePercent(DRIVEFILTER, max).toFixed(2)}%`);
    }
    console.log(`drive filter CPU (process time, % of one core, default / max): ${rows.join(', ')}`);
  });
});
