// One vox voice, sample by sample (SPEC.md sections 3, 5.2, 6, 7 and 8). Pure TypeScript with no Web Audio, so
// the same class renders the golden vectors offline (bun test) and runs inside the AudioWorklet.
//
// Per sample: pitch (note steps, glide, ornament, vibrato, drift, snap) -> f0; keyframes -> smoothed tracks
// (F1..F5 on log2, levels); the source (Rosenberg with BLEP + BLAMP, or buzz, or whisper; jitter, shimmer,
// subharmonic, chord, tilt) plus aspiration; 8 cascaded resonators with coefficients from this sample's tracks; air
// bypass, nasal zero, overtone and frication band-passes, DC blocker; plosive bursts; x 0.12 x level.
import { AF, AH, AV, type Burst, FBW, FC, type Keyframe, N_LEVELS, NASAL, NZ, REST, forceIncreasing, keyframes, liveOnset, liveTail, startF } from './articulate';
import { BW_BASE, type ExtraVowels, SIZES, UPPER_B, UPPER_F, db, midiToHz, scaleCents, sizeScale, voiceParams } from './data';
import { Rng, blamp, blep, coef, klatt, rbjBp, tiltCoef } from './dsp';
import type { NoteEvent, Ornament, VoiceParams } from './types';

export const CAL = 0.12;
const ASP_GAIN = 0.35;
const FRIC_GAIN = 2.2;
const BURST_GAIN = 1.2;
const TWO_PI = 2 * Math.PI;

/** Python's round(): halves go to the even neighbour. Sample indexes must match the reference's. */
export function pyRound(x: number): number {
  const r = Math.round(x);
  return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Pitch offset in semitones of an ornament at `tau` seconds into a note of length `dur` (SPEC 3, step 2). */
export function ornament(o: Ornament, tau: number, dur: number): number {
  const w = o.width ?? 1;
  switch (o.type) {
    case 'scoop': return -w * Math.exp(-tau / Math.max((o.ms ?? 90) / 3000, 1e-4));
    case 'fall': {
      const ms = (o.ms ?? 150) / 1000;
      const u = Math.max(0, (tau - (dur - ms)) / ms);
      return -w * Math.min(u, 1.5) ** 2;
    }
    case 'gamaka': {
      const rate = o.rate ?? 6;
      const d = (o.from ?? 'above') === 'above' ? 1 : -1;
      const env = clip(tau / 0.08, 0, 1) * clip((dur - tau) / 0.05 + 0.2, 0, 1);
      return d * w * 0.5 * (1 - Math.cos(TWO_PI * rate * tau)) * env;
    }
    case 'trill': return Math.sin(TWO_PI * (o.rate ?? 7) * tau) > 0 ? w : 0;
    case 'mordent': return tau < (o.ms ?? 70) / 1000 ? w : 0;
    default: return 0;
  }
}

const clip = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

interface PitchEv { t: number; a: number; pitch: number; dur: number; glide: boolean; glideMs: number | undefined; legato: boolean; orn?: Ornament; syl: string; vel: number }

/** Rosenberg glottal flow derivative (closing peak -1) with BLEP + BLAMP corrections, and the flow (SPEC 6.2). */
export function rosenberg(t: number, dt: number, oq: number, sq: number): [number, number] {
  const tp = (oq * sq) / (1 + sq), tn = oq / (1 + sq);
  const norm = Math.PI / (2 * tn);
  let d = 0, g = 0;
  if (t < tp) {
    d = (Math.PI / (2 * tp)) * Math.sin((Math.PI * t) / tp);
    g = 0.5 * (1 - Math.cos((Math.PI * t) / tp));
  } else if (t < oq) {
    d = -(Math.PI / (2 * tn)) * Math.sin((Math.PI * (t - tp)) / (2 * tn));
    g = Math.cos((Math.PI * (t - tp)) / (2 * tn));
  }
  d /= norm;
  d += 0.5 * blep(mod1(t - oq), dt);
  const h0 = (Math.PI ** 2 / (2 * tp * tp)) / norm;
  const h1 = (Math.PI ** 2 / (2 * tp * tp) - Math.PI ** 2 / (4 * tn * tn)) / norm;
  d += 0.5 * h0 * dt * blamp(t, dt) + 0.5 * h1 * dt * blamp(mod1(t - tp), dt);
  return [d, g];
}

const mod1 = (x: number): number => x - Math.floor(x);

export interface VoiceOptions {
  /** Key root for snap (MIDI); 60 if none. */
  root?: number;
  /** The key's scale in cents, used for snap when the voice has no snap_scale. */
  scaleCents?: readonly number[];
  /** Extra vowels (the live vowel pad). */
  extra?: ExtraVowels;
}

export class VoxVoice {
  readonly sr: number;
  p: VoiceParams;
  private rng: Rng;
  private extra?: ExtraVowels;
  /** Samples rendered so far: the voice's own clock (t = n / sr). */
  n = 0;

  // schedule
  private ev: PitchEv[] = [];
  private kf: Keyframe[] = [];
  private lF: number[][] = [];
  private bursts: Burst[] = [];
  private prevF: number[];

  // pitch state
  private evIdx = -1;
  private owned = 0;
  private lastNote = 60;
  private prevEnd: number | null = null;
  private driftW0 = 0; private driftW1 = 0; private driftS = 0; private driftK = -1;
  private snapS = 0; private snapInit = false;
  private root = 60;
  private grid: number[] = [];
  /** Live pitch bend in semitones (a wheel); followed over about 5 ms so it never zips. 0 for offline renders. */
  bend = 0;
  private bendNow = 0;

  // tracks
  private kIdx = -1;
  private trk = new Float64Array(5 + N_LEVELS);
  private trkInit = false;
  private aF = 0; private aL = 0;
  private raw = new Float64Array(5 + N_LEVELS);

  // source
  private oscFrac: Float64Array; private oscCyc: Int32Array; private oscJit: Float64Array; private oscAmp: Float64Array;
  private oscMul: Float64Array;
  private first = true;
  private tiltA = 0; private tiltS = 0;
  private wPrev = 0;

  // overtone
  private otH = 8; private otS = 0; private otInit = false; private otEvIdx = -1; private otA = 0;
  private otCo = new Float64Array(3); private oX1 = 0; private oX2 = 0; private oY1 = 0; private oY2 = 0;

  // tract
  private y1 = new Float64Array(8); private y2 = new Float64Array(8);
  private bExpC = new Float64Array(8); private bExpB = new Float64Array(8);
  private upF = new Float64Array(3);
  private ex1 = 0; private ex2 = 0; private ex3 = 0; private ex4 = 0;
  private nCo = new Float64Array(3); private z1 = 0; private z2 = 0;
  private fCo = new Float64Array(3); private fX1 = 0; private fX2 = 0; private fY1 = 0; private fY2 = 0;
  private dcR: number; private dcX = 0; private dcY = 0;
  private airGain = 1;
  private followRef = 0;
  private out = 1;
  private active: { k: number; m: number; co: Float64Array; x1: number; x2: number; y1: number; y2: number; lv: number }[] = [];

  constructor(sr: number, params: Partial<VoiceParams>, seed = 1, opts: VoiceOptions = {}) {
    this.sr = sr;
    this.p = voiceParams(params);
    this.rng = new Rng(seed);
    this.extra = opts.extra;
    this.root = opts.root ?? 60;
    this.dcR = Math.exp((-TWO_PI * 20) / sr);
    this.setGrid(opts.scaleCents);
    this.prevF = startF(this.p, this.extra);
    const k = (this.p.chord && this.p.chord.length ? this.p.chord : [0]).length;
    this.oscFrac = new Float64Array(k); this.oscCyc = new Int32Array(k); this.oscJit = new Float64Array(k).fill(1);
    this.oscAmp = new Float64Array(k).fill(1); this.oscMul = new Float64Array(k);
    this.wPrev = this.rng.normal();
    this.configure();
  }

  private setGrid(keyCents?: readonly number[]): void {
    const sc = scaleCents(this.p.snap_scale ?? keyCents ?? 'chromatic');
    this.grid = [...sc].sort((a, b) => a - b).concat([1200]);
  }

  /** Recomputes everything that follows from the params. Safe to call while sounding (live param moves). */
  configure(over?: Partial<VoiceParams>, keyCents?: readonly number[]): void {
    if (over) { this.p = voiceParams({ ...this.p, ...over }); if (over.snap_scale !== undefined || keyCents) this.setGrid(keyCents); }
    const p = this.p, sr = this.sr;
    this.aF = coef(p.formant_smooth_ms, sr);
    this.aL = coef(2, sr);
    this.tiltA = tiltCoef(p.tilt_db, sr);
    this.airGain = db(p.air_db);
    this.out = CAL * db(p.level_db);
    const sz = SIZES[p.size]!;
    const bw = BW_BASE.map((b) => b * sz.bw_scale * p.bw_scale);
    bw[0]! *= 1 + 0.5 * p.breath;
    const ub = UPPER_B.map((b) => b * sz.bw_scale);
    const all = [...bw, ...ub];
    for (let k = 0; k < 8; k++) { this.bExpC[k] = -Math.exp((-TWO_PI * all[k]!) / sr); this.bExpB[k] = 2 * Math.exp((-Math.PI * all[k]!) / sr); }
    const kk = sizeScale(p.size, p.throat)[4]! * 2 ** (p.formant_shift / 12);
    for (let j = 0; j < 3; j++) this.upF[j] = Math.min(UPPER_F[j]! * kk, 0.45 * sr);
    const chord = p.chord && p.chord.length ? p.chord : [0];
    for (let j = 0; j < this.oscMul.length; j++) this.oscMul[j] = 2 ** ((chord[j] ?? 0) / 1200);
    this.followRef = 69 + 12 * Math.log2(sz.f0 / 440);
    this.otA = p.overtone ? coef(p.overtone.glide_ms ?? 40, sr) : 0;
  }

  setExtra(extra: ExtraVowels | undefined): void { this.extra = extra; }

  get time(): number { return this.n / this.sr; }

  // ---- scheduling -------------------------------------------------------------------------------------------

  private pushEv(e: NoteEvent): void {
    this.ev.push({ t: e.t, a: pyRound(e.t * this.sr), pitch: e.pitch, dur: e.dur, glide: !!e.glide, glideMs: e.glide_ms,
      legato: !!e.legato, orn: e.orn, syl: e.syl, vel: e.vel ?? 1 });
  }

  private pushKf(list: Keyframe[]): void {
    forceIncreasing(list, this.kf.length ? this.kf[this.kf.length - 1]!.t : -1);
    for (const k of list) { this.kf.push(k); this.lF.push(k.F.map(Math.log2)); }
  }

  /** The raw (unsmoothed) keyframe values at time t, as [log2 F1..F5, levels...]. */
  private rawAt(t: number, out: Float64Array): void {
    const kf = this.kf, L = this.lF;
    if (!kf.length) {
      const F = this.prevF;
      for (let j = 0; j < 5; j++) out[j] = Math.log2(F[j]!);
      for (let j = 0; j < N_LEVELS; j++) out[5 + j] = REST[j]!;
      return;
    }
    let i = this.kIdx;
    if (i >= kf.length) i = kf.length - 1;
    while (i > 0 && kf[i]!.t > t) i--;
    while (i + 1 < kf.length && t >= kf[i + 1]!.t) i++;
    this.kIdx = i;
    if (i < 0 || (i === 0 && t < kf[0]!.t)) {
      for (let j = 0; j < 5; j++) out[j] = L[0]![j]!;
      for (let j = 0; j < N_LEVELS; j++) out[5 + j] = kf[0]!.lv[j]!;
      return;
    }
    if (i === kf.length - 1) {
      for (let j = 0; j < 5; j++) out[j] = L[i]![j]!;
      for (let j = 0; j < N_LEVELS; j++) out[5 + j] = kf[i]!.lv[j]!;
      return;
    }
    const x0 = kf[i]!.t, x1 = kf[i + 1]!.t, dx = x1 - x0, u = t - x0;
    const a = L[i]!, b = L[i + 1]!, la = kf[i]!.lv, lb = kf[i + 1]!.lv;
    for (let j = 0; j < 5; j++) out[j] = ((b[j]! - a[j]!) / dx) * u + a[j]!;
    for (let j = 0; j < N_LEVELS; j++) out[5 + j] = ((lb[j]! - la[j]!) / dx) * u + la[j]!;
  }

  /** Drops keyframes after t and holds the value the tracks were heading for at t (live note changes). */
  cutAt(t: number): void {
    const kf = this.kf;
    if (!kf.length || kf[kf.length - 1]!.t <= t) return;
    const raw = new Float64Array(5 + N_LEVELS);
    this.rawAt(t, raw);
    let i = kf.length;
    while (i > 0 && kf[i - 1]!.t > t) i--;
    kf.length = i; this.lF.length = i;
    kf.push({ t, F: Array.from(raw.subarray(0, 5), (v) => 2 ** v), lv: Array.from(raw.subarray(5)) });
    this.lF.push(Array.from(raw.subarray(0, 5)));
    this.bursts = this.bursts.filter((b) => b.t <= t);
    if (this.kIdx >= kf.length) this.kIdx = kf.length - 1;
  }

  /** Offline (and pattern) scheduling: a batch of events with known lengths, all starting at or after now. */
  schedule(events: readonly NoteEvent[]): void {
    if (!events.length) return;
    const ev = [...events].sort((a, b) => a.t - b.t);
    this.cutAt(ev[0]!.t);
    for (const e of ev) this.pushEv(e);
    const { kf, bursts } = keyframes(ev, this.p, this.extra);
    this.pushKf(kf);
    this.bursts.push(...bursts);
    this.bursts.sort((a, b) => a.t - b.t);
  }

  /**
   * Live note-on at voice time e.t (normally now). `expect` is the length the vowel targets are spread over
   * (SPEC 11). `legatoFrom` true: the previous note is still held, so this one slurs in (no restart, glide).
   */
  noteOn(e: NoteEvent, expect: number, legatoFrom = false): void {
    this.cutAt(e.t);
    const prev = this.ev[this.ev.length - 1];
    if (prev && legatoFrom) { prev.legato = true; prev.dur = Math.max(0, e.t - prev.t); }
    this.pushEv({ ...e, dur: e.dur > 0 ? e.dur : expect });
    const kf: Keyframe[] = [], bursts: Burst[] = [];
    this.prevF = liveOnset(e, expect, legatoFrom, this.prevF, this.p, kf, bursts, this.extra);
    this.pushKf(kf);
    this.bursts.push(...bursts);
  }

  /** Live note-off at voice time t: the coda (if any) and the release start now. */
  noteOff(t: number): void {
    const e = this.ev[this.ev.length - 1];
    if (!e) return;
    e.dur = Math.max(0, t - e.t);
    this.cutAt(t);
    const kf: Keyframe[] = [];
    // the vowel the note ended on: its last keyframe's formants
    const last = this.kf[this.kf.length - 1];
    const prevF = last ? last.F : this.prevF;
    this.prevF = liveTail(e.syl, e.vel, e.t, t, prevF, this.p, this.kf.length ? this.kf : kf, this.extra);
    if (!this.kf.length) this.pushKf(kf);
    else this.lF.length = 0, this.lF.push(...this.kf.map((k) => k.F.map(Math.log2)));
  }

  /** Moves the vowel of the sounding note to formants F (Hz, male table) over `ms` (the vowel pad). */
  retarget(F: readonly number[], ms = 30): void {
    const t = this.time;
    const last = this.kf[this.kf.length - 1];
    if (!last || last.lv[AV]! + last.lv[AH]! <= 0) return;
    this.cutAt(t);
    const sc = sizeScale(this.p.size, this.p.throat), fs = 2 ** (this.p.formant_shift / 12);
    const lv = [...this.kf[this.kf.length - 1]!.lv];
    this.pushKf([{ t: t + ms / 1000, F: F.map((f, k) => f * sc[k]! * fs), lv }]);
  }

  /** True once every scheduled sound has finished and the output has died away. */
  done(): boolean {
    const last = this.kf[this.kf.length - 1];
    if (!last) return this.n > 0;
    if (this.active.length || this.bursts.length) return false;
    if (last.lv[AV]! + last.lv[AH]! + last.lv[AF]! > 0) return false;
    return this.time > last.t + 0.25;
  }

  /** Is a note still holding (its vowel not released)? */
  holding(): boolean {
    const last = this.kf[this.kf.length - 1];
    return !!last && last.lv[AV]! + last.lv[AH]! + last.lv[AF]! > 0;
  }

  // ---- rendering --------------------------------------------------------------------------------------------

  private pitchAt(n: number, t: number): number {
    const ev = this.ev, p = this.p;
    while (this.evIdx + 1 < ev.length && n >= ev[this.evIdx + 1]!.a) {
      if (this.evIdx >= 0) this.prevEnd = this.owned > 0 ? this.lastNote : ev[this.evIdx]!.pitch;
      this.evIdx++; this.owned = 0;
    }
    let note: number;
    let vibEnv = 0;
    if (this.evIdx < 0) {
      note = ev.length ? ev[0]!.pitch : 60;
    } else {
      const i = this.evIdx, e = ev[i]!;
      const tau = t - e.t;
      note = e.pitch;
      const gm = e.glideMs ?? p.glide_ms;
      if (i > 0 && gm > 0 && this.prevEnd !== null) {
        const q = ev[i - 1]!;
        const gap = e.t - (q.t + q.dur);
        if (p.glide_mode === 'always' || e.glide || gap < 0.005) note += (this.prevEnd - e.pitch) * Math.exp(-tau / (gm / 3000));
      }
      if (e.orn) note += ornament(e.orn, tau, e.dur);
      this.owned++;
      vibEnv = clip((t - e.t - p.vibrato_delay_ms / 1000) / 0.2, 0, 1);
    }
    this.lastNote = note;
    let pt = note;
    if (p.vibrato_cents > 0) pt += (p.vibrato_cents / 100) * Math.sin(TWO_PI * p.vibrato_rate * t) * vibEnv;
    if (p.drift_cents > 0) pt += this.drift(n);
    if (p.snap > 0) {
      const R = this.root;
      const rel = (pt - R) * 100;
      const o = Math.floor(rel / 1200);
      const r = rel - 1200 * o;
      let best = this.grid[0]!, bd = Math.abs(r - best);
      for (let j = 1; j < this.grid.length; j++) { const d = Math.abs(r - this.grid[j]!); if (d < bd) { bd = d; best = this.grid[j]!; } }
      const d = R + (o * 1200 + best) / 100 - pt;
      const a = coef(p.retune_ms, this.sr);
      this.snapS = this.snapInit ? a * this.snapS + (1 - a) * d : d;
      this.snapInit = true;
      pt += p.snap * this.snapS;
    }
    return pt;
  }

  /** Slow random wander (SPEC 3 step 4, the real-time form): 100 Hz smoothed noise with unit sd, interpolated. */
  private drift(n: number): number {
    const p = this.p;
    const hop = this.sr / 100;
    const pos = n / hop, k = Math.floor(pos);
    const a = coef(1000 / (TWO_PI * p.drift_rate), 100);
    const norm = 1 / Math.sqrt((1 - a) / (1 + a));
    while (this.driftK < k) {
      if (this.driftK < 0) { this.driftS = this.rng.normal() / norm; this.driftW1 = this.driftS; }
      this.driftW0 = this.driftW1;
      this.driftS = a * this.driftS + (1 - a) * this.rng.normal();
      this.driftW1 = this.driftS;
      this.driftK++;
    }
    const w = this.driftW0 + (this.driftW1 - this.driftW0) * (pos - k);
    return ((w * norm) * p.drift_cents) / 100;
  }

  /** Renders `count` samples, adding them (x gain) into out[offset...]. */
  process(out: Float32Array | Float64Array, offset: number, count: number, gain = 1): void {
    const p = this.p, sr = this.sr;
    const raw = this.raw, trk = this.trk;
    const nOsc = this.oscFrac.length, oscNorm = 1 / Math.sqrt(nOsc);
    const whisper = p.source === 'whisper', buzz = p.source === 'buzz';
    const jit = p.jitter / 100, shim = p.shimmer_db, sub = p.subharmonic;
    const F = [0, 0, 0, 0, 0, 0, 0, 0];
    const co = new Float64Array(3);
    const ov = p.overtone && (p.overtone.level ?? 0) > 0 ? p.overtone : null;
    const hs = ov ? (ov.harmonics && ov.harmonics.length ? ov.harmonics : [8]) : [8];
    for (let s = 0; s < count; s++) {
      const n = this.n, t = n / sr;
      // pitch
      const pt = this.pitchAt(n, t);
      if (this.bend !== this.bendNow) this.bendNow += (this.bend - this.bendNow) * (Math.abs(this.bend - this.bendNow) < 1e-4 ? 1 : 1 - Math.exp(-1 / (0.005 * sr)));
      const f0 = clip(midiToHz(pt + this.bendNow), 25, 2000);
      // tracks
      this.rawAt(t, raw);
      if (!this.trkInit) { trk.set(raw); this.trkInit = true; }
      else {
        const aF = this.aF, aL = this.aL;
        for (let j = 0; j < 5; j++) trk[j] = aF * trk[j]! + (1 - aF) * raw[j]!;
        for (let j = 0; j < N_LEVELS; j++) {
          const a = j === AV || j === AH || j === AF || j === NASAL ? aL : aF;
          trk[5 + j] = a * trk[5 + j]! + (1 - a) * raw[5 + j]!;
        }
      }
      const follow = p.formant_follow ? 2 ** ((p.formant_follow * (pt - this.followRef)) / 12) : 1;
      for (let j = 0; j < 5; j++) F[j] = 2 ** trk[j]! * follow;
      for (let j = 0; j < 3; j++) F[5 + j] = this.upF[j]! * follow;
      let av = trk[5 + AV]!, ah = trk[5 + AH]!;
      const af = trk[5 + AF]!;
      // source
      let g = 0, flow = 0;
      if (whisper) {
        ah = Math.max(ah, 0.8 * av); av = 0;
      } else {
        for (let j = 0; j < nOsc; j++) {
          if (this.first) {
            this.oscFrac[j] = 0; this.oscCyc[j] = 0;
            this.oscJit[j] = jit > 0 ? 1 + jit * this.rng.normal() : 1;
            this.oscAmp[j] = this.cycleAmp(0, shim, sub);
          } else {
            let fr = this.oscFrac[j]! + (f0 * this.oscMul[j]! * this.oscJit[j]!) / sr;
            while (fr >= 1) {
              fr -= 1;
              const c = ++this.oscCyc[j]!;
              if (jit > 0) this.oscJit[j] = 1 + jit * this.rng.normal();
              this.oscAmp[j] = this.cycleAmp(c, shim, sub);
            }
            this.oscFrac[j] = fr;
          }
          const ph = this.oscFrac[j]!, dt = (f0 * this.oscMul[j]! * this.oscJit[j]!) / sr;
          let e: number, fl: number;
          if (buzz) { e = 0.35 * (2 * ph - 1 - blep(ph, dt)); fl = 1 - ph; }
          else [e, fl] = rosenberg(ph, dt, p.oq, p.sq);
          g += e * this.oscAmp[j]!; flow += fl;
        }
        g *= oscNorm; flow /= nOsc;
        if (this.tiltA > 0) { this.tiltS = this.first ? g : this.tiltA * this.tiltS + (1 - this.tiltA) * g; g = this.tiltS; }
      }
      this.first = false;
      const w = this.rng.normal();
      const asp = 0.5 * (w - this.wPrev) * (0.4 + 0.6 * flow);
      this.wPrev = w;
      const ex = av * g + ASP_GAIN * ah * asp;
      // tract: the cascade
      let x = ex;
      const y1 = this.y1, y2 = this.y2;
      for (let k = 0; k < 8; k++) {
        const f = Math.min(F[k]!, 0.45 * sr);
        const C = this.bExpC[k]!, Bc = this.bExpB[k]! * Math.cos((TWO_PI * f) / sr);
        const v = (1 - Bc - C) * x + Bc * y1[k]! + C * y2[k]!;
        y2[k] = y1[k]!; y1[k] = v; x = v;
      }
      // air bypass
      x += (this.airGain * (ex + 2 * this.ex1 - 2 * this.ex3 - this.ex4)) / 8;
      this.ex4 = this.ex3; this.ex3 = this.ex2; this.ex2 = this.ex1; this.ex1 = ex;
      // nasal zero
      const nasal = trk[5 + NASAL]!;
      klatt(trk[5 + NZ]!, 100, sr, this.nCo);
      const z = (x - this.nCo[1]! * this.z1 - this.nCo[2]! * this.z2) / this.nCo[0]!;
      this.z2 = this.z1; this.z1 = x;
      x = x + nasal * (z - x);
      // overtone band-pass
      if (ov) {
        if (this.otEvIdx < this.evIdx) { this.otEvIdx = this.evIdx; this.otH = hs[this.evIdx % hs.length]!; }
        else if (this.evIdx < 0) this.otH = hs[0]!;
        this.otS = this.otInit ? this.otA * this.otS + (1 - this.otA) * this.otH : this.otH;
        this.otInit = true;
        rbjBp(Math.min(this.otS * f0, 0.42 * sr), ov.bw ?? 40, sr, this.otCo);
        const v = this.otCo[0]! * (x - this.oX2) + this.otCo[1]! * this.oY1 - this.otCo[2]! * this.oY2;
        this.oX2 = this.oX1; this.oX1 = x; this.oY2 = this.oY1; this.oY1 = v;
        x += ov.level * clip(av, 0, 1) * v;
      }
      // frication band-pass
      const fric = FRIC_GAIN * af * this.rng.normal();
      rbjBp(trk[5 + FC]!, trk[5 + FBW]!, sr, this.fCo);
      const fv = this.fCo[0]! * (fric - this.fX2) + this.fCo[1]! * this.fY1 - this.fCo[2]! * this.fY2;
      this.fX2 = this.fX1; this.fX1 = fric; this.fY2 = this.fY1; this.fY1 = fv;
      x += fv;
      // DC blocker
      const d = x - this.dcX + this.dcR * this.dcY;
      this.dcX = x; this.dcY = d;
      let y = d;
      // bursts
      while (this.bursts.length && n >= pyRound(this.bursts[0]!.t * sr)) {
        const b = this.bursts.shift()!;
        const m = Math.max(pyRound((b.ms / 1000) * sr), 8);
        const bco = new Float64Array(3);
        rbjBp(b.fc * 2 ** (p.formant_shift / 12), b.bw, sr, bco);
        this.active.push({ k: 0, m, co: bco, x1: 0, x2: 0, y1: 0, y2: 0, lv: b.level });
      }
      for (let i = this.active.length - 1; i >= 0; i--) {
        const b = this.active[i]!;
        const u = this.rng.normal() * (0.5 - 0.5 * Math.cos((TWO_PI * b.k) / (b.m - 1)));
        const v = b.co[0]! * (u - b.x2) + b.co[1]! * b.y1 - b.co[2]! * b.y2;
        b.x2 = b.x1; b.x1 = u; b.y2 = b.y1; b.y1 = v;
        y += v * BURST_GAIN * b.lv;
        if (++b.k >= b.m) this.active.splice(i, 1);
      }
      out[offset + s] = (out[offset + s] as number) + y * this.out * gain;
      this.n++;
      void co;
    }
    this.prune();
  }

  private cycleAmp(c: number, shim: number, sub: number): number {
    let a = shim > 0 ? 10 ** ((shim * this.rng.normal()) / 20) : 1;
    if (sub > 0 && c % 2 === 1) a *= 1 - sub;
    return a;
  }

  /** Forget keyframes and events the clock has passed (live voices run for a long time). */
  private prune(): void {
    if (this.kIdx > 64) {
      const drop = this.kIdx - 1;
      this.kf.splice(0, drop); this.lF.splice(0, drop); this.kIdx -= drop;
    }
    if (this.evIdx > 16) {
      const drop = this.evIdx - 1;
      this.ev.splice(0, drop); this.evIdx -= drop; this.otEvIdx -= drop;
    }
  }
}

/** Renders one voice offline, as the reference's voice.render (SPEC 2-8). Returns mono samples. */
export function renderVoice(events: readonly NoteEvent[], params: Partial<VoiceParams>, opts: { sr?: number; seconds?: number; seed?: number; root?: number; scaleCents?: readonly number[] } = {}): Float64Array {
  const sr = opts.sr ?? 48000;
  const p = voiceParams(params);
  const end = events.length ? Math.max(...events.map((e) => e.t + e.dur)) : 0.5;
  const n = pyRound((opts.seconds ?? end + p.release_ms / 1000 + 0.15) * sr);
  const v = new VoxVoice(sr, p, opts.seed ?? 1, { root: opts.root, scaleCents: opts.scaleCents });
  v.schedule(events);
  const y = new Float64Array(n);
  v.process(y, 0, n);
  return y;
}

export { AF, AH, AV, FBW, FC };
