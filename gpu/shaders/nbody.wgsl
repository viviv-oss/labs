// All-pairs N-body gravity: one integration step.
// Layout per body: pos.xyz, mass | vel.xyz, pad  (8 floats)
struct Params {
  n: u32,
  dt: f32,
  softening: f32,
  g: f32,
}

@group(0) @binding(0) var<storage, read> bodiesIn: array<f32>;
@group(0) @binding(1) var<storage, read_write> bodiesOut: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = params.n;
  if (i >= n) { return; }

  let base = i * 8u;
  let pi = vec3<f32>(bodiesIn[base + 0u], bodiesIn[base + 1u], bodiesIn[base + 2u]);
  let mi = bodiesIn[base + 3u];
  var vi = vec3<f32>(bodiesIn[base + 4u], bodiesIn[base + 5u], bodiesIn[base + 6u]);

  var acc = vec3<f32>(0.0, 0.0, 0.0);
  let eps2 = params.softening * params.softening;

  for (var j: u32 = 0u; j < n; j = j + 1u) {
    if (j == i) { continue; }
    let jb = j * 8u;
    let pj = vec3<f32>(bodiesIn[jb + 0u], bodiesIn[jb + 1u], bodiesIn[jb + 2u]);
    let mj = bodiesIn[jb + 3u];
    let r = pj - pi;
    let dist2 = dot(r, r) + eps2;
    let invDist = inverseSqrt(dist2);
    let invDist3 = invDist * invDist * invDist;
    acc = acc + (params.g * mj * invDist3) * r;
  }

  vi = vi + acc * params.dt;
  let pn = pi + vi * params.dt;

  bodiesOut[base + 0u] = pn.x;
  bodiesOut[base + 1u] = pn.y;
  bodiesOut[base + 2u] = pn.z;
  bodiesOut[base + 3u] = mi;
  bodiesOut[base + 4u] = vi.x;
  bodiesOut[base + 5u] = vi.y;
  bodiesOut[base + 6u] = vi.z;
  bodiesOut[base + 7u] = 0.0;
}
