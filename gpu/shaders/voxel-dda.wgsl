// Folof-style orthographic voxel DDA: each pixel marches a height-field grid.
struct Params {
  width: u32,
  height: u32,
  steps: u32,
  grid: u32,
  time: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
}

@group(0) @binding(0) var<storage, read_write> outImg: array<f32>;
@group(0) @binding(1) var<uniform> params: Params;

fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn heightAt(cell: vec2<i32>) -> f32 {
  let h = hash21(vec2<f32>(f32(cell.x), f32(cell.y)));
  return 0.08 + 0.55 * h * h;
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let x = gid.x;
  let y = gid.y;
  if (x >= params.width || y >= params.height) { return; }

  let uv = vec2<f32>(
    (f32(x) + 0.5) / f32(params.width) * 2.0 - 1.0,
    (f32(y) + 0.5) / f32(params.height) * 2.0 - 1.0
  );

  // Orthographic ray looking down +Z into an XY grid of columns.
  var pos = vec2<f32>(uv.x * 3.0 + params.time * 0.05, uv.y * 3.0);
  let dir = normalize(vec2<f32>(0.35, 0.92));
  let grid = f32(params.grid);

  var hit: f32 = 0.0;
  var depth: f32 = 0.0;
  for (var s: u32 = 0u; s < params.steps; s = s + 1u) {
    let cell = vec2<i32>(i32(floor(pos.x * grid)), i32(floor(pos.y * grid)));
    let h = heightAt(cell);
    // Fake "column" occupancy: ray height falls with march index.
    let rayH = 1.0 - f32(s) / f32(params.steps);
    if (rayH < h) {
      hit = 1.0 - f32(s) / f32(params.steps);
      depth = h - rayH;
      break;
    }
    pos = pos + dir * (0.65 / grid);
  }

  let shade = hit * (0.35 + 0.65 * clamp(depth * 2.0, 0.0, 1.0));
  outImg[y * params.width + x] = shade;
}
