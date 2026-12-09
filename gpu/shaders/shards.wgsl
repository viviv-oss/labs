// Holo-style shard flock: each particle springs toward a home/rosette blend.
// State layout (16 floats): x y vx vy ang va hx hy rx ry rang tilt heat seed size spare
// Out layout (6 floats):    x y ang size heat tilt
struct Params {
  n: u32,
  _pad0: u32,
  dt: f32,
  t: f32,
  order: f32,
  energy: f32,
  onset: f32,
  reaction: f32,
}

@group(0) @binding(0) var<storage, read_write> state: array<f32>;
@group(0) @binding(1) var<storage, read_write> outBuf: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

const STATE: u32 = 16u;
const OUT: u32 = 6u;
const PI2: f32 = 6.28318530718;

fn sget(i: u32, k: u32) -> f32 { return state[i * STATE + k]; }
fn sset(i: u32, k: u32, v: f32) { state[i * STATE + k] = v; }
fn oset(i: u32, k: u32, v: f32) { outBuf[i * OUT + k] = v; }

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.n) { return; }

  let dt = params.dt;
  let t = params.t;
  let order = params.order;
  let energy = params.energy;
  let onset = params.onset;
  let reaction = params.reaction;
  let seed = sget(i, 13u);

  var x = sget(i, 0u);
  var y = sget(i, 1u);
  var vx = sget(i, 2u);
  var vy = sget(i, 3u);
  var ang = sget(i, 4u);
  var va = sget(i, 5u);

  let wob = t * 0.07;
  let hx = sget(i, 6u) + sin(wob + seed) * 0.08;
  let hy = sget(i, 7u) + cos(wob * 1.3 + seed * 1.7) * 0.06;
  let spin = t * 0.03;
  let cs = cos(spin);
  let sn = sin(spin);
  let qx = sget(i, 8u);
  let qy = sget(i, 9u);
  let breathe = 1.0 + energy * 0.04 * reaction;
  let rosx = (qx * cs - qy * sn) * breathe;
  let rosy = (qx * sn + qy * cs) * breathe;
  let tx = hx + (rosx - hx) * order;
  let ty = hy + (rosy - hy) * order;

  let k = 5.5;
  vx = vx + (tx - x) * k * dt;
  vy = vy + (ty - y) * k * dt;

  if (onset > 0.02) {
    let len = sqrt(x * x + y * y) + 0.05;
    let kick = onset * reaction * (0.35 + fract(seed * 0.017) * 0.9);
    vx = vx + x / len * kick;
    vy = vy + y / len * kick;
    va = va + (fract(seed * 0.31) - 0.5) * 14.0 * onset * reaction;
    sset(i, 12u, min(1.5, sget(i, 12u) + onset * (0.4 + fract(seed) * 0.8)));
  }

  let damp = exp(-dt * 3.2);
  vx = vx * damp;
  vy = vy * damp;
  x = x + vx * dt;
  y = y + vy * dt;

  let want = sget(i, 10u) + spin;
  var da = want - ang;
  da = da - round(da / PI2) * PI2;
  va = va + da * order * 6.0 * dt + sin(t * 0.21 + seed) * 0.15 * dt;
  va = va * exp(-dt * 2.2);
  ang = ang + va * dt;

  let heat = sget(i, 12u) * exp(-dt * 1.6);
  sset(i, 0u, x); sset(i, 1u, y); sset(i, 2u, vx); sset(i, 3u, vy);
  sset(i, 4u, ang); sset(i, 5u, va); sset(i, 12u, heat);

  oset(i, 0u, x);
  oset(i, 1u, y);
  oset(i, 2u, ang);
  oset(i, 3u, sget(i, 14u) * (0.55 + 0.45 * order));
  oset(i, 4u, heat + energy * 0.3);
  oset(i, 5u, sget(i, 11u));
}
