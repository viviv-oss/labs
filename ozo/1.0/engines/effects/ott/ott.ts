/**
 * Minimal OTT-style multiband up/downward compression (3 bands).
 * Core-only: amount / time / output — not a full Xfer OTT clone.
 */
import {
  type EffectDef,
  type EffectDsp,
  type ParamSpec,
  OnePole,
  Smoother,
  dbToGain,
  flush,
  smoothCoef,
  snapAll,
  smoothers,
} from '../core';

export const OTT_PARAMS: readonly ParamSpec[] = [
  {
    id: 'amount',
    label: 'Amount',
    group: 'OTT',
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.45,
  },
  {
    id: 'time',
    label: 'Time',
    group: 'OTT',
    min: 1,
    max: 400,
    step: 0.5,
    default: 40,
    unit: 'ms',
    curve: 'log',
  },
  {
    id: 'output',
    label: 'Output',
    group: 'OTT',
    min: -24,
    max: 24,
    step: 0.1,
    default: 0,
    unit: 'dB',
  },
];

/** Fixed Linkwitz-Riley–ish split points (Hz). */
const LOW_HZ = 200;
const HIGH_HZ = 2000;

/** Soft clip so maxed amount cannot runaway under loud noise (effectContract bar). */
const softClip = (x: number): number => {
  const a = Math.abs(x);
  if (a <= 1) return x;
  return Math.sign(x) * (1 + Math.tanh(a - 1));
};

/**
 * Soft knee compressor gain for downward (above thresh) and upward (below thresh).
 * Upward gain is hard-capped so silence / near-silence never explodes.
 */
function bandGain(level: number, amount: number, downRatio: number, upRatio: number, thresh = 0.25): number {
  const a = clamp01(amount);
  if (a <= 1e-6) return 1;
  const eps = 1e-4;
  const x = Math.max(eps, level);
  if (x > thresh) {
    // Downward: pull peaks toward threshold.
    const over = x / thresh;
    const compressed = thresh * over ** (1 / (1 + downRatio * a * 8));
    return (compressed / x) * a + (1 - a);
  }
  // Upward: lift quiet material toward threshold (capped).
  const under = thresh / x;
  const lifted = thresh / under ** (1 / (1 + upRatio * a * 4));
  const raw = lifted / x;
  const g = Math.min(8, raw);
  return g * a + (1 - a);
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

class OttDsp implements EffectDsp {
  private readonly s: Record<string, Smoother>;
  private readonly sr: number;
  // Linked-stereo envelope followers per band.
  private envL = 0;
  private envM = 0;
  private envH = 0;
  private atk = 0;
  private rel = 0;
  // Crossover: LP → low; HP of LP residual → mid; HP → high (per channel).
  private lpL: OnePole;
  private lpR: OnePole;
  private hpL: OnePole;
  private hpR: OnePole;
  private midLpL: OnePole;
  private midLpR: OnePole;

  constructor(sr: number) {
    this.sr = sr;
    this.s = smoothers(sr, OTT_PARAMS, 30);
    this.lpL = new OnePole(sr, LOW_HZ);
    this.lpR = new OnePole(sr, LOW_HZ);
    this.hpL = new OnePole(sr, HIGH_HZ);
    this.hpR = new OnePole(sr, HIGH_HZ);
    this.midLpL = new OnePole(sr, HIGH_HZ);
    this.midLpR = new OnePole(sr, HIGH_HZ);
    this.setTime(40);
  }

  private setTime(ms: number): void {
    // Attack faster than release (OTT-ish punch).
    this.atk = smoothCoef(this.sr, Math.max(0.5, ms * 0.35));
    this.rel = smoothCoef(this.sr, Math.max(1, ms));
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'time') this.setTime(v);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const amount = this.s.amount!;
    const outDb = this.s.output!;
    // Keep crossovers fixed; amount/time/output are the public core.
    for (let i = 0; i < n; i++) {
      const a = amount.next();
      const outG = dbToGain(outDb.next());
      const xl = l[i]!;
      const xr = r[i]!;

      const lowL = this.lpL.lp(xl);
      const lowR = this.lpR.lp(xr);
      const highL = this.hpL.hp(xl);
      const highR = this.hpR.hp(xr);
      // Mid ≈ band-limited residual between the two splits.
      const midInL = xl - lowL - highL;
      const midInR = xr - lowR - highR;
      const midL = this.midLpL.lp(midInL);
      const midR = this.midLpR.lp(midInR);

      const peakL = Math.max(Math.abs(lowL), Math.abs(lowR));
      const peakM = Math.max(Math.abs(midL), Math.abs(midR));
      const peakH = Math.max(Math.abs(highL), Math.abs(highR));

      this.envL += (peakL - this.envL) * (peakL > this.envL ? this.atk : this.rel);
      this.envM += (peakM - this.envM) * (peakM > this.envM ? this.atk : this.rel);
      this.envH += (peakH - this.envH) * (peakH > this.envH ? this.atk : this.rel);
      this.envL = flush(this.envL);
      this.envM = flush(this.envM);
      this.envH = flush(this.envH);

      // Lows get stronger upward; highs get stronger downward (classic OTT feel).
      const gL = bandGain(this.envL, a, 1.2, 2.4);
      const gM = bandGain(this.envM, a, 1.8, 1.8);
      const gH = bandGain(this.envH, a, 2.6, 1.1);

      l[i] = flush(softClip((lowL * gL + midL * gM + highL * gH) * outG));
      r[i] = flush(softClip((lowR * gL + midR * gM + highR * gH) * outG));
    }
  }

  snap(): void {
    snapAll(this.s);
    this.setTime(this.s.time!.value);
  }

  reset(): void {
    this.envL = this.envM = this.envH = 0;
    this.lpL.clear();
    this.lpR.clear();
    this.hpL.clear();
    this.hpR.clear();
    this.midLpL.clear();
    this.midLpR.clear();
  }
}

export const OTT: EffectDef = {
  type: 'ott',
  name: 'OTT',
  line: 'Minimal 3-band up/downward compression (amount / time / output).',
  params: OTT_PARAMS,
  tail: 0.5,
  create: (sr) => new OttDsp(sr),
};
