// Holo/iris-style feedback warp: each pixel samples a noise-displaced neighbor.
struct Params {
  width: u32,
  height: u32,
  smear: f32,
  time: f32,
}

@group(0) @binding(0) var<storage, read> src: array<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let x = gid.x;
  let y = gid.y;
  let w = params.width;
  let h = params.height;
  if (x >= w || y >= h) { return; }

  let uv = vec2<f32>(f32(x) / f32(w), f32(y) / f32(h));
  let flow = vec2<f32>(
    noise(uv * 4.0 + vec2<f32>(params.time * 0.11, 0.0)),
    noise(uv * 4.0 + vec2<f32>(7.1, params.time * 0.09))
  ) * 2.0 - 1.0;

  let smear = params.smear * 0.035;
  var sx = i32(x) + i32(round(flow.x * smear * f32(w)));
  var sy = i32(y) + i32(round(flow.y * smear * f32(h)));
  sx = clamp(sx, 0, i32(w) - 1);
  sy = clamp(sy, 0, i32(h) - 1);

  let sample = src[u32(sy) * w + u32(sx)];
  let fade = 0.92;
  let selfv = src[y * w + x];
  dst[y * w + x] = sample * fade + selfv * (1.0 - fade) * 0.25;
}
