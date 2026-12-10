// Types for processor.js (plain JavaScript because it runs as an AudioWorklet module).
import type { ChanOut } from './sequencer';

export declare const WAVE: Record<'pulse' | 'triangle' | 'tri' | 'saw' | 'noise' | 'wave' | 'sample', number>;
export declare const CHANNEL_GAIN: number;
export declare const GLIDE_SECONDS: number;
export declare function lfsrSequence(short: boolean): Float32Array;
export declare function blep(p: number, dt: number): number;
export declare function tri4(p: number): number;
export declare function crush(x: number, bits: number): number;
export interface CoreSample { kind: 'cycle' | 'oneshot'; data: Float32Array; rate: number }
export declare class ChipCore {
  constructor(sr: number, channels: number);
  frame: number;
  setSamples(samples: CoreSample[]): void;
  setTable(id: number, table: Float32Array): void;
  setMute(mask: boolean[]): void;
  setOutput(o: { pans?: number[]; bits?: number; rate?: number; gain?: number }): void;
  push(frame: number, ch: ChanOut[]): void;
  clear(): void;
  process(left: Float32Array, right: Float32Array): void;
}
