// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
export interface FmOp { hz: number; level: number; a: number; d: number; s: number; r: number }
export interface FmPatch { alg: number; fb: number; ops: FmOp[] }
export interface Algorithm { name: string; mods: number[][]; carriers: number[] }
export declare const TAU: number;
export declare const TABLE_SIZE: number;
export declare const INDEX: number;
export declare const FEEDBACK: number;
export declare const ALGORITHMS: readonly Algorithm[];
export declare function sine(p: number): number;
export declare class Env {
  constructor(sr: number);
  level: number;
  stage: number;
  set(attack: number, decay: number, sustain: number, release: number): void;
  gateOn(): void;
  gateOff(): void;
  next(): number;
  readonly done: boolean;
}
export declare class FmVoice {
  constructor(sr: number, patch: FmPatch);
  env: Env[];
  setPatch(p: FmPatch): void;
  gateOff(): void;
  readonly done: boolean;
  render(buf: Float32Array, from?: number, to?: number): void;
}
export declare function softClip(y: number): number;
