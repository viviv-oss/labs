// Lookups over the generated data (data.gen.ts): vowels, sizes, consonants, syllables, scales (SPEC.md sections 4-5).
import { SCALES, SYLLABLES, VOWEL_DATA } from '../data.gen';
import type { Consonant, SizeName, SyllableDef, VoiceParams } from './types';

export const VOWELS = VOWEL_DATA.vowels;
export const SIZES = VOWEL_DATA.sizes;
export const LANGUAGES = VOWEL_DATA.languages;
export const CONSONANTS: Record<string, Consonant> = Object.fromEntries(
  Object.entries(VOWEL_DATA.consonants).filter(([k]) => k !== 'about'),
) as Record<string, Consonant>;
export const BW_BASE = VOWEL_DATA.bandwidths.base;
export const UPPER_F = VOWEL_DATA.upper.F;
export const UPPER_B = VOWEL_DATA.upper.B;
export { SCALES, SYLLABLES };

/** Extra vowels a live engine adds at run time (the vowel pad's own point). Looked up after the table. */
export type ExtraVowels = Readonly<Record<string, readonly number[]>>;

export function vowelF(v: string, extra?: ExtraVowels): readonly number[] {
  const e = extra?.[v];
  if (e) return e;
  const t = VOWELS[v];
  if (!t) throw new Error(`unknown vowel ${v}`);
  return t.F;
}

export const isVowel = (v: string, extra?: ExtraVowels): boolean => v in VOWELS || !!extra?.[v];

/** (onset, vowels, coda) for a syllable name, a bare vowel, or an "onset:v1>v2:coda" spelling. Throws on unknowns. */
export function syllable(s: string, extra?: ExtraVowels): SyllableDef {
  const named = SYLLABLES[s];
  if (named) return named;
  let onset = '', coda = '', vl: string[];
  if (s.includes(':')) {
    const parts = [...s.split(':'), '', ''];
    onset = parts[0]!; coda = parts[2]!;
    vl = parts[1]!.split('>').filter((v) => v);
  } else if (isVowel(s, extra)) {
    vl = [s];
  } else {
    throw new Error(`unknown syllable "${s}"`);
  }
  for (const v of vl) if (!isVowel(v, extra)) throw new Error(`unknown vowel "${v}" in syllable "${s}"`);
  for (const c of [onset, coda]) if (c && !CONSONANTS[c]) throw new Error(`unknown consonant "${c}" in syllable "${s}"`);
  return { onset, vowels: vl, coda };
}

/** Per-formant multipliers for a size, bent by throat (-1 = x0.82, +1 = x1.2, geometric between). */
export function sizeScale(size: SizeName, throat = 0): number[] {
  const sc = SIZES[size]?.scale;
  if (!sc) throw new Error(`unknown size ${size}`);
  const k = throat >= 0 ? 1.2 ** throat : 0.82 ** -throat;
  return sc.map((s) => s * k);
}

export function scaleCents(scale: string | readonly number[]): number[] {
  if (typeof scale !== 'string') return [...scale];
  const s = SCALES[scale];
  if (!s) throw new Error(`unknown scale ${scale}`);
  return [...s];
}

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "F#4" or a MIDI number to MIDI (C4 = 60). */
export function noteToMidi(s: string | number): number {
  if (typeof s === 'number') return s;
  const t = s.trim();
  let n = NOTE[t[0]!.toUpperCase()];
  if (n === undefined) throw new Error(`bad note ${s}`);
  let i = 1;
  while (i < t.length && (t[i] === '#' || t[i] === 'b')) { n += t[i] === '#' ? 1 : -1; i++; }
  return n + 12 * (parseInt(t.slice(i), 10) + 1);
}

/** Pitch of scale degree `deg` (any integer) in octave `octave` (SPEC.md 9.1). */
export function degreePitch(root: number, cents: readonly number[], deg: number, octave = 0): number {
  const k = cents.length;
  const d = Math.trunc(deg);
  const o = Math.floor(d / k);
  const r = d - o * k;
  return root + 12 * (o + octave) + cents[r]! / 100;
}

export const VOICE_DEFAULTS: VoiceParams = {
  size: 'female', throat: 0, formant_shift: 0, formant_follow: 0, source: 'glottal', oq: 0.6, sq: 2.5,
  tilt_db: 6, breath: 0.1, jitter: 0.4, shimmer_db: 0.3, subharmonic: 0, vibrato_rate: 5.2, vibrato_cents: 25,
  vibrato_delay_ms: 250, drift_cents: 6, drift_rate: 0.5, bw_scale: 1, formant_smooth_ms: 6, glide_ms: 40,
  glide_mode: 'legato', snap: 0, retune_ms: 0, snap_scale: null, attack_ms: 8, release_ms: 60,
  consonant_speed: 1, vowel_nasal: 0, air_db: 0, chord: null, overtone: null, level_db: 0,
};

/** Defaults with the given values on top (null and undefined values keep the default, as in the reference). */
export function voiceParams(over: Partial<VoiceParams> = {}): VoiceParams {
  const p: VoiceParams = { ...VOICE_DEFAULTS };
  for (const [k, v] of Object.entries(over)) if (v !== null && v !== undefined) (p as unknown as Record<string, unknown>)[k] = v;
  return p;
}

export const db = (x: number): number => 10 ** (x / 20);
export const midiToHz = (p: number): number => 440 * 2 ** ((p - 69) / 12);
