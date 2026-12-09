// Block mean-square → LUFS-style level (after a host-side K-weight approx).
struct Params {
  blocks: u32,
  blockSize: u32,
  _pad0: u32,
  _pad1: u32,
}

@group(0) @binding(0) var<storage, read> pcm: array<f32>; // blocks * blockSize
@group(0) @binding(1) var<storage, read_write> outLufs: array<f32>; // blocks
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let b = gid.x;
  if (b >= params.blocks) { return; }
  let base = b * params.blockSize;
  var ss: f32 = 0.0;
  for (var i: u32 = 0u; i < params.blockSize; i = i + 1u) {
    let v = pcm[base + i];
    ss = ss + v * v;
  }
  let ms = ss / f32(params.blockSize);
  // BS.1770-ish: -0.691 + 10 log10(ms); stereo power add ~ *2 already baked by caller if needed
  if (ms > 1e-12) {
    outLufs[b] = -0.691 + 10.0 * log(ms) / log(10.0);
  } else {
    outLufs[b] = -120.0;
  }
}
