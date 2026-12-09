// Overlap-save style FIR: each thread owns one output sample, gathers `taps` history.
struct Params {
  outSamples: u32,
  taps: u32,
  _pad0: u32,
  _pad1: u32,
}

@group(0) @binding(0) var<storage, read> inputPcm: array<f32>; // length outSamples + taps - 1
@group(0) @binding(1) var<storage, read> kernel: array<f32>;   // taps
@group(0) @binding(2) var<storage, read_write> outputPcm: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.outSamples) { return; }

  var sum: f32 = 0.0;
  // input is padded so sample i aligns with kernel[0] at index i
  for (var t: u32 = 0u; t < params.taps; t = t + 1u) {
    sum = sum + inputPcm[i + t] * kernel[t];
  }
  outputPcm[i] = sum;
}
