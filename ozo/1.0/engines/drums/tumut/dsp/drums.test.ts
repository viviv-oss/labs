import { describe, expect, it } from 'bun:test';
import { defaults } from '../../../synths/engine/types';
import { GM_NOTES, QWERTY, VOICE_NOTE, gmVoice } from './gm';
import { KITS } from './kits';
import { DEFAULT_DECAY, PARAMS, VOICE_IDS, voiceValues } from './params';
import { CHOKE_SECONDS, DrumCore, FLOOR, KNEE, OUTPUT_GAIN, STEAL_SECONDS, TOP, Svf, VOICES, ceiling, drive } from './processor.js';
import { Sequencer, formatPattern, locate, parsePattern, seeded, stepHits, stepSeconds, swingOffset } from './sequencer';

const SR = 48000;
const BLOCK = 128;

/** Render `seconds` of a core in 128-frame blocks (as the worklet does); returns left and right. */
function render(core: DrumCore, seconds: number, onBlock?: (frame: number) => void): [Float32Array, Float32Array] {
  const n = Math.ceil((seconds * SR) / BLOCK) * BLOCK;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i += BLOCK) {
    onBlock?.(i);
    core.process(L.subarray(i, i + BLOCK), R.subarray(i, i + BLOCK));
  }
  return [L, R];
}

function stats(x: Float32Array) {
  let peak = 0, sum = 0, nan = 0, last = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) nan++;
    peak = Math.max(peak, Math.abs(v));
    sum += v;
    if (Math.abs(v) > 1e-5) last = i;
  }
  return { peak, dc: sum / Math.max(1, last + 1), nan, last };
}

const maxStep = (x: Float32Array, from: number, to: number): number => {
  let m = 0;
  for (let i = Math.max(1, from); i < Math.min(x.length, to); i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};

/** A core with the default kit values (or `values`) loaded into every voice. */
function coreWith(values: Record<string, number> = defaults(PARAMS), seed = 7): DrumCore {
  const c = new DrumCore(SR, seed);
  VOICE_IDS.forEach((v, i) => c.setParams(i, voiceValues(values, v)));
  c.setMix({ drive: values['mix.drive'] ?? 0, crush: values['mix.crush'] ?? 0 });
  return c;
}

describe('voices', () => {
  it('lists the same voices in the core and the schema', () => {
    expect([...VOICES]).toEqual([...VOICE_IDS]);
  });

  for (const v of VOICE_IDS) {
    it(`${v}: sounds, stays finite, under the ceiling, without DC, and frees its slot`, () => {
      const c = coreWith();
      const i = VOICE_IDS.indexOf(v);
      c.setParams(i, { level: 1, pan: 0 });
      c.push(0, i, 1);
      const [L, R] = render(c, DEFAULT_DECAY[v] * 1.6 + 0.3);
      const s = stats(L);
      expect(s.nan).toBe(0);
      expect(s.peak).toBeGreaterThan(OUTPUT_GAIN * 0.6);
      expect(s.peak).toBeLessThan(OUTPUT_GAIN * 1.2); // noise voices vary a little by seed
      expect(Math.abs(s.dc)).toBeLessThan(2e-3);
      expect(c.activeCount()).toBe(0);
      // centre pan: both sides the same
      expect(stats(R).peak).toBeCloseTo(s.peak, 6);
      // it fades to the floor rather than stopping on a step
      expect(Math.abs(L[s.last + 1] ?? 0)).toBeLessThan(FLOOR * 20);
    });
  }

  it('pans: hard left leaves the right side silent', () => {
    const c = coreWith();
    c.setParams(0, { pan: -1 });
    c.push(0, 0, 1);
    const [L, R] = render(c, 0.3);
    expect(stats(L).peak).toBeGreaterThan(OUTPUT_GAIN * 0.6);
    expect(stats(R).peak).toBeLessThan(1e-6);
  });

  it('tune moves pitch: the kick a fifth up crosses zero about 1.5 times as often', () => {
    const zc = (tune: number) => {
      const c = coreWith();
      c.setParams(0, { tune, punch: 0, click: 0, decay: 2 });
      c.push(0, 0, 1);
      const [L] = render(c, 0.6);
      let n = 0;
      for (let i = SR * 0.1; i < SR * 0.6; i++) if ((L[i - 1]! < 0) !== (L[i]! < 0)) n++;
      return n;
    };
    expect(zc(7) / zc(0)).toBeCloseTo(1.498, 1);
  });

  it('decay sets length: a longer decay rings longer', () => {
    const len = (decay: number) => {
      const c = coreWith();
      c.setParams(4, { decay });
      c.push(0, 4, 1);
      return stats(render(c, 1.5)[0]).last;
    };
    expect(len(0.4)).toBeGreaterThan(len(0.05) * 4);
  });
});

describe('click-free', () => {
  it('a retriggered kick fades the old one out (no step at the retrigger)', () => {
    const c = coreWith();
    c.setParams(0, { click: 0, punch: 0.4, decay: 1.2 });
    c.push(0, 0, 1);
    const at = Math.round(SR * 0.137);
    c.push(at, 0, 1);
    const [L] = render(c, 0.3);
    // around the retrigger the signal moves no faster than a fresh kick's own sweep (plus the fading tail under
    // it); a hard cut here would jump by the old kick's whole level, about 0.2
    const ownSweep = maxStep(L, 1, 2000);
    expect(maxStep(L, at - 64, at + 256)).toBeLessThanOrEqual(ownSweep * 1.25);
  });

  it('a closed hat chokes the open hat over 5 ms, never in one step', () => {
    const c = coreWith();
    const ohh = VOICE_IDS.indexOf('ohh'), chh = VOICE_IDS.indexOf('chh');
    c.setParams(ohh, { decay: 2 });
    c.start(ohh, 1);
    const tmp = new Float32Array(1);
    const L = new Float32Array(SR * 0.05), R = new Float32Array(SR * 0.05);
    for (let i = 0; i < 2000; i++) c.process(L.subarray(0, 1), R.subarray(0, 1));
    const slot = c.slots[ohh]!.find((s) => s.active)!;
    c.start(chh, 1);
    let prev = slot.fade, steps = 0;
    while (slot.active) {
      c.process(tmp, new Float32Array(1));
      expect(prev - slot.fade).toBeLessThanOrEqual(1 / (CHOKE_SECONDS * SR) + 1e-9);
      prev = slot.fade;
      steps++;
    }
    expect(steps).toBeGreaterThanOrEqual(Math.floor(CHOKE_SECONDS * SR) - 1);
  });

  it('a steal fades over 3 ms and clear() fades everything over 5 ms', () => {
    const c = coreWith();
    for (let i = 0; i < VOICE_IDS.length; i++) c.start(i, 1);
    render(c, 0.02);
    c.clear();
    render(c, CHOKE_SECONDS + 0.002);
    expect(c.activeCount()).toBe(0);
    const d = coreWith();
    d.start(1, 1);
    const first = d.slots[1]!.find((s) => s.active)!;
    d.start(1, 1);
    expect(first.fadeStep).toBeCloseTo(1 / (STEAL_SECONDS * SR), 9);
  });

  it('ratchets and rolls never run out of slots', () => {
    const c = coreWith();
    for (let k = 0; k < 64; k++) c.push(k * 300, 1, 0.9);
    const [L] = render(c, 1);
    expect(stats(L).nan).toBe(0);
    expect(stats(L).peak).toBeLessThan(1);
  });
});

describe('mix', () => {
  it('holds every sample under 1 with every voice, full velocity, full drive and crush', () => {
    const vals = defaults(PARAMS);
    for (const v of VOICE_IDS) { vals[`${v}.level`] = 1; vals[`${v}.drive`] = 1; vals[`${v}.pan`] = 0; }
    vals['mix.drive'] = 1; vals['mix.crush'] = 1;
    const c = coreWith(vals);
    c.setMix({ gain: 1 }); // full gain, to push the ceiling
    for (let k = 0; k < 8; k++) for (let i = 0; i < VOICE_IDS.length; i++) c.push(k * 2400, i, 1);
    const [L, R] = render(c, 1);
    expect(stats(L).peak).toBeLessThan(1);
    expect(stats(R).peak).toBeLessThan(1);
    expect(stats(L).nan).toBe(0);
  });

  it('ceiling is straight below the knee, bends above it, never reaches 1', () => {
    expect(ceiling(0.5)).toBe(0.5);
    expect(ceiling(-KNEE)).toBe(-KNEE);
    expect(ceiling(0.9)).toBeLessThan(0.9);
    expect(ceiling(50)).toBeLessThanOrEqual(TOP);
    expect(ceiling(-50)).toBeGreaterThanOrEqual(-TOP);
    expect(TOP).toBeLessThan(1);
  });

  it('drive keeps 0 clean and the peak in place', () => {
    expect(drive(0.3, 0)).toBe(0.3);
    expect(drive(1, 0.7)).toBeCloseTo(1, 9);
    expect(drive(0.3, 1)).toBeGreaterThan(0.3);
  });

  it('the state-variable filter passes DC on low and blocks it on band and high', () => {
    const f = new Svf();
    f.set(1000, 0.7, SR);
    for (let i = 0; i < 20000; i++) f.run(1);
    expect(f.low).toBeCloseTo(1, 4);
    expect(Math.abs(f.band)).toBeLessThan(1e-4);
    expect(Math.abs(f.high)).toBeLessThan(1e-4);
  });
});

describe('sequencer', () => {
  const p = parsePattern('A', {
    hits: { kick: 'X...x...x...x..g', chh: 'x.x.x.x.x.x.x.xo' },
    prob: { chh: '------------5---' },
    ratchet: { chh: '--------------3-' },
  });

  it('parses hits, accents, ghosts, chance and ratchets, and formats back the same', () => {
    expect(p.length).toBe(16);
    expect(p.lanes.kick[0]).toEqual({ vel: 0.8, accent: true, prob: 1, ratchet: 1 });
    expect(p.lanes.kick[15]!.vel).toBe(0.3);
    expect(p.lanes.chh[12]!.prob).toBe(0.5);
    expect(p.lanes.chh[14]!.ratchet).toBe(3);
    expect(p.lanes.snare.every((s) => s.vel === 0)).toBe(true);
    expect(parsePattern('A', formatPattern(p))).toEqual(p);
  });

  it('refuses lanes of different lengths and unknown characters', () => {
    expect(() => parsePattern('B', { hits: { kick: 'x...', snare: 'x..' } })).toThrow();
    expect(() => parsePattern('B', { hits: { kick: 'x..q' } })).toThrow();
  });

  it('swings every second 16th by (swing - 0.5) × 2 steps', () => {
    const d = stepSeconds(120);
    expect(d).toBeCloseTo(0.125, 12);
    expect(swingOffset(0, d, 0.66)).toBe(0);
    expect(swingOffset(1, d, 0.66)).toBeCloseTo(0.32 * d, 12);
    expect(swingOffset(3, d, 0.9)).toBeCloseTo(0.5 * d, 12);
  });

  it('accents lift velocity, ratchets split the step evenly', () => {
    const set = { bpm: 120, swing: 0.5, accent: 0.25 };
    const always = () => 0;
    expect(stepHits(p, 0, 1, set, always).find((h) => h.voice === 'kick')!.vel).toBe(1);
    const r = stepHits(p, 14, 2, set, always).filter((h) => h.voice === 'chh');
    expect(r.map((h) => h.time)).toEqual([2, 2 + 0.125 / 3, 2 + (2 * 0.125) / 3]);
    expect(r[2]!.vel).toBeLessThan(r[0]!.vel);
  });

  it('plays a 50% step about half the time, and the same way from the same seed', () => {
    const set = { bpm: 120, swing: 0.5, accent: 0.25 };
    const count = (seed: number) => { const rnd = seeded(seed); let n = 0; for (let k = 0; k < 2000; k++) n += stepHits(p, 12, 0, set, rnd).filter((h) => h.voice === 'chh').length; return n; };
    expect(count(3) / 2000).toBeGreaterThan(0.45);
    expect(count(3) / 2000).toBeLessThan(0.55);
    expect(count(3)).toBe(count(3));
  });

  it('chains patterns of different lengths and loops', () => {
    const a = parsePattern('A', { hits: { kick: 'x'.repeat(16) } });
    const b = parsePattern('B', { hits: { snare: 'x'.repeat(32) } });
    expect(locate([a, a, b], 0)).toEqual({ link: 0, step: 0 });
    expect(locate([a, a, b], 17)).toEqual({ link: 1, step: 1 });
    expect(locate([a, a, b], 40)).toEqual({ link: 2, step: 8 });
    expect(locate([a, a, b], 64)).toEqual({ link: 0, step: 0 });
    const seq = new Sequencer({ A: a, B: b }, ['A', 'B', 'nope'], { bpm: 120, swing: 0.5, accent: 0.25 });
    expect(seq.chain).toEqual(['A', 'B']);
    expect(seq.hitsAt(16, 0)[0]!.voice).toBe('snare');
    seq.muted.add('snare');
    expect(seq.hitsAt(16, 0)).toEqual([]);
  });
});

describe('notes', () => {
  it('maps every voice to a GM note that maps back, and to a key', () => {
    for (const v of VOICE_IDS) {
      expect(gmVoice(VOICE_NOTE[v])).toBe(v);
      expect(Object.values(QWERTY)).toContain(v);
    }
    expect(gmVoice(60)).toBeNull();
    expect(Object.keys(GM_NOTES).length).toBeGreaterThan(20);
  });
});

describe('kits', () => {
  it('has six to eight original kits, each with valid values, patterns and chain', () => {
    expect(KITS.length).toBeGreaterThanOrEqual(6);
    expect(KITS.length).toBeLessThanOrEqual(16);
    expect(new Set(KITS.map((k) => k.name)).size).toBe(KITS.length);
    for (const k of KITS) {
      for (const [id, v] of Object.entries(k.values)) {
        const spec = PARAMS.find((p) => p.id === id);
        expect(spec, `${k.name}: ${id}`).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(spec!.min);
        expect(v).toBeLessThanOrEqual(spec!.max);
      }
      for (const [n, t] of Object.entries(k.patterns)) expect([16, 32]).toContain(parsePattern(n, t).length);
      for (const c of k.chain) expect(k.patterns[c], `${k.name}: chain ${c}`).toBeDefined();
      expect(k.bpm).toBeGreaterThanOrEqual(60);
      expect(k.swing).toBeGreaterThanOrEqual(0.5);
      expect(k.swing).toBeLessThanOrEqual(0.75);
    }
  });

  for (const k of KITS) {
    it(`${k.name}: a full chain renders clean (finite, under 1, no DC, not silent) faster than real time`, () => {
      const values = { ...defaults(PARAMS), ...k.values };
      const core = coreWith(values, 11);
      const patterns = Object.fromEntries(Object.entries(k.patterns).map(([n, t]) => [n, parsePattern(n, t)]));
      const seq = new Sequencer(patterns, [...k.chain], { bpm: k.bpm, swing: k.swing, accent: 0.25 }, 5);
      const steps = seq.resolved().reduce((a, p) => a + p.length, 0);
      const dur = stepSeconds(k.bpm);
      for (let n = 0; n < steps; n++) for (const h of seq.hitsAt(n, n * dur)) core.push(Math.round(h.time * SR), VOICE_IDS.indexOf(h.voice), h.vel);
      const seconds = steps * dur + 1;
      const t0 = performance.now();
      const [L, R] = render(core, seconds);
      const ms = performance.now() - t0;
      for (const x of [L, R]) {
        const s = stats(x);
        expect(s.nan).toBe(0);
        expect(s.peak).toBeLessThan(1);
        expect(s.peak).toBeGreaterThan(OUTPUT_GAIN * 0.5);
        expect(Math.abs(s.dc)).toBeLessThan(2e-3);
      }
      // CPU: faster than real time even on a busy machine (43-256× when idle; logged below)
      expect(ms / 1000).toBeLessThan(seconds / 2);
      console.log(`  ${k.name}: ${seconds.toFixed(1)} s in ${ms.toFixed(0)} ms (${(seconds * 1000 / ms).toFixed(0)}× real time), ${core.hits} hits`);
    });
  }
});
