// Command-center timeline style: transform N points and pack display attrs.
// In:  x y z kind  (4 floats)
// Out: x y z size glow pulse kindPad (8 floats) — matches dense point upload shapes
struct Params {
  n: u32,
  _pad0: u32,
  time: f32,
  scale: f32,
  // 4x4 row-major view-projection-ish affine (we use 3x4: 12 floats in matrix)
  m0: f32, m1: f32, m2: f32, m3: f32,
  m4: f32, m5: f32, m6: f32, m7: f32,
  m8: f32, m9: f32, m10: f32, m11: f32,
}

@group(0) @binding(0) var<storage, read> pointsIn: array<f32>;
@group(0) @binding(1) var<storage, read_write> pointsOut: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.n) { return; }

  let base = i * 4u;
  let x = pointsIn[base + 0u];
  let y = pointsIn[base + 1u];
  let z = pointsIn[base + 2u];
  let kind = pointsIn[base + 3u];

  // Affine transform
  let tx = params.m0 * x + params.m1 * y + params.m2 * z + params.m3;
  let ty = params.m4 * x + params.m5 * y + params.m6 * z + params.m7;
  let tz = params.m8 * x + params.m9 * y + params.m10 * z + params.m11;

  let pulse = 0.5 + 0.5 * sin(params.time * 2.2 + kind * 1.7 + f32(i) * 0.01);
  let glow = select(0.35, 0.9, kind > 1.5) * (0.7 + 0.3 * pulse);
  let size = params.scale * (0.6 + 0.4 * fract(kind * 0.37));

  let o = i * 8u;
  pointsOut[o + 0u] = tx;
  pointsOut[o + 1u] = ty;
  pointsOut[o + 2u] = tz;
  pointsOut[o + 3u] = size;
  pointsOut[o + 4u] = glow;
  pointsOut[o + 5u] = pulse;
  pointsOut[o + 6u] = kind;
  pointsOut[o + 7u] = 0.0;
}
