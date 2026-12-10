// Types for tap-processor.js (plain JavaScript because it runs as an AudioWorklet module).
export declare class StereoRing {
  constructor(frames: number);
  readonly capacity: number;
  readonly filled: number;
  readonly pos: number;
  readonly endFrame: number;
  write(l: Float32Array, r: Float32Array | null, n: number, end?: number): void;
  silence(n: number, end?: number): void;
  snapshot(): { left: Float32Array; right: Float32Array; endFrame: number };
  clear(): void;
}
export declare const PEAKS_PER_SECOND: number;
export declare class PeakColumns {
  constructor(frames: number);
  readonly last: number;
  add(l: Float32Array, r: Float32Array | null, n: number): void;
  take(): number[];
}
