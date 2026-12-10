/** Minimal Phrase/mode surface that vovov needs from ozo-fm's compose (copy-trimmed; not the full composer). */

export const MODES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  melodic: [0, 2, 3, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
} as const;
export type ModeId = keyof typeof MODES;

/** Rows a phrase lasts: two bars of sixteenths. */
export const ROWS = 32;

export type Section = 'intro' | 'groove' | 'full' | 'break' | 'build' | 'atmos';

/** Phrase fields vovov reads. Other FM-only fields are optional stubs. */
export interface Phrase {
  index: number;
  key: string;
  section: Section;
  chords: string[];
  blend: { id: string; label: string; w: number }[];
  tempo: number;
  rows?: string[];
  acidness?: number;
  kit?: string;
  groove?: number[] | null;
  vox?: import('./vovov').VoxPart | null;
}

/** mulberry32: small, fast, seeded. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
