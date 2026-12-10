// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
import type { AdditivePatch } from './patch';
export declare const TAU: number;
export declare const PARTIALS: number;
export declare const TABLE_SIZE: number;
export declare const BLOCK: number;
export declare const TAPER_FROM: number;
export declare const TAPER_TO: number;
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
export declare function partialHz(f0: number, k: number, stretch: number): number;
export declare function nyquistGain(hz: number, sr: number): number;
export declare function shapeGain(k: number, tiltDb: number, oddEven: number): number;
export declare function morphAt(k: number, base: number, amount: number, e: number, perPartial: boolean, spread: number): number;
export declare class AdditiveVoice {
  constructor(sr: number, patch: AdditivePatch);
  setPatch(p: AdditivePatch): void;
  gateOff(): void;
  readonly done: boolean;
  render(buf: Float32Array, from?: number, to?: number): void;
}
