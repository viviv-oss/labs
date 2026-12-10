// The live vox engine (SPEC.md section 11): keys in, stereo out. Pure TypeScript, run by the AudioWorklet
// (processor.ts) and by the tests. Three ways to play:
//   poly    every key is its own stack of voices (the style's harmony x choir copies);
//   mono    one stack, legato: a key pressed while another is held slurs and glides into it;
//   pattern the style's step pattern loops while a key is held, its root on that key (plus the style's drone).
// Then the chop effects (stutter, gate), equal-power pan, width, a feedback-delay reverb with the style's decay,
// pre-delay and mix (SPEC 9.6 allows any reverb with those), a gain of 1/sqrt(active stacks) and the -1 dBFS limiter.
import { SCALES, db, degreePitch, voiceParams } from './data';
import { Rng, coef } from './dsp';
import { type CopySpec, eventsFromPattern, panGains, softclip, stackCopies } from './style';
import type { NoteEvent, StyleJson, VoiceParams } from './types';
import { VoxVoice, pyRound } from './voice';

export type PlayMode = 'poly' | 'mono' | 'pattern';

export interface SynthControls {
  mode: PlayMode;
  /** Expected note length for live vowel targets (SPEC 11), ms. */
  chopMs: number;
  /** Play the style's harmony and choir copies. */
  layers: boolean;
  stutter: boolean;
  gate: boolean;
  /** Reverb mix 0..1 (the style's to start with). */
  reverb: number;
  width: number;
  /** Tempo for the pattern, gate and stutter. */
  bpm: number;
}

export const MAX_VOICES = 16;
const CEILING = db(-1);

interface Slot {
  voice: VoxVoice;
  key: number;
  copy: CopySpec;
  gl: number; gr: number;
  /** Fade-out for stolen voices: per-sample multiplier, 1 = none. */
  fade: number; fadeMul: number;
  stutter: StutterState | null;
  pending: { n: number; idx: number }[];
  drone: boolean;
}

interface StutterState { pos: number; L: number; cnt: number; decay: number; keep: boolean; f: number; piece: Float64Array }

const DEFAULT_STYLE: StyleJson = {
  id: 'init', name: 'Init', genre: '', traits: [], description: '', tradition: '', bpm: 120,
  key: { root: 'C4', scale: 'major' }, pattern: { steps: 'x-x-' }, voice: {},
};

export class VoxSynth {
  readonly sr: number;
  style: StyleJson = DEFAULT_STYLE;
  controls: SynthControls = { mode: 'poly', chopMs: 250, layers: true, stutter: true, gate: true, reverb: 0.2, width: 1, bpm: 120 };
  private over: Partial<VoiceParams> = {};
  private syllables: string[] = ['ah'];
  private sylIdx = 0;
  private extra: Record<string, number[]> = {};
  private slots: Slot[] = [];
  private held: number[] = [];
  private onsets = 0;
  private n = 0;
  private seed = 1;
  private rng = new Rng(1);
  // pattern
  private patKey: number | null = null;
  private loopStart = 0;
  private loopN = 0;
  // gate
  private gateStart = 0;
  private gateS = 1;
  // master
  private gain = 1;
  private reverb: Fdn;
  private buf = new Float64Array(128);
  /** Last block's RMS and peak (after the limiter), for meters and tests. */
  rms = 0;
  peak = 0;

  constructor(sr: number) {
    this.sr = sr;
    this.reverb = new Fdn(sr);
  }

  get activeVoices(): number { return this.slots.length; }

  setStyle(st: StyleJson): void {
    this.style = st;
    this.seed = st.seed ?? 1;
    this.rng = new Rng(this.seed);
    this.over = {};
    this.syllables = st.pattern.syllables?.length ? [...st.pattern.syllables] : ['ah'];
    this.sylIdx = 0;
    const rv = st.mix?.reverb;
    this.controls = { ...this.controls, reverb: rv?.mix ?? 0, width: st.mix?.width ?? 1, bpm: st.bpm ?? 120 };
    this.reverb.set(rv?.decay ?? 1.5, rv?.predelay_ms ?? 15, rv?.tone ?? 0.6);
    if (this.patKey !== null) this.startLoop(this.patKey);
  }

  setControls(c: Partial<SynthControls>): void {
    const was = this.controls.mode;
    this.controls = { ...this.controls, ...c };
    if (c.mode && c.mode !== was) this.allOff();
  }

  /** Voice params on top of the style's (the page's controls). Applied to sounding voices too. */
  setParams(over: Partial<VoiceParams>): void {
    this.over = { ...this.over, ...over };
    for (const s of this.slots) s.voice.configure(this.paramsFor(s.copy, s.drone), this.keyCents());
  }

  /** Syllables that cycle note by note. Throws on an unknown one (callers validate first). */
  setSyllables(list: string[]): void {
    if (list.length) { this.syllables = [...list]; this.sylIdx = 0; }
  }

  /** The vowel pad's own vowel (F1..F5 in Hz, male table), or null to go back to the syllables. */
  setPad(F: number[] | null): void {
    if (F) {
      this.extra = { pad: F };
      this.syllables = ['pad'];
      for (const s of this.slots) { s.voice.setExtra(this.extra); if (!s.drone) s.voice.retarget(F); }
    }
  }

  private keyCents(): number[] {
    const sc = this.style.key.scale;
    return typeof sc === 'string' ? (SCALES_CACHE[sc] ??= scaleOf(sc)) : [...sc];
  }

  private base(): Partial<VoiceParams> { return { ...this.style.voice, ...this.over }; }

  private paramsFor(c: CopySpec, drone = false): Partial<VoiceParams> {
    const b = this.base();
    if (drone) return { ...b, ...(this.style.drone?.voice ?? {}), size: this.style.drone?.size ?? b.size ?? 'male',
      attack_ms: this.style.drone?.attack_ms ?? 400, release_ms: this.style.drone?.release_ms ?? 600,
      level_db: (b.level_db ?? 0) + (this.style.drone?.level_db ?? -6) };
    const layered = this.controls.layers && !!this.style.choir;
    const shift = (b.formant_shift ?? 0) + (layered ? c.shift - (this.style.voice.formant_shift ?? 0) : 0);
    return { ...b, size: layered ? c.size : b.size, formant_shift: shift };
  }

  private copies(): CopySpec[] {
    if (!this.controls.layers) return [{ harm: 0, detune: 0, delay: 0, size: this.base().size ?? 'female', shift: 0, pan: 0, seed: this.seed * 101 }];
    return stackCopies(this.style, this.rng, this.seed);
  }

  /** 1 / sqrt(voices x harmony): one stack of copies sums to about one voice's level (SPEC 9.3). */
  private stackNorm(): number {
    if (!this.controls.layers) return 1;
    return 1 / Math.sqrt(Math.max(1, this.style.choir?.voices ?? 1) * (this.style.harmony ?? [0]).length);
  }

  private nextSyl(): string {
    const s = this.syllables[this.sylIdx % this.syllables.length]!;
    this.sylIdx++;
    return s;
  }

  /** Semitones from the key to `harm` scale degrees above it (the key counts as degree 0). */
  private harmSemis(harm: number): number {
    return degreePitch(0, this.keyCents(), harm, 0);
  }

  private spawn(key: number, c: CopySpec, drone = false): Slot {
    while (this.slots.filter((s) => s.fade === 1).length >= MAX_VOICES) {
      const victim = this.slots.find((s) => s.fade === 1)!;
      victim.fadeMul = Math.exp(-1 / (0.004 * this.sr));
      victim.fade = 0.999999;
    }
    const v = new VoxVoice(this.sr, this.paramsFor(c, drone), c.seed + this.onsets * 7919, { root: key, scaleCents: this.keyCents(), extra: this.extra });
    let [gl, gr] = panGains(c.pan);
    if (!drone) { gl *= this.stackNorm(); gr *= this.stackNorm(); }
    v.bend = this.bend;
    const slot: Slot = { voice: v, key, copy: c, gl, gr, fade: 1, fadeMul: 1, stutter: null, pending: [], drone };
    this.slots.push(slot);
    return slot;
  }

  private startPhrase(): void {
    if (!this.slots.some((s) => s.voice.holding())) { this.gateStart = this.n; }
  }

  /** Pitch bend in semitones for every voice, sounding and new (a pitch wheel). */
  private bend = 0;
  setBend(semis: number): void {
    this.bend = Math.max(-24, Math.min(24, semis));
    for (const s of this.slots) s.voice.bend = this.bend;
  }

  noteOn(key: number, vel = 0.8): void {
    const mode = this.controls.mode;
    this.startPhrase();
    this.held = this.held.filter((k) => k !== key).concat(key);
    if (mode === 'pattern') { this.startLoop(key); return; }
    const syl = this.nextSyl();
    const idx = this.onsets++;
    const expect = this.controls.chopMs / 1000;
    if (mode === 'mono') {
      const group = this.slots.filter((s) => !s.drone && s.fade === 1);
      if (group.length) {
        const legato = this.held.length > 1;
        for (const s of group) {
          const t = s.voice.time;
          s.key = key;
          s.voice.noteOn({ t, dur: 0, pitch: key + this.harmSemis(s.copy.harm) + s.copy.detune, syl, vel }, expect, legato && s.voice.holding());
          if (!legato) this.armStutter(s, idx, s.voice.n);
        }
        return;
      }
    } else {
      for (const s of this.slots) if (s.key === key && !s.drone) s.voice.noteOff(s.voice.time);
    }
    for (const c of this.copies()) {
      const s = this.spawn(key, c);
      s.voice.noteOn({ t: c.delay, dur: 0, pitch: key + this.harmSemis(c.harm) + c.detune, syl, vel }, expect);
      this.armStutter(s, idx, pyRound(c.delay * this.sr));
    }
  }

  noteOff(key: number): void {
    const wasTop = this.held[this.held.length - 1] === key;
    this.held = this.held.filter((k) => k !== key);
    const mode = this.controls.mode;
    if (mode === 'pattern') {
      if (!wasTop) return;
      const next = this.held[this.held.length - 1];
      if (next !== undefined) this.startLoop(next); else this.stopLoop();
      return;
    }
    if (mode === 'mono') {
      if (!wasTop) return;
      const next = this.held[this.held.length - 1];
      const group = this.slots.filter((s) => !s.drone && s.fade === 1);
      for (const s of group) {
        if (next !== undefined) s.voice.noteOn({ t: s.voice.time, dur: 0, pitch: next + this.harmSemis(s.copy.harm) + s.copy.detune, syl: this.syllables[(this.sylIdx - 1 + this.syllables.length) % this.syllables.length]!, vel: 0.8 }, this.controls.chopMs / 1000, true);
        else s.voice.noteOff(s.voice.time);
        if (next !== undefined) s.key = next;
      }
      return;
    }
    for (const s of this.slots) if (s.key === key && !s.drone) s.voice.noteOff(s.voice.time);
  }

  allOff(): void {
    this.held = [];
    this.patKey = null;
    for (const s of this.slots) { s.fadeMul = Math.exp(-1 / (0.004 * this.sr)); if (s.fade === 1) s.fade = 0.999999; }
  }

  // ---- pattern ----------------------------------------------------------------------------------------------

  private startLoop(key: number): void {
    this.stopLoop(false);
    this.patKey = key;
    this.loopStart = this.n;
    this.gateStart = this.n;
    const st = this.withBpm();
    const { loopS } = eventsFromPattern(st, new Rng(0), { root: key });
    this.loopN = Math.max(1, Math.round(loopS * this.sr));
    for (const c of this.copies()) this.spawn(key, c);
    const dr = this.style.drone;
    if (dr) {
      const degs = dr.degrees ?? [0];
      degs.forEach((d, j) => {
        const c: CopySpec = { harm: 0, detune: 0, delay: 0, size: dr.size ?? 'male', shift: 0, pan: degs.length > 1 ? ((j % 2) * 2 - 1) * 0.2 : 0, seed: this.seed * 7 + j };
        const s = this.spawn(key, c, true);
        s.voice.schedule([{ t: 0, dur: 3600, pitch: degreePitch(key, this.keyCents(), d, dr.octave ?? -1), syl: dr.syl ?? 'aa', vel: 1 }]);
      });
    }
    this.scheduleLoop();
  }

  private withBpm(): StyleJson { return { ...this.style, bpm: this.controls.bpm }; }

  private scheduleLoop(): void {
    if (this.patKey === null) return;
    const key = this.patKey;
    const { events, root, cents } = eventsFromPattern(this.withBpm(), this.rng, { root: key });
    for (const s of this.slots) {
      if (s.drone || s.fade !== 1 || s.key !== key) continue;
      const t0 = s.voice.time;
      const ev: NoteEvent[] = events.map((e) => {
        const base = degreePitch(root, cents, e.deg!, e.oct!);
        const pitch = degreePitch(root, cents, e.deg! + s.copy.harm, e.oct!) + (e.pitch - base) + s.copy.detune;
        return { ...e, pitch, t: t0 + e.t + s.copy.delay, syl: this.sylOverride ? this.nextSyl() : e.syl };
      });
      s.voice.schedule(ev);
      for (const e of ev) if ((e.sub ?? 0) === 0) s.pending.push({ n: pyRound(e.t * this.sr), idx: e.idx ?? 0 });
    }
  }

  /** In pattern mode the style's own syllables play unless the page set others (typed, or the vowel pad). */
  private sylOverride = false;
  useOwnSyllables(on: boolean): void { this.sylOverride = on; }

  private stopLoop(release = true): void {
    if (this.patKey === null) return;
    for (const s of this.slots) {
      s.pending = [];
      if (release) s.voice.noteOff(s.voice.time);
      else { s.fadeMul = Math.exp(-1 / (0.004 * this.sr)); if (s.fade === 1) s.fade = 0.999999; }
    }
    this.patKey = null;
  }

  // ---- stutter ----------------------------------------------------------------------------------------------

  private armStutter(s: Slot, idx: number, atN: number): void {
    s.pending.push({ n: atN, idx });
  }

  private startStutter(s: Slot, idx: number): void {
    const stt = this.style.chop?.stutter;
    if (!stt || !this.controls.stutter || idx % (stt.every ?? 4) !== (stt.every ?? 4) - 1) { s.stutter = null; return; }
    const L = Math.max(64, Math.trunc(((stt.ms ?? 60) / 1000) * this.sr));
    s.stutter = { pos: 0, L, cnt: stt.count ?? 3, decay: stt.decay ?? 0.85, keep: stt.keep_tail !== false, f: Math.min(64, Math.floor(L / 4)), piece: new Float64Array(L) };
  }

  // ---- render -----------------------------------------------------------------------------------------------

  process(outL: Float32Array, outR: Float32Array): void {
    const frames = outL.length;
    if (this.buf.length < frames) this.buf = new Float64Array(frames);
    outL.fill(0); outR.fill(0);
    // pattern loop boundary inside this block: schedule the next loop at the boundary
    let done = 0;
    while (done < frames) {
      let len = frames - done;
      if (this.patKey !== null) {
        const toLoop = this.loopStart + this.loopN - this.n;
        if (toLoop <= 0) { this.loopStart += this.loopN; this.scheduleLoop(); continue; }
        len = Math.min(len, toLoop);
      }
      this.renderSlots(outL, outR, done, len);
      done += len;
    }
    this.postMix(outL, outR, frames);
  }

  private renderSlots(outL: Float32Array, outR: Float32Array, off: number, len: number): void {
    const buf = this.buf;
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const s = this.slots[i]!;
      buf.fill(0, 0, len);
      const n0 = s.voice.n;
      s.voice.process(buf, 0, len);
      for (let j = 0; j < len; j++) {
        const vn = n0 + j;
        if (s.pending.length && vn >= s.pending[0]!.n) this.startStutter(s, s.pending.shift()!.idx);
        let y = buf[j]!;
        const st = s.stutter;
        if (st) {
          const { L, f } = st;
          if (st.pos < L) {
            const i2 = st.pos;
            let g = 1;
            if (f > 1 && i2 < f) g *= i2 / (f - 1);
            if (f > 1 && i2 >= L - f) g *= 1 - (i2 - (L - f)) / (f - 1);
            st.piece[i2] = y * g;
            y = st.piece[i2]!;
          } else if (st.pos < st.cnt * L) {
            y = st.piece[st.pos % L]! * st.decay ** Math.floor(st.pos / L);
          } else if (!st.keep) {
            y = 0;
          } else {
            s.stutter = null;
          }
          st.pos++;
        }
        if (s.fade !== 1) { s.fade *= s.fadeMul; y *= s.fade; }
        outL[off + j]! += y * s.gl;
        outR[off + j]! += y * s.gr;
      }
      if ((s.fade !== 1 && s.fade < 1e-4) || (s.voice.done() && !s.pending.length)) this.slots.splice(i, 1);
    }
    this.n += len;
  }

  private postMix(L: Float32Array, R: Float32Array, frames: number): void {
    const c = this.controls;
    const stacks = new Set(this.slots.filter((s) => !s.drone).map((s) => s.key)).size;
    const target = 1 / Math.sqrt(Math.max(1, stacks));
    const ag = coef(20, this.sr);
    const gate = c.gate ? this.style.chop?.gate?.replace(/[| ]/g, '') : undefined;
    const stepN = (60 / c.bpm / (this.style.pattern.steps_per_beat ?? 4)) * this.sr;
    const ga = coef(3, this.sr);
    const w = c.width, m = c.reverb;
    let ss = 0, pk = 0;
    for (let i = 0; i < frames; i++) {
      this.gain = ag * this.gain + (1 - ag) * target;
      let l = L[i]! * this.gain, r = R[i]! * this.gain;
      if (gate) {
        const step = Math.floor((this.n - frames + i - this.gateStart) / stepN);
        const g = step >= 0 ? Number(gate[step % gate.length]) / 9 : 1;
        this.gateS = ga * this.gateS + (1 - ga) * g;
        l *= this.gateS; r *= this.gateS;
      }
      const mid = (l + r) / 2, side = (l - r) / 2;
      l = mid + w * side; r = mid - w * side;
      if (m > 0) {
        const [wl, wr] = this.reverb.tick(mid);
        l = l * (1 - 0.5 * m) + wl * m; r = r * (1 - 0.5 * m) + wr * m;
      }
      l = softclip(l, CEILING); r = softclip(r, CEILING);
      L[i] = l; R[i] = r;
      ss += l * l + r * r; pk = Math.max(pk, Math.abs(l), Math.abs(r));
    }
    this.rms = Math.sqrt(ss / (2 * frames));
    this.peak = pk;
  }
}

/**
 * A small feedback delay network reverb: pre-delay, 8 delay lines mixed by a Householder matrix, per-line gains set
 * for the RT60 `decay`, one-pole damping by `tone`, even lines left and odd lines right.
 */
export class Fdn {
  private sr: number;
  private lines: Float64Array[] = [];
  private pos: number[] = [];
  private g: number[] = [];
  private lp: number[] = [];
  private damp = 0;
  private pre = new Float64Array(1);
  private preLen = 0; private preIdx = 0;
  private outGain = 0;
  private static LEN = [1031, 1327, 1523, 1787, 1973, 2179, 2437, 2711];

  constructor(sr: number) { this.sr = sr; this.set(1.5, 15, 0.6); }

  set(decay: number, predelayMs: number, tone: number): void {
    const k = this.sr / 48000;
    this.lines = Fdn.LEN.map((l) => new Float64Array(Math.max(8, Math.round(l * k))));
    this.pos = this.lines.map(() => 0);
    this.lp = this.lines.map(() => 0);
    this.g = this.lines.map((b) => 10 ** ((-3 * b.length) / this.sr / Math.max(decay, 0.05)));
    this.damp = tone > 0 ? Math.min(0.7, 0.15 + 0.5 * tone) : 0;
    this.preLen = Math.max(1, Math.round((predelayMs / 1000) * this.sr));
    this.pre = new Float64Array(this.preLen + 1);
    this.preIdx = 0;
    const gm = this.g.reduce((a, b) => a + b, 0) / this.g.length;
    this.outGain = 0.35 * Math.sqrt(2 * (1 - gm * gm)) * 1.6;
  }

  tick(x: number): [number, number] {
    const pre = this.pre;
    const xin = pre[this.preIdx]!;
    pre[this.preIdx] = x;
    this.preIdx = (this.preIdx + 1) % pre.length;
    const N = this.lines.length;
    const o = new Array<number>(N);
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const b = this.lines[i]!;
      let v = b[this.pos[i]!]!;
      this.lp[i] = this.damp * this.lp[i]! + (1 - this.damp) * v;
      v = this.lp[i]! * this.g[i]!;
      o[i] = v; sum += v;
    }
    let l = 0, r = 0;
    const h = (2 / N) * sum;
    const inj = xin / Math.sqrt(N);
    for (let i = 0; i < N; i++) {
      const b = this.lines[i]!;
      b[this.pos[i]!] = o[i]! - h + inj;
      this.pos[i] = (this.pos[i]! + 1) % b.length;
      if (i % 2) r += o[i]!; else l += o[i]!;
    }
    return [l * this.outGain, r * this.outGain];
  }
}

const SCALES_CACHE: Record<string, number[]> = {};
const scaleOf = (s: string): number[] => [...(SCALES[s] ?? SCALES.chromatic ?? [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100])];
export { voiceParams };
