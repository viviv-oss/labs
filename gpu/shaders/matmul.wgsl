// Matrix multiply C = A * B  (row-major, square N×N for the demo).
struct Params {
  n: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
}

@group(0) @binding(0) var<storage, read> a: array<f32>;
@group(0) @binding(1) var<storage, read> b: array<f32>;
@group(0) @binding(2) var<storage, read_write> c: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;

// ---- Naive: one thread per output element ----
@compute @workgroup_size(16, 16)
fn naive(
  @builtin(global_invocation_id) gid: vec3<u32>,
) {
  let row = gid.y;
  let col = gid.x;
  let n = params.n;
  if (row >= n || col >= n) { return; }

  var sum: f32 = 0.0;
  for (var k: u32 = 0u; k < n; k = k + 1u) {
    sum = sum + a[row * n + k] * b[k * n + col];
  }
  c[row * n + col] = sum;
}

// ---- Tiled: 16×16 tiles in workgroup shared memory ----
const TILE: u32 = 16u;
var<workgroup> tileA: array<f32, 256>;
var<workgroup> tileB: array<f32, 256>;

@compute @workgroup_size(16, 16)
fn tiled(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  let row = gid.y;
  let col = gid.x;
  let n = params.n;
  var sum: f32 = 0.0;

  let tiles = (n + TILE - 1u) / TILE;
  for (var t: u32 = 0u; t < tiles; t = t + 1u) {
    let aCol = t * TILE + lid.x;
    let bRow = t * TILE + lid.y;

    let aIdx = lid.y * TILE + lid.x;
    if (row < n && aCol < n) {
      tileA[aIdx] = a[row * n + aCol];
    } else {
      tileA[aIdx] = 0.0;
    }

    if (bRow < n && col < n) {
      tileB[aIdx] = b[bRow * n + col];
    } else {
      tileB[aIdx] = 0.0;
    }
    workgroupBarrier();

    for (var k: u32 = 0u; k < TILE; k = k + 1u) {
      sum = sum + tileA[lid.y * TILE + k] * tileB[k * TILE + lid.x];
    }
    workgroupBarrier();
  }

  if (row < n && col < n) {
    c[row * n + col] = sum;
  }
}
