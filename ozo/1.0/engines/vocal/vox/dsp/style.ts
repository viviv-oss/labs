// The chop and style layer (SPEC.md section 9): a style preset -> note events -> voices (harmony x choir, drone) ->
// stutter / reverse -> pan, gate, width, reverb -> level safety. `eventsFromPattern` is shared with the live engine;
// `renderStyle` is the offline render the golden style cases are checked against.
import { db, degreePitch, noteToMidi, scaleCents, syllable, voiceParams } from './data';
import { Rng, coef } from './dsp';
import { fftInPlace } from './fft';
import type { NoteEvent, Ornament, StyleJson, VoiceParams } from './types';
import { renderVoice } from './voice';

export interface PatternEvents { events: NoteEvent[]; stepS: number; loopS: number; root: number; cents: number[]; steps: number }

const cleanSteps = (s: string): string => s.replace(/[| ]/g, '');

/** Pattern to notes (SPEC 9.1) with ornaments drawn from `r` in onset order (9.2). */
export function eventsFromPattern(st: StyleJson, r: Rng, opts: { root?: number } = {}): PatternEvents {
  const pat = st.pattern;
  const bpm = st.bpm ?? 120;
  const spb = pat.steps_per_beat ?? 4;
  const stepS = 60 / bpm / spb;
  const root = opts.root ?? noteToMidi(st.key.root);
  const cents = scaleCents(st.key.scale);
  const steps = cleanSteps(pat.steps);
  const degs = pat.degrees ?? [0], octs = pat.octaves ?? [0], syls = pat.syllables ?? ['ah'];
  const vels = pat.vel ?? [1], acc = pat.accent ?? 1.15, legato = pat.legato ?? false;
  const repeat = pat.repeat ?? 1;
  const ev: NoteEvent[] = [];
  let k = 0;
  for (let rep = 0; rep < repeat; rep++) {
    const base = rep * steps.length;
    for (let i = 0; i < steps.length; i++) {
      const c = steps[i]!;
      if (c === 'x' || c === 'X') {
        const deg = degs[k % degs.length]!, oct = octs[k % octs.length]!;
        ev.push({ t: (base + i) * stepS, dur: stepS, step: base + i, pitch: degreePitch(root, cents, deg, oct), deg, oct,
          syl: syls[k % syls.length]!, vel: Math.min(1, vels[k % vels.length]! * (c === 'X' ? acc : 1)), legato, idx: k });
        k++;
      } else if (c === '-' && ev.length) {
        ev[ev.length - 1]!.dur += stepS;
      }
    }
  }
  const orn = st.ornament;
  const out: NoteEvent[] = [];
  for (let e of ev) {
    if (orn && orn.type && orn.type !== 'none' && r.random() < (orn.prob ?? 1)) {
      if (orn.type === 'melisma') { out.push(...melisma(e, orn, root, cents)); continue; }
      if (orn.type === 'meend') e = { ...e, glide: true, glide_ms: orn.ms ?? 250 };
      else e = { ...e, orn };
    }
    out.push(e);
  }
  return { events: out, stepS, loopS: steps.length * repeat * stepS, root, cents, steps: steps.length * repeat };
}

function melisma(e: NoteEvent, orn: Ornament, root: number, cents: number[]): NoteEvent[] {
  const shape = orn.shape ?? [0, 1, 0, -1, 0];
  const m = Math.max(2, Math.trunc(orn.notes ?? 4));
  const hold = orn.hold ?? 0.4;
  const vs = syllable(e.syl).vowels;
  const tail = `:${vs.length ? vs[vs.length - 1] : 'ə'}:`;
  const first = e.dur * hold;
  const sub = (e.dur - first) / (m - 1);
  const out: NoteEvent[] = [];
  for (let j = 0; j < m; j++) {
    const d = e.deg! + shape[j % shape.length]! * (orn.step ?? 1);
    const t = e.t + (j === 0 ? 0 : first + (j - 1) * sub);
    out.push({ ...e, t, dur: j === 0 ? first : sub, pitch: degreePitch(root, cents, d, e.oct!), syl: j === 0 ? e.syl : tail,
      legato: j < m - 1 || !!e.legato, glide: j > 0, glide_ms: orn.glide_ms ?? 30, sub: j });
  }
  return out;
}

/** Plain one-pole over an array, state starting at x[0] (SPEC 3). */
export function onepole(x: Float64Array, ms: number, sr: number): Float64Array {
  const a = coef(ms, sr);
  const y = new Float64Array(x.length);
  if (!x.length) return y;
  let s = x[0]!;
  for (let i = 0; i < x.length; i++) { s = a * s + (1 - a) * x[i]!; y[i] = s; }
  if (a === 0) y.set(x);
  return y;
}

/** Full linear convolution by FFT. */
export function convolve(x: Float64Array, h: Float64Array): Float64Array {
  const n = x.length + h.length - 1;
  let size = 1;
  while (size < n) size <<= 1;
  const ar = new Float64Array(size), ai = new Float64Array(size), br = new Float64Array(size), bi = new Float64Array(size);
  ar.set(x); br.set(h);
  fftInPlace(ar, ai); fftInPlace(br, bi);
  for (let i = 0; i < size; i++) {
    const r = ar[i]! * br[i]! - ai[i]! * bi[i]!, im = ar[i]! * bi[i]! + ai[i]! * br[i]!;
    ar[i] = r; ai[i] = -im; // conjugate: the inverse by a forward FFT of the conjugate
  }
  fftInPlace(ar, ai);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = ar[i]! / size;
  return y;
}

/** Stereo reverb impulse response (SPEC 9.6): smoothed noise with an exponential decay, unit energy x 0.35. */
export function reverbIr(sr: number, decay: number, predelayMs: number, seed: number, tone = 0.6): [Float64Array, Float64Array] {
  const r = new Rng(seed);
  const m = Math.trunc(decay * sr);
  const pd = Math.trunc((predelayMs / 1000) * sr);
  const out: Float64Array[] = [];
  for (let c = 0; c < 2; c++) {
    let nz: Float64Array = new Float64Array(m);
    for (let i = 0; i < m; i++) nz[i] = r.normal();
    if (tone > 0) nz = onepole(nz, 0.05 + 0.4 * tone, sr);
    const ir = new Float64Array(pd + m);
    let e = 0;
    for (let i = 0; i < m; i++) { const v = nz[i]! * 10 ** ((-3 * (i / sr)) / Math.max(decay, 0.05)); ir[pd + i] = v; e += v * v; }
    const g = 0.35 / Math.sqrt(e || 1);
    for (let i = 0; i < ir.length; i++) ir[i]! *= g;
    out.push(ir);
  }
  return [out[0]!, out[1]!];
}

/** The soft-knee limiter (SPEC 9.7 step 3): untouched up to 0.7 x ceiling, never past the ceiling. */
export function softclip(x: number, c: number): number {
  const a = Math.abs(x) / c;
  const y = a <= 0.7 ? a : 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3);
  return Math.sign(x) * y * c;
}

/** Stutter and reverse on one voice's audio (SPEC 9.4). Changes y in place. */
export function postVoice(y: Float64Array, events: readonly NoteEvent[], sr: number, st: StyleJson, seed: number): void {
  const ch = st.chop ?? {};
  const stt = ch.stutter, rv = ch.reverse;
  const rel = (st.voice?.release_ms ?? 60) / 1000;
  for (const e of events) {
    if ((e.sub ?? 0) !== 0) continue;
    const a = Math.trunc(e.t * sr), b = Math.min(y.length, Math.trunc((e.t + e.dur + rel) * sr));
    if (b - a < 64) continue;
    const idx = e.idx ?? 0;
    if (stt && idx % (stt.every ?? 4) === (stt.every ?? 4) - 1) {
      const L = Math.max(64, Math.trunc(((stt.ms ?? 60) / 1000) * sr));
      const piece = y.slice(a, a + L);
      const f = Math.min(64, Math.floor(L / 4));
      for (let i = 0; i < f; i++) { const u = f > 1 ? i / (f - 1) : 0; piece[i]! *= u; if (piece.length - f + i >= 0) piece[piece.length - f + i]! *= 1 - u; }
      const cnt = stt.count ?? 3, dec = stt.decay ?? 0.85;
      const seg = new Float64Array(b - a);
      for (let j = 0; j < cnt; j++) {
        const s = j * L;
        if (s >= seg.length) break;
        const g = dec ** j;
        for (let i = 0; i < piece.length && s + i < seg.length; i++) seg[s + i]! += piece[i]! * g;
      }
      const rest = a + cnt * L;
      if (rest < b) for (let i = cnt * L; i < seg.length; i++) seg[i] = stt.keep_tail === false ? 0 : y[a + i]!;
      y.set(seg, a);
    }
    if (rv && idx % (rv.every ?? 4) === (rv.every ?? 4) - 1) {
      if (rv.mode === 'flip') {
        y.subarray(a, b).reverse();
      } else if (rv.mode === 'swell') {
        const L = Math.trunc((((rv.length_beats ?? 1) * 60) / (st.bpm ?? 120)) * sr);
        if (L > 0) {
          const ir = reverbIr(sr, Math.max(0.3, L / sr), 0, seed + idx)[0];
          const full = convolve(y.slice(a, b), ir).reverse();
          const w = full.subarray(Math.max(0, full.length - L));
          const s = Math.max(0, a - w.length);
          const off = w.length - (a - s);
          for (let i = s; i < a; i++) y[i]! += w[off + i - s]! * (rv.level ?? 0.6);
        }
      }
    }
  }
}

/** Gate envelope (SPEC 9.4): digit / 9 per step, cycling, 1 after the loop, one-pole 3 ms. */
export function gateEnv(gate: string, n: number, sr: number, stepS: number, totalSteps: number): Float64Array {
  const g = cleanSteps(gate).split('').map((c) => Number(c) / 9);
  const env = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const idx = Math.trunc(i / sr / stepS);
    env[i] = idx < totalSteps ? g[idx % g.length]! : 1;
  }
  return onepole(env, 3, sr);
}

/** One choir / harmony copy: what a voice of the stack gets (SPEC 9.3). Shared with the live engine. */
export interface CopySpec { harm: number; detune: number; delay: number; size: VoiceParams['size']; shift: number; pan: number; seed: number }

export function stackCopies(st: StyleJson, r: Rng, seed: number): CopySpec[] {
  const vp = st.voice ?? {};
  const harm = st.harmony ?? [0];
  const choir = st.choir ?? {};
  const nv = Math.max(1, Math.trunc(choir.voices ?? 1));
  const sizes = choir.sizes ?? [vp.size ?? 'female'];
  const out: CopySpec[] = [];
  harm.forEach((hd, hi) => {
    for (let v = 0; v < nv; v++) {
      let det = 0, delay = 0, size = vp.size ?? 'female', shift = vp.formant_shift ?? 0, pan = 0;
      if (v > 0 || nv > 1) {
        det = (r.normal() * (choir.detune_cents ?? 10)) / 100;
        delay = Math.abs(r.normal() * (choir.timing_ms ?? 12)) / 1000;
        size = sizes[v % sizes.length]!;
        shift += r.normal() * 12 * Math.log2(1 + (choir.formant_var ?? 0.03));
        pan = nv > 1 ? ((v / (nv - 1)) * 2 - 1) * (choir.spread ?? 0.7) : 0;
      }
      if (harm.length > 1) pan = Math.min(1, Math.max(-1, pan + ((hi / (harm.length - 1)) * 2 - 1) * 0.3));
      out.push({ harm: hd, detune: det, delay, size, shift, pan, seed: seed * 101 + hi * 13 + v });
    }
  });
  return out;
}

export const panGains = (pan: number): [number, number] => {
  const a = ((pan + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
};

/** Renders a style's phrase offline (the reference's render_style). Returns [left, right]. */
export function renderStyle(st: StyleJson, opts: { sr?: number; seed?: number; tailS?: number; normalise?: boolean } = {}): [Float64Array, Float64Array] {
  const sr = opts.sr ?? 48000;
  const seed = opts.seed ?? st.seed ?? 1;
  const r = new Rng(seed);
  const { events, stepS, loopS, root, cents } = eventsFromPattern(st, r);
  const vp = st.voice ?? {};
  const n = Math.trunc((loopS + (opts.tailS ?? 1.2)) * sr);
  const secs = n / sr;
  const L = new Float64Array(n), R = new Float64Array(n);
  const harmN = (st.harmony ?? [0]).length;
  const copies = stackCopies(st, r, seed);
  const nv = copies.length / harmN;
  for (const c of copies) {
    const ev = events.map((e) => {
      const base = degreePitch(root, cents, e.deg!, e.oct!);
      const pitch = degreePitch(root, cents, e.deg! + c.harm, e.oct!) + (e.pitch - base) + c.detune;
      return { ...e, pitch, t: e.t + c.delay };
    });
    const p: Partial<VoiceParams> = { ...vp, size: c.size, formant_shift: c.shift };
    const y = renderVoice(ev, p, { sr, seconds: secs, seed: c.seed, root, scaleCents: cents });
    postVoice(y, ev, sr, st, seed);
    const [gl, gr] = panGains(c.pan);
    const k = 1 / Math.sqrt(nv * harmN);
    for (let i = 0; i < n; i++) { L[i]! += y[i]! * gl * k; R[i]! += y[i]! * gr * k; }
  }
  const dr = st.drone;
  if (dr) {
    const dp: Partial<VoiceParams> = { ...vp, ...(dr.voice ?? {}) };
    if (dp.size === undefined) dp.size = dr.size ?? vp.size ?? 'male';
    const degs = dr.degrees ?? [0];
    degs.forEach((d, j) => {
      const ev: NoteEvent[] = [{ t: 0, dur: loopS, pitch: degreePitch(root, cents, d, dr.octave ?? -1), syl: dr.syl ?? 'aa', vel: 1 }];
      const y = renderVoice(ev, { ...dp, attack_ms: dr.attack_ms ?? 400, release_ms: dr.release_ms ?? 600 }, { sr, seconds: secs, seed: seed * 7 + j, root, scaleCents: cents });
      const [gl, gr] = panGains(degs.length > 1 ? ((j % 2) * 2 - 1) * 0.2 : 0);
      const lv = db(dr.level_db ?? -6);
      for (let i = 0; i < n; i++) { L[i]! += y[i]! * gl * lv; R[i]! += y[i]! * gr * lv; }
    });
  }
  const gate = st.chop?.gate;
  if (gate) {
    const g = gateEnv(gate, n, sr, stepS, Math.round(loopS / stepS));
    for (let i = 0; i < n; i++) { L[i]! *= g[i]!; R[i]! *= g[i]!; }
  }
  const w = st.mix?.width ?? 1;
  for (let i = 0; i < n; i++) {
    const mid = (L[i]! + R[i]!) / 2, side = (L[i]! - R[i]!) / 2;
    L[i] = mid + w * side; R[i] = mid - w * side;
  }
  const rv = st.mix?.reverb;
  if (rv && (rv.mix ?? 0) > 0) {
    const ir = reverbIr(sr, rv.decay ?? 1.5, rv.predelay_ms ?? 15, seed + 999, rv.tone ?? 0.6);
    const mono = new Float64Array(n);
    for (let i = 0; i < n; i++) mono[i] = (L[i]! + R[i]!) / 2;
    const wl = convolve(mono, ir[0]), wr = convolve(mono, ir[1]);
    const m = rv.mix!;
    for (let i = 0; i < n; i++) { L[i] = L[i]! * (1 - 0.5 * m) + wl[i]! * m; R[i] = R[i]! * (1 - 0.5 * m) + wr[i]! * m; }
  }
  safety(L, R, opts.normalise ?? true);
  return [L, R];
}

/** Level safety (SPEC 9.7): remove DC, optionally normalise (-18 dBFS RMS, never past -1.5 dBFS), soft limit at -1 dBFS. */
export function safety(L: Float64Array, R: Float64Array, normalise = true): void {
  const n = L.length;
  for (const x of [L, R]) { let m = 0; for (let i = 0; i < n; i++) m += x[i]!; m /= n || 1; for (let i = 0; i < n; i++) x[i]! -= m; }
  const c = db(-1);
  let g = 1;
  if (normalise) {
    let s = 0, pk = 0;
    for (const x of [L, R]) for (let i = 0; i < n; i++) { s += x[i]! * x[i]!; pk = Math.max(pk, Math.abs(x[i]!)); }
    const rms = Math.sqrt(s / (2 * n || 1)) + 1e-12;
    g = Math.min(db(-18) / rms, db(-1.5) / (pk + 1e-12));
  }
  for (const x of [L, R]) for (let i = 0; i < n; i++) x[i] = softclip(x[i]! * g, c);
}
