// The look-back tap: an AudioWorklet that keeps the last N seconds of whatever is connected to it in a stereo ring,
// in memory only, and hands a copy over when asked. It never writes anything anywhere. Plain JavaScript because it
// runs as an AudioWorklet module; StereoRing is exported so tests drive it directly. No outputs: it only listens.
//
// Messages in:  { type: 'snapshot', id }  -> { type: 'snapshot', id, left, right, endFrame, sampleRate } (transferred)
//               { type: 'clear' }
// Messages out: { type: 'held', frames, endFrame, peaks, level } about four times a second: `peaks` holds the new
//               min/max columns since the last message (PEAKS_PER_SECOND a second, [lo, hi, lo, hi…], both channels
//               together) for the live mini waveform, and `level` the newest column's peak (0..1) for its meter.

/** Columns of the overview waveform per second. */
export const PEAKS_PER_SECOND = 8;

/** Min/max columns of what comes in, `frames` frames each (the overview the floating capture tool draws). */
export class PeakColumns {
  /** @param {number} frames frames per column */
  constructor(frames) { this.frames = Math.max(1, frames | 0); this.n = 0; this.lo = 1; this.hi = -1; this.out = []; this.last = 0; }
  /** Add `n` frames of l (and r, or null). */
  add(l, r, n) {
    for (let i = 0; i < n; i++) {
      const a = l[i], b = r ? r[i] : a;
      const mn = a < b ? a : b, mx = a > b ? a : b;
      if (mn < this.lo) this.lo = mn;
      if (mx > this.hi) this.hi = mx;
      if (++this.n >= this.frames) { this.out.push(this.lo, this.hi); this.last = Math.max(Math.abs(this.lo), Math.abs(this.hi)); this.n = 0; this.lo = 1; this.hi = -1; }
    }
  }
  /** The columns finished since the last take, as [lo, hi, …]. */
  take() { const o = this.out; this.out = []; return o; }
}

export class StereoRing {
  /** @param {number} frames capacity in sample frames */
  constructor(frames) {
    this.capacity = Math.max(1, frames | 0);
    this.left = new Float32Array(this.capacity);
    this.right = new Float32Array(this.capacity);
    this.pos = 0; // next write index
    this.filled = 0;
    this.endFrame = 0; // absolute frame just after the last one written
  }

  /** Append `n` frames. `r` may be null (mono: the left channel is copied). `end` is the absolute end frame. */
  write(l, r, n, end) {
    const cap = this.capacity;
    let off = 0;
    if (n > cap) { off = n - cap; n = cap; } // only the newest `cap` frames fit
    let p = this.pos;
    const first = Math.min(n, cap - p);
    this.left.set(l.subarray(off, off + first), p);
    this.right.set((r ?? l).subarray(off, off + first), p);
    if (first < n) {
      this.left.set(l.subarray(off + first, off + n), 0);
      this.right.set((r ?? l).subarray(off + first, off + n), 0);
    }
    p += n;
    this.pos = p >= cap ? p - cap : p;
    this.filled = Math.min(cap, this.filled + n);
    this.endFrame = end ?? this.endFrame + n;
  }

  /** Silence in, as a write (a disconnected input still advances time). */
  silence(n, end) {
    const z = StereoRing._zero.length >= n ? StereoRing._zero : (StereoRing._zero = new Float32Array(n));
    this.write(z.subarray(0, n), null, n, end);
  }

  /** The held frames oldest first, as fresh arrays. */
  snapshot() {
    const n = this.filled, cap = this.capacity;
    const start = (this.pos - n + cap) % cap;
    const left = new Float32Array(n), right = new Float32Array(n);
    const first = Math.min(n, cap - start);
    left.set(this.left.subarray(start, start + first));
    right.set(this.right.subarray(start, start + first));
    if (first < n) {
      left.set(this.left.subarray(0, n - first), first);
      right.set(this.right.subarray(0, n - first), first);
    }
    return { left, right, endFrame: this.endFrame };
  }

  clear() { this.pos = 0; this.filled = 0; this.left.fill(0); this.right.fill(0); }
}
StereoRing._zero = new Float32Array(128);

if (typeof registerProcessor === 'function') {
  class CaptureTap extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const seconds = options?.processorOptions?.seconds ?? 60;
      // eslint-disable-next-line no-undef
      this.ring = new StereoRing(Math.round(seconds * sampleRate));
      // eslint-disable-next-line no-undef
      this.cols = new PeakColumns(Math.round(sampleRate / PEAKS_PER_SECOND));
      this.tick = 0;
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m?.type === 'clear') { this.ring.clear(); this.cols.take(); }
        else if (m?.type === 'snapshot') {
          const s = this.ring.snapshot();
          // eslint-disable-next-line no-undef
          this.port.postMessage({ type: 'snapshot', id: m.id, left: s.left, right: s.right, endFrame: s.endFrame, sampleRate }, [s.left.buffer, s.right.buffer]);
        }
      };
    }
    process(inputs) {
      const ch = inputs[0];
      // eslint-disable-next-line no-undef
      const end = currentFrame + 128;
      if (ch && ch.length) { this.ring.write(ch[0], ch[1] ?? null, ch[0].length, end); this.cols.add(ch[0], ch[1] ?? null, ch[0].length); }
      else { this.ring.silence(128, end); this.cols.add(StereoRing._zero, null, 128); }
      // eslint-disable-next-line no-undef
      if (++this.tick % Math.round(sampleRate / 128 / 4) === 0) this.port.postMessage({ type: 'held', frames: this.ring.filled, endFrame: end, peaks: this.cols.take(), level: this.cols.last });
      return true;
    }
  }
  registerProcessor('capture-tap', CaptureTap);
}
