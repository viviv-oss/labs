import { describe, expect, it } from 'bun:test';
import { SR, effectContract, finite, make, noise, peak, rms, run, sine } from '../testkit';
import { OTT } from './ott';

effectContract(OTT);

describe('ott', () => {
  it('leaves the signal largely alone at amount 0', () => {
    const input = sine(SR, 440, 0.4);
    const out = run(make(OTT, { amount: 0, output: 0 }), input);
    expect(finite(out.l)).toBe(true);
    expect(Math.abs(rms(out.l) - rms(input)) / rms(input)).toBeLessThan(0.08);
  });

  it('amount > 0 changes dynamics on noisy input', () => {
    const input = noise(SR, 0.6, 7);
    const dry = run(make(OTT, { amount: 0, output: 0 }), input);
    const wet = run(make(OTT, { amount: 1, time: 20, output: 0 }), input);
    expect(finite(wet.l)).toBe(true);
    // Upward lift + downward squash → different peak/rms relationship than dry.
    expect(Math.abs(peak(wet.l) - peak(dry.l))).toBeGreaterThan(0.01);
  });

  it('output gain scales the result', () => {
    const input = sine(SR, 220, 0.3);
    const unity = run(make(OTT, { amount: 0.3, output: 0 }), input);
    const plus = run(make(OTT, { amount: 0.3, output: 6 }), input);
    expect(rms(plus.l)).toBeGreaterThan(rms(unity.l) * 1.5);
  });
});
