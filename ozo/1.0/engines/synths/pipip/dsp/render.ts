// Offline rendering: the same sequencer ticks into the same ChipCore the AudioWorklet runs, a block at a time, to
// a stereo buffer and a 16-bit WAV. Stems are the song rendered once per channel with every other channel muted, so
// they sum back to the mix. (The numpy renderer in the project's numpy renderer reads `cli.ts plan`, which takes the same
// --solo / --mute flags, for its own stems.)
import { CHIPS } from './chips';
import type { Song } from './format';
import { ChipCore } from './processor.js';
import { SAMPLES, tableFrom } from './samples';
import { Sequencer } from './sequencer';

export interface RenderOpts {
  sampleRate?: number;
  /** Passes through the order list (from the loop point after the first). Default 1. */
  loops?: number;
  /** Channels to silence (true = muted). */
  mute?: readonly boolean[];
  /** Seconds of release tail after the last tick. Default 0.5. */
  tail?: number;
  /** Output bit depth and held rate; default the chip's own. */
  bits?: number;
  rate?: number;
  start?: { order: number; row: number };
}

export interface Rendered { sampleRate: number; left: Float32Array; right: Float32Array; seconds: number }

/** Render a song to stereo float audio. */
export function renderSong(song: Song, opts: RenderOpts = {}): Rendered {
  const sr = opts.sampleRate ?? 48000, chip = CHIPS[song.chip];
  const core = new ChipCore(sr, chip.channels.length);
  core.setSamples([...SAMPLES, ...(song.samples ?? []).map((s) => ({ kind: s.kind, data: Float32Array.from(s.data), rate: s.rate }))]);
  song.instruments.forEach((i, id) => { if (i.table) core.setTable(id, tableFrom(i.table)); });
  core.setOutput({ pans: chip.channels.map((c) => c.pan), bits: opts.bits ?? chip.bits, rate: opts.rate ?? chip.rate });
  const seq = new Sequencer(song, opts.start);
  seq.mute = [...(opts.mute ?? [])];
  const loops = opts.loops ?? 1;
  let t = 0, n = 0;
  while (seq.loops < loops && n++ < 400000) {
    const tick = seq.next();
    core.push(Math.round(tick.t * sr), tick.ch);
    t = tick.t + tick.dur;
  }
  // silence everything at the end so the tail is the release glide, not a held note
  core.push(Math.round(t * sr), chip.channels.map(() => ({ wave: 0, f: 0, v: 0, duty: 0.5, noise: 0 as const, trig: false, sample: -1, ring: false, sync: false, filt: false, cutoff: 20000, res: 0 })));
  const frames = Math.ceil((t + (opts.tail ?? 0.5)) * sr);
  const left = new Float32Array(frames), right = new Float32Array(frames);
  const block = 1024;
  for (let i = 0; i < frames; i += block) {
    const l = left.subarray(i, Math.min(frames, i + block)), r = right.subarray(i, Math.min(frames, i + block));
    core.process(l, r);
  }
  return { sampleRate: sr, left, right, seconds: frames / sr };
}

/** One render per channel, each with the others muted. Keys are the chip's channel names. */
export function renderStems(song: Song, opts: Omit<RenderOpts, 'mute'> = {}): { name: string; audio: Rendered }[] {
  const chans = CHIPS[song.chip].channels;
  return chans.map((c, i) => ({ name: c.name, audio: renderSong(song, { ...opts, mute: chans.map((_, j) => j !== i) }) }));
}

/** A 16-bit PCM stereo WAV file. */
export function wav(a: Rendered): Uint8Array {
  const n = a.left.length, bytes = 44 + n * 4;
  const buf = new ArrayBuffer(bytes), v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, bytes - 8, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, a.sampleRate, true); v.setUint32(28, a.sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 4, true);
  const q = (x: number) => Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, q(a.left[i]!), true); v.setInt16(46 + i * 4, q(a.right[i]!), true); }
  return new Uint8Array(buf);
}

/** Peak absolute sample, for checks. */
export const peak = (a: Rendered): number => { let p = 0; for (const x of a.left) p = Math.max(p, Math.abs(x)); for (const x of a.right) p = Math.max(p, Math.abs(x)); return p; };
