// cosoc (code: lfo), ozo's one shared LFO engine. Plain TypeScript with no Web Audio, so the same code runs in an
// AudioWorklet (worklet.ts, sample-accurate), inside other worklets (kerek's effects, nobon's ticks) and in `bun test`.
//
// One LFO is a spec (shape, rate or tempo sync, phase, offset, depth, polarity, pulse width, retrigger, fade-in,
// global or per voice) and one or more running voices. A voice is a phase in cycles plus the number of whole cycles
// gone by (sample and hold and smooth random pick a new seeded value per cycle, so they repeat exactly from a reset).
//
// Output range: the shape is -1..1; unipolar maps it to 0..1; then depth, the fade-in and the offset apply, and the
// result is clamped to -1..1. Where it lands on a target (how far, which way) is the cable's business (cv.ts).
// Cheap to run many: a voice is a few numbers, and every shape is a handful of flops per sample.

export const LFO_SHAPES = ['sine', 'triangle', 'saw-up', 'saw-down', 'square', 'sample-hold', 'smooth-random', 'drawn', 'steps'] as const;
export type LfoShape = (typeof LFO_SHAPES)[number];
export const LFO_SHAPE_NAMES: Record<LfoShape, string> = {
  sine: 'Sine', triangle: 'Triangle', 'saw-up': 'Saw up', 'saw-down': 'Saw down', square: 'Square',
  'sample-hold': 'Sample and hold', 'smooth-random': 'Smooth random', drawn: 'Drawn', steps: 'Steps',
};

export type Polarity = 'bipolar' | 'unipolar';

export interface LfoSpec {
  shape: LfoShape;
  /** Free rate in Hz (used when `sync` is null). Up to 2 kHz, so the worklet can run it at audio rate. */
  rate: number;
  /** A tempo division label from LFO_DIVISIONS ('1/4', '1/8.', '1/8T', '2 bars'), or null for free Hz. */
  sync: string | null;
  /** Start phase in cycles, 0..1 (where a retrigger restarts, and the grid offset of a synced free-running LFO). */
  phase: number;
  /** Added after depth, -1..1. */
  offset: number;
  /** 0..1. */
  depth: number;
  polarity: Polarity;
  /** Square only: the high part of the cycle, 0.02..0.98. */
  pulseWidth: number;
  /** Restart on each trigger (a note, a pad, a launch); otherwise free-running (synced ones lock to the bar grid). */
  retrigger: boolean;
  /** Seconds to fade the depth in after a trigger or when switched on (0 = straight in). */
  fade: number;
  /** Drawn and steps: values -1..1 spread evenly over one cycle. */
  points: number[];
  /** Seed for sample and hold and smooth random. */
  seed: number;
  /** One LFO for everything, or one per voice (each note gets its own phase and fade). */
  voice: 'global' | 'per-voice';
}

export const DEFAULT_LFO: Readonly<LfoSpec> = Object.freeze({
  shape: 'sine', rate: 1, sync: null, phase: 0, offset: 0, depth: 1, polarity: 'bipolar', pulseWidth: 0.5,
  retrigger: false, fade: 0, points: [0, 1, 0, -1], seed: 1, voice: 'global',
});

export const MIN_HZ = 0.001;
export const MAX_HZ = 2000;

/** Tempo divisions: 1/64 to 8 bars, each straight, dotted ('.', 1.5x) and triplet ('T', 2/3x). Lengths in beats. */
export const LFO_DIVISIONS: readonly { label: string; beats: number }[] = (() => {
  const base: [string, number][] = [
    ['1/64', 1 / 16], ['1/32', 1 / 8], ['1/16', 1 / 4], ['1/8', 1 / 2], ['1/4', 1], ['1/2', 2],
    ['1 bar', 4], ['2 bars', 8], ['4 bars', 16], ['8 bars', 32],
  ];
  const out: { label: string; beats: number }[] = [];
  for (const [l, b] of base) {
    out.push({ label: `${l}T`, beats: (b * 2) / 3 });
    out.push({ label: l, beats: b });
    out.push({ label: `${l}.`, beats: b * 1.5 });
  }
  return out.sort((a, b) => a.beats - b.beats);
})();
const DIV = new Map(LFO_DIVISIONS.map((d) => [d.label, d.beats]));
/** Beats in one cycle of a division label, or null if it isn't one. */
export const divisionBeats = (label: string | null | undefined): number | null => (label ? (DIV.get(label) ?? null) : null);

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const frac = (x: number) => x - Math.floor(x);

/** A full, safe spec from a partial one: unknown shapes and divisions fall back, every number is clamped. */
export function lfoSpec(p: Partial<LfoSpec> = {}): LfoSpec {
  const s = { ...DEFAULT_LFO, ...p };
  return {
    shape: (LFO_SHAPES as readonly string[]).includes(s.shape) ? s.shape : 'sine',
    rate: clamp(s.rate, MIN_HZ, MAX_HZ),
    sync: divisionBeats(s.sync) === null ? null : s.sync,
    phase: frac(clamp(s.phase, -1e6, 1e6)),
    offset: clamp(s.offset, -1, 1),
    depth: clamp(s.depth, 0, 1),
    polarity: s.polarity === 'unipolar' ? 'unipolar' : 'bipolar',
    pulseWidth: clamp(s.pulseWidth, 0.02, 0.98),
    retrigger: !!s.retrigger,
    fade: clamp(s.fade, 0, 60),
    points: (Array.isArray(s.points) && s.points.length ? s.points : DEFAULT_LFO.points).slice(0, 64).map((v) => clamp(v, -1, 1)),
    seed: Number.isFinite(s.seed) ? Math.floor(s.seed) : 1,
    voice: s.voice === 'per-voice' ? 'per-voice' : 'global',
  };
}

/** Cycles per second at a tempo. */
export function rateHz(spec: Pick<LfoSpec, 'rate' | 'sync'>, bpm: number): number {
  const beats = divisionBeats(spec.sync);
  if (beats === null) return clamp(spec.rate, MIN_HZ, MAX_HZ);
  return clamp(Math.max(1, bpm) / 60 / beats, MIN_HZ, MAX_HZ);
}

/** A seeded value in 0..1 per (cycle, seed): repeatable, so a reset replays the same random line. */
export function hash01(n: number, seed: number): number {
  let x = (Math.imul(n | 0, 374761393) + Math.imul(seed | 0, 668265263)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** The raw shape, -1..1, at phase `p` (0..1) of cycle number `cycle`. */
export function shapeAt(shape: LfoShape, p: number, cycle: number, spec: Pick<LfoSpec, 'pulseWidth' | 'points' | 'seed'>): number {
  switch (shape) {
    case 'sine': return Math.sin(2 * Math.PI * p);
    case 'triangle': return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    case 'saw-up': return 2 * p - 1;
    case 'saw-down': return 1 - 2 * p;
    case 'square': return p < spec.pulseWidth ? 1 : -1;
    case 'sample-hold': return hash01(cycle, spec.seed) * 2 - 1;
    case 'smooth-random': {
      const a = hash01(cycle, spec.seed), b = hash01(cycle + 1, spec.seed);
      return (a + (b - a) * p * p * (3 - 2 * p)) * 2 - 1;
    }
    case 'drawn': {
      // A loop through the points: the last eases back into the first, so the cycle joins up.
      const pts = spec.points, n = pts.length;
      if (n === 1) return pts[0]!;
      const f = p * n, i = Math.floor(f) % n;
      return pts[i]! + (pts[(i + 1) % n]! - pts[i]!) * (f - Math.floor(f));
    }
    case 'steps': {
      const pts = spec.points;
      return pts[Math.min(pts.length - 1, Math.floor(p * pts.length))]!;
    }
  }
}

/** Depth fade-in gain 0..1 after `t` seconds of a `fade`-second fade (smoothstep, so it starts and lands softly). */
export function fadeGain(t: number, fade: number): number {
  if (fade <= 0) return 1;
  const x = clamp(t / fade, 0, 1);
  return x * x * (3 - 2 * x);
}

/** Raw shape -> output: polarity, then depth x fade, then offset, clamped to -1..1. */
export function shapeOut(spec: Pick<LfoSpec, 'polarity' | 'depth' | 'offset'>, raw: number, gain = 1): number {
  const v = spec.polarity === 'unipolar' ? (raw + 1) / 2 : raw;
  return clamp(v * spec.depth * gain + spec.offset, -1, 1);
}

/** One cycle of the shape (raw, -1..1) for drawing (maia-ui LfoScope). Random shapes draw their first cycle. */
export function shapeTable(spec: LfoSpec, n = 65): number[] {
  return Array.from({ length: n }, (_, i) => shapeAt(spec.shape, i / (n - 1 || 1) * 0.99999, 0, spec));
}

/** One running LFO: a phase, the cycles gone by and the time since its last trigger (for the fade). */
export class LfoVoice {
  spec: LfoSpec;
  /** Phase in cycles, 0..1. */
  phase: number;
  /** Whole cycles since the last trigger (sample and hold steps on these). */
  cycle = 0;
  /** Seconds since the last trigger or switch-on. */
  age = 0;
  private bpm = 120;

  constructor(spec: Partial<LfoSpec> = {}, private readonly sampleRate = 48000) {
    this.spec = lfoSpec(spec);
    this.phase = this.spec.phase;
  }

  /** Change the spec. Phase and fade carry on (no jump), unless the start phase itself changed on a stopped clock. */
  set(p: Partial<LfoSpec>): void { this.spec = lfoSpec({ ...this.spec, ...p }); }
  setTempo(bpm: number): void { if (bpm > 0 && Number.isFinite(bpm)) this.bpm = bpm; }
  get hz(): number { return rateHz(this.spec, this.bpm); }

  /** Restart: phase back to the start phase, the fade from zero. */
  trigger(): void { this.phase = this.spec.phase; this.cycle = 0; this.age = 0; }

  /** Move on `dt` seconds at the current rate. */
  advance(dt: number): void {
    if (!(dt > 0)) return;
    this.age += dt;
    const p = this.phase + this.hz * dt;
    const whole = Math.floor(p);
    this.cycle += whole; this.phase = p - whole;
  }

  /** Synced and free-running: sit exactly on the tempo grid at `beat` (so every synced LFO agrees with the bar). */
  lock(beat: number, dt = 0): void {
    const beats = divisionBeats(this.spec.sync);
    if (beats === null) { this.advance(dt); return; }
    if (dt > 0) this.age += dt;
    const c = beat / beats + this.spec.phase;
    this.cycle = Math.floor(c); this.phase = c - this.cycle;
  }

  /** The raw shape now, -1..1. */
  raw(): number { return shapeAt(this.spec.shape, this.phase, this.cycle, this.spec); }
  /** The output now: polarity, depth, fade-in and offset applied, -1..1. */
  value(): number { return shapeOut(this.spec, this.raw(), fadeGain(this.age, this.spec.fade)); }

  /** Per-sample stepping for worklets and effects: the value now, then one sample on. */
  next(): number { const v = this.value(); this.advance(1 / this.sampleRate); return v; }

  /**
   * Fill `out[0..n)` sample-accurately. With `beat0` and `beatsPerSample`, a synced free-running LFO is locked to the
   * grid on every sample; otherwise it runs at its rate.
   */
  render(out: Float32Array, n: number, beat0?: number, beatsPerSample?: number): void {
    const dt = 1 / this.sampleRate;
    const locked = !this.spec.retrigger && this.spec.sync !== null && beat0 !== undefined && beatsPerSample !== undefined;
    for (let i = 0; i < n; i++) {
      if (locked) this.lock(beat0 + i * beatsPerSample, i === 0 ? 0 : dt);
      out[i] = this.value();
      if (!locked) this.advance(dt);
    }
    if (locked) this.age += dt;
  }
}

/**
 * An LFO with its voices: one shared voice (global) or one per note (per-voice). `noteOn(v)` retriggers voice v (and
 * the global voice when retrigger is on); `tick` moves every voice on.
 */
export class Lfo {
  spec: LfoSpec;
  readonly global: LfoVoice;
  private readonly voices = new Map<number, LfoVoice>();
  private bpm = 120;

  constructor(spec: Partial<LfoSpec> = {}, private readonly sampleRate = 48000) {
    this.spec = lfoSpec(spec);
    this.global = new LfoVoice(this.spec, sampleRate);
  }

  set(p: Partial<LfoSpec>): void {
    this.spec = lfoSpec({ ...this.spec, ...p });
    this.global.set(this.spec);
    for (const v of this.voices.values()) v.set(this.spec);
  }
  setTempo(bpm: number): void { this.bpm = bpm; this.global.setTempo(bpm); for (const v of this.voices.values()) v.setTempo(bpm); }

  noteOn(voice = 0): void {
    if (this.spec.voice === 'per-voice') {
      let v = this.voices.get(voice);
      if (!v) { v = new LfoVoice(this.spec, this.sampleRate); v.setTempo(this.bpm); this.voices.set(voice, v); }
      if (this.spec.retrigger || v.age === 0) v.trigger();
    } else if (this.spec.retrigger) this.global.trigger();
  }
  /** Forget a voice once its note has fully ended. */
  voiceEnd(voice: number): void { this.voices.delete(voice); }
  get voiceCount(): number { return this.voices.size; }

  /** Move on by `dt` seconds; with `beat`, synced free-running voices lock to the grid. */
  tick(dt: number, beat?: number): void {
    const step = (v: LfoVoice) => { if (beat !== undefined && !this.spec.retrigger && this.spec.sync) v.lock(beat, dt); else v.advance(dt); };
    step(this.global);
    for (const v of this.voices.values()) step(v);
  }

  /** The output for a voice (per-voice), or the global output. */
  value(voice?: number): number {
    if (this.spec.voice === 'per-voice' && voice !== undefined) return (this.voices.get(voice) ?? this.global).value();
    return this.global.value();
  }
}
