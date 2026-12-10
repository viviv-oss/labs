// STRETCH: time stretching with pitch kept, or pitch shifting with time kept, three ways.
//
// - WSOLA: overlapping grains (sin^2 fades, so two grains always sum to one). Each new grain starts near where the
//   time position says, nudged within a small search window to the offset whose waveform best matches what the
//   grain it replaces is about to play (normalised cross-correlation on a decimated mono sum). Matching waveforms
//   crossfade without phasing, so a sine stays a clean sine at any speed. Transients (Keep): onsets are detected as
//   the audio comes in (1 ms energy against 50 ms energy); grains are kept from reading into an onset before it is
//   due, and when the time position reaches it a grain starts exactly there with a 2 ms fade while the others are
//   cut over the same 2 ms. So a drum hit plays once and sharp instead of smeared or doubled.
// - Granular: four overlapping Hann grains per grain length (no alignment), with seeded position scatter.
// - Smear: an extreme stretch in the spirit of paulstretch (the idea is public; this is our own code). Big windows
//   (250 ms to about 2.7 s), each frame's spectrum keeps its magnitudes and gets a fresh random phase per bin (the
//   same phase for left and right, so the image holds), windowed again and overlap-added at an eighth of a window. 8x to
//   1000x. The FFT work for the next frame is spread over the current hop, so no single audio block pays for it.
//
// Sources: Input stretches the incoming audio from a running 48 s history. Slowing down reads further and further
// back; when the read point is more than 6 s behind it jumps forward (a grain crossfade). Faster than 1x catches up
// with the write point and jumps back. Freeze on Input stops writing the history, so the frozen moment stays.
// Held plays a captured buffer (`capture` grabs the last `bars` at the host tempo); it loops seamlessly because the
// capture blends its last 10 ms into the audio just before its start.
//
// `StretchReader` (WSOLA and Granular over any `Tape`) is exported: the looper's Keep pitch mode reads its loop with
// it. Fully wet. Seeded randomness (scatter, smear phases), so a seed always gives the same output.
import { type EffectDef, type EffectDsp, type ParamSpec, Smoother, smoothers, snapAll } from '../../core';
import { Rng } from './crushkit';
import { Glide } from './glide';

export const BAR_OPTIONS = ['1', '2', '4', '8'] as const;
export const BAR_COUNTS = [1, 2, 4, 8] as const;
export const STRETCH_MODES = ['WSOLA', 'Granular', 'Smear'] as const;

/** Seconds of history kept: 8 bars at 40 BPM is 48 s. */
export const HISTORY_SEC = 48.5;

/** Length in samples of `bars` 4/4 bars at `bpm`. */
export const barsToSamples = (bars: number, bpm: number, sr: number): number => Math.round(((bars * 240) / bpm) * sr);

// ---------------------------------------------------------------------------------------------------------------
// Shared pieces: a wrapping stereo buffer, Hermite reads, seamless loop capture, onsets, sin^2 fades.

/** A stereo buffer read with wrap-around at `len` (a loop, a captured buffer, or a circular history). */
export interface Tape { l: Float32Array; r: Float32Array; len: number }

export const newTape = (capacity: number): Tape => ({ l: new Float32Array(capacity), r: new Float32Array(capacity), len: 0 });

const herm = (xm1: number, x0: number, x1: number, x2: number, f: number): number => {
  const c1 = 0.5 * (x1 - xm1), c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2, c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * f + c2) * f + c1) * f + x0;
};

/** 4-point Hermite read of both channels at fractional position `p` (any real; wraps at tape.len) into o[0], o[1]. */
export function readTape(t: Tape, p: number, o: Float64Array): void {
  const len = t.len;
  if (len < 4) { o[0] = 0; o[1] = 0; return; }
  let i = Math.floor(p); const f = p - i;
  i %= len; if (i < 0) i += len;
  const a = i === 0 ? len - 1 : i - 1, b = i + 1 === len ? 0 : i + 1, c = b + 1 === len ? 0 : b + 1;
  const L = t.l, R = t.r;
  o[0] = herm(L[a]!, L[i]!, L[b]!, L[c]!, f);
  o[1] = herm(R[a]!, R[i]!, R[b]!, R[c]!, f);
}

/** Linear read of the mono sum (for alignment search, where speed matters more than the last bit of quality). */
function monoAt(t: Tape, p: number): number {
  const len = t.len;
  let i = Math.floor(p); const f = p - i;
  i %= len; if (i < 0) i += len;
  const b = i + 1 === len ? 0 : i + 1;
  const a0 = t.l[i]! + t.r[i]!, a1 = t.l[b]! + t.r[b]!;
  return a0 + (a1 - a0) * f;
}

const mod = (x: number, n: number): number => { const m = x % n; return m < 0 ? m + n : m; };

/** sin^2(pi/2 * x) for x in 0..1, from a table: the fade-in curve; 1 minus it is the matching fade-out. */
const S2_SIZE = 1024;
const S2_TABLE = (() => { const t = new Float64Array(S2_SIZE + 2); for (let i = 0; i <= S2_SIZE + 1; i++) t[i] = Math.sin((Math.PI / 2) * Math.min(1, i / S2_SIZE)) ** 2; return t; })();
export function fadeIn(x: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const p = x * S2_SIZE, i = Math.floor(p);
  return S2_TABLE[i]! + (S2_TABLE[i + 1]! - S2_TABLE[i]!) * (p - i);
}

/**
 * Copy the `len` samples of a circular history that end just before absolute position `end` into `dst` (from 0),
 * and blend its last `fade` samples into the ones just before the start, so reading past the end into the start is
 * continuous: the copy loops without a click, forwards or backwards.
 */
export function captureLoop(src: Tape, end: number, len: number, dst: Tape, fade: number): void {
  const start = end - len, n = src.len;
  for (let k = 0; k < len; k++) { const j = mod(start + k, n); dst.l[k] = src.l[j]!; dst.r[k] = src.r[j]!; }
  const f = Math.min(fade, Math.floor(len / 4));
  for (let j = 0; j < f; j++) {
    const k = len - f + j, pre = mod(start - f + j, n), g = fadeIn((j + 1) / f);
    dst.l[k] = dst.l[k]! * (1 - g) + src.l[pre]! * g;
    dst.r[k] = dst.r[k]! * (1 - g) + src.r[pre]! * g;
  }
  dst.len = len;
}

/** Onset detector: fast (1 ms) energy jumps well above slow (50 ms) energy, at most one per 40 ms. */
export class OnsetDetector {
  private es = 0; private el = 0; private hold = 0;
  private readonly aS: number; private readonly aL: number; private readonly refractory: number;
  constructor(sr: number) {
    this.aS = 1 - Math.exp(-1 / (0.001 * sr)); this.aL = 1 - Math.exp(-1 / (0.05 * sr));
    this.refractory = Math.round(0.04 * sr);
  }
  /** Feed one mono sample; true on an onset (about 1 ms after it starts). */
  run(x: number): boolean {
    const e = x * x;
    this.es += (e - this.es) * this.aS; this.el += (e - this.el) * this.aL;
    if (this.es < 1e-30) this.es = 0; if (this.el < 1e-30) this.el = 0;
    if (this.hold > 0) { this.hold--; return false; }
    if (this.es > 8 * this.el + 1e-5) { this.hold = this.refractory; return true; }
    return false;
  }
  clear(): void { this.es = 0; this.el = 0; this.hold = 0; }
}

/** The last 256 onset positions (absolute history positions, or positions inside a held buffer). */
export class OnsetList {
  private readonly pos = new Float64Array(256);
  private n = 0; private w = 0;
  add(p: number): void { this.pos[this.w] = p; this.w = (this.w + 1) & 255; if (this.n < 256) this.n++; }
  clear(): void { this.n = 0; this.w = 0; }
  get count(): number { return this.n; }
  /** First onset strictly after p, or Infinity. */
  firstAfter(p: number): number {
    let best = Infinity;
    for (let i = 0; i < this.n; i++) { const v = this.pos[i]!; if (v > p && v < best) best = v; }
    return best;
  }
  /** Copy the onsets in [a, b) into `into`, shifted so a is 0. */
  copyRange(a: number, b: number, into: OnsetList): void {
    into.clear();
    for (let i = 0; i < this.n; i++) { const v = this.pos[i]!; if (v >= a && v < b) into.add(v - a); }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// StretchReader: WSOLA and granular over a Tape.

interface Voice {
  /** 0 off, 1 fading in, 2 holding, 3 fading out. */
  st: number;
  rp: number; rate: number;
  ph: number; inc: number;
  /** Granular voices fade out on their own after fading in. */
  auto: boolean;
  /** Cut: progress 0..1 of a fade-out multiplied over the voice's own envelope (-1 = not cut). */
  kph: number; kinc: number;
}

const MAX_VOICES = 6;
/** WSOLA alignment: correlate at most this long a stretch, on about this many points. */
const ALIGN_MS = 12, ALIGN_POINTS = 96;
/** Transients: a grain starts this long before an onset, fades in over XT, and later grains start after POST. */
const PRE_MS = 3, XT_MS = 2, POST_MS = 5;

export class StretchReader {
  /** 0 WSOLA, 1 Granular. */
  mode = 0;
  /** Grain length in output samples. */
  grain = 3840;
  scatter = 0;
  transients = false;
  tape: Tape = newTape(4);
  /** For a live history: grains (and their search) must stay inside [lo, hi). */
  bounded = false; lo = 0; hi = 0;
  onsets: OnsetList | null = null;
  /** The source wraps (a held buffer or loop), so onset positions repeat every tape.len. */
  wrapped = false;

  private readonly voices: Voice[] = Array.from({ length: MAX_VOICES }, () => ({ st: 0, rp: 0, rate: 1, ph: 0, inc: 0, auto: false, kph: -1, kinc: 0 }));
  private untilHop = 0;
  private readonly rng = new Rng(1);
  private seedVal = 1;
  private readonly norm: Smoother;
  private readonly o = new Float64Array(2);
  private readonly ref = new Float64Array(ALIGN_POINTS);
  private nextOn = Infinity; private lastOn = -Infinity; private lastNom = 0;
  private readonly pre: number; private readonly xt: number; private readonly post: number;
  private appliedMode = 0;

  constructor(private readonly sr: number, seed = 1) {
    this.norm = new Smoother(sr, 1, 50);
    this.pre = Math.round((PRE_MS / 1000) * sr); this.xt = Math.round((XT_MS / 1000) * sr); this.post = Math.round((POST_MS / 1000) * sr);
    this.setSeed(seed);
  }

  setSeed(seed: number): void { this.seedVal = seed; this.rng.seed(seed * 2654435761 + 7); }

  reset(): void {
    for (const v of this.voices) { v.st = 0; v.kph = -1; }
    this.untilHop = 0; this.nextOn = Infinity; this.lastOn = -Infinity;
    this.rng.seed(this.seedVal * 2654435761 + 7);
    this.norm.setNow(this.mode === 1 ? 0.5 : 1); this.appliedMode = this.mode;
  }

  /** The time position jumped (or the source changed): re-find onsets and start a fresh grain now. */
  seek(nominal: number): void {
    this.untilHop = 0; this.lastNom = nominal;
    this.nextOn = this.onsets ? this.onsets.firstAfter(nominal) : Infinity;
  }

  /** A new onset was detected at absolute position p (live history). */
  noteOnset(p: number): void { if (p > this.lastNom && p < this.nextOn) this.nextOn = p; }

  /** Voices currently sounding (for tests and the CPU table). */
  get active(): number { let n = 0; for (const v of this.voices) if (v.st) n++; return n; }

  private free(): Voice {
    for (const v of this.voices) if (v.st === 0) return v;
    // All busy (only after many quick onsets): take the quietest-looking one, the oldest cut.
    let best = this.voices[0]!;
    for (const v of this.voices) if (v.kph > best.kph) best = v;
    return best;
  }

  private cutAll(len: number): void {
    const inc = 1 / Math.max(1, len);
    for (const v of this.voices) if (v.st && v.kph < 0 && !v.auto) { v.kph = 0; v.kinc = inc; }
  }

  private clampBounds(s: number, span: number, search: number): number {
    if (!this.bounded) return s;
    const lo = this.lo + search + 4, hi = this.hi - Math.max(0, span) - search - 4;
    return hi < lo ? hi : Math.min(hi, Math.max(lo, s));
  }

  /** The offset within +-search of s whose waveform best continues what voice `cur` is about to play. */
  private align(s: number, search: number, cur: Voice, rate: number, xlen: number): number {
    if (search < 1) return s;
    const t = this.tape;
    const lc = Math.min(xlen, Math.round((ALIGN_MS / 1000) * this.sr));
    const stride = Math.max(1, Math.floor(lc / ALIGN_POINTS));
    const pts = Math.min(ALIGN_POINTS, Math.floor(lc / stride));
    if (pts < 4) return s;
    for (let j = 0; j < pts; j++) this.ref[j] = monoAt(t, cur.rp + j * stride * cur.rate);
    const base = Math.round(s);
    const score = (d: number): number => {
      let sab = 0, sbb = 1e-9;
      const p0 = base + d;
      for (let j = 0; j < pts; j++) { const b = monoAt(t, p0 + j * stride * rate); sab += this.ref[j]! * b; sbb += b * b; }
      return sab / Math.sqrt(sbb);
    };
    const coarse = Math.max(1, Math.floor(search / 64));
    let best = 0, bestScore = -Infinity;
    for (let d = -search; d <= search; d += coarse) { const v = score(d); if (v > bestScore) { bestScore = v; best = d; } }
    if (coarse > 1) {
      const c = best;
      for (let d = Math.max(-search, c - coarse + 1); d <= Math.min(search, c + coarse - 1); d++) {
        if (d === c) continue;
        const v = score(d); if (v > bestScore) { bestScore = v; best = d; }
      }
    }
    return base + best;
  }

  private jitter(rate: number): number {
    if (this.scatter <= 0) return 0;
    const range = Math.min(0.5 * this.sr, 2 * this.grain * Math.abs(rate));
    return (this.rng.next() * 2 - 1) * this.scatter * range;
  }

  private startWsola(nominal: number, rate: number, onset: number): void {
    const hop = Math.max(16, Math.round(this.grain / 2));
    const x = onset >= 0 ? this.xt : hop;
    const span = this.grain * rate;
    const search = onset >= 0 ? 0 : Math.round(Math.min(this.grain / 4, (ALIGN_MS / 1000) * this.sr));
    let s: number;
    if (onset >= 0) s = onset - this.pre;
    else {
      s = nominal + this.jitter(rate);
      if (this.transients && rate > 0) {
        // Never read into an onset before it is due, and never back into the attack of the last one.
        if (this.nextOn < s + span + search + this.pre) s = this.nextOn - this.pre - span - search;
        const after = this.lastOn + this.post + search;
        if (nominal - this.lastOn < 2 * span && s < after) s = after;
      }
    }
    s = this.clampBounds(s, span, search);
    let cur: Voice | null = null;
    for (const v of this.voices) if (v.st && v.kph < 0 && !v.auto && (!cur || v.st === 2)) cur = v;
    if (cur && search > 0) s = this.align(s, search, cur, rate, x);
    this.cutAll(x);
    const v = this.free();
    v.st = 1; v.rp = s; v.rate = rate; v.ph = 0; v.inc = 1 / x; v.auto = false; v.kph = -1;
    this.untilHop = hop;
  }

  private startGranular(nominal: number, rate: number): void {
    const g = Math.max(32, Math.round(this.grain));
    const s = this.clampBounds(nominal + this.jitter(rate), g * rate, 0);
    const v = this.free();
    v.st = 1; v.rp = s; v.rate = rate; v.ph = 0; v.inc = 2 / g; v.auto = true; v.kph = -1;
    this.untilHop = Math.max(8, Math.round(g / 4));
  }

  /**
   * One output sample into out[0], out[1]. `nominal` is the time position in the tape (the caller moves it: by the
   * speed for a stretch, by a scrub glide, or not at all for a freeze); `rate` is the pitch ratio grains read at
   * (negative reads backwards).
   */
  tick(nominal: number, rate: number, out: Float64Array): void {
    if (this.mode !== this.appliedMode) {
      // Switching mode: WSOLA voices hold until cut, so cut them; granular voices fade out on their own.
      this.cutAll(Math.max(16, Math.round(this.grain / 2)));
      this.appliedMode = this.mode; this.untilHop = 0;
    }
    if (this.transients && this.mode === 0 && this.onsets && rate > 0) {
      if (this.wrapped && nominal < this.lastNom - this.tape.len / 2) this.nextOn = this.onsets.firstAfter(-1);
      this.lastNom = nominal;
      if (nominal >= this.nextOn) {
        const o = this.nextOn;
        this.nextOn = this.onsets.firstAfter(o);
        this.lastOn = o;
        this.startWsola(nominal, rate, o);
      }
    } else this.lastNom = nominal;
    if (--this.untilHop <= 0) {
      if (this.mode === 1) this.startGranular(nominal, rate); else this.startWsola(nominal, rate, -1);
    }
    let l = 0, r = 0;
    const o = this.o;
    for (const v of this.voices) {
      if (v.st === 0) continue;
      let g: number;
      if (v.st === 1) { g = fadeIn(v.ph); v.ph += v.inc; if (v.ph >= 1) { v.ph = 0; v.st = v.auto ? 3 : 2; } }
      else if (v.st === 2) g = 1;
      else { g = 1 - fadeIn(v.ph); v.ph += v.inc; if (v.ph >= 1) v.st = 0; }
      if (v.kph >= 0) { g *= 1 - fadeIn(v.kph); v.kph += v.kinc; if (v.kph >= 1) { v.st = 0; v.kph = -1; } }
      readTape(this.tape, v.rp, o);
      l += o[0]! * g; r += o[1]! * g;
      v.rp += v.rate;
    }
    this.norm.set(this.mode === 1 ? 0.5 : 1);
    const n = this.norm.next();
    out[0] = l * n; out[1] = r * n;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// SmearEngine: random-phase spectral frames, overlap-added at an eighth of a window, FFT work spread over each hop.

const IDLE = 0, FILL = 1, REV1 = 2, FWD = 3, RAND = 4, REV2 = 5, INV = 6, READY = 7;
/** Frames overlap 8 times: more independent random-phase frames per moment keep a smeared tone steadier. */
const SMEAR_OVERLAP = 8;
/** Output level: Hann analysis and synthesis at 8x overlap leave random-phase noise at 9/8 of the input power. */
const SMEAR_GAIN = Math.sqrt(8 / 9);

export class SmearEngine {
  readonly maxN: number;
  tape: Tape = newTape(4);
  private n = 0; private logN = 0; private wantN: number;
  private readonly re: Float64Array; private readonly im: Float64Array; private readonly win: Float64Array;
  private readonly rev: Uint32Array;
  private readonly cosT: Float64Array; private readonly sinT: Float64Array;
  private readonly olaL: Float64Array; private readonly olaR: Float64Array; private readonly mask: number;
  private olaPos = 0; private untilFrame = 0;
  private phase = IDLE; private jk = 0; private half = 1; private jobPos = 0; private jobRate = 1;
  private readonly rng = new Rng(1);
  private seedVal = 1;
  private readonly o = new Float64Array(2);
  private readonly minN: number;

  constructor(sr: number, seed = 1) {
    let m = 1; while (m < 2.5 * sr) m <<= 1;
    this.maxN = m;
    let mn = 1; while (mn < 0.25 * sr) mn <<= 1;
    this.minN = mn; this.wantN = mn;
    this.re = new Float64Array(m); this.im = new Float64Array(m); this.win = new Float64Array(m);
    this.rev = new Uint32Array(m);
    this.cosT = new Float64Array(m / 2); this.sinT = new Float64Array(m / 2);
    for (let k = 0; k < m / 2; k++) { this.cosT[k] = Math.cos((2 * Math.PI * k) / m); this.sinT[k] = Math.sin((2 * Math.PI * k) / m); }
    this.olaL = new Float64Array(m); this.olaR = new Float64Array(m); this.mask = m - 1;
    this.setSeed(seed);
  }

  setSeed(seed: number): void { this.seedVal = seed; this.rng.seed(seed * 2246822519 + 3); }

  /** Window length in samples (rounded up to a power of two, at least 250 ms, at most maxN). */
  setWindow(samples: number): void {
    let n = this.minN; while (n < samples && n < this.maxN) n <<= 1;
    this.wantN = n;
  }

  get windowSize(): number { return this.n || this.wantN; }

  reset(): void {
    this.olaL.fill(0); this.olaR.fill(0); this.olaPos = 0; this.untilFrame = 0; this.phase = IDLE;
    this.rng.seed(this.seedVal * 2246822519 + 3);
  }

  private configure(n: number): void {
    this.n = n; this.logN = Math.round(Math.log2(n));
    for (let k = 0; k < n; k++) this.win[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / n);
    const bits = this.logN;
    for (let k = 0; k < n; k++) { let x = k, y = 0; for (let b = 0; b < bits; b++) { y = (y << 1) | (x & 1); x >>= 1; } this.rev[k] = y; }
  }

  /** Work units a frame needs per output sample, with headroom. */
  get unitsPerSample(): number { const n = this.n || this.wantN; return Math.ceil(1.3 * SMEAR_OVERLAP * (3.5 + Math.log2(n))); }

  private startJob(pos: number, rate: number): void {
    if (this.wantN !== this.n) this.configure(this.wantN);
    this.jobPos = pos; this.jobRate = rate; this.phase = FILL; this.jk = 0;
  }

  /** Do up to `units` of the pending frame's work (a unit is about one butterfly). */
  work(units: number): void {
    const n = this.n, re = this.re, im = this.im;
    while (units > 0 && this.phase !== IDLE && this.phase !== READY) {
      if (this.phase === FILL) {
        const end = Math.min(n, this.jk + units), o = this.o;
        for (let k = this.jk; k < end; k++) { readTape(this.tape, this.jobPos + k * this.jobRate, o); const w = this.win[k]!; re[k] = o[0]! * w; im[k] = o[1]! * w; }
        units -= end - this.jk; this.jk = end;
        if (end === n) { this.phase = REV1; this.jk = 0; }
      } else if (this.phase === REV1 || this.phase === REV2) {
        const end = Math.min(n, this.jk + units);
        for (let k = this.jk; k < end; k++) {
          const j = this.rev[k]!;
          if (j > k) { let t = re[k]!; re[k] = re[j]!; re[j] = t; t = im[k]!; im[k] = im[j]!; im[j] = t; }
        }
        units -= end - this.jk; this.jk = end;
        if (end === n) { this.phase = this.phase === REV1 ? FWD : INV; this.jk = 0; this.half = 1; }
      } else if (this.phase === FWD || this.phase === INV) {
        // One stage at a time; jk counts butterflies done within the stage (n/2 per stage).
        const sign = this.phase === FWD ? -1 : 1;
        const half = this.half, len = half * 2, step = this.maxN / len;
        const end = Math.min(n / 2, this.jk + units);
        for (let b = this.jk; b < end; b++) {
          const grp = Math.floor(b / half), p = b - grp * half;
          const i = grp * len + p, j = i + half;
          const wr = this.cosT[p * step]!, wi = sign * this.sinT[p * step]!;
          const xr = re[j]! * wr - im[j]! * wi, xi = re[j]! * wi + im[j]! * wr;
          re[j] = re[i]! - xr; im[j] = im[i]! - xi; re[i] = re[i]! + xr; im[i] = im[i]! + xi;
        }
        units -= end - this.jk; this.jk = end;
        if (end === n / 2) {
          this.jk = 0; this.half <<= 1;
          if (this.half >= n) this.phase = this.phase === FWD ? RAND : READY;
        }
      } else if (this.phase === RAND) {
        if (this.jk === 0) { re[0] = 0; im[0] = 0; re[n / 2] = 0; im[n / 2] = 0; this.jk = 1; }
        const end = Math.min(n / 2, this.jk + units);
        for (let k = this.jk; k < end; k++) {
          const m = n - k;
          const xr = re[k]!, xi = im[k]!, yr = re[m]!, yi = im[m]!;
          // Unpack the two real channels (left was the real part, right the imaginary part).
          const lr = 0.5 * (xr + yr), li = 0.5 * (xi - yi), rr = 0.5 * (xi + yi), ri = -0.5 * (xr - yr);
          const mL = Math.sqrt(lr * lr + li * li), mR = Math.sqrt(rr * rr + ri * ri);
          const phi = 2 * Math.PI * this.rng.next(), c = Math.cos(phi), s = Math.sin(phi);
          re[k] = mL * c - mR * s; im[k] = mL * s + mR * c;
          re[m] = mL * c + mR * s; im[m] = -mL * s + mR * c;
        }
        units -= end - this.jk; this.jk = end;
        if (end === n / 2) { this.phase = REV2; this.jk = 0; }
      }
    }
  }

  private commit(): void {
    const n = this.n, sc = SMEAR_GAIN / n;
    for (let k = 0; k < n; k++) {
      const w = this.win[k]! * sc, q = (this.olaPos + k) & this.mask;
      this.olaL[q] = this.olaL[q]! + this.re[k]! * w; this.olaR[q] = this.olaR[q]! + this.im[k]! * w;
    }
  }

  /** One output sample. `pos` is where the next frame starts reading; `rate` its pitch ratio. */
  tick(pos: number, rate: number, out: Float64Array): void {
    if (this.untilFrame <= 0) {
      if (this.phase !== IDLE && this.phase !== READY) this.work(Infinity);
      if (this.phase === READY) this.commit();
      this.startJob(pos, rate);
      this.untilFrame = this.n / SMEAR_OVERLAP;
    }
    this.untilFrame--;
    const q = this.olaPos;
    out[0] = this.olaL[q]!; out[1] = this.olaR[q]!;
    this.olaL[q] = 0; this.olaR[q] = 0;
    this.olaPos = (q + 1) & this.mask;
  }

  /** Plain in-place complex FFT (for tests of the stepped one): forward when sign is -1. */
  static fft(re: Float64Array, im: Float64Array, sign = -1): void {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (sign * 2 * Math.PI) / len;
      for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = a + len / 2;
        const xr = re[b]! * wr - im[b]! * wi, xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi; re[a] = re[a]! + xr; im[a] = im[a]! + xi;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The effect.

export const STRETCH_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Stretch', min: 0, max: 2, step: 1, default: 0, options: STRETCH_MODES },
  { id: 'source', label: 'Source', group: 'Stretch', min: 0, max: 1, step: 1, default: 0, options: ['Input', 'Held'] },
  { id: 'capture', label: 'Capture', group: 'Stretch', min: 0, max: 1, step: 1, default: 0, options: ['Wait', 'Capture'] },
  { id: 'bars', label: 'Bars', group: 'Stretch', min: 0, max: 3, step: 1, default: 2, options: BAR_OPTIONS },
  { id: 'speed', label: 'Speed', group: 'Time', min: 0.05, max: 4, step: 0.001, default: 1, unit: 'x', curve: 'log' },
  { id: 'smear', label: 'Smear', group: 'Time', min: 8, max: 1000, step: 0.1, default: 16, unit: 'x', curve: 'log' },
  { id: 'pitch', label: 'Pitch', group: 'Pitch', min: -24, max: 24, step: 0.01, default: 0, unit: 'st' },
  { id: 'grain', label: 'Grain', group: 'Grain', min: 10, max: 4000, step: 0.1, default: 80, unit: 'ms', curve: 'log' },
  { id: 'scatter', label: 'Scatter', group: 'Grain', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'freeze', label: 'Freeze', group: 'Time', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'Freeze'] },
  { id: 'transients', label: 'Transients', group: 'Grain', min: 0, max: 1, step: 1, default: 1, options: ['Off', 'Keep'] },
  { id: 'position', label: 'Position', group: 'Scrub', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'scrubOn', label: 'Scrub', group: 'Scrub', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'Scrub'] },
  { id: 'seed', label: 'Seed', group: 'Grain', min: 0, max: 9999, step: 1, default: 1 },
];

/** The read point may fall this far behind the live input before it jumps forward. */
const MAX_LAG_SEC = 6;
/** Fades for source, mode and capture switches, and the seam blend of a capture. */
const SWITCH_MS = 10;

export class StretchDsp implements EffectDsp {
  private readonly s: Record<string, Smoother>;
  readonly hist: Tape; readonly held: Tape;
  private t = 0;
  private readonly histOnsets = new OnsetList(); private readonly heldOnsets = new OnsetList();
  private readonly detector: OnsetDetector;
  readonly reader: StretchReader; readonly smear: SmearEngine;
  private nominal = 0; private placed = false;
  private bpm = 120;
  private prevCapture = 0; private capturePending = false;
  /** What is playing now (applied after the switch fade reaches zero) and what the params ask for. */
  private src = 0; private smearOn = false;
  private sw = 1; private readonly swStep: number;
  private readonly scrubGlide: Glide; private scrubbing = false;
  private readonly o = new Float64Array(2);
  private readonly fade: number;

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, STRETCH_PARAMS);
    const cap = Math.ceil(HISTORY_SEC * sr);
    this.hist = newTape(cap); this.hist.len = cap;
    this.held = newTape(cap);
    this.detector = new OnsetDetector(sr);
    this.reader = new StretchReader(sr); this.smear = new SmearEngine(sr);
    this.swStep = 1 / ((SWITCH_MS / 1000) * sr);
    this.fade = Math.round((SWITCH_MS / 1000) * sr);
    this.scrubGlide = new Glide(sr, 0, 250);
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'capture') { if (v >= 0.5 && this.prevCapture < 0.5) this.capturePending = true; this.prevCapture = v; }
    else if (id === 'seed') { this.reader.setSeed(Math.round(v)); this.smear.setSeed(Math.round(v)); }
  }

  setTempo(bpm: number): void { this.bpm = Math.min(400, Math.max(20, bpm)); }

  private g(id: string): number { return this.s[id]!.goal; }

  /** Current time position (absolute history sample for Input, sample within the held buffer for Held). */
  get position(): number { return this.nominal; }
  get heldLength(): number { return this.held.len; }
  get writeHead(): number { return this.t; }

  private capture(): void {
    const len = Math.min(this.hist.len - this.fade - 1, barsToSamples(BAR_COUNTS[Math.round(this.g('bars'))] ?? 4, this.bpm, this.sr));
    captureLoop(this.hist, this.t, len, this.held, this.fade);
    this.histOnsets.copyRange(this.t - len, this.t, this.heldOnsets);
    if (this.src === 1) { this.nominal = 0; this.place(); }
  }

  /**
   * Load a buffer from elsewhere (a capture, a file) as the held source, up to the history length. Its onsets are found
   * here, so Keep transients works on it, and its last 10 ms are blended into its start so it loops without a click.
   * Use with source Held. Added for dilid's pop (modules/dilid).
   */
  loadHeld(l: Float32Array, r: Float32Array = l): void {
    const n = Math.min(l.length, r.length, this.held.l.length);
    if (n < 4) { this.held.len = 0; this.heldOnsets.clear(); return; }
    this.held.l.set(l.subarray(0, n)); this.held.r.set(r.subarray(0, n));
    // A buffer from elsewhere has nothing before its start to blend with, so its ends get short sin² fades instead
    // (5 ms each): the wrap dips for 10 ms rather than clicking.
    const f = Math.min(Math.round(this.fade / 2), Math.floor(n / 4));
    for (let j = 0; j < f; j++) {
      const g = fadeIn(j / f);
      this.held.l[j] = this.held.l[j]! * g; this.held.r[j] = this.held.r[j]! * g;
      this.held.l[n - 1 - j] = this.held.l[n - 1 - j]! * g; this.held.r[n - 1 - j] = this.held.r[n - 1 - j]! * g;
    }
    this.held.len = n;
    this.heldOnsets.clear();
    const det = new OnsetDetector(this.sr), back = Math.round(0.001 * this.sr);
    for (let i = 0; i < n; i++) if (det.run(0.5 * (this.held.l[i]! + this.held.r[i]!))) this.heldOnsets.add(Math.max(0, i - back));
    if (this.src === 1) { this.nominal = 0; this.place(); }
  }

  /** Point the reader and smear engine at the current source, and restart their position. */
  private place(fromInput = false): void {
    const held = this.src === 1;
    this.reader.tape = held ? this.held : this.hist;
    this.smear.tape = this.reader.tape;
    this.reader.bounded = !held; this.reader.wrapped = held;
    this.reader.onsets = held ? this.heldOnsets : this.histOnsets;
    if (!held) this.nominal = this.t - this.minLag();
    else this.nominal = fromInput ? 0 : mod(this.nominal, Math.max(1, this.held.len));
    if (this.scrubbing) this.scrubGlide.setNow(this.nominal);
    this.reader.reset(); this.reader.seek(this.nominal);
    this.smear.reset();
    this.placed = true;
  }

  private rate = 1;
  private minLag(): number {
    const r = Math.max(1, this.rate);
    const span = this.smearOn ? this.smear.windowSize * r : this.reader.grain * r;
    return Math.ceil(span + Math.min(this.reader.grain / 4, 0.012 * this.sr) + 64);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const S = this.s;
    const freeze = this.g('freeze') >= 0.5, scrubOn = this.g('scrubOn') >= 0.5;
    const wantSrc = this.g('source') >= 0.5 ? 1 : 0, mode = Math.round(this.g('mode'));
    const wantSmear = mode === 2;
    this.reader.mode = mode === 1 ? 1 : 0;
    this.reader.transients = this.g('transients') >= 0.5;
    this.reader.grain = Math.max(16, (S.grain!.goal / 1000) * this.sr);
    this.reader.scatter = this.g('scatter');
    this.smear.setWindow((S.grain!.goal / 1000) * this.sr);
    if (!this.placed) { this.src = wantSrc; this.smearOn = wantSmear; this.place(); }
    // Capturing into the buffer that is playing waits for the switch fade; into a hidden one it happens now.
    if (this.capturePending && this.src === 0) { this.capturePending = false; this.capture(); }
    let switching = wantSrc !== this.src || wantSmear !== this.smearOn || this.capturePending;
    if (scrubOn && !this.scrubbing && this.src === 1) { this.scrubGlide.setNow(this.nominal); }
    this.scrubbing = scrubOn && this.src === 1;
    const smearAdv = 1 / S.smear!.goal;
    this.smear.work(this.smearOn ? n * this.smear.unitsPerSample : 0);
    const o = this.o;
    for (let i = 0; i < n; i++) {
      S.speed!.next(); S.pitch!.next(); S.position!.next();
      const xl = l[i]!, xr = r[i]!;
      // History: always written, except while frozen on Input (so the frozen moment is kept).
      if (!(freeze && this.src === 0)) {
        const w = this.t % this.hist.len;
        this.hist.l[w] = xl; this.hist.r[w] = xr;
        if (this.detector.run(0.5 * (xl + xr))) {
          const p = this.t - Math.round(0.001 * this.sr);
          this.histOnsets.add(p);
          if (this.src === 0) this.reader.noteOnset(p);
        }
        this.t++;
      }
      // Switch fade: down, apply, up.
      if (switching) {
        this.sw -= this.swStep;
        if (this.sw <= 0) {
          this.sw = 0;
          if (this.capturePending) { this.capturePending = false; this.capture(); }
          const fromInput = this.src === 0 && wantSrc === 1;
          this.src = wantSrc; this.smearOn = wantSmear;
          this.scrubbing = scrubOn && this.src === 1;
          this.place(fromInput);
          switching = false;
        }
      } else if (this.sw < 1) this.sw = Math.min(1, this.sw + this.swStep);
      this.step(freeze, smearAdv, o);
      l[i] = o[0]! * this.sw; r[i] = o[1]! * this.sw;
    }
  }

  /** Move the time position one sample and render it. */
  private step(freeze: boolean, smearAdv: number, o: Float64Array): void {
    const S = this.s;
    this.rate = 2 ** (S.pitch!.value / 12);
    const adv = freeze ? 0 : this.smearOn ? smearAdv : S.speed!.value;
    if (this.src === 0) {
      this.nominal += adv;
      if (!freeze) {
        const minLag = this.minLag(), maxLag = Math.max(MAX_LAG_SEC * this.sr, minLag + this.sr);
        const lag = this.t - this.nominal;
        if (lag > maxLag) { this.nominal = this.t - minLag; this.reader.seek(this.nominal); }
        else if (lag < minLag) { this.nominal = this.t - Math.min(maxLag, minLag + 0.5 * maxLag); this.reader.seek(this.nominal); }
      }
      this.reader.lo = this.t - this.hist.len + this.sr; this.reader.hi = this.t;
    } else {
      const len = this.held.len;
      if (len < 4) { o[0] = 0; o[1] = 0; return; }
      if (this.scrubbing) { this.scrubGlide.set(S.position!.value * len); this.nominal = mod(this.scrubGlide.next(), len); }
      else this.nominal = mod(this.nominal + adv, len);
    }
    if (this.smearOn) this.smear.tick(this.nominal, this.rate, o);
    else this.reader.tick(this.nominal, this.rate, o);
  }

  snap(): void { snapAll(this.s); }

  reset(): void {
    this.hist.l.fill(0); this.hist.r.fill(0); this.held.l.fill(0); this.held.r.fill(0); this.held.len = 0;
    this.t = 0; this.histOnsets.clear(); this.heldOnsets.clear(); this.detector.clear();
    this.placed = false; this.sw = 1; this.nominal = 0;
    this.reader.reset(); this.smear.reset();
  }
}

export const STRETCH: EffectDef = {
  type: 'stretch', name: 'Stretch',
  line: "dilid's time stretcher and pitch shifter: WSOLA that keeps transients, granular, and an extreme spectral smear. Live or held.",
  params: STRETCH_PARAMS, tail: 3, create: (sr) => new StretchDsp(sr),
};

/** Starting points, with why each is there. Values are only the params that differ from defaults. */
export const STRETCH_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>> }[] = [
  { name: 'Half time', why: 'Plays the input at half speed with its pitch and its drum hits kept, for an instant half-time breakdown.', values: { speed: 0.5 } },
  { name: 'Octave up', why: 'Shifts everything up an octave without changing its timing, for chipmunk vocals or a bright double.', values: { pitch: 12, grain: 60 } },
  { name: 'Cloud bank', why: 'Scattered granular reading of the last bars, a soft shimmering bed from whatever was playing.', values: { mode: 1, source: 1, capture: 1, speed: 0.25, grain: 180, scatter: 0.6 } },
  { name: 'Glacier', why: 'Smears the held bars a hundred times longer into a slow, steady drone.', values: { mode: 2, source: 1, capture: 1, smear: 100, grain: 600 } },
  { name: 'Hold that note', why: 'Freezes the input where it is, a sustained pad from a single moment.', values: { freeze: 1, grain: 120 } },
  { name: 'Tape scrub', why: 'Scrub through the held bars with the position control while the pitch stays put.', values: { source: 1, capture: 1, scrubOn: 1, grain: 90 } },
];
