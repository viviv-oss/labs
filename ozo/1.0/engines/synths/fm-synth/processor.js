// The FM engine's AudioWorklet and its sound core. Plain JavaScript with no imports, because a worklet module is
// loaded on its own. One processor per voice: four sine operators in phase modulation (the DX way), wired by one of
// eight algorithms, op 4 feeding back on itself. The main thread works out each voice's patch (frequencies, levels
// after velocity and key scaling, envelope times after rate scaling: see patch.ts) and posts a new one when a knob
// turns; the core keeps phases and envelopes running, so a change never clicks.
//
// Envelopes run per sample with the same curve as engine/adsr.ts (linear attack, decay and release as exponential
// approaches with a time constant of stage / 4), so a release starts from wherever the envelope is: no jumps.

export const TAU = 4;
export const TABLE_SIZE = 4096;
/** Modulation depth in radians for a modulator at level 1. */
export const INDEX = 2 * Math.PI;
/** Feedback depth in radians at fb = 1 (op 4 on itself, averaged over two samples to stay tame). */
export const FEEDBACK = 1.5 * Math.PI;

const SINE = new Float32Array(TABLE_SIZE + 1);
for (let i = 0; i <= TABLE_SIZE; i++) SINE[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);

/** sin(2π·p) for any p, from the table with linear interpolation (error under 1e-6). */
export function sine(p) {
  let x = (p - Math.floor(p)) * TABLE_SIZE;
  if (x >= TABLE_SIZE) x -= TABLE_SIZE; // a tiny negative p rounds p - floor(p) up to exactly 1
  const i = x | 0;
  const a = SINE[i];
  return a + (SINE[i + 1] - a) * (x - i);
}

/** Leaves the signal alone up to 0.9, then bends it smoothly so it never passes 1 (the DC blocker can overshoot a
 *  little on very low, saw-like notes). */
export function softClip(y) {
  const a = Math.abs(y);
  if (a <= 0.9) return y;
  return Math.sign(y) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
}

/**
 * The eight algorithms. mods[i] lists the operators (0-based: 0 is op 1) that modulate operator i; a modulator always
 * has a higher number than what it feeds, so computing 4, 3, 2, 1 in turn is always right. carriers are summed out.
 */
export const ALGORITHMS = [
  { name: '1: Stack 4>3>2>1', mods: [[1], [2], [3], []], carriers: [0] },
  { name: '2: Pair into 2 (4+3>2>1)', mods: [[1], [2, 3], [], []], carriers: [0] },
  { name: '3: Branch (4>3>1, 2>1)', mods: [[1, 2], [], [3], []], carriers: [0] },
  { name: '4: Stack and sine (4>3>2, 1)', mods: [[], [2], [3], []], carriers: [0, 1] },
  { name: '5: Two pairs (2>1, 4>3)', mods: [[1], [], [3], []], carriers: [0, 2] },
  { name: '6: One into three (4>1,2,3)', mods: [[3], [3], [3], []], carriers: [0, 1, 2] },
  { name: '7: Pair and two sines (4>3)', mods: [[], [], [3], []], carriers: [0, 1, 2] },
  { name: '8: Four sines', mods: [[], [], [], []], carriers: [0, 1, 2, 3] },
];

/** A per-sample ADSR, the same curve as engine/adsr.ts's adsrLevel. Stage 0 idle, 1 attack, 2 decay, 3 release. */
export class Env {
  constructor(sr) {
    this.sr = sr;
    this.level = 0;
    this.stage = 0;
    this.released = false;
    this.set(0.01, 0.3, 0.7, 0.3);
  }
  set(attack, decay, sustain, release) {
    const sr = this.sr;
    this.attackStep = 1 / (Math.max(0.001, attack) * sr);
    this.decayCoef = Math.exp(-TAU / (Math.max(0.001, decay) * sr));
    this.releaseCoef = Math.exp(-TAU / (Math.max(0.001, release) * sr));
    this.sustain = Math.min(1, Math.max(0, sustain));
  }
  gateOn() { this.stage = 1; this.released = false; }
  gateOff() { if (this.stage !== 0) { this.stage = 3; this.released = true; } }
  next() {
    switch (this.stage) {
      case 1:
        this.level += this.attackStep;
        if (this.level >= 1) { this.level = 1; this.stage = 2; }
        break;
      case 2:
        this.level = this.sustain + (this.level - this.sustain) * this.decayCoef;
        break;
      case 3:
        this.level *= this.releaseCoef;
        if (this.level < 1e-5) { this.level = 0; this.stage = 0; }
        break;
      default:
        break;
    }
    return this.level;
  }
  get done() { return this.stage === 0 && this.released; }
}

/**
 * One FM voice. patch: { alg: 0..7, fb: 0..1, ops: [{ hz, level, a, d, s, r }] × 4 } (ops[0] is op 1).
 * level is the operator's output after velocity and key scaling: a carrier's share of the mix, a modulator's depth.
 */
export class FmVoice {
  constructor(sr, patch) {
    this.sr = sr;
    this.phase = new Float64Array(4);
    this.out = new Float64Array(4);
    this.level = new Float64Array(4);
    this.target = new Float64Array(4);
    this.inc = new Float64Array(4);
    this.env = [new Env(sr), new Env(sr), new Env(sr), new Env(sr)];
    this.fb1 = 0;
    this.fb2 = 0;
    this.dcX = 0;
    this.dcY = 0;
    this.dcR = 1 - (2 * Math.PI * 8) / sr;
    this.smooth = 1 - Math.exp(-1 / (0.004 * sr));
    this.gate = true;
    this.setPatch(patch, true);
    for (const e of this.env) e.gateOn();
  }

  setPatch(p, first = false) {
    const alg = ALGORITHMS[Math.min(7, Math.max(0, p.alg | 0))];
    this.alg = alg;
    this.fb = Math.min(1, Math.max(0, p.fb || 0)) * FEEDBACK;
    this.norm = 1 / alg.carriers.length;
    for (let i = 0; i < 4; i++) {
      const o = p.ops[i];
      this.inc[i] = Math.min(this.sr / 2, Math.max(0, o.hz)) / this.sr;
      this.target[i] = Math.max(0, o.level);
      if (first) this.level[i] = this.target[i];
      this.env[i].set(o.a, o.d, o.s, o.r);
    }
  }

  gateOff() {
    if (!this.gate) return;
    this.gate = false;
    for (const e of this.env) e.gateOff();
  }

  /** True once every carrier has finished its release. */
  get done() {
    if (this.gate) return false;
    for (const c of this.alg.carriers) if (!this.env[c].done) return false;
    return true;
  }

  render(buf, from = 0, to = buf.length) {
    const { phase, out, level, target, inc, env, alg, smooth } = this;
    const mods = alg.mods, carriers = alg.carriers;
    for (let n = from; n < to; n++) {
      for (let i = 3; i >= 0; i--) {
        level[i] += (target[i] - level[i]) * smooth;
        let pm = 0;
        const m = mods[i];
        for (let j = 0; j < m.length; j++) pm += out[m[j]];
        pm *= INDEX;
        if (i === 3) pm += this.fb * 0.5 * (this.fb1 + this.fb2);
        const raw = sine(phase[i] + pm / (2 * Math.PI)) * env[i].next();
        if (i === 3) { this.fb2 = this.fb1; this.fb1 = raw; }
        out[i] = raw * level[i];
        phase[i] += inc[i];
        if (phase[i] >= 1) phase[i] -= 1;
      }
      let y = 0;
      for (let k = 0; k < carriers.length; k++) y += out[carriers[k]];
      y *= this.norm;
      // DC blocker: feedback and asymmetric modulation can push the mean off zero.
      const dc = y - this.dcX + this.dcR * this.dcY;
      this.dcX = y;
      this.dcY = dc;
      buf[n] = softClip(dc);
    }
  }
}

if (typeof registerProcessor === 'function') {
  class FmProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'gate', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
    }
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.voice = new FmVoice(sampleRate, o.patch);
      this.startFrame = Math.max(0, Math.round((o.start || 0) * sampleRate));
      this.ended = false;
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'patch') this.voice.setPatch(m.patch);
        else if (m.type === 'end') this.ended = true;
      };
    }
    process(_inputs, outputs, params) {
      if (this.ended) return false;
      const out = outputs[0][0];
      if (!out) return true;
      if (params.gate[0] < 0.5) this.voice.gateOff();
      const skip = Math.min(out.length, Math.max(0, this.startFrame - currentFrame));
      if (skip > 0) out.fill(0, 0, skip);
      if (skip < out.length) this.voice.render(out, skip, out.length);
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
      return !this.voice.done;
    }
  }
  registerProcessor('fm-voice', FmProcessor);
}
