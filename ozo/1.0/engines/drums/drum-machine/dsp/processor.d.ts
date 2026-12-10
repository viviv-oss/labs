// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
export type VoiceId = 'kick' | 'snare' | 'clap' | 'rim' | 'chh' | 'ohh' | 'tomL' | 'tomM' | 'tomH' | 'cow' | 'crash' | 'ride' | 'tex';
export interface VoiceParams { tune: number; decay: number; tone: number; level: number; pan: number; drive: number; punch: number; click: number; snap: number }
export declare const VOICES: readonly VoiceId[];
export declare const SLOTS_PER_VOICE: number;
export declare const STEAL_SECONDS: number;
export declare const CHOKE_SECONDS: number;
export declare const FLOOR: number;
export declare const KNEE: number;
export declare const TOP: number;
export declare const OUTPUT_GAIN: number;
export declare const HAT_RATIOS: readonly number[];
export declare const CRASH_RATIOS: readonly number[];
export declare const RIDE_RATIOS: readonly number[];
export declare const CLAP_BURSTS: readonly number[];
export declare const TRIM: Record<VoiceId, number>;
export declare const DEFAULT_VOICE: VoiceParams;
export interface DrumModel {
  id: string; name: string;
  kick: { f: number; sweep: number; tau: number; shape: number; click: number };
  snare: { f0: number; f1: number; drop: number; tone: number; noise: number; nLo: number; nSpan: number };
  hat: { freqs: number[] | null; bp: number; bpSpan: number; hp: number; noise: number; noiseTone: number };
  cym: number[] | null; clap: number[]; clapTau: number; cow: [number, number]; trim: number;
  char: { bits?: number; rate?: number; mu?: boolean; lp?: number } | null;
}
export declare const MODELS: readonly DrumModel[];
export declare function muQuant(x: number, bits: number): number;
export declare function decayMul(seconds: number, sr: number): number;
export declare function blep(p: number, dt: number): number;
export declare function square(p: number, dt: number): number;
export declare function drive(x: number, amount: number): number;
export declare function ceiling(x: number): number;
export declare class Svf {
  low: number; band: number; high: number;
  set(fc: number, q: number, sr: number): void;
  run(v0: number): void;
}
export interface Slot { voice: VoiceId; active: boolean; t: number; fade: number; fadeStep: number; env: number; env2: number }
export declare class DrumCore {
  constructor(sr: number, seed?: number);
  frame: number;
  hits: number;
  slots: Slot[][];
  setParams(voice: number, p: Partial<VoiceParams>): void;
  setMix(m: { drive?: number; crush?: number; gain?: number; model?: number }): void;
  push(frame: number, voice: number, vel: number): void;
  start(voice: number, vel: number): void;
  clear(): void;
  activeCount(): number;
  render(s: Slot, out: Float32Array, count: number): number;
  process(left: Float32Array, right: Float32Array): void;
}
