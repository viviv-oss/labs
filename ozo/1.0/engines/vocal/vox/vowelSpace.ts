// The vowel pad's geometry and the page's syllable field. Pure, tested.
// Pad: x is F2 on a log scale (front vowels left, back right), y is F1 on a log scale (close vowels at the top, open
// at the bottom), the usual vowel chart layout. A point's F3..F5 are blended from the table's vowels nearby.
import { CONSONANTS, SYLLABLES, VOWELS, syllable } from './dsp/data';

const F2_HI = 2600, F2_LO = 600, F1_LO = 230, F1_HI = 900;

export const padX = (f2: number): number => Math.log(F2_HI / f2) / Math.log(F2_HI / F2_LO);
export const padY = (f1: number): number => Math.log(F1_HI / f1) / Math.log(F1_HI / F1_LO);
export const padF2 = (x: number): number => F2_HI * (F2_LO / F2_HI) ** x;
export const padF1 = (y: number): number => F1_HI * (F1_LO / F1_HI) ** y;

export interface VowelMark { id: string; label: string; x: number; y: number }

/** Every table vowel as a mark on the pad. */
export const VOWEL_MARKS: readonly VowelMark[] = Object.entries(VOWELS).map(([v, d]) => ({
  id: v, label: v, x: Math.min(1, Math.max(0, padX(d.F[1]!))), y: Math.min(1, Math.max(0, padY(d.F[0]!))),
}));

/** F1..F5 (Hz, male table) for a pad point: F1 and F2 from the point, F3..F5 blended (inverse distance squared). */
export function padFormants(x: number, y: number): number[] {
  let wsum = 0;
  const acc = [0, 0, 0];
  for (const m of VOWEL_MARKS) {
    const d2 = (m.x - x) ** 2 + (m.y - y) ** 2;
    const F = VOWELS[m.id]!.F;
    if (d2 < 1e-9) return [padF1(y), padF2(x), F[2]!, F[3]!, F[4]!];
    const w = 1 / d2;
    wsum += w;
    for (let k = 0; k < 3; k++) acc[k]! += w * Math.log(F[k + 2]!);
  }
  const f1 = padF1(y), f2 = padF2(x);
  const up = acc.map((a) => Math.exp(a / wsum));
  // keep the formants in order with some room between them
  up[0] = Math.max(up[0]!, f2 + 150); up[1] = Math.max(up[1]!, up[0]! + 300); up[2] = Math.max(up[2]!, up[1]! + 400);
  return [f1, f2, ...up];
}

/** Plain-letter names for vowels, so "ah>ee" works as well as "ɑ>i". */
export const VOWEL_ALIASES: Readonly<Record<string, string>> = {
  ah: 'ɑ', aa: 'a', oh: 'o', oo: 'u', ooh: 'u', ee: 'i', eh: 'ɛ', uh: 'ʌ', ih: 'ɪ', ae: 'æ', aw: 'ɔ', er: 'ə', eu: 'ø', ue: 'y',
};

function vowelsOf(word: string): string[] | null {
  if (VOWELS[word]) return [word];
  const a = VOWEL_ALIASES[word];
  if (a) return [a];
  const s = SYLLABLES[word];
  if (s && !s.onset && !s.coda && s.vowels.length) return [...s.vowels];
  return null;
}

/**
 * One token of the syllable field to an engine syllable. Named syllables and the engine's own spelling pass as they
 * are; otherwise vowel names may stand anywhere: "ah>ee" is ":ɑ>i:", "oh:ah>ee" is ":o>ɑ>i:", "n:ah>ee:m" works.
 */
export function normaliseSyllable(token: string): string {
  const t = token.trim();
  try { syllable(t); return t; } catch { /* try the friendly spelling */ }
  const parts = t.includes(':') ? t.split(':') : ['', t, ''];
  while (parts.length < 3) parts.push('');
  if (parts.length > 3) throw new Error(`"${t}": at most onset:vowels:coda`);
  const [a, b, c] = parts as [string, string, string];
  let onset = '', coda = '';
  const vs: string[] = [];
  if (a) {
    if (CONSONANTS[a]) onset = a;
    else { const v = vowelsOf(a); if (!v) throw new Error(`"${a}" is not a consonant or vowel`); vs.push(...v); }
  }
  for (const w of b.split('>').filter(Boolean)) {
    const v = vowelsOf(w);
    if (!v) throw new Error(`"${w}" is not a vowel`);
    vs.push(...v);
  }
  if (c) {
    if (CONSONANTS[c]) coda = c;
    else { const v = vowelsOf(c); if (!v) throw new Error(`"${c}" is not a consonant or vowel`); vs.push(...v); }
  }
  if (!vs.length && !onset) throw new Error(`"${t}" has no sound`);
  const out = `${onset}:${vs.join('>')}:${coda}`;
  syllable(out);
  return out;
}

/** The whole field: syllables separated by spaces or commas, cycled note by note. */
export function parseSyllableField(text: string): { list: string[]; error: string | null } {
  const tokens = text.split(/[\s,]+/).filter(Boolean);
  const list: string[] = [];
  for (const tok of tokens) {
    try { list.push(normaliseSyllable(tok)); } catch (e) { return { list: [], error: (e as Error).message }; }
  }
  return { list, error: tokens.length ? null : 'type a syllable, e.g. yeah' };
}
