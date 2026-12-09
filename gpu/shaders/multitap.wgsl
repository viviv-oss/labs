// Multitap delay sum: each output sample sums T fractional delay taps with pan.
struct Params {
  frames: u32,
  taps: u32,
  delayLen: u32,
  _pad: u32,
}

@group(0) @binding(0) var<storage, read> delayLine: array<f32>; // delayLen mono history
@group(0) @binding(1) var<storage, read> tapPos: array<f32>;   // taps (0..delayLen-1)
@group(0) @binding(2) var<storage, read> tapGainL: array<f32>;
@group(0) @binding(3) var<storage, read> tapGainR: array<f32>;
@group(0) @binding(4) var<storage, read_write> outLR: array<f32>; // frames * 2 interleaved
@group(0) @binding(5) var<uniform> params: Params;

fn readLinear(bufLen: u32, writeHead: u32, pos: f32) -> f32 {
  // pos is delay in samples behind writeHead
  let exact = f32(writeHead) - pos;
  var i0 = i32(floor(exact));
  let frac = exact - f32(i0);
  // wrap
  let len = i32(bufLen);
  i0 = ((i0 % len) + len) % len;
  var i1 = i0 + 1;
  if (i1 >= len) { i1 = 0; }
  let a = delayLine[u32(i0)];
  let b = delayLine[u32(i1)];
  return a + (b - a) * frac;
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.frames) { return; }

  // Simulate a sliding write head advancing with i
  let writeHead = i % params.delayLen;
  var l: f32 = 0.0;
  var r: f32 = 0.0;
  for (var t: u32 = 0u; t < params.taps; t = t + 1u) {
    let s = readLinear(params.delayLen, writeHead, tapPos[t]);
    l = l + s * tapGainL[t];
    r = r + s * tapGainR[t];
  }
  outLR[i * 2u] = l;
  outLR[i * 2u + 1u] = r;
}
