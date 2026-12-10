// tumut's drum model, pure (no audio, no React): the five step levels (. g o x X), chance and ratchet as the
// characters they are written with, the pattern as text and back, and the numbers the views draw from (weight, swing).
// Every view of the page reads these over the same engine pattern, so a change in one is the same change in all.
import { PARAMS, VOICE_IDS, VOICE_LABELS, VOICE_SHORT } from '../synths/drums/params';
import type { VoiceId } from '../synths/drums/processor.js';
import { type Pattern, type PatternText, type Step, formatPattern, parsePattern } from '../synths/drums/sequencer';

export { VOICE_IDS, VOICE_LABELS, VOICE_SHORT };
export type { VoiceId };

/** The five levels of a step, as written: off, ghost, soft, hit, accent. */
export const GLYPHS = ['.', 'g', 'o', 'x', 'X'] as const;
export const LEVEL_NAMES = ['off', 'ghost', 'soft', 'hit', 'accent'] as const;
export type Level = 0 | 1 | 2 | 3 | 4;
/** The velocity each level plays at (accent is a hit that the kit's accent amount lifts). */
export const LEVEL_VEL: readonly number[] = [0, 0.3, 0.55, 0.8, 0.8];
/** How heavy a level looks on the weight ruler. */
export const LEVEL_WEIGHT: readonly number[] = [0, 0.25, 0.5, 0.75, 1];

export function levelOf(s: Step): Level {
  if (s.vel <= 0) return 0;
  if (s.accent) return 4;
  return s.vel <= 0.4 ? 1 : s.vel <= 0.65 ? 2 : 3;
}

/** The step at a level; chance and ratchet stay as they were. */
export function withLevel(s: Step, level: number): Step {
  const l = Math.max(0, Math.min(4, Math.round(level)));
  return { ...s, vel: LEVEL_VEL[l]!, accent: l === 4 };
}

/** The velocity a played note (MIDI, a pad) is written as: ghost under 35 %, soft under 60 %, hit under 85 %, else accent. */
export function velLevel(vel: number): Level {
  return vel < 0.35 ? 1 : vel < 0.6 ? 2 : vel < 0.85 ? 3 : 4;
}

/** Chance as one digit: 0 plays every time, 1..9 is 10..90 %. */
export function chanceDigit(s: Step): number {
  return s.prob >= 0.95 ? 0 : Math.max(1, Math.min(9, Math.round(s.prob * 10)));
}
export const withChance = (s: Step, digit: number): Step => ({ ...s, prob: digit <= 0 ? 1 : Math.min(9, digit) / 10 });
export const withRatchet = (s: Step, n: number): Step => ({ ...s, ratchet: Math.max(1, Math.min(4, Math.round(n))) });

/** The three characters of a cell: level, chance (- always, 1..9) and ratchet (1..4). */
export function cellChars(s: Step): [string, string, string] {
  const c = chanceDigit(s);
  return [GLYPHS[levelOf(s)]!, c ? String(c) : '-', String(Math.max(1, Math.min(4, s.ratchet)))];
}

/** How a step reads aloud: "Kick, step 5, accent, chance 60 %, ratchet 2". */
export function stepWords(voice: VoiceId, index: number, s: Step): string {
  const c = chanceDigit(s);
  return `${VOICE_LABELS[voice]}, step ${index + 1}, ${LEVEL_NAMES[levelOf(s)]}, chance ${c ? `${c * 10} %` : 'always'}, ratchet ${s.ratchet}`;
}

// ---- the pattern as text ----
// One line per voice that has hits: `kick   X......x..x.....`. A voice that uses chance adds `kick?  ----6---` and one
// that uses ratchets adds `kick*  ----2---`. Lines starting with # are notes. parsePattern(textToPattern) is the engine's.

export function patternToText(p: Pattern): string {
  const t = formatPattern(p);
  const lines = [`# tumut pattern ${p.name}, ${p.length} steps. Levels . g o x X; ? lines chance - or 1-9; * lines ratchets - or 2-4.`];
  const pad = (s: string) => s.padEnd(7);
  for (const v of VOICE_IDS) {
    if (!t.hits[v]) continue;
    lines.push(`${pad(v)} ${t.hits[v]}`);
    if (t.prob?.[v]) lines.push(`${pad(`${v}?`)} ${t.prob[v]}`);
    if (t.ratchet?.[v]) lines.push(`${pad(`${v}*`)} ${t.ratchet[v]}`);
  }
  return lines.join('\n') + '\n';
}

/** Text to a pattern, or an Error naming the line that is wrong. */
export function textToPattern(name: string, text: string): Pattern {
  const out: PatternText = { hits: {} };
  const prob: Record<string, string> = {}, ratchet: Record<string, string> = {};
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = /^([A-Za-z]+)([?*]?)\s+(\S+)$/.exec(line);
    const at = `line ${i + 1}`;
    if (!m) throw new Error(`${at}: write a voice, then its steps, like "kick  X...x..."`);
    const [, v, kind, steps] = m as unknown as [string, string, string, string];
    if (!(VOICE_IDS as readonly string[]).includes(v)) throw new Error(`${at}: no voice "${v}" (voices: ${VOICE_IDS.join(', ')})`);
    if (kind === '') {
      const bad = [...steps].find((c) => !'.goxX'.includes(c));
      if (bad) throw new Error(`${at}: "${bad}" is not a level (use . g o x X)`);
      if (out.hits[v as VoiceId]) throw new Error(`${at}: ${v} is written twice`);
      out.hits[v as VoiceId] = steps;
    } else if (kind === '?') {
      const bad = [...steps].find((c) => !/[-1-9]/.test(c));
      if (bad) throw new Error(`${at}: "${bad}" is not a chance (use - or 1 to 9)`);
      prob[v] = steps;
    } else {
      const bad = [...steps].find((c) => !/[-2-4]/.test(c));
      if (bad) throw new Error(`${at}: "${bad}" is not a ratchet (use - or 2 to 4)`);
      ratchet[v] = steps;
    }
  });
  for (const [kind, lanes] of [['chance', prob], ['ratchet', ratchet]] as const) {
    for (const [v, s] of Object.entries(lanes)) {
      const hits = out.hits[v as VoiceId];
      if (!hits) throw new Error(`${kind} line for ${v} has no steps line`);
      if (s.length !== hits.length) throw new Error(`${v} ${kind} has ${s.length} steps, its steps line has ${hits.length}`);
    }
  }
  if (Object.keys(prob).length) out.prob = prob as PatternText['prob'];
  if (Object.keys(ratchet).length) out.ratchet = ratchet as PatternText['ratchet'];
  return parsePattern(name, out);
}

// ---- numbers the views draw from ----

/** For each step: how much is happening (sum of level weight × the voice's level param) and the most ratchets there. */
export function stepWeights(p: Pattern, levelOfVoice: (v: VoiceId) => number): { weight: number; ratchet: number }[] {
  return Array.from({ length: p.length }, (_, i) => {
    let weight = 0, ratchet = 1;
    for (const v of VOICE_IDS) {
      const s = p.lanes[v]?.[i];
      if (!s || s.vel <= 0) continue;
      weight += LEVEL_WEIGHT[levelOf(s)]! * levelOfVoice(v) * (s.prob < 1 ? s.prob : 1);
      ratchet = Math.max(ratchet, s.ratchet);
    }
    return { weight, ratchet };
  });
}

/** How late swing plays step `i`, as a share of one step (0 on the straight steps, up to 0.5 at the hardest shuffle). */
export const swingShare = (i: number, swing: number): number => (i % 2 === 1 ? Math.max(0, Math.min(0.25, swing - 0.5)) * 2 : 0);

/** A parameter's position 0..1 along its control, and back (log params move on a log curve). */
export function toUnit(spec: { min: number; max: number; curve?: string }, v: number): number {
  return spec.curve === 'log' && spec.min > 0 ? Math.log(v / spec.min) / Math.log(spec.max / spec.min) : (v - spec.min) / (spec.max - spec.min || 1);
}
export function fromUnit(spec: { min: number; max: number; step: number; curve?: string }, t: number): number {
  const c = Math.min(1, Math.max(0, t));
  const raw = spec.curve === 'log' && spec.min > 0 ? spec.min * Math.pow(spec.max / spec.min, c) : spec.min + c * (spec.max - spec.min);
  const st = spec.step || 0.001;
  return Math.min(spec.max, Math.max(spec.min, Number((Math.round((raw - spec.min) / st) * st + spec.min).toFixed(6))));
}

/** A value as it is read and spoken: "+3.0 st", "0.38 s", "20L", "70 %". */
export function fmtParam(id: string, v: number): string {
  const spec = PARAMS.find((p) => p.id === id);
  if (!spec) return String(v);
  if (spec.options) return spec.options[Math.round(v)] ?? String(v);
  if (spec.unit === 'st') return `${v > 0 ? '+' : ''}${v.toFixed(1)} st`;
  if (id.endsWith('.pan')) return Math.abs(v) < 0.01 ? 'C' : `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}`;
  if (spec.unit === 's') return v >= 1 ? `${v.toFixed(2)} s` : `${Math.round(v * 1000)} ms`;
  if (spec.min === 0 && spec.max === 1) return `${Math.round(v * 100)} %`;
  return v.toFixed(2);
}
