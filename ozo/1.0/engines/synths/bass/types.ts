// The shape of a bass preset (modules/synths/bass): an engine preset with a family, a line on why, and where the
// idea came from in the owner's own Live sets or Sub 37 takes. Only the idea is taken (the kind of sound, the
// movement); no exported preset data from any instrument or pack is copied. Values are set from the engine's
// neutral init (its defaults), like every other preset.
import type { Preset } from '../engine/types';

/** Minimal kerek rack shape for bass preset chains (from fx/rack; full rack not ported). */
export interface SlotState {
  id: string;
  type: string;
  on: boolean;
  mix: number;
  params: Record<string, number>;
}
export interface RackState {
  version: 1;
  slots: SlotState[];
  outDb?: number;
}

/** Bass families, from clustering the bass tracks in the owner's sets (Tools/als_bass.py) and his Sub 37 takes. */
export const BASS_FAMILIES = ['sub', 'reese', 'growl', 'acid', 'fm grit', 'pluck', '808', 'drop'] as const;
export type BassFamily = (typeof BASS_FAMILIES)[number];

export interface BassPreset extends Preset {
  /** One line: the sound and how it is built. */
  why: string;
  /** Where the idea came from. Never kept in shipped code. */
  from?: string;
  family: BassFamily;
  /** Always ['bass', family]. */
  tags: readonly string[];
  /** What the source measured (Tools/sub37_measure.py, the moment he praised): spectral centroid in Hz and sub
   *  (20-100 Hz) against mids (200 Hz-2 kHz) in dB, on a held note. check.ts compares the render with it. */
  target?: { centroid: number; subMid: number };
  /** A kerek chain to put after it (optional): saved like any rack, loaded by a host that wants the full sound. */
  chain?: RackState;
}

/** Builds a bass preset; tags follow from the family. */
export const bass = (p: Omit<BassPreset, 'tags'>): BassPreset => ({ ...p, tags: ['bass', p.family] });

/** A kerek chain from slots written as [type, params, mix?]. */
export const chain = (...slots: [type: string, params: Record<string, number>, mix?: number][]): RackState => ({
  version: 1,
  slots: slots.map(([type, params, mix], i) => ({ id: `b${i + 1}`, type, on: true, mix: mix ?? 1, params })),
});
