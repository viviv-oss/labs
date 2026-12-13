// The contract every synth engine meets, so a demo page (or a host app) can drive any of them the same way.
// Plain TypeScript, no React. Every value is a number: choices (a waveform, a table) are indexes into `options`.

export interface ParamSpec {
  id: string;
  label: string;
  /** Panel the control sits in, e.g. "Osc 1" or "Filter". */
  group: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit?: string;
  /** 'log': the control moves along a logarithmic curve (frequencies, times). min must be above 0. */
  curve?: 'linear' | 'log';
  /** A choice: the value is an index into these labels. */
  options?: readonly string[];
}

export interface Preset {
  name: string;
  /** Only the params that differ from their defaults. */
  values: Readonly<Record<string, number>>;
  /** Optional categories, e.g. ['bass', 'reese'] (modules/synths/bass): the marketplace and pickers group by them. */
  tags?: readonly string[];
}

/**
 * An insert between an engine's voices and its master limiter (an effects rack, a utility). Added 6 Dec 2026 for
 * the shared FX rack (`modules/fx`); optional, so engines without it keep working.
 */
export interface AudioInsert {
  readonly input: AudioNode;
  readonly output: AudioNode;
}

export interface SynthEngine {
  readonly id: string;
  readonly name: string;
  readonly params: readonly ParamSpec[];
  readonly presets: readonly Preset[];
  /** Create or resume audio. Call from a click or key press: browsers need a gesture. */
  start(): AudioContext;
  /** Resolves once the engine can sound (worklets loaded, tables sent). */
  readonly ready: Promise<void>;
  /**
   * `at` (optional, AudioContext seconds): play at that time instead of now, for lookahead schedulers such as the
   * arp and step sequencer (`modules/sequencer`). Engines that ignore it play at once.
   */
  noteOn(note: number, velocity?: number, at?: number): void;
  noteOff(note: number, at?: number): void;
  allOff(): void;
  /** Pitch wheel, in semitones, for every voice. Optional: engines without a wheel leave it out. */
  pitchBend?(semitones: number): void;
  /**
   * Session stop: disconnect voices, pans, and master. The engine object stays.
   * `allOff` remains note bookkeeping. Optional so engines outside the session graph are unchanged.
   */
  releaseGraph?(): void;
  /** Rebuild a silent master (and pans) into `dest` after `releaseGraph`. Same engine instance. */
  rehost?(dest: AudioNode): void;
  setParam(id: string, value: number): void;
  getParam(id: string): number;
  loadPreset(name: string): void;
  /** Master volume 0..1. */
  setVolume(v: number): void;
  /** The output after the limiter, for meters and tests. Null before start(). */
  readonly analyser: AnalyserNode | null;
  /** The engine's AudioContext once started (optional: for schedulers and inserts). */
  readonly context?: AudioContext | null;
  /** Put an insert (an FX rack) between the voices and the limiter; null takes it out. Optional. */
  setInsert?(insert: AudioInsert | null): void;
}

export const midiToHz = (note: number): number => 440 * 2 ** ((note - 69) / 12);

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A spec's default values, keyed by id. */
export const defaults = (params: readonly ParamSpec[]): Record<string, number> =>
  Object.fromEntries(params.map((p) => [p.id, p.default]));

/** Snap a value to a spec's range and step. */
export function fit(spec: ParamSpec, v: number): number {
  const s = Math.round((clamp(v, spec.min, spec.max) - spec.min) / spec.step) * spec.step + spec.min;
  return clamp(Number(s.toFixed(6)), spec.min, spec.max);
}

/** Control position 0..1 to a value along the spec's curve, and back (for knobs on log params). */
export function fromUnit(spec: ParamSpec, u: number): number {
  if (spec.curve === 'log') return spec.min * (spec.max / spec.min) ** clamp(u, 0, 1);
  return spec.min + (spec.max - spec.min) * clamp(u, 0, 1);
}
export function toUnit(spec: ParamSpec, v: number): number {
  if (spec.curve === 'log') return Math.log(clamp(v, spec.min, spec.max) / spec.min) / Math.log(spec.max / spec.min);
  return (clamp(v, spec.min, spec.max) - spec.min) / (spec.max - spec.min || 1);
}
