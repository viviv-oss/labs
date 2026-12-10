// Filter: a multi-mode zero-delay-feedback state-variable filter (trapezoidal integrators, solved per sample, so it
// stays stable and in tune at any cutoff). LP and HP come in 12 and 24 dB/oct (two cascaded stages, resonance on the
// second), plus band-pass, notch and peak. Cutoff is moved per sample by an LFO (free in Hz or synced to the tempo; it
// runs on cosoc, the shared LFO engine, through modules/mod/fx.ts) and an envelope follower on the input, both in
// octaves; the total modulation is smoothed so square and S&H shapes glide rather than click. The integrator states are
// softly saturated, so high resonance rings and growls but can never run away.
import { type EffectDef, type EffectDsp, type ParamSpec, SYNC_LABELS, Smoother, dbToGain, flush, smoothCoef } from '../core';
import { Duck, softClip } from './drive';
import { EffectLfo } from '../../mod/fx';

export const FILTER_TYPES = ['LP12', 'LP24', 'HP12', 'HP24', 'BP', 'Notch', 'Peak'] as const;
export const LFO_SHAPES = ['Sine', 'Triangle', 'Square', 'S&H'] as const;
const SYNC_OPTIONS = ['Free', ...SYNC_LABELS] as const;

export const FILTER_PARAMS: readonly ParamSpec[] = [
  { id: 'type', label: 'Type', group: 'Filter', min: 0, max: FILTER_TYPES.length - 1, step: 1, default: 0, options: FILTER_TYPES },
  { id: 'cutoff', label: 'Cutoff', group: 'Filter', min: 20, max: 20000, step: 1, default: 2000, unit: 'Hz', curve: 'log' },
  { id: 'resonance', label: 'Resonance', group: 'Filter', min: 0, max: 1, step: 0.01, default: 0.2 },
  { id: 'drive', label: 'Drive', group: 'Filter', min: 0, max: 24, step: 0.1, default: 0, unit: 'dB' },
  { id: 'lfoRate', label: 'LFO rate', group: 'LFO', min: 0.02, max: 20, step: 0.01, default: 1, unit: 'Hz', curve: 'log' },
  { id: 'lfoSync', label: 'LFO sync', group: 'LFO', min: 0, max: SYNC_OPTIONS.length - 1, step: 1, default: 0, options: SYNC_OPTIONS },
  { id: 'lfoDepth', label: 'LFO depth', group: 'LFO', min: 0, max: 4, step: 0.01, default: 0, unit: 'oct' },
  { id: 'lfoShape', label: 'LFO shape', group: 'LFO', min: 0, max: LFO_SHAPES.length - 1, step: 1, default: 0, options: LFO_SHAPES },
  { id: 'envAmount', label: 'Env amount', group: 'Envelope', min: -4, max: 4, step: 0.01, default: 0, unit: 'oct' },
  { id: 'envAttack', label: 'Env attack', group: 'Envelope', min: 0.5, max: 200, step: 0.1, default: 5, unit: 'ms', curve: 'log' },
  { id: 'envRelease', label: 'Env release', group: 'Envelope', min: 5, max: 2000, step: 1, default: 150, unit: 'ms', curve: 'log' },
];

/** Soft limit for integrator states: identity below ±2, then eases towards ±3. */
const sat = (x: number): number => (x > 2 ? 2 + softClip(x - 2) : x < -2 ? -2 + softClip(x + 2) : x);

/** One trapezoidal SVF stage. `tick` updates lp/bp/hp for one sample. */
export class Svf {
  s1 = 0; s2 = 0; lp = 0; bp = 0; hp = 0;
  tick(x: number, g: number, k: number): void {
    const hp = (x - (k + g) * this.s1 - this.s2) / (1 + g * (g + k));
    const v1 = g * hp; const bp = v1 + this.s1; this.s1 = flush(sat(bp + v1));
    const v2 = g * bp; const lp = v2 + this.s2; this.s2 = flush(sat(lp + v2));
    this.hp = hp; this.bp = bp; this.lp = lp;
  }
  clear(): void { this.s1 = this.s2 = this.lp = this.bp = this.hp = 0; }
}

const BUTTERWORTH_K = Math.SQRT2;
const K_MIN = 0.035; // damping at full resonance (Q about 29): rings hard, decays in well under a second

class FilterDsp implements EffectDsp {
  private type = 0;
  private readonly st: Svf[] = [new Svf(), new Svf(), new Svf(), new Svf()]; // L1, L2, R1, R2
  private readonly sCut: Smoother; private readonly sRes: Smoother; private readonly sDrive: Smoother;
  private readonly sDepth: Smoother; private readonly sEnvAmt: Smoother; private readonly sMod: Smoother;
  private readonly duck: Duck;
  private shape = 0;
  /** The LFO runs on cosoc (modules/mod), the shared LFO engine. */
  private readonly lfoV: EffectLfo;
  private shSmooth = 0;
  private env = 0; private atk = 0; private rel = 0;
  private readonly nyqOct: number;

  constructor(private readonly sr: number) {
    this.sCut = new Smoother(sr, Math.log2(2000)); this.sRes = new Smoother(sr, 0.2); this.sDrive = new Smoother(sr, 1);
    this.sDepth = new Smoother(sr, 0); this.sEnvAmt = new Smoother(sr, 0);
    this.sMod = new Smoother(sr, 0, 3); // the summed modulation, in octaves: takes the edge off square and S&H steps
    this.duck = new Duck(sr);
    this.lfoV = new EffectLfo(sr, ['sine', 'triangle', 'square', 'sample-hold'], 0x9e37);
    this.atk = smoothCoef(sr, 5); this.rel = smoothCoef(sr, 150);
    this.nyqOct = Math.log2(sr * 0.45);
  }

  setParam(id: string, v: number): void {
    switch (id) {
      case 'type': if (v !== this.type) this.duck.request(() => { this.type = v; for (const s of this.st) s.clear(); }); break;
      case 'cutoff': this.sCut.set(Math.log2(v)); break;
      case 'resonance': this.sRes.set(v); break;
      case 'drive': this.sDrive.set(dbToGain(v)); break;
      case 'lfoRate': this.lfoV.setRate(v); break;
      case 'lfoSync': this.lfoV.setSyncIndex(v); break;
      case 'lfoShape': this.shape = v; this.lfoV.setShapeIndex(v); break;
      case 'lfoDepth': this.sDepth.set(v); break;
      case 'envAmount': this.sEnvAmt.set(v); break;
      case 'envAttack': this.atk = smoothCoef(this.sr, v); break;
      case 'envRelease': this.rel = smoothCoef(this.sr, v); break;
    }
  }
  setTempo(bpm: number): void { if (bpm > 0) this.lfoV.setTempo(bpm); }

  process(l: Float32Array, r: Float32Array, n: number): void {
    // S&H and square glide over about a tenth of a cycle (at most 20 ms): smooth, but still stepped in feel.
    const shCoef = smoothCoef(this.sr, Math.min(20, 100 / Math.max(0.05, this.lfoV.hz)));
    const [l1, l2, r1, r2] = this.st as [Svf, Svf, Svf, Svf];
    const type = this.type;
    const piOverSr = Math.PI / this.sr;
    for (let i = 0; i < n; i++) {
      const a0 = l[i]!, b0 = r[i]!;
      // Envelope follower (linked stereo peak), then the cutoff in octaves.
      const lvl = Math.max(Math.abs(a0), Math.abs(b0));
      this.env += (lvl - this.env) * (lvl > this.env ? this.atk : this.rel);
      this.env = flush(this.env);
      let lv = this.lfoV.next();
      if (this.shape >= 2) { this.shSmooth += (lv - this.shSmooth) * shCoef; lv = this.shSmooth; }
      const depth = this.sDepth.next(), envAmt = this.sEnvAmt.next();
      // The follower maps level in dB to 0..1 (-60 dBFS = 0, 0 dBFS = 1), so the amount reads the same at any level.
      const e01 = this.env > 0.001 ? Math.min(1, 1 + Math.log2(this.env) * (6.0206 / 60)) : 0;
      this.sMod.set(lv * depth + e01 * envAmt);
      const oct = Math.max(4.33, Math.min(this.nyqOct, this.sCut.next() + this.sMod.next()));
      const g = Math.tan(piOverSr * 2 ** oct);
      const res = this.sRes.next();
      const k = BUTTERWORTH_K + (K_MIN - BUTTERWORTH_K) * res;
      const drive = this.sDrive.next();
      const duck = this.duck.next();
      let a = a0, b = b0;
      if (drive > 1.0001) {
        // Saturate before the filter; level roughly kept (1/sqrt(drive)). Blended in over the first 3.5 dB so that
        // turning drive up from 0 never steps the sound.
        const c = 1 / Math.sqrt(drive), m = Math.min(1, (drive - 1) * 2);
        a += (softClip(a * drive) * c - a) * m; b += (softClip(b * drive) * c - b) * m;
      }
      l[i] = this.stage(a, l1, l2, g, k, type) * duck;
      r[i] = this.stage(b, r1, r2, g, k, type) * duck;
    }
  }

  private stage(x: number, s1: Svf, s2: Svf, g: number, k: number, type: number): number {
    switch (type) {
      case 0: s1.tick(x, g, k); return s1.lp;
      case 1: s1.tick(x, g, BUTTERWORTH_K); s2.tick(s1.lp, g, k); return s2.lp;
      case 2: s1.tick(x, g, k); return s1.hp;
      case 3: s1.tick(x, g, BUTTERWORTH_K); s2.tick(s1.hp, g, k); return s2.hp;
      case 4: s1.tick(x, g, k); return k * s1.bp; // unity gain at the centre
      case 5: s1.tick(x, g, k); return x - k * s1.bp;
      default: s1.tick(x, g, k); return x + 3 * k * s1.bp; // +12 dB bell; resonance narrows it
    }
  }

  snap(): void {
    this.duck.settle();
    for (const s of [this.sCut, this.sRes, this.sDrive, this.sDepth, this.sEnvAmt, this.sMod]) s.setNow(s.goal);
  }
  reset(): void {
    this.duck.settle();
    for (const s of this.st) s.clear();
    this.env = 0; this.lfoV.reset(); this.shSmooth = 0;
    this.sMod.setNow(0);
  }
}

export const FILTER: EffectDef = {
  type: 'filter', name: 'Filter', line: 'Multi-mode state-variable filter with drive, an LFO and an envelope follower on cutoff.',
  params: FILTER_PARAMS, tail: 1.5, create: (sr) => new FilterDsp(sr),
};
