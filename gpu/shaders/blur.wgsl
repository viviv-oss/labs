// Separable box blur — horizontal then vertical passes (same shader, axis flag).
struct Params {
  width: u32,
  height: u32,
  radius: u32,
  axis: u32, // 0 = horizontal, 1 = vertical
}

@group(0) @binding(0) var<storage, read> src: array<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let x = gid.x;
  let y = gid.y;
  let w = params.width;
  let h = params.height;
  if (x >= w || y >= h) { return; }

  let r = i32(params.radius);
  var sum: f32 = 0.0;
  var count: f32 = 0.0;

  if (params.axis == 0u) {
    for (var dx: i32 = -r; dx <= r; dx = dx + 1) {
      let xx = clamp(i32(x) + dx, 0, i32(w) - 1);
      sum = sum + src[u32(y) * w + u32(xx)];
      count = count + 1.0;
    }
  } else {
    for (var dy: i32 = -r; dy <= r; dy = dy + 1) {
      let yy = clamp(i32(y) + dy, 0, i32(h) - 1);
      sum = sum + src[u32(yy) * w + x];
      count = count + 1.0;
    }
  }

  dst[y * w + x] = sum / count;
}
