// What one hit of a voice looks like, rendered offline from the real voice core (processor.js, the same code the
// worklet runs): peak envelope in time, so Hit Anatomy draws the actual sound and not a sketch. Nothing is played.
import { DrumCore, VOICES } from '../synths/drums/processor.js';
import { voiceValues } from '../synths/drums/params';
import type { VoiceId } from '../synths/drums/processor.js';

export interface HitShape {
  /** Seconds the drawing spans. */
  seconds: number;
  /** Peak (max |sample|) of each of `bins` equal slices of the hit, 0..1 (left and right together). */
  peaks: Float32Array;
  /** The same slices' signed extremes, for drawing the wave. */
  min: Float32Array;
  max: Float32Array;
}

const SR = 16000;
const BLOCK = 128;

/** Render voice `v` once at its current values (`values` is the flat `<voice>.<param>` map plus mix.*). */
export function renderHit(v: VoiceId, values: Readonly<Record<string, number>>, bins = 240, vel = 0.9): HitShape {
  const decay = values[`${v}.decay`] ?? 0.3;
  const seconds = Math.min(4, Math.max(0.12, decay * 1.5));
  const core = new DrumCore(SR);
  const idx = VOICES.indexOf(v);
  core.setParams(idx, voiceValues(values, v));
  core.setMix({ drive: values['mix.drive'] ?? 0, crush: values['mix.crush'] ?? 0, model: values['mix.model'] ?? 0 });
  core.push(0, idx, vel);
  const n = Math.ceil((seconds * SR) / BLOCK) * BLOCK;
  const L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  const min = new Float32Array(bins), max = new Float32Array(bins), peaks = new Float32Array(bins);
  for (let i = 0; i < n; i += BLOCK) {
    core.process(L, R);
    for (let k = 0; k < BLOCK; k++) {
      const b = Math.min(bins - 1, Math.floor(((i + k) / n) * bins));
      const x = (L[k]! + R[k]!) / 2;
      if (x < min[b]!) min[b] = x;
      if (x > max[b]!) max[b] = x;
      peaks[b] = Math.max(peaks[b]!, Math.abs(L[k]!), Math.abs(R[k]!));
    }
  }
  return { seconds, peaks, min, max };
}
