import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { fit } from '../../synths/engine/types';
import { SR, effectContract, finite, noise, peak, run } from '../testkit';
import { tone } from './crushmeasure';
import { AF_MODELS, AF_ZDF, ANALOGFILTER, ANALOGFILTER_PRESETS, AnalogFilterDsp, afUses } from './analogfilter';
import { DRIVEFILTER, DriveFilterDsp } from './drivefilter';
import { FILTER } from './filter';
import { responseDb } from '../../fxpops/analog';

setDefaultTimeout(120_000);
effectContract(ANALOGFILTER);

function dsp(values: Record<string, number>): AnalogFilterDsp {
  const d = new AnalogFilterDsp(SR);
  for (const p of ANALOGFILTER.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}
function ir(values: Record<string, number>, n = SR / 2): Float32Array {
  const x = new Float32Array(n); x[0] = 0.02;
  return run(dsp(values), x).l;
}
const db = (a: number) => 20 * Math.log10(a + 1e-12);

describe('rezer (analog filters)', () => {
  it('has every drive-filter model plus the ZDF SVF, and a slope for the ladder', () => {
    expect([...AF_MODELS]).toEqual(['Ladder', 'SVF', 'Comb', 'Formant', 'ZDF SVF']);
    expect(afUses(0).has('slope')).toBe(true);
    expect(afUses(AF_ZDF).has('lfoDepth') && afUses(AF_ZDF).has('type')).toBe(true);
    for (let m = 0; m < AF_MODELS.length; m++) for (const id of ['cutoff', 'resonance', 'drive', 'mod']) expect(afUses(m).has(id)).toBe(true);
  });

  it('each drive-filter model sounds the same as the Drive filter effect with the same settings', () => {
    for (let model = 0; model < AF_ZDF; model++) {
      const a = ir({ model, cutoff: 700, resonance: 0.5, drive: 0, mod: 0, morph: 1.5 });
      const ref = new DriveFilterDsp(SR);
      const vals: Record<string, number> = { model, cutoff: 700, resonance: 0.5, drive: 0, envAmount: 0, morph: 1.5 };
      for (const p of DRIVEFILTER.params) ref.setParam(p.id, fit(p, vals[p.id] ?? p.default));
      ref.snap();
      const x = new Float32Array(SR / 2); x[0] = 0.02;
      const b = run(ref, x).l;
      let err = 0; for (let i = 0; i < a.length; i++) err = Math.max(err, Math.abs(a[i]! - b[i]!));
      expect(err).toBeLessThan(1e-6);
    }
  });

  it('the ZDF SVF model is the Filter effect (low-pass 24 dB), under the safety limit', () => {
    const a = ir({ model: AF_ZDF, type: 1, cutoff: 1000, resonance: 0.2, drive: 0 });
    const ref = FILTER.create(SR);
    const vals: Record<string, number> = { type: 1, cutoff: 1000, resonance: 0.2, drive: 0 };
    for (const p of FILTER.params) ref.setParam(p.id, fit(p, vals[p.id] ?? p.default));
    ref.snap?.();
    const x = new Float32Array(SR / 2); x[0] = 0.02;
    const b = run(ref, x).l;
    expect(Math.abs(db(tone(a, 4000)) - db(tone(b, 4000)))).toBeLessThan(0.1);
    // Driven hard with high resonance on loud noise, it stays under 0 dBFS.
    const y = run(dsp({ model: AF_ZDF, type: 0, resonance: 1, drive: 36, cutoff: 300 }), noise(SR, 1, 3), noise(SR, 1, 4));
    expect(finite(y.l) && Math.max(peak(y.l), peak(y.r)) <= 1).toBe(true);
  });

  it('the ladder slopes reach 6, 12, 18 and 24 dB per octave', () => {
    for (let slope = 0; slope < 4; slope++) {
      const y = ir({ model: 0, placement: 0, drive: 0, resonance: 0, cutoff: 500, slope, autoGain: 0 });
      expect(Math.abs(db(tone(y, 8000)) - db(tone(y, 4000)) + 6 * (slope + 1))).toBeLessThan(2.5);
    }
  });

  it('switching model mid-sound stays finite and clicks no more than a short dip', () => {
    const d = dsp({ model: 0 });
    const x = noise(SR, 0.3, 5), y = noise(SR, 0.3, 6);
    const l = x.slice(), r = y.slice();
    d.process(l.subarray(0, 12000), r.subarray(0, 12000), 12000);
    d.setParam('model', AF_ZDF);
    d.process(l.subarray(12000, 24000), r.subarray(12000, 24000), 12000);
    d.setParam('model', 1);
    d.process(l.subarray(24000), r.subarray(24000), SR - 24000);
    expect(finite(l) && finite(r)).toBe(true);
    expect(Math.max(peak(l), peak(r))).toBeLessThan(1);
  });

  it('the drawn curve matches the measured response at a few points', () => {
    const cases: Record<string, number>[] = [
      { model: 0, cutoff: 800, resonance: 0.2, drive: 0, slope: 3, placement: 0, autoGain: 0 },
      { model: 0, cutoff: 800, resonance: 0.2, drive: 0, slope: 1, placement: 0, autoGain: 0 },
      { model: 1, cutoff: 800, resonance: 0.3, drive: 0, morph: 0, placement: 0, autoGain: 0 },
      { model: AF_ZDF, cutoff: 800, resonance: 0.3, drive: 0, type: 3 },
      { model: AF_ZDF, cutoff: 800, resonance: 0.3, drive: 0, type: 5 },
    ];
    const fs = [200, 800, 3200];
    for (const c of cases) {
      const y = ir(c, SR);
      const drawn = responseDb({ ...c, output: 0 }, fs);
      for (let i = 0; i < fs.length; i++) {
        const measured = Math.max(-60, db((tone(y, fs[i]!) * y.length) / (2 * 0.02))); // the graph floors at -60 dB
        expect(Math.abs(measured - drawn[i]!)).toBeLessThan(3);
      }
    }
  });

  it('presets use real params in range, with a reason, and include the ZDF SVF and a ladder slope', () => {
    for (const p of ANALOGFILTER_PRESETS) {
      expect(p.why.length).toBeGreaterThan(20);
      for (const [id, v] of Object.entries(p.values)) {
        const spec = ANALOGFILTER.params.find((q) => q.id === id);
        expect(spec, `${p.name}: ${id}`).toBeDefined();
        expect(fit(spec!, v)).toBe(v);
      }
    }
    expect(ANALOGFILTER_PRESETS.some((p) => p.values.model === AF_ZDF)).toBe(true);
    expect(ANALOGFILTER_PRESETS.some((p) => p.values.slope !== undefined)).toBe(true);
  });
});
