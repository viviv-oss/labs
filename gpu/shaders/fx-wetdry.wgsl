// FxRack-style wet/dry: for each slot, wet = process(dry), out = dry*(1-mix)+wet*mix,
// chained across slots. Here "process" is a cheap waveshape stand-in for an insert.
struct Params {
  frames: u32,
  slots: u32,
  _pad0: u32,
  _pad1: u32,
}

@group(0) @binding(0) var<storage, read> inputPcm: array<f32>;
@group(0) @binding(1) var<storage, read> mixes: array<f32>;      // slots
@group(0) @binding(2) var<storage, read> drives: array<f32>;     // slots
@group(0) @binding(3) var<storage, read_write> outputPcm: array<f32>;
@group(0) @binding(4) var<uniform> params: Params;

fn shape(x: f32, drive: f32) -> f32 {
  let y = x * drive;
  return tanh(y);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.frames) { return; }
  var x = inputPcm[i];
  for (var s: u32 = 0u; s < params.slots; s = s + 1u) {
    let mix = mixes[s];
    let wet = shape(x, drives[s]);
    x = x * (1.0 - mix) + wet * mix;
  }
  outputPcm[i] = x;
}
