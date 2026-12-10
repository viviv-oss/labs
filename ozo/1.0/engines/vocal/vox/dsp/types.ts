// The shapes vox's data and engine use. Ids and units follow the reference's SPEC.md (sections 2, 4, 5 and 10).

export interface VowelData {
  bandwidths: { base: number[]; rule?: string };
  vowels: Record<string, { F: number[]; desc?: string }>;
  sizes: Record<string, { scale: number[]; f0: number; bw_scale: number; desc?: string }>;
  languages: Record<string, string[]>;
  consonants: Record<string, unknown>;
  upper: { F: number[]; B: number[]; about?: string };
}

export interface Consonant {
  F: number[] | null;
  seg_ms: number;
  trans_ms: number;
  av?: number;
  ah?: number;
  af?: number;
  fc?: number;
  bw?: number;
  nasal?: number;
  nz?: number;
  burst?: { fc: number; bw: number; ms: number; level: number };
  asp_ms?: number;
  desc?: string;
}

export interface SyllableDef { onset: string; vowels: string[]; coda: string }

export type SizeName = 'male' | 'female' | 'child' | 'giant' | 'alien';
export type SourceMode = 'glottal' | 'buzz' | 'whisper';

export interface Ornament {
  type: string;
  prob?: number;
  width?: number;
  ms?: number;
  rate?: number;
  from?: 'above' | 'below';
  notes?: number;
  hold?: number;
  shape?: number[];
  step?: number;
  glide_ms?: number;
}

export interface Overtone { level: number; harmonics?: number[]; bw?: number; glide_ms?: number }

/** One voice's parameters (SPEC.md section 2). Every field has a default in `VOICE_DEFAULTS`. */
export interface VoiceParams {
  size: SizeName;
  throat: number;
  formant_shift: number;
  formant_follow: number;
  source: SourceMode;
  oq: number;
  sq: number;
  tilt_db: number;
  breath: number;
  air_db: number;
  jitter: number;
  shimmer_db: number;
  subharmonic: number;
  chord: number[] | null;
  vibrato_rate: number;
  vibrato_cents: number;
  vibrato_delay_ms: number;
  drift_cents: number;
  drift_rate: number;
  bw_scale: number;
  formant_smooth_ms: number;
  glide_ms: number;
  glide_mode: 'legato' | 'always';
  snap: number;
  retune_ms: number;
  snap_scale: string | number[] | null;
  attack_ms: number;
  release_ms: number;
  consonant_speed: number;
  vowel_nasal: number;
  overtone: Overtone | null;
  level_db: number;
}

/** A note event (SPEC.md section 2). */
export interface NoteEvent {
  t: number;
  dur: number;
  pitch: number;
  syl: string;
  vel?: number;
  legato?: boolean;
  glide?: boolean;
  glide_ms?: number;
  orn?: Ornament;
  // pattern bookkeeping (section 9)
  deg?: number;
  oct?: number;
  idx?: number;
  sub?: number;
  step?: number;
}

export interface StyleJson {
  id: string;
  name: string;
  genre: string;
  traits: string[];
  description: string;
  tradition: string;
  alt_names?: string[];
  text_by?: string;
  bpm: number;
  key: { root: string | number; scale: string | number[] };
  pattern: {
    steps: string;
    steps_per_beat?: number;
    repeat?: number;
    degrees?: number[];
    octaves?: number[];
    syllables?: string[];
    vel?: number[];
    accent?: number;
    legato?: boolean;
  };
  voice: Partial<VoiceParams>;
  ornament?: Ornament;
  chop?: {
    gate?: string;
    stutter?: { every?: number; count?: number; ms?: number; decay?: number; keep_tail?: boolean };
    reverse?: { mode?: string; every?: number; length_beats?: number; level?: number };
  };
  harmony?: number[];
  choir?: { voices?: number; detune_cents?: number; timing_ms?: number; formant_var?: number; spread?: number; sizes?: SizeName[] };
  drone?: { degrees?: number[]; octave?: number; syl?: string; level_db?: number; attack_ms?: number; release_ms?: number; voice?: Partial<VoiceParams>; size?: SizeName };
  mix?: { width?: number; reverb?: { mix?: number; decay?: number; predelay_ms?: number; tone?: number } };
  seed?: number;
}
