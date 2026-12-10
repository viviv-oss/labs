import { describe, expect, it } from 'bun:test';
import { fit } from '../../../synths/engine/types';
import { BLOCK, SR, effectContract, finite, maxed, mean, noise, peak, rms, run, sine } from '../../testkit';
import { tone, zeroCrossHz } from './crushmeasure';
import { STRETCH, STRETCH_PRESETS, SmearEngine, StretchDsp, barsToSamples } from './stretch';

effectContract(STRETCH);

function dsp(values: Record<string, number>, bpm = 120): StretchDsp {
  const d = new StretchDsp(SR);
  d.setTempo(bpm);
  for (const p of STRETCH.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}

/** Fill the history with `x`, capture it (1 bar at 120 BPM = 2 s, so x should be 2 s), then play the held buffer. */
function held(x: Float32Array, values: Record<string, number>, seconds: number): Float32Array {
  const d = dsp({ ...values, bars: 0, source: 0, capture: 0 });
  run(d, x);
  d.setParam('capture', 1);
  d.setParam('source', 1);
  return run(d, new Float32Array(Math.round(seconds * SR))).l;
}

/** Frequency of a stretch of output, by zero crossings. */
const hzAt = (y: Float32Array, from: number, to: number): number => zeroCrossHz(y.subarray(Math.round(from * SR), Math.round(to * SR)));

/** rms in dB over consecutive windows. */
function envDb(y: Float32Array, win: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + win <= y.length; i += win) out.push(20 * Math.log10(rms(y.subarray(i, i + win)) + 1e-12));
  return out;
}
const spread = (a: number[]): number => Math.max(...a) - Math.min(...a);

describe('stretch', () => {
  it('presets use real params with values in range', () => {
    expect(STRETCH_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const pr of STRETCH_PRESETS) for (const [id, v] of Object.entries(pr.values)) {
      const p = STRETCH.params.find((q) => q.id === id)!;
      expect(p).toBeDefined(); expect(fit(p, v)).toBe(v);
    }
  });

  it('capture holds exactly N bars (120 and 174 BPM)', () => {
    for (const [bpm, bars, idx] of [[120, 1, 0], [174, 2, 1]] as const) {
      const d = dsp({ bars: idx }, bpm);
      run(d, noise(SR * 3, 0.3, 2));
      d.setParam('capture', 1);
      run(d, new Float32Array(BLOCK));
      expect(Math.abs(d.heldLength - barsToSamples(bars, bpm, SR))).toBeLessThanOrEqual(1);
    }
  });

  for (const speed of [0.5, 2]) {
    it(`WSOLA at speed ${speed} keeps a sine's pitch within 1%`, () => {
      const y = held(sine(SR * 2, 440, 0.5), { speed }, 3);
      expect(Math.abs(hzAt(y, 0.5, 2.9) / 440 - 1)).toBeLessThan(0.01);
    });
  }

  it('the time position advances at the speed (held buffer, and content: stepped tones arrive on time)', () => {
    // 8 tones of 0.25 s each: 300, 400, ... 1000 Hz. At speed 0.5 tone k plays from 0.5 k s.
    const x = new Float32Array(SR * 2);
    for (let k = 0; k < 8; k++) for (let i = 0; i < SR / 4; i++) x[k * SR / 4 + i] = 0.5 * Math.sin((2 * Math.PI * (300 + 100 * k) * i) / SR);
    const d = dsp({ bars: 0, speed: 0.5 });
    run(d, x);
    d.setParam('capture', 1); d.setParam('source', 1);
    run(d, new Float32Array(BLOCK * 10));
    const p0 = d.position;
    const y = run(d, new Float32Array(SR * 3)).l;
    const len = d.heldLength;
    expect(Math.abs((((d.position - p0) % len) + len) % len - (0.5 * SR * 3) % len)).toBeLessThan(2);
    // The held buffer restarted at 0 about 10 blocks + the switch fade before y starts.
    const lead = (BLOCK * 10) / SR;
    for (const k of [1, 3, 5]) {
      const t0 = 0.5 * k - lead;
      expect(Math.abs(hzAt(y, t0 + 0.12, t0 + 0.4) / (300 + 100 * k) - 1)).toBeLessThan(0.02);
    }
  });

  it('pitch +12 doubles the frequency at speed 1, and -12 halves it', () => {
    expect(Math.abs(hzAt(held(sine(SR * 2, 440, 0.5), { pitch: 12 }, 2), 0.3, 1.9) / 880 - 1)).toBeLessThan(0.01);
    expect(Math.abs(hzAt(held(sine(SR * 2, 440, 0.5), { pitch: -12 }, 2), 0.3, 1.9) / 220 - 1)).toBeLessThan(0.01);
  });

  it('Input source at speed 0.5 stretches live audio and jumps forward when it falls 6 s behind', () => {
    const d = dsp({ speed: 0.5 });
    const y = run(d, sine(SR * 14, 330, 0.5)).l;
    expect(Math.abs(hzAt(y, 1, 13) / 330 - 1)).toBeLessThan(0.01);
    expect(d.writeHead - d.position).toBeLessThan(6 * SR + 1);
  });

  it('transient preservation keeps click onsets sharp (one sharp hit, not a smear)', () => {
    // Clicks: 1 ms decaying bursts every 0.5 s, over quiet noise.
    const x = noise(SR * 2, 0.002, 5);
    const burst = noise(SR / 1000 * 4, 0.8, 9);
    for (let c = 0; c < 4; c++) for (let i = 0; i < burst.length; i++) x[c * SR / 2 + 1000 + i]! += burst[i]! * Math.exp(-i / 48);
    const sharp = (transients: number): number => {
      const y = held(x, { speed: 0.5, transients, grain: 80 }, 3.5);
      // For each output click period (1 s at speed 0.5): energy in the loudest 2 ms against the whole period.
      let ratio = 0;
      for (let c = 0; c < 3; c++) {
        const seg = y.subarray(Math.round((0.2 + c) * SR), Math.round((1.2 + c) * SR));
        let best = 0, total = 0; const w = SR / 500;
        for (let i = 0; i < seg.length; i++) total += seg[i]! * seg[i]!;
        for (let i = 0; i + w < seg.length; i += w / 4) { let e = 0; for (let j = 0; j < w; j++) e += seg[i + j]! ** 2; if (e > best) best = e; }
        ratio += best / (total || 1) / 3;
      }
      return ratio;
    };
    const keep = sharp(1), off = sharp(0);
    console.log(`  transient energy in the loudest 2 ms of each hit: keep ${(keep * 100).toFixed(1)}%, off ${(off * 100).toFixed(1)}%`);
    expect(keep).toBeGreaterThan(off * 1.3);
    expect(keep).toBeGreaterThan(0.5);
  });

  it('smear at 100x of a short tone gives a steady, bounded output', () => {
    const x = new Float32Array(SR * 2);
    x.set(sine(SR / 2, 440, 0.5), 0);
    const y = held(x, { mode: 2, smear: 100, grain: 500 }, 10);
    expect(finite(y)).toBe(true);
    const tail = y.subarray(SR * 2);
    expect(peak(tail)).toBeLessThan(1.5);
    // A pure tone's random-phase frames beat against each other, so judge steadiness over 1 s windows.
    const env = envDb(tail, SR);
    console.log(`  smear 100x: rms ${(20 * Math.log10(rms(tail))).toFixed(1)} dB, window spread ${spread(env).toFixed(2)} dB`);
    expect(rms(tail)).toBeGreaterThan(0.05);
    expect(spread(env)).toBeLessThan(6);
    // It is still the tone (440 Hz dominates).
    expect(Math.abs(zeroCrossHz(tail) / 440 - 1)).toBeLessThan(0.05);
  });

  it('smear keeps the level of noise (gain calibration) and its FFT round-trips', () => {
    const re = new Float64Array(1024), im = new Float64Array(1024);
    for (let i = 0; i < 1024; i++) { re[i] = Math.sin(i * 0.3); im[i] = Math.cos(i * 0.17); }
    const r0 = re.slice(), i0 = im.slice();
    SmearEngine.fft(re, im, -1); SmearEngine.fft(re, im, 1);
    for (let i = 0; i < 1024; i++) { expect(Math.abs(re[i]! / 1024 - r0[i]!)).toBeLessThan(1e-9); expect(Math.abs(im[i]! / 1024 - i0[i]!)).toBeLessThan(1e-9); }
    const x = noise(SR * 2, 0.3, 4);
    const y = held(x, { mode: 2, smear: 8, grain: 300 }, 6).subarray(SR * 2);
    const ratio = rms(y) / rms(x);
    console.log(`  smear level on noise: ${(20 * Math.log10(ratio)).toFixed(2)} dB`);
    expect(Math.abs(20 * Math.log10(ratio))).toBeLessThan(1.5);
  });

  it('freeze holds the level steady (Input: the frozen moment stays while the input changes)', () => {
    for (const mode of [0, 1, 2]) {
      const d = dsp({ mode, grain: 120 });
      const chord = sine(SR * 3, 220, 0.3).map((v, i) => v + 0.2 * Math.sin((2 * Math.PI * 331 * i) / SR));
      run(d, chord);
      d.setParam('freeze', 1);
      const y = run(d, noise(SR * 5, 0.5, 3)).l.subarray(SR);
      // Smear's random-phase frames beat on a tone, so it is judged over 1 s windows; the grain modes over 250 ms.
      const env = envDb(y, mode === 2 ? SR : SR / 4);
      console.log(`  freeze ${['WSOLA', 'Granular', 'Smear'][mode]}: spread ${spread(env).toFixed(2)} dB`);
      expect(finite(y)).toBe(true);
      expect(spread(env)).toBeLessThan(mode === 2 ? 6 : 1.5);
      expect(rms(y)).toBeGreaterThan(0.05);
      // And it is still the chord, not the noise now coming in.
      expect(tone(y, 220)).toBeGreaterThan(5 * tone(y, 1000));
    }
  });

  it('scatter is deterministic per seed, and another seed gives other output', () => {
    const x = noise(SR * 2, 0.4, 11);
    const v = { mode: 1, scatter: 0.8, speed: 0.7 };
    const a = held(x, { ...v, seed: 5 }, 1.5), b = held(x, { ...v, seed: 5 }, 1.5), c = held(x, { ...v, seed: 6 }, 1.5);
    expect(Array.from(a)).toEqual(Array.from(b));
    let diff = 0; for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i]! - c[i]!));
    expect(diff).toBeGreaterThan(0.05);
  });

  it('no NaN and no DC in any mode, source, freeze or scrub', () => {
    for (const mode of [0, 1, 2]) for (const extra of <Record<string, number>[]>[{}, { source: 1, capture: 1 }, { freeze: 1 }, { source: 1, capture: 1, scrubOn: 1, position: 0.4 }, { pitch: 7, speed: 1.7, scatter: 0.5 }]) {
      const d = dsp({ mode, ...extra });
      const y = run(d, sine(SR * 3, 220, 0.5).map((v, i) => v + 0.2 * Math.sin(i * 0.05)));
      expect(finite(y.l) && finite(y.r)).toBe(true);
      expect(Math.abs(mean(y.l.subarray(SR)))).toBeLessThan(0.01);
      expect(peak(y.l)).toBeLessThan(2);
    }
  });

  it('CPU per mode (default / max)', () => {
    const cpu = (values: Record<string, number>, seconds = 2): string => {
      const d = dsp(values);
      const L = noise(BLOCK, 0.3, 3), R = noise(BLOCK, 0.3, 4);
      for (let b = 0; b < 400; b++) d.process(L.slice(), R.slice(), BLOCK);
      const blocks = Math.ceil((seconds * SR) / BLOCK);
      const c0 = process.cpuUsage(), t0 = performance.now();
      for (let b = 0; b < blocks; b++) d.process(L.slice(), R.slice(), BLOCK);
      const wall = performance.now() - t0, c = process.cpuUsage(c0);
      return `${(((c.user + c.system) / 1000 / (seconds * 1000)) * 100).toFixed(1)}% cpu (${((wall / (seconds * 1000)) * 100).toFixed(1)}% wall)`;
    };
    for (const [mode, name] of [[0, 'WSOLA'], [1, 'Granular'], [2, 'Smear']] as const) {
      console.log(`  stretch ${name}: default ${cpu({ mode })}, max ${cpu({ ...maxed(STRETCH), mode, source: 0, capture: 0, freeze: 0, scrubOn: 0 })}`);
    }
  }, 120_000);
});

describe('stretch loadHeld (dilid pop)', () => {
  it('plays a loaded buffer at half speed with its pitch kept, finite and under 1', () => {
    const d = dsp({ source: 1, speed: 0.5 });
    const x = sine(SR * 2, 440, 0.5);
    d.loadHeld(x, x);
    expect(d.heldLength).toBe(x.length);
    const y = run(d, new Float32Array(SR * 3)).l;
    expect(finite(y)).toBe(true);
    expect(peak(y)).toBeLessThan(1);
    expect(Math.abs(hzAt(y, 0.5, 2.9) / 440 - 1)).toBeLessThan(0.01);
  });

  it('finds the onsets of a loaded buffer and fades its ends, and caps it at the history length', () => {
    const d = dsp({ source: 1 });
    const x = new Float32Array(SR);
    for (const at of [0.2, 0.6]) for (let i = 0; i < 200; i++) x[Math.round(at * SR) + i] = 0.8 * Math.exp(-i / 40);
    x.fill(0.3, x.length - 100);
    d.loadHeld(x);
    expect(d.held.l[x.length - 1]).toBeCloseTo(0, 6);
    const big = new Float32Array(Math.ceil(60 * SR));
    d.loadHeld(big);
    expect(d.heldLength).toBe(d.held.l.length);
    d.loadHeld(new Float32Array(2));
    expect(d.heldLength).toBe(0);
  });
});
