// Batch audio-frame analysis: band averages + spectral flux + centroid proxy.
// Each workgroup (or thread) owns one frame of `bins` magnitude samples.
struct Params {
  frames: u32,
  bins: u32,
  // Band edges in bin indices: bassLo bassHi lowHi midHi highHi (highLo=midHi)
  bassLo: u32,
  bassHi: u32,
  lowHi: u32,
  midHi: u32,
  highHi: u32,
  _pad: u32,
}

// input: frames * bins floats (0..1 magnitudes)
@group(0) @binding(0) var<storage, read> spectrum: array<f32>;
// prev: frames * bins (previous frame magnitudes; for first frame use zeros)
@group(0) @binding(1) var<storage, read> prev: array<f32>;
// out: frames * 6  → bass, low, mid, high, brightness, onsetFlux
@group(0) @binding(2) var<storage, read_write> outBands: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;

fn avgBand(base: u32, lo: u32, hi: u32) -> f32 {
  var s: f32 = 0.0;
  var c: f32 = 0.0;
  var i = lo;
  loop {
    if (i >= hi || i >= params.bins) { break; }
    s = s + spectrum[base + i];
    c = c + 1.0;
    i = i + 1u;
  }
  if (c <= 0.0) { return 0.0; }
  return s / c;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let f = gid.x;
  if (f >= params.frames) { return; }
  let base = f * params.bins;

  let bass = avgBand(base, params.bassLo, params.bassHi);
  let low = avgBand(base, params.bassHi, params.lowHi);
  let mid = avgBand(base, params.lowHi, params.midHi);
  let high = avgBand(base, params.midHi, params.highHi);

  var num: f32 = 0.0;
  var den: f32 = 0.0;
  var flux: f32 = 0.0;
  for (var i: u32 = 1u; i < params.bins; i = i + 1u) {
    let v = spectrum[base + i];
    let dlt = v - prev[base + i];
    if (dlt > 0.0) { flux = flux + dlt; }
    num = num + v * f32(i);
    den = den + v;
  }
  flux = flux / f32(params.bins);
  let bright = select(0.0, min(1.0, (num / den) / f32(params.bins)), den > 0.0);

  let o = f * 6u;
  outBands[o + 0u] = bass;
  outBands[o + 1u] = low;
  outBands[o + 2u] = mid;
  outBands[o + 3u] = high;
  outBands[o + 4u] = bright;
  outBands[o + 5u] = flux;
}
