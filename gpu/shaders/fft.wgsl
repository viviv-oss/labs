// One radix-2 FFT butterfly stage over interleaved complex pairs (re, im).
// Host dispatches once per stage with updated `stage` uniform.
struct Params {
  n: u32,       // transform length (power of two)
  stage: u32,   // 0 .. log2(n)-1
  inverse: u32, // 0 = forward, 1 = inverse
  _pad: u32,
}

@group(0) @binding(0) var<storage, read> src: array<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

const PI: f32 = 3.141592653589793;

@compute @workgroup_size(256)
fn butterfly(@builtin(global_invocation_id) gid: vec3<u32>) {
  let pair = gid.x;
  let n = params.n;
  let halfPairs = n / 2u;
  if (pair >= halfPairs) { return; }

  let stage = params.stage;
  let m = 1u << (stage + 1u);       // butterfly span
  let half = m / 2u;
  let j = pair % half;
  let k = (pair / half) * m;

  let i0 = k + j;
  let i1 = i0 + half;

  let aRe = src[i0 * 2u];
  let aIm = src[i0 * 2u + 1u];
  let bRe = src[i1 * 2u];
  let bIm = src[i1 * 2u + 1u];

  let sign = select(-1.0, 1.0, params.inverse == 1u);
  let angle = sign * 2.0 * PI * f32(j) / f32(m);
  let wRe = cos(angle);
  let wIm = sin(angle);

  let tRe = wRe * bRe - wIm * bIm;
  let tIm = wRe * bIm + wIm * bRe;

  dst[i0 * 2u] = aRe + tRe;
  dst[i0 * 2u + 1u] = aIm + tIm;
  dst[i1 * 2u] = aRe - tRe;
  dst[i1 * 2u + 1u] = aIm - tIm;
}

// Bit-reversal permute: index -> bitrev(index)
@compute @workgroup_size(256)
fn bitReverse(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = params.n;
  if (i >= n) { return; }

  var v = i;
  var rev: u32 = 0u;
  var bits = 0u;
  var t = n;
  loop {
    if (t <= 1u) { break; }
    bits = bits + 1u;
    t = t >> 1u;
  }
  for (var b: u32 = 0u; b < bits; b = b + 1u) {
    rev = (rev << 1u) | (v & 1u);
    v = v >> 1u;
  }

  dst[rev * 2u] = src[i * 2u];
  dst[rev * 2u + 1u] = src[i * 2u + 1u];
}
