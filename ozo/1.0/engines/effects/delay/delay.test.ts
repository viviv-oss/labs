import { describe, expect, it } from 'bun:test';
import { SYNC_LABELS } from '../core';
import { SR, cpuPercent, effectContract, finite, impulse, make, maxSecondDiff, maxed, noise, peak, rms, run, sine } from '../testkit';
import { DELAY } from './delay';

effectContract(DELAY);

const argmax = (x: Float32Array, from = 0, to = x.length): number => {
  let m = -1, k = from; for (let i = from; i < to; i++) if (Math.abs(x[i]!) > m) { m = Math.abs(x[i]!); k = i; } return k;
};
const energy = (x: Float32Array, from: number, to: number): number => { let s = 0; for (let i = from; i < to; i++) s += x[i]! ** 2; return s; };
const syncIndex = (label: string): number => SYNC_LABELS.indexOf(label) + 1;
const dry = { feedback: 0, wow: 0, flutter: 0 };

// Expected samples at 48 kHz: beats * 60 / bpm * 48000. The table's shape was drafted by the local model (qwen3:8b);
// every number it gave was wrong (it returned values near 1/80 of these), so all are recomputed from the formula.
const SYNC_VECTORS: { bpm: number; label: string; samples: number }[] = [
  { bpm: 120, label: '1/16', samples: 6000 }, { bpm: 120, label: '1/8', samples: 12000 }, { bpm: 120, label: '1/8.', samples: 18000 },
  { bpm: 120, label: '1/8T', samples: 8000 }, { bpm: 120, label: '1/4', samples: 24000 },
  { bpm: 174, label: '1/16', samples: 4138 }, { bpm: 174, label: '1/8', samples: 8276 }, { bpm: 174, label: '1/8.', samples: 12414 },
  { bpm: 174, label: '1/8T', samples: 5517 }, { bpm: 174, label: '1/4', samples: 16552 },
];

describe('delay', () => {
  it('the echo arrives at the set time, to the sample', () => {
    for (const ms of [1, 10, 250, 1000]) {
      const out = run(make(DELAY, { ...dry, time: ms }), impulse(SR * 1.2));
      expect(argmax(out.l)).toBe(Math.round(ms * 48));
      expect(argmax(out.r)).toBe(Math.round(ms * 48));
    }
  });

  it('synced time is right at 120 and 174 BPM', () => {
    for (const v of SYNC_VECTORS) {
      const d = make(DELAY, { ...dry, sync: syncIndex(v.label) });
      d.setTempo!(v.bpm); d.snap!();
      const out = run(d, impulse(SR));
      expect(Math.abs(argmax(out.l) - v.samples)).toBeLessThanOrEqual(1);
    }
  });

  it('a tempo change glides the synced time to the new length', () => {
    const d = make(DELAY, { ...dry, sync: syncIndex('1/4') });
    d.setTempo!(120); d.snap!();
    d.setTempo!(174);
    run(d, new Float32Array(SR)); // let the glide settle
    const x = impulse(SR); const out = run(d, x);
    expect(Math.abs(argmax(out.l) - 16552)).toBeLessThanOrEqual(1);
  });

  it('the right side follows the offset', () => {
    const out = run(make(DELAY, { ...dry, time: 100, offset: 50 }), impulse(SR));
    expect(argmax(out.l)).toBe(4800);
    expect(argmax(out.r)).toBe(7200);
  });

  it('ping-pong alternates sides', () => {
    const out = run(make(DELAY, { time: 100, feedback: 0.7, pingpong: 1, lowcut: 20, damp: 0 }), impulse(SR));
    const t = 4800, w = 200;
    const eL = (k: number) => energy(out.l, k * t - w, k * t + w), eR = (k: number) => energy(out.r, k * t - w, k * t + w);
    // Echo 1 on the left, 2 on the right, 3 on the left, 4 on the right.
    expect(eL(1)).toBeGreaterThan(100 * eR(1));
    expect(eR(2)).toBeGreaterThan(100 * eL(2));
    expect(eL(3)).toBeGreaterThan(100 * eR(3));
    expect(eR(4)).toBeGreaterThan(100 * eL(4));
  });

  it('feedback decays geometrically', () => {
    const fb = 0.5, t = 4800, w = 400;
    const out = run(make(DELAY, { time: 100, feedback: fb, lowcut: 20, damp: 0 }), impulse(SR * 2, 0.5));
    const amp = [1, 2, 3, 4, 5, 6].map((k) => Math.sqrt(energy(out.l, k * t - 10, k * t + w)));
    const ratios = amp.slice(1).map((a, i) => a / amp[i]!);
    for (const q of ratios) { expect(q).toBeGreaterThan(fb * 0.8); expect(q).toBeLessThan(fb * 1.02); }
    // Geometric: every repeat loses the same fraction (the loop filters are fixed, so the ratio is steady).
    for (const q of ratios.slice(1)) expect(Math.abs(q - ratios[1]!)).toBeLessThan(0.03);
  });

  it('feedback at 100% sustains but stays bounded (soft clipper in the loop)', () => {
    const d = make(DELAY, { time: 300, feedback: 1, wow: 0, flutter: 0 });
    const burst = noise(SR * 12, 0.9, 11); burst.fill(0, SR);
    const out = run(d, burst, burst.slice());
    expect(finite(out.l)).toBe(true);
    expect(peak(out.l)).toBeLessThan(2.1);
    expect(rms(out.l.subarray(SR * 10))).toBeGreaterThan(0.01); // still ringing 9 s after the burst
  });

  it('time changes glide like tape and do not click', () => {
    const d = make(DELAY, dry);
    const out = run(d, sine(SR * 2, 220, 0.5), undefined, (b) => { if (b === 200) d.setParam('time', 420); });
    expect(maxSecondDiff(out.l, SR / 2)).toBeLessThan(0.005); // 1% of the 0.5 amplitude
  });

  it('stepping feedback, filters, offset, sync, ping-pong and wobble mid-sine does not zip', () => {
    const steps: [string, number][] = [['feedback', 0.9], ['lowcut', 1500], ['damp', 1], ['offset', 30], ['sync', syncIndex('1/16T')], ['pingpong', 1], ['wow', 1], ['flutter', 1]];
    for (const [id, v] of steps) {
      const d = make(DELAY, { time: 100, feedback: 0.3 });
      const out = run(d, sine(SR * 2, 220, 0.5), undefined, (b) => { if (b === 400) d.setParam(id, v); });
      // Under 1% of the output amplitude (feedback and filter moves change the level, so measure against the output).
      for (const ch of [out.l, out.r]) expect(maxSecondDiff(ch, SR / 2)).toBeLessThan(0.01 * peak(ch.subarray(SR / 2)));
    }
  });

  it('wow and flutter move the echo pitch', () => {
    const x = sine(SR, 440, 0.5);
    const still = run(make(DELAY, { ...dry, time: 50 }), x).l;
    const wob = run(make(DELAY, { ...dry, time: 50, wow: 1, flutter: 1 }), x).l;
    let diff = 0; for (let i = SR / 2; i < SR; i++) diff += (still[i]! - wob[i]!) ** 2;
    expect(Math.sqrt(diff / (SR / 2))).toBeGreaterThan(0.05);
  });

  it('reset clears the line', () => {
    const d = make(DELAY, { time: 100, feedback: 0.8 });
    run(d, noise(SR, 0.5));
    d.reset();
    expect(peak(run(d, new Float32Array(SR)).l)).toBe(0);
  });

  it('reports CPU', () => {
    const def = cpuPercent(DELAY), max = cpuPercent(DELAY, maxed(DELAY));
    console.log(`CPU delay: ${def.toFixed(2)}% default, ${max.toFixed(2)}% max`);
    expect(Number.isFinite(max)).toBe(true); // wall-clock figure: printed for the README, not asserted (noisy on a busy machine)
  });
});
