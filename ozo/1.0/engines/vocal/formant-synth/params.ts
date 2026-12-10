// The vox engine's controls as ParamSpecs (the shared synth schema: every value a number, choices are indexes).
// Voice params keep their SPEC.md ids and ranges; the live engine's own controls are under "chop.".
import type { ParamSpec } from '../../synths/engine/types';
import { VOICE_DEFAULTS } from './dsp/data';
import type { PlayMode, SynthControls } from './dsp/synth';
import type { SizeName, SourceMode, StyleJson, VoiceParams } from './dsp/types';

export const SIZES: readonly SizeName[] = ['male', 'female', 'child', 'giant', 'alien'];
export const SOURCES: readonly SourceMode[] = ['glottal', 'buzz', 'whisper'];
export const MODES: readonly PlayMode[] = ['poly', 'mono', 'pattern'];
const OFF_ON = ['Off', 'On'] as const;

const d = VOICE_DEFAULTS;

export const PARAMS: readonly ParamSpec[] = [
  { id: 'size', label: 'Voice size', group: 'Voice', min: 0, max: 4, step: 1, default: SIZES.indexOf(d.size), options: ['Male', 'Female', 'Child', 'Giant', 'Alien'] },
  { id: 'source', label: 'Source', group: 'Voice', min: 0, max: 2, step: 1, default: 0, options: ['Glottal', 'Buzz', 'Whisper'] },
  { id: 'throat', label: 'Throat', group: 'Voice', min: -1, max: 1, step: 0.01, default: d.throat },
  { id: 'formant_shift', label: 'Formant shift', group: 'Voice', min: -12, max: 12, step: 0.1, default: d.formant_shift, unit: 'st' },
  { id: 'formant_follow', label: 'Formant follow', group: 'Voice', min: 0, max: 1, step: 0.01, default: d.formant_follow },
  { id: 'breath', label: 'Breath', group: 'Voice', min: 0, max: 1, step: 0.01, default: d.breath },
  { id: 'tilt_db', label: 'Tilt', group: 'Voice', min: 0, max: 24, step: 0.5, default: d.tilt_db, unit: 'dB' },
  { id: 'air_db', label: 'Air', group: 'Voice', min: -60, max: 12, step: 0.5, default: d.air_db, unit: 'dB' },
  { id: 'subharmonic', label: 'Subharmonic', group: 'Voice', min: 0, max: 1, step: 0.01, default: d.subharmonic },
  { id: 'vowel_nasal', label: 'Nasal', group: 'Voice', min: 0, max: 1, step: 0.01, default: d.vowel_nasal },
  { id: 'formant_smooth_ms', label: 'Vowel glide', group: 'Voice', min: 0.5, max: 500, step: 0.1, default: d.formant_smooth_ms, unit: 'ms', curve: 'log' },
  { id: 'glide_ms', label: 'Glide', group: 'Pitch', min: 0, max: 2000, step: 1, default: d.glide_ms, unit: 'ms' },
  { id: 'snap', label: 'Snap', group: 'Pitch', min: 0, max: 1, step: 0.01, default: d.snap },
  { id: 'retune_ms', label: 'Retune', group: 'Pitch', min: 0, max: 500, step: 1, default: d.retune_ms, unit: 'ms' },
  { id: 'vibrato_cents', label: 'Vibrato', group: 'Pitch', min: 0, max: 200, step: 1, default: d.vibrato_cents, unit: 'ct' },
  { id: 'vibrato_rate', label: 'Vib rate', group: 'Pitch', min: 0, max: 10, step: 0.1, default: d.vibrato_rate, unit: 'Hz' },
  { id: 'drift_cents', label: 'Drift', group: 'Pitch', min: 0, max: 50, step: 1, default: d.drift_cents, unit: 'ct' },
  { id: 'chop.mode', label: 'Play', group: 'Chop', min: 0, max: 2, step: 1, default: 0, options: ['Poly', 'Mono', 'Pattern'] },
  { id: 'chop.length', label: 'Chop length', group: 'Chop', min: 30, max: 2000, step: 1, default: 250, unit: 'ms', curve: 'log' },
  { id: 'attack_ms', label: 'Attack', group: 'Chop', min: 0, max: 2000, step: 1, default: d.attack_ms, unit: 'ms' },
  { id: 'release_ms', label: 'Release', group: 'Chop', min: 0, max: 3000, step: 1, default: d.release_ms, unit: 'ms' },
  { id: 'consonant_speed', label: 'Consonants', group: 'Chop', min: 0.25, max: 4, step: 0.01, default: d.consonant_speed, unit: 'x', curve: 'log' },
  { id: 'chop.layers', label: 'Layers', group: 'Chop', min: 0, max: 1, step: 1, default: 1, options: OFF_ON },
  { id: 'chop.stutter', label: 'Stutter', group: 'Chop', min: 0, max: 1, step: 1, default: 1, options: OFF_ON },
  { id: 'chop.gate', label: 'Gate', group: 'Chop', min: 0, max: 1, step: 1, default: 1, options: OFF_ON },
  { id: 'chop.bpm', label: 'Tempo', group: 'Chop', min: 40, max: 220, step: 1, default: 120, unit: 'bpm' },
  { id: 'chop.reverb', label: 'Reverb', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.2 },
  { id: 'chop.width', label: 'Width', group: 'Space', min: 0, max: 2, step: 0.01, default: 1 },
];

const VOICE_IDS = new Set(PARAMS.filter((p) => !p.id.startsWith('chop.')).map((p) => p.id));
export const isVoiceParam = (id: string): boolean => VOICE_IDS.has(id);

/** A voice param's engine value (a size or source name for the choices). */
export function voiceValue(id: string, v: number): Partial<VoiceParams> {
  if (id === 'size') return { size: SIZES[v] ?? 'female' };
  if (id === 'source') return { source: SOURCES[v] ?? 'glottal' };
  return { [id]: v } as Partial<VoiceParams>;
}

/** A chop control's engine value. */
export function controlValue(id: string, v: number): Partial<SynthControls> {
  switch (id) {
    case 'chop.mode': return { mode: MODES[v] ?? 'poly' };
    case 'chop.length': return { chopMs: v };
    case 'chop.layers': return { layers: v > 0 };
    case 'chop.stutter': return { stutter: v > 0 };
    case 'chop.gate': return { gate: v > 0 };
    case 'chop.bpm': return { bpm: v };
    case 'chop.reverb': return { reverb: v };
    case 'chop.width': return { width: v };
    default: throw new Error(`no control ${id}`);
  }
}

/** The control values a style starts from: its voice settings over the defaults, its tempo and mix. */
export function styleValues(st: StyleJson): Record<string, number> {
  const out: Record<string, number> = {};
  const v = { ...VOICE_DEFAULTS, ...st.voice };
  for (const p of PARAMS) {
    if (p.id === 'size') out[p.id] = SIZES.indexOf(v.size);
    else if (p.id === 'source') out[p.id] = SOURCES.indexOf(v.source);
    else if (isVoiceParam(p.id)) out[p.id] = (v as unknown as Record<string, number>)[p.id] ?? p.default;
  }
  out['chop.bpm'] = st.bpm ?? 120;
  out['chop.reverb'] = st.mix?.reverb?.mix ?? 0;
  out['chop.width'] = st.mix?.width ?? 1;
  out['chop.layers'] = 1; out['chop.stutter'] = 1; out['chop.gate'] = 1;
  return out;
}
