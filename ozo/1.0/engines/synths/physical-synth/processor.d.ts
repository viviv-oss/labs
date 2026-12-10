// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
export declare const MODELS: string[];
export declare const EXCITERS: string[];
export declare const BOW_KINDS: string[];
export declare const MAX_MODES: number;
export interface Material { label: string; ratios: number[]; amp: (i: number) => number; fundamental: number }
export declare const MATERIALS: Material[];
export interface ModeSettings { material: number; modes: number; inharm: number; position: number; hardness: number; decay: number; damp: number; velocity: number }
export declare function modeTable(sr: number, freq: number, p: ModeSettings): { f: number; amp: number; t60: number }[];
export declare function onePoleDelay(a: number, w: number): number;
export declare function onePoleGain(a: number, w: number): number;
export declare function allpassDelay(a: number, w: number): number;
export declare function thiran(d: number): number;
export declare function bowTable(x: number, slope: number): number;
export declare function jetTable(x: number): number;
export declare function fluteTrim(f: number): number;
export declare class PhysVoice {
  constructor(sr: number, freq: number, velocity: number, p: Record<string, number>, seed?: number);
  set(id: string, v: number): void;
  release(seconds: number): void;
  process(out: Float32Array): void;
}
