/**
 * Minimal Ableton Simpler–like sampler: load sample / one-shot or loop, start/end, gain, optional filter.
 * Core-only — not a product or Live clone. Descriptive labs engine under engines/synths/simpler.
 */
import { PolyEngine, type Voice } from '../engine/poly';
import { releaseTail } from '../engine/adsr';
import { clamp, midiToHz } from '../engine/types';
import { PARAMS, PRESETS, ROOT_NOTE } from './params';

const dbToGain = (db: number): number => 10 ** (db / 20);

/** Short decaying noise burst so the engine sounds before any file is loaded. */
export function makeBuiltinSample(ctx: BaseAudioContext, seconds = 0.35): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(64, Math.floor(seconds * sr));
  const buf = ctx.createBuffer(1, n, sr);
  const data = buf.getChannelData(0);
  let x = 0x9e3779b9 >>> 0;
  for (let i = 0; i < n; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    const noise = ((x >>> 0) / 4294967296) * 2 - 1;
    const t = i / sr;
    const env = Math.exp(-t * 9) * (1 - i / n);
    // Soft pitched body under the noise so melodic clips read as a tone.
    const tone = Math.sin(2 * Math.PI * midiToHz(ROOT_NOTE) * t) * 0.55;
    data[i] = (noise * 0.35 + tone * 0.65) * env;
  }
  return buf;
}

export class SimplerSynth extends PolyEngine {
  readonly id = 'simpler';
  readonly name = 'Simpler';
  readonly params = PARAMS;
  readonly presets = PRESETS;

  private buffer: AudioBuffer | null = null;
  private sampleName = 'builtin';

  constructor(voices = 8) {
    super(voices);
    this.init();
  }

  /** Current sample label (builtin or last loaded file name). */
  get loadedSampleName(): string {
    return this.sampleName;
  }

  /** Replace the playable buffer. Call from a file picker or decode path. */
  loadSample(buffer: AudioBuffer, name = 'sample'): void {
    this.buffer = buffer;
    this.sampleName = name;
  }

  protected async prepare(ctx: AudioContext): Promise<void> {
    if (!this.buffer) this.buffer = makeBuiltinSample(ctx);
  }

  protected ampEnv() {
    return {
      attack: this.values['amp.attack']!,
      decay: 0.05,
      sustain: this.values['sample.mode']! >= 1 ? 1 : 0,
      release: this.values['amp.release']!,
    };
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const buf = this.buffer ?? makeBuiltinSample(ctx);
    this.buffer = buf;
    const v = this.values;
    const startN = clamp(Math.min(v['sample.start']!, v['sample.end']!), 0, 1);
    const endN = clamp(Math.max(v['sample.start']!, v['sample.end']!), 0, 1);
    const start = startN * buf.duration;
    const end = Math.max(start + 1 / buf.sampleRate, endN * buf.duration);
    const region = end - start;
    const loop = v['sample.mode']! >= 1;
    const rate = 2 ** ((note - ROOT_NOTE) / 12);
    const gainDb = v['sample.gain']!;
    const peak = dbToGain(gainDb) * (0.35 + 0.65 * clamp(velocity, 0, 1));

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, t);
    if (loop) {
      src.loop = true;
      src.loopStart = start;
      src.loopEnd = end;
    }

    const amp = ctx.createGain();
    amp.gain.value = 0;
    const attack = Math.max(0.001, v['amp.attack']!);
    const release = Math.max(0.01, v['amp.release']!);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + attack);

    let filter: BiquadFilterNode | null = null;
    const filterOn = v['filter.on']! >= 1;
    if (filterOn) {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(v['filter.cutoff']!, t);
      filter.Q.setValueAtTime(v['filter.res']!, t);
      src.connect(filter);
      filter.connect(amp);
    } else {
      src.connect(amp);
    }
    amp.connect(dest);

    try {
      src.start(t, start, loop ? undefined : region);
    } catch {
      /* already started */
    }

    let done = false;
    const finish = (at: number) => {
      if (done) return;
      done = true;
      try {
        src.stop(at);
      } catch {
        /* */
      }
      const ms = Math.max(0, (at - ctx.currentTime) * 1000) + 40;
      setTimeout(() => {
        try {
          src.disconnect();
          filter?.disconnect();
          amp.disconnect();
        } catch {
          /* */
        }
      }, ms);
    };

    // One-shot: auto-release after the region (playbackRate-scaled).
    if (!loop) {
      const playDur = region / Math.max(0.01, rate);
      const autoAt = t + attack + playDur;
      amp.gain.setValueAtTime(peak, autoAt);
      amp.gain.setTargetAtTime(0, autoAt, release / 4);
      finish(autoAt + releaseTail({ attack, decay: 0.05, sustain: 0, release }));
    }

    return {
      release(at) {
        if (!loop) return; // one-shot already scheduled
        amp.gain.cancelScheduledValues(at);
        amp.gain.setValueAtTime(Math.max(0.0001, amp.gain.value), at);
        amp.gain.setTargetAtTime(0, at, release / 4);
        finish(at + releaseTail({ attack, decay: 0.05, sustain: 1, release }));
      },
      kill(at) {
        amp.gain.cancelScheduledValues(at);
        amp.gain.setTargetAtTime(0, at, 0.0015);
        finish(at + 0.012);
      },
      update(id, value, at) {
        if (id === 'filter.cutoff' && filter) filter.frequency.setTargetAtTime(value, at, 0.01);
        else if (id === 'filter.res' && filter) filter.Q.setTargetAtTime(value, at, 0.01);
        else if (id === 'sample.gain') {
          const g = dbToGain(value) * (0.35 + 0.65 * clamp(velocity, 0, 1));
          amp.gain.setTargetAtTime(g, at, 0.02);
        }
      },
    };
  }
}
