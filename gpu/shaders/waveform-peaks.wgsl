// Library-style waveform peaks: min/max over contiguous sample buckets.
struct Params {
  samples: u32,
  buckets: u32,
  perBucket: u32,
  _pad: u32,
}

@group(0) @binding(0) var<storage, read> pcm: array<f32>;
// out: buckets * 2  (lo, hi)
@group(0) @binding(1) var<storage, read_write> peaks: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let b = gid.x;
  if (b >= params.buckets) { return; }

  let start = b * params.perBucket;
  let end = min(start + params.perBucket, params.samples);
  var lo: f32 = 0.0;
  var hi: f32 = 0.0;
  var i = start;
  loop {
    if (i >= end) { break; }
    let v = pcm[i];
    lo = min(lo, v);
    hi = max(hi, v);
    i = i + 1u;
  }
  peaks[b * 2u] = lo;
  peaks[b * 2u + 1u] = hi;
}
