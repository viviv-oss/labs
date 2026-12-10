// Wavetables generated in code (no samples, no third-party tables). Each table is FRAMES single-cycle frames of SIZE
// samples. Every frame is drawn from a harmonic spectrum, and stored as a mipmap: level L keeps only harmonics up to
// limit(L) = SIZE/4 >> L, so a voice picks the level whose highest harmonic stays under Nyquist and never aliases.

export const SIZE = 2048;
export const FRAMES = 64;
export const LEVELS = 10;
/** Highest harmonic kept in mip level L: 512, 256, ... 1. */
export const limit = (level: number): number => Math.max(1, (SIZE / 4) >> level);

/** The mip level for a note at `freq` Hz: the richest one whose top harmonic is below sampleRate / 2. */
export function levelFor(freq: number, sampleRate: number): number {
  for (let l = 0; l < LEVELS; l++) if (limit(l) * freq < sampleRate / 2) return l;
  return LEVELS - 1;
}

export interface TableDef {
  id: string;
  label: string;
  /** Harmonic amplitudes for a frame at position p (0..1): cos (a) and sin (b) terms, index = harmonic (0 unused). */
  spectrum: (p: number, maxH: number) => { a: Float64Array; b: Float64Array };
}

export interface Wavetable {
  id: string;
  label: string;
  /** [frame][level] -> SIZE samples, frame-major: offset = (frame * LEVELS + level) * SIZE. */
  data: Float32Array;
}

const H = SIZE / 4;
const blank = () => ({ a: new Float64Array(H + 1), b: new Float64Array(H + 1) });

// Basic shapes as sine series.
const SHAPES = {
  sine: (k: number) => (k === 1 ? 1 : 0),
  triangle: (k: number) => (k % 2 ? ((8 / Math.PI ** 2) * (((k - 1) / 2) % 2 ? -1 : 1)) / (k * k) : 0),
  saw: (k: number) => ((2 / Math.PI) * (k % 2 ? 1 : -1)) / k,
  square: (k: number) => (k % 2 ? 4 / (Math.PI * k) : 0),
};

/** Sine, triangle, saw, square, crossfaded in turn across the table. */
const morph: TableDef = {
  id: 'morph', label: 'Basic morph',
  spectrum: (p, maxH) => {
    const order = [SHAPES.sine, SHAPES.triangle, SHAPES.saw, SHAPES.square];
    const x = Math.min(0.99999, p) * (order.length - 1);
    const i = Math.floor(x), f = x - i;
    const s = blank();
    for (let k = 1; k <= maxH; k++) s.b[k] = (1 - f) * order[i]!(k) + f * order[i + 1]!(k);
    return s;
  },
};

// Formant centres in multiples of a low voice's fundamental (about 110 Hz), moving through five vowel-ish shapes.
const VOWELS = [[7.3, 10.5, 24], [3.6, 20.5, 26], [2.5, 21.5, 29], [4.5, 8, 23], [3, 7, 22]];
const vowel: TableDef = {
  id: 'vowel', label: 'Vowel formants',
  spectrum: (p, maxH) => {
    const x = Math.min(0.99999, p) * (VOWELS.length - 1);
    const i = Math.floor(x), f = x - i;
    const centres = VOWELS[i]!.map((c, j) => c + (VOWELS[i + 1]![j]! - c) * f);
    const s = blank();
    for (let k = 1; k <= maxH; k++) {
      let amp = 0.15 / k;
      centres.forEach((c, j) => { amp += [1, 0.5, 0.25][j]! * Math.exp(-(((k - c) / (0.9 + 0.12 * c)) ** 2)); });
      s.b[k] = amp * (k % 2 ? 1 : -1);
    }
    return s;
  },
};

/** A pulse narrowing from square to a thin spike: the classic PWM sweep, as a table. */
const pwm: TableDef = {
  id: 'pwm', label: 'Digital PWM',
  spectrum: (p, maxH) => {
    const duty = 0.5 - 0.46 * p;
    const s = blank();
    for (let k = 1; k <= maxH; k++) s.a[k] = ((2 / (Math.PI * k)) * Math.sin(Math.PI * k * duty));
    return s;
  },
};

export const TABLES: readonly TableDef[] = [morph, vowel, pwm];

/** In-place radix-2 FFT (inverse when `inv`), unscaled. */
export function fft(re: Float64Array, im: Float64Array, inv = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const xr = re[b]! * cr - im[b]! * ci, xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** One cycle from harmonic terms up to `maxH`: x[n] = sum a_k cos(2pi k n/N) + b_k sin(2pi k n/N). */
export function synthesize(a: Float64Array, b: Float64Array, maxH: number): Float64Array {
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  for (let k = 1; k <= Math.min(maxH, SIZE / 2 - 1); k++) {
    re[k] = a[k]! / 2; im[k] = -b[k]! / 2;
    re[SIZE - k] = a[k]! / 2; im[SIZE - k] = b[k]! / 2;
  }
  fft(re, im, true);
  return re;
}

/** Builds every frame and mip level of a table. Each frame is normalised so its full-band level peaks at 1, and
 *  its narrower levels share that gain, so loudness doesn't jump between levels. */
export function buildTable(def: TableDef): Wavetable {
  const data = new Float32Array(FRAMES * LEVELS * SIZE);
  for (let f = 0; f < FRAMES; f++) {
    const { a, b } = def.spectrum(f / (FRAMES - 1), H);
    let gain = 1;
    for (let l = 0; l < LEVELS; l++) {
      const wave = synthesize(a, b, limit(l));
      if (l === 0) { let peak = 0; for (const x of wave) peak = Math.max(peak, Math.abs(x)); gain = peak > 0 ? 1 / peak : 1; }
      const off = (f * LEVELS + l) * SIZE;
      for (let i = 0; i < SIZE; i++) data[off + i] = wave[i]! * gain;
    }
  }
  return { id: def.id, label: def.label, data };
}

const cache = new Map<string, Wavetable>();
export function getTable(index: number): Wavetable {
  const def = TABLES[index] ?? TABLES[0]!;
  let t = cache.get(def.id);
  if (!t) { t = buildTable(def); cache.set(def.id, t); }
  return t;
}

/** One frame at a fractional position (0..1), crossfading the two nearest frames: for the display. */
export function frameAt(table: Wavetable, position: number, level = 0): Float32Array {
  const x = Math.min(1, Math.max(0, position)) * (FRAMES - 1);
  const f0 = Math.floor(x), f1 = Math.min(FRAMES - 1, f0 + 1), fr = x - f0;
  const o0 = (f0 * LEVELS + level) * SIZE, o1 = (f1 * LEVELS + level) * SIZE;
  const out = new Float32Array(SIZE);
  for (let i = 0; i < SIZE; i++) out[i] = table.data[o0 + i]! * (1 - fr) + table.data[o1 + i]! * fr;
  return out;
}
