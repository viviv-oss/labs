// Audio maths for a capture: trim leading and trailing silence (a threshold plus a short pre-roll and tail),
// normalise the peak to a ceiling, and write a WAV. Plain TypeScript, no DOM, no app imports.

export interface Stereo { left: Float32Array; right: Float32Array; sampleRate: number }

export interface TrimOptions {
  /** Anything quieter than this (dBFS, either channel) counts as silence. Default -60. */
  thresholdDb?: number;
  /** Kept before the first sound, ms. Default 50. */
  prerollMs?: number;
  /** Kept after the last sound, ms. Default 150. */
  tailMs?: number;
}

export interface Trimmed extends Stereo {
  /** Index of the first kept frame in the input. */
  start: number;
  /** Index just after the last kept frame in the input. */
  end: number;
}

export const dbToGain = (db: number): number => 10 ** (db / 20);
export const gainToDb = (g: number): number => (g > 0 ? 20 * Math.log10(g) : -Infinity);

/** The span holding sound, widened by the pre-roll and tail; null when everything is under the threshold. */
export function trimSilence(a: Stereo, o: TrimOptions = {}): Trimmed | null {
  const th = dbToGain(o.thresholdDb ?? -60);
  const n = Math.min(a.left.length, a.right.length);
  let first = -1, last = -1;
  for (let i = 0; i < n; i++) if (Math.abs(a.left[i]!) > th || Math.abs(a.right[i]!) > th) { first = i; break; }
  if (first < 0) return null;
  for (let i = n - 1; i >= first; i--) if (Math.abs(a.left[i]!) > th || Math.abs(a.right[i]!) > th) { last = i; break; }
  const start = Math.max(0, first - Math.round(((o.prerollMs ?? 50) / 1000) * a.sampleRate));
  const end = Math.min(n, last + 1 + Math.round(((o.tailMs ?? 150) / 1000) * a.sampleRate));
  return { left: a.left.slice(start, end), right: a.right.slice(start, end), sampleRate: a.sampleRate, start, end };
}

export function peakOf(a: Stereo): number {
  let p = 0;
  for (const ch of [a.left, a.right]) for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]!); if (v > p) p = v; }
  return p;
}

/** Scale so the peak sits at `ceilingDb` (default -1 dBFS); quiet takes are raised at most `maxGainDb` (default 30).
 *  Returns the gain applied, in dB. Works in place. */
export function normalise(a: Stereo, ceilingDb = -1, maxGainDb = 30): number {
  const peak = peakOf(a);
  if (peak <= 0) return 0;
  const g = Math.min(dbToGain(maxGainDb), dbToGain(ceilingDb) / peak);
  for (const ch of [a.left, a.right]) for (let i = 0; i < ch.length; i++) ch[i]! *= g;
  return gainToDb(g);
}

/** Stereo 24-bit PCM WAV (what DAWs and samplers take without asking). */
export function encodeWav(a: Stereo, bits: 16 | 24 = 24): Uint8Array {
  const n = Math.min(a.left.length, a.right.length);
  const bps = bits / 8, block = 2 * bps, dataLen = n * block;
  const buf = new Uint8Array(44 + dataLen);
  const v = new DataView(buf.buffer);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, a.sampleRate, true); v.setUint32(28, a.sampleRate * block, true); v.setUint16(32, block, true); v.setUint16(34, bits, true);
  str(36, 'data'); v.setUint32(40, dataLen, true);
  const max = bits === 24 ? 8388607 : 32767;
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (const ch of [a.left, a.right]) {
      const s = Math.round(Math.max(-1, Math.min(1, ch[i]!)) * max);
      if (bits === 16) { v.setInt16(o, s, true); o += 2; }
      else { buf[o] = s & 0xff; buf[o + 1] = (s >> 8) & 0xff; buf[o + 2] = (s >> 16) & 0xff; o += 3; }
    }
  }
  return buf;
}

/** Sum several snapshots that end at the same moment (a layer of two engines), right-aligned. Sample rates must match. */
export function mixEndAligned(parts: readonly Stereo[]): Stereo | null {
  const ok = parts.filter((p) => p.sampleRate === parts[0]?.sampleRate);
  if (!ok.length) return null;
  const n = Math.max(...ok.map((p) => p.left.length));
  const left = new Float32Array(n), right = new Float32Array(n);
  for (const p of ok) {
    const off = n - p.left.length;
    for (let i = 0; i < p.left.length; i++) { left[off + i]! += p.left[i]!; right[off + i]! += p.right[i]!; }
  }
  return { left, right, sampleRate: ok[0]!.sampleRate };
}
