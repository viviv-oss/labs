// Measurements for the golden checks (SPEC.md section 12): the reference's wavio.stats and hf_spikes, and SNR.
// Spectra are taken on the signal zero-padded to a power of two; the tests measure the reference WAV and the port
// with this same code, so both sides see the same estimator.
import { fftInPlace } from './fft';

const BANDS = [0, 250, 500, 1000, 2000, 4000, 8000, 16000];

export interface Stats { seconds: number; peak_dbfs: number; rms_dbfs: number; dc: number; centroid_hz: number; hf_ratio_db: number; f0_hz: number; band_db: number[] }

const pow2 = (n: number): number => { let s = 1; while (s < n) s <<= 1; return s; };

/** Power spectrum of x (windowed by w(i, n)), zero-padded; returns [power per bin, bin width Hz]. */
function power(x: ArrayLike<number>, sr: number, w: (i: number, n: number) => number): [Float64Array, number] {
  const n = x.length, size = pow2(n);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < n; i++) re[i] = x[i]! * w(i, n);
  fftInPlace(re, im);
  const P = new Float64Array(size / 2 + 1);
  for (let k = 0; k <= size / 2; k++) P[k] = re[k]! * re[k]! + im[k]! * im[k]!;
  return [P, sr / size];
}

const hann = (i: number, n: number): number => (n < 2 ? 1 : 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
const blackman = (i: number, n: number): number => {
  if (n < 2) return 1;
  const a = (2 * Math.PI * i) / (n - 1);
  return 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
};

/** Mono mix of one or two channels. */
export function mono(ch: readonly ArrayLike<number>[]): Float64Array {
  const n = ch[0]!.length, y = new Float64Array(n);
  for (const c of ch) for (let i = 0; i < n; i++) y[i]! += c[i]! / ch.length;
  return y;
}

/** Median autocorrelation f0 (frames 2048, hop 1024, frames within 20 dB of the loudest). */
export function f0Of(x: ArrayLike<number>, sr: number): number {
  const fr = 2048, hop = 1024;
  if (x.length < fr) return 0;
  const starts: number[] = [], rms: number[] = [];
  for (let i = 0; i + fr <= x.length; i += hop) {
    let s = 0;
    for (let j = 0; j < fr; j++) s += x[i + j]! ** 2;
    starts.push(i); rms.push(Math.sqrt(s / fr));
  }
  const loud = Math.max(...rms);
  const lo = Math.trunc(sr / 1200), hi = Math.trunc(sr / 60);
  const est: number[] = [];
  const re = new Float64Array(2 * fr), im = new Float64Array(2 * fr);
  starts.forEach((st, fi) => {
    const r = rms[fi]!;
    if (r < loud * 0.1 || r === 0) return;
    let m = 0;
    for (let j = 0; j < fr; j++) m += x[st + j]!;
    m /= fr;
    re.fill(0); im.fill(0);
    for (let j = 0; j < fr; j++) re[j] = x[st + j]! - m;
    fftInPlace(re, im);
    for (let k = 0; k < 2 * fr; k++) { re[k] = re[k]! * re[k]! + im[k]! * im[k]!; im[k] = 0; }
    fftInPlace(re, im); // the power spectrum is real and even, so a forward FFT gives the autocorrelation (x 2fr)
    const ac0 = re[0]! + 1e-12;
    const norm = (k: number) => re[k]! / ac0;
    let best = -Infinity;
    for (let k = lo; k < hi; k++) best = Math.max(best, norm(k));
    let k = lo;
    while (k < hi && norm(k) < 0.9 * best) k++;
    let kk = k;
    if (k >= 1 && k < fr - 1) {
      const a = norm(k - 1), b = norm(k), c = norm(k + 1);
      const d = (0.5 * (a - c)) / (a - 2 * b + c + 1e-12);
      kk = k + Math.min(0.5, Math.max(-0.5, d));
    }
    est.push(sr / kk);
  });
  if (!est.length) return 0;
  est.sort((a, b) => a - b);
  const h = est.length >> 1;
  return est.length % 2 ? est[h]! : (est[h - 1]! + est[h]!) / 2;
}

export function stats(x: ArrayLike<number>, sr: number): Stats {
  const n = x.length;
  const [P, df] = power(x, sr, hann);
  let tot = 1e-30, num = 0, den = 1e-30, hf = 0;
  for (let k = 0; k < P.length; k++) {
    tot += P[k]!;
    const f = k * df, m = Math.sqrt(P[k]!);
    num += f * m; den += m;
    if (f > 16000) hf += P[k]!;
  }
  const edges = [...BANDS, sr / 2 + 1];
  const band = BANDS.map((_, i) => {
    let s = 0;
    for (let k = 0; k < P.length; k++) { const f = k * df; if (f >= edges[i]! && f < edges[i + 1]!) s += P[k]!; }
    return 10 * Math.log10(s / tot + 1e-30);
  });
  let pk = 0, ss = 0, sum = 0;
  for (let i = 0; i < n; i++) { const v = x[i]!; pk = Math.max(pk, Math.abs(v)); ss += v * v; sum += v; }
  return {
    seconds: n / sr, peak_dbfs: 20 * Math.log10(pk + 1e-12), rms_dbfs: 20 * Math.log10(Math.sqrt(ss / n) + 1e-12), dc: sum / n,
    centroid_hz: num / den, hf_ratio_db: 10 * Math.log10(hf / tot + 1e-30), f0_hz: f0Of(x, sr), band_db: band,
  };
}

/**
 * Aliasing check (the reference's hf_spikes): the level, relative to the strongest bin, of the strongest narrow line
 * above `lo` Hz that stands `prominenceDb` above the median of the bins within +-250 Hz. -200 when there is none.
 */
export function hfSpikes(x: ArrayLike<number>, sr: number, lo = 16000, prominenceDb = 20): number {
  const [P, df] = power(x, sr, blackman);
  const S = Float64Array.from(P, (p) => Math.sqrt(p) + 1e-30);
  let smax = 0;
  for (const v of S) smax = Math.max(smax, v);
  const w = Math.max(3, Math.trunc(250 / df));
  const stride = Math.max(1, Math.floor(w / 50)); // the median over at most ~100 bins of the window
  let best = 0;
  const win: number[] = [];
  for (let k = 0; k < S.length; k++) {
    if (k * df <= lo) continue;
    win.length = 0;
    for (let j = k - w; j <= k + w; j += stride) win.push(S[Math.min(S.length - 1, Math.max(0, j))]!);
    win.sort((a, b) => a - b);
    const med = win[win.length >> 1]!;
    if (20 * Math.log10(S[k]! / med) > prominenceDb) best = Math.max(best, S[k]!);
  }
  return best > 0 ? 20 * Math.log10(best / smax) : -200;
}

/** SNR in dB of `b` against the reference `a` (trimmed to the shorter). */
export function snr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let s = 0, e = 0;
  for (let i = 0; i < n; i++) { s += a[i]! ** 2; e += (a[i]! - b[i]!) ** 2; }
  return 10 * Math.log10(s / (e + 1e-30) + 1e-30);
}
