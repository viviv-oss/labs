// Multi-send bus mix: each output sample is the sum of C channel contributions
// with per-channel gain (stands in for N post-fader sends into one bus).
struct Params {
  frames: u32,
  channels: u32,
  _pad0: u32,
  _pad1: u32,
}

@group(0) @binding(0) var<storage, read> inputs: array<f32>;   // channels * frames (planar)
@group(0) @binding(1) var<storage, read> gains: array<f32>;    // channels
@group(0) @binding(2) var<storage, read_write> busOut: array<f32>; // frames
@group(0) @binding(3) var<uniform> params: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.frames) { return; }
  var sum: f32 = 0.0;
  for (var c: u32 = 0u; c < params.channels; c = c + 1u) {
    sum = sum + inputs[c * params.frames + i] * gains[c];
  }
  busOut[i] = sum;
}
