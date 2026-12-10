// The step sequencer, pure (no audio): patterns of 16 or 32 steps with velocity, accent, per-step probability and
// ratchets; swing; pattern chaining. It turns an absolute step number into timed hits, so the same code runs from
// the machine's own transport or from an outside clock (Generate, Live link): call `hitsAt(step, time)`.
import type { VoiceId } from './processor.js';
import { VOICE_IDS } from './params';

export interface Step {
  /** 0 is off; else the hit's velocity 0..1. */
  vel: number;
  accent: boolean;
  /** Chance the step plays, 0..1. */
  prob: number;
  /** Hits squeezed into the step, 1..4. */
  ratchet: number;
}

export interface Pattern {
  name: string;
  /** Steps, 16 or 32 (any 1..64 works). */
  length: number;
  lanes: Record<VoiceId, Step[]>;
}

/** A pattern as text: one character per 16th step.
 *  hits: `.` off, `g` ghost, `o` soft, `x` hit, `X` accented hit.
 *  prob (optional, per voice): `-` always, `1`..`9` = 10..90 %.
 *  ratchet (optional, per voice): `-` one hit, `2`..`4` hits in the step. */
export interface PatternText {
  hits: Partial<Record<VoiceId, string>>;
  prob?: Partial<Record<VoiceId, string>>;
  ratchet?: Partial<Record<VoiceId, string>>;
}

export interface Hit { voice: VoiceId; time: number; vel: number }

const VEL: Record<string, number> = { g: 0.3, o: 0.55, x: 0.8, X: 0.8 };
export const OFF: Step = Object.freeze({ vel: 0, accent: false, prob: 1, ratchet: 1 });

export const stepSeconds = (bpm: number): number => 60 / bpm / 4;

/** Swing 0.5 (straight) .. 0.75 (hard shuffle): every second 16th is late by (swing - 0.5) × 2 steps. */
export const swingOffset = (step: number, stepDur: number, swing: number): number =>
  step % 2 === 1 ? Math.max(0, Math.min(0.25, swing - 0.5)) * 2 * stepDur : 0;

export function emptyPattern(name: string, length = 16): Pattern {
  return { name, length, lanes: Object.fromEntries(VOICE_IDS.map((v) => [v, Array.from({ length }, () => ({ ...OFF }))])) as Record<VoiceId, Step[]> };
}

export function parsePattern(name: string, text: PatternText): Pattern {
  const lens = Object.values(text.hits).map((s) => s!.length);
  const length = lens.length ? Math.max(...lens) : 16;
  if (lens.some((l) => l !== length)) throw new Error(`pattern ${name}: every lane must have ${length} steps`);
  const p = emptyPattern(name, length);
  for (const [v, s] of Object.entries(text.hits) as [VoiceId, string][]) {
    if (!p.lanes[v]) throw new Error(`pattern ${name}: no voice ${v}`);
    [...s].forEach((c, i) => {
      if (c === '.') return;
      const vel = VEL[c];
      if (vel === undefined) throw new Error(`pattern ${name}: ${v} step ${i + 1}: unknown "${c}"`);
      p.lanes[v][i] = { vel, accent: c === 'X', prob: 1, ratchet: 1 };
    });
  }
  for (const [v, s] of Object.entries(text.prob ?? {}) as [VoiceId, string][]) {
    [...s].forEach((c, i) => { if (/[1-9]/.test(c) && p.lanes[v]?.[i]) p.lanes[v][i]!.prob = Number(c) / 10; });
  }
  for (const [v, s] of Object.entries(text.ratchet ?? {}) as [VoiceId, string][]) {
    [...s].forEach((c, i) => { if (/[2-4]/.test(c) && p.lanes[v]?.[i]) p.lanes[v][i]!.ratchet = Number(c); });
  }
  return p;
}

/** Back to text (only lanes with hits; prob and ratchet only where used). parsePattern(formatPattern(p)) == p. */
export function formatPattern(p: Pattern): PatternText {
  const out: PatternText = { hits: {} };
  for (const v of VOICE_IDS) {
    const lane = p.lanes[v];
    if (!lane.some((s) => s.vel > 0)) continue;
    out.hits[v] = lane.map((s) => (s.vel <= 0 ? '.' : s.accent ? 'X' : s.vel <= 0.4 ? 'g' : s.vel <= 0.65 ? 'o' : 'x')).join('');
    if (lane.some((s) => s.vel > 0 && s.prob < 1)) (out.prob ??= {})[v] = lane.map((s) => (s.vel > 0 && s.prob < 1 ? String(Math.max(1, Math.round(s.prob * 10))) : '-')).join('');
    if (lane.some((s) => s.vel > 0 && s.ratchet > 1)) (out.ratchet ??= {})[v] = lane.map((s) => (s.vel > 0 && s.ratchet > 1 ? String(s.ratchet) : '-')).join('');
  }
  return out;
}

/** Seeded random 0..1 (mulberry32), so a pattern's chance steps repeat run to run when asked. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SeqSettings {
  bpm: number;
  /** 0.5 straight .. 0.75. */
  swing: number;
  /** How much an accent lifts velocity: vel × (1 + accent), capped at 1. */
  accent: number;
}

/** The hits of one step of one pattern, starting at `t` (the straight grid time; swing is added here). */
export function stepHits(p: Pattern, step: number, t: number, s: SeqSettings, rand: () => number, muted?: ReadonlySet<VoiceId>): Hit[] {
  const dur = stepSeconds(s.bpm);
  const at = t + swingOffset(step, dur, s.swing);
  const out: Hit[] = [];
  for (const v of VOICE_IDS) {
    const st = p.lanes[v]?.[step];
    if (!st || st.vel <= 0 || muted?.has(v)) continue;
    if (st.prob < 1 && rand() >= st.prob) continue;
    const vel = Math.min(1, st.accent ? st.vel * (1 + s.accent) : st.vel);
    const n = Math.max(1, Math.min(4, Math.round(st.ratchet)));
    for (let k = 0; k < n; k++) out.push({ voice: v, time: at + (k * dur) / n, vel: vel * (1 - 0.12 * k) });
  }
  return out;
}

/** Where absolute step `n` falls in a chain: which link (index into the chain) and which step of its pattern. */
export function locate(chain: readonly Pattern[], n: number): { link: number; step: number } {
  const total = chain.reduce((a, p) => a + p.length, 0);
  if (!total) return { link: 0, step: 0 };
  let r = ((Math.floor(n) % total) + total) % total;
  for (let i = 0; i < chain.length; i++) {
    if (r < chain[i]!.length) return { link: i, step: r };
    r -= chain[i]!.length;
  }
  return { link: 0, step: 0 };
}

/** A chain of patterns by name, e.g. A A A B, played by absolute step number. */
export class Sequencer {
  settings: SeqSettings;
  patterns: Record<string, Pattern>;
  chain: string[];
  muted = new Set<VoiceId>();
  private rand: () => number;

  constructor(patterns: Record<string, Pattern>, chain: string[], settings: SeqSettings, seed = 1) {
    this.patterns = patterns;
    this.chain = chain.filter((c) => patterns[c]);
    if (!this.chain.length) this.chain = Object.keys(patterns).slice(0, 1);
    this.settings = settings;
    this.rand = seeded(seed);
  }

  resolved(): Pattern[] { return this.chain.map((c) => this.patterns[c]!).filter(Boolean); }

  locate(n: number): { link: number; step: number; pattern: string } {
    const { link, step } = locate(this.resolved(), n);
    return { link, step, pattern: this.chain[link] ?? '' };
  }

  /** The hits of absolute step `n`, the step starting at `time` (straight grid). */
  hitsAt(n: number, time: number): Hit[] {
    const chain = this.resolved();
    if (!chain.length) return [];
    const { link, step } = locate(chain, n);
    return stepHits(chain[link]!, step, time, this.settings, this.rand, this.muted);
  }
}
