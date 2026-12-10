import { describe, expect, it } from 'bun:test';
import { FILTER } from './filter';
import { SR, cpuPercent, effectContract, finite, make, maxSecondDiff, maxed, noise, peak, rms, run, sine } from '../testkit';

effectContract(FILTER);

/** Steady-state gain in dB of the filter at `hz` (sine in, rms out / rms in, after settling). */
function gainDb(values: Record<string, number>, hz: number): number {
  const x = sine(SR / 2, hz, 0.1);
  const o = run(make(FILTER, values), x).l;
  return 20 * Math.log10(rms(o.subarray(SR / 4)) / rms(x.subarray(SR / 4)));
}

describe('filter', () => {
  it('LP12 is -3 dB at cutoff and falls about 12 dB/oct; LP24 about 24 dB/oct', () => {
    const lp12 = { type: 0, cutoff: 1000, resonance: 0 }, lp24 = { type: 1, cutoff: 1000, resonance: 0 };
    const at = (v: Record<string, number>, f: number) => gainDb(v, f);
    const p12 = at(lp12, 1000), p24 = at(lp24, 1000);
    const s12 = at(lp12, 4000) - at(lp12, 8000), s24 = at(lp24, 4000) - at(lp24, 8000);
    console.log(`filter: LP12 ${p12.toFixed(2)} dB at fc, slope ${s12.toFixed(1)} dB/oct; LP24 ${p24.toFixed(2)} dB at fc, slope ${s24.toFixed(1)} dB/oct`);
    expect(Math.abs(p12 + 3)).toBeLessThan(0.5);
    expect(Math.abs(p24 + 6)).toBeLessThan(0.7);
    expect(Math.abs(at(lp12, 100))).toBeLessThan(0.2);
    expect(s12).toBeGreaterThan(10); expect(s12).toBeLessThan(16);
    expect(s24).toBeGreaterThan(21); expect(s24).toBeLessThan(30);
    // HP mirrors it.
    expect(Math.abs(gainDb({ type: 2, cutoff: 1000, resonance: 0 }, 1000) + 3)).toBeLessThan(0.5);
    expect(gainDb({ type: 3, cutoff: 1000, resonance: 0 }, 250)).toBeLessThan(-40);
  });

  it('band-pass is unity at the centre, notch removes it, peak lifts it 12 dB', () => {
    expect(Math.abs(gainDb({ type: 4, cutoff: 1000 }, 1000))).toBeLessThan(0.5);
    expect(gainDb({ type: 5, cutoff: 1000 }, 1000)).toBeLessThan(-30);
    expect(Math.abs(gainDb({ type: 6, cutoff: 1000 }, 1000) - 12)).toBeLessThan(0.5);
  });

  it('full resonance with loud noise stays bounded in every type, and dies away', () => {
    for (let type = 0; type < 7; type++) {
      for (const cutoff of [40, 1000, 18000]) {
        const d = make(FILTER, { type, cutoff, resonance: 1, drive: 24 });
        const o = run(d, noise(SR * 2, 0.9, 5 + type));
        expect(finite(o.l)).toBe(true);
        expect(peak(o.l)).toBeLessThan(6);
        const tail = run(d, new Float32Array(SR * 2));
        expect(peak(tail.l.subarray(SR * 1.5))).toBeLessThan(1e-3);
      }
    }
  });

  it('a cutoff step mid-sine does not zipper', () => {
    const x = sine(SR, 200, 0.3);
    const held = (cut: number) => maxSecondDiff(run(make(FILTER, { cutoff: cut }), x).l.subarray(SR / 4));
    const ref = Math.max(held(300), held(5000));
    const d = make(FILTER, { cutoff: 300 });
    const o = run(d, x, x.slice(), (b) => { if (b === 150) d.setParam('cutoff', 5000); });
    expect(maxSecondDiff(o.l.subarray(SR / 4)) - ref).toBeLessThan(0.01 * 0.3);
  });

  it('square and S&H LFOs move the cutoff without clicks; a type switch is ducked', () => {
    const x = sine(SR * 2, 200, 0.3);
    const ref = maxSecondDiff(run(make(FILTER, { cutoff: 5000 }), x).l.subarray(SR / 4));
    for (const shape of [2, 3]) {
      const o = run(make(FILTER, { cutoff: 400, lfoDepth: 3, lfoRate: 4, lfoShape: shape }), x).l;
      expect(maxSecondDiff(o.subarray(SR / 4)) - ref).toBeLessThan(0.01 * 0.3);
    }
    const d = make(FILTER, { cutoff: 2000 });
    const o = run(d, x, x.slice(), (b) => { if (b === 150) d.setParam('type', 2); });
    expect(maxSecondDiff(o.l.subarray(SR / 4)) - ref).toBeLessThan(0.01 * 0.3);
  });

  it('the envelope follower opens the filter on loud input', () => {
    const quiet = gainDb({ cutoff: 300, envAmount: 4, envAttack: 1 }, 2000);
    const shut = gainDb({ cutoff: 300 }, 2000);
    expect(quiet - shut).toBeGreaterThan(6);
  });

  it('synced LFO follows the tempo', () => {
    // 1/4 at 120 BPM = 2 Hz; with depth the output level of a 2 kHz sine through a 1 kHz LP swings twice a second.
    const d = make(FILTER, { cutoff: 1000, lfoDepth: 2, lfoSync: 9 /* 1/4 */ });
    d.setTempo?.(120);
    const o = run(d, sine(SR * 2, 2000, 0.3)).l;
    const env: number[] = [];
    for (let i = 0; i < o.length; i += SR / 20) env.push(rms(o.subarray(i, i + SR / 20)));
    let peaks = 0;
    for (let i = 1; i < env.length - 1; i++) if (env[i]! > env[i - 1]! && env[i]! >= env[i + 1]!) peaks++;
    expect(peaks).toBe(4);
  });

  it('prints CPU', () => {
    console.log(`filter CPU default: ${cpuPercent(FILTER).toFixed(2)}%, max: ${cpuPercent(FILTER, maxed(FILTER)).toFixed(2)}%`);
  });
});
