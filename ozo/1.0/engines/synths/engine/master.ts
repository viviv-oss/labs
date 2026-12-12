// The master bus: volume, then an insert (the FX rack), then the Space stage (modules/space), then a soft limiter (a fast compressor with a wide knee) so stacked voices and high
// resonance never clip, then an analyser tap for meters and tests.

import type { AudioInsert } from './types';

export class Master {
  readonly input: GainNode;
  readonly analyser: AnalyserNode;
  private readonly limiter: DynamicsCompressorNode;
  private insert: AudioInsert | null = null;
  /** Where the insert lands: the Space stage when there is one, else the limiter. */
  private readonly post: GainNode;
  private space: AudioInsert | null = null;

  /** `dest`: where the output goes (default the speakers). Another engine's input when it is hosted (see PolyEngine.hostIn). */
  constructor(private readonly ctx: AudioContext, volume = 0.7, dest: AudioNode = ctx.destination) {
    this.input = ctx.createGain();
    this.input.gain.value = volume;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 8;
    this.limiter.ratio.value = 16;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.12;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.post = ctx.createGain();
    this.input.connect(this.post);
    this.post.connect(this.limiter);
    this.limiter.connect(this.analyser).connect(dest);
    MASTERS.set(this.analyser, this);
  }

  get context(): AudioContext { return this.ctx; }

  /** Read-only. Which master-chain nodes still exist. Does not connect or disconnect. */
  pieces(): { input: boolean; limiter: boolean; analyser: boolean } {
    return {
      input: this.input != null,
      limiter: this.limiter != null,
      analyser: this.analyser != null,
    };
  }

  /**
   * The Space stage (modules/space), after the insert and before the limiter, so the FX rack and Space never take
   * each other's slot. Swapped connect-first like the insert. Added 6 Dec 2026.
   */
  setSpace(space: AudioInsert | null): void {
    if (space === this.space) return;
    if (space) { this.post.connect(space.input); space.output.connect(this.limiter); }
    else this.post.connect(this.limiter);
    if (this.space) {
      this.post.disconnect(this.space.input);
      this.space.output.disconnect(this.limiter);
    } else this.post.disconnect(this.limiter);
    this.space = space;
  }

  /**
   * Volume -> insert -> (space) -> limiter. Swapping is done in one go (connect the new path, then drop the old), so the sound
   * never drops out; an insert with its own wet/dry smoothing (the FX rack) keeps the change click-free.
   */
  setInsert(insert: AudioInsert | null): void {
    if (insert === this.insert) return;
    if (insert) { this.input.connect(insert.input); insert.output.connect(this.post); }
    else this.input.connect(this.post);
    if (this.insert) {
      this.input.disconnect(this.insert.input);
      this.insert.output.disconnect(this.post);
    } else this.input.disconnect(this.post);
    this.insert = insert;
  }

  setVolume(v: number): void {
    this.input.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), this.ctx.currentTime, 0.02);
  }

  /**
   * Disconnect this master from the strip and from its insert edges.
   * The insert's own dry link (input → output) stays; session stop re-wires it on the next master.
   */
  release(): void {
    const cut = (run: () => void) => { try { run(); } catch { /* already gone */ } };
    if (this.insert) {
      cut(() => this.input.disconnect(this.insert!.input));
      cut(() => this.insert!.output.disconnect(this.post));
    } else {
      cut(() => this.input.disconnect(this.post));
    }
    if (this.space) {
      cut(() => this.post.disconnect(this.space!.input));
      cut(() => this.space!.output.disconnect(this.limiter));
    } else {
      cut(() => this.post.disconnect(this.limiter));
    }
    cut(() => this.limiter.disconnect());
    cut(() => this.analyser.disconnect());
    MASTERS.delete(this.analyser);
    this.insert = null;
    this.space = null;
  }
}

/** Every engine's Master, by its analyser (the one handle every SynthEngine exposes), so modules/space can mount on
 *  any engine without each engine wiring it. Weak: a dropped engine is forgotten. */
const MASTERS = new WeakMap<AnalyserNode, Master>();
export const masterOf = (analyser: AnalyserNode | null | undefined): Master | undefined => (analyser ? MASTERS.get(analyser) : undefined);

/** Root-mean-square level of the analyser's latest window (0 is silence). */
export function rms(analyser: AnalyserNode): number {
  const buf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return Math.sqrt(sum / buf.length);
}
