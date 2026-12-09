// 4× oversampled true-peak estimate: per-sample max of |polyphase FIR| taps.
struct Params {
  samples: u32,
  taps: u32,   // per phase
  phases: u32, // 4
  _pad: u32,
}

@group(0) @binding(0) var<storage, read> pcm: array<f32>;
@group(0) @binding(1) var<storage, read> kernel: array<f32>; // phases * taps
@group(0) @binding(2) var<storage, read_write> peaks: array<f32>; // per-sample true-peak
@group(0) @binding(3) var<uniform> params: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.samples) { return; }

  var peak: f32 = abs(pcm[i]);
  for (var p: u32 = 0u; p < params.phases; p = p + 1u) {
    var acc: f32 = 0.0;
    for (var t: u32 = 0u; t < params.taps; t = t + 1u) {
      let idx = i32(i) - i32(t);
      var s: f32 = 0.0;
      if (idx >= 0) { s = pcm[u32(idx)]; }
      acc = acc + s * kernel[p * params.taps + t];
    }
    peak = max(peak, abs(acc));
  }
  peaks[i] = peak;
}
