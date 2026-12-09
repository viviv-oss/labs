// Parallel reduction: each thread sums several elements (grid-stride),
// then the workgroup reduces to one partial sum.
struct Params {
  n: u32,
  // Total threads launched across the grid (workgroups * WG).
  grid: u32,
  _pad1: u32,
  _pad2: u32,
}

@group(0) @binding(0) var<storage, read> inputData: array<f32>;
@group(0) @binding(1) var<storage, read_write> partialSums: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

const WG: u32 = 256u;
var<workgroup> scratch: array<f32, 256>;

@compute @workgroup_size(256)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>,
) {
  // Grid-stride loop keeps workgroup count under device limits (≤65535).
  var v: f32 = 0.0;
  var i = gid.x;
  loop {
    if (i >= params.n) { break; }
    v = v + inputData[i];
    i = i + params.grid;
  }

  scratch[lid.x] = v;
  workgroupBarrier();

  var stride: u32 = WG / 2u;
  loop {
    if (stride == 0u) { break; }
    if (lid.x < stride) {
      scratch[lid.x] = scratch[lid.x] + scratch[lid.x + stride];
    }
    workgroupBarrier();
    stride = stride / 2u;
  }

  if (lid.x == 0u) {
    partialSums[wid.x] = scratch[0];
  }
}
