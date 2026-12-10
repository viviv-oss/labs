import { describe, expect, it } from 'bun:test';
import { pad } from './pad';
import { pops } from '../pops/registry';
import '../pops/index';

describe('the built-in pops', () => {
  it('are registered with stable ids', () => {
    const ids = pops.all().map((p) => p.id);
    expect(ids).toContain('dusud-binaural');
    expect(ids).toContain('dilid');
  });
});

describe('dilid pad', () => {
  it('maps speed, smear and pitch both ways', () => {
    for (const s of [0.25, 0.5, 1, 2, 4]) expect(pad.speedTo(pad.speedFrom(s))).toBeCloseTo(s, 9);
    for (const s of [8, 100, 1000]) expect(pad.smearTo(pad.smearFrom(s))).toBeCloseTo(s, 6);
    expect(pad.speedFrom(1)).toBeCloseTo(0.5); expect(pad.pitchTo(0.5)).toBe(0);
    expect(pad.pitchTo(1)).toBe(12); expect(pad.pitchFrom(-12)).toBe(0);
  });
});
