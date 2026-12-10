// An iterative radix-2 FFT (forward, unnormalised) and a 16/24-bit PCM WAV reader, for the offline renders and the
// golden checks.

export function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n !== im.length || n & (n - 1)) throw new Error('fft: length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const half = len >> 1;
    const wr = new Float64Array(half), wi = new Float64Array(half);
    for (let k = 0; k < half; k++) { wr[k] = Math.cos(ang * k); wi[k] = Math.sin(ang * k); }
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b]! * wr[k]! - im[b]! * wi[k]!, xi = re[b]! * wi[k]! + im[b]! * wr[k]!;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
      }
    }
  }
}

export function readWav(bytes: Uint8Array): { sr: number; channels: number; data: Float64Array[] } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let o = 12, fmt: { ch: number; sr: number; bits: number } | null = null, data: [number, number] | null = null;
  while (o + 8 <= bytes.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') {
      if (dv.getUint16(o + 8, true) !== 1) throw new Error('only PCM WAV');
      fmt = { ch: dv.getUint16(o + 10, true), sr: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
    } else if (id === 'data') data = [o + 8, size];
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV without fmt or data');
  const bps = fmt.bits / 8;
  if (bps !== 2 && bps !== 3) throw new Error(`unsupported bit depth ${fmt.bits}`);
  const frames = Math.floor(data[1] / (bps * fmt.ch));
  const out = Array.from({ length: fmt.ch }, () => new Float64Array(frames));
  let p = data[0];
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.ch; c++) {
      if (bps === 2) out[c]![i] = dv.getInt16(p, true) / 32768;
      else { let v = bytes[p]! | (bytes[p + 1]! << 8) | (bytes[p + 2]! << 16); if (v & 0x800000) v -= 0x1000000; out[c]![i] = v / 8388608; }
      p += bps;
    }
  }
  return { sr: fmt.sr, channels: fmt.ch, data: out };
}
