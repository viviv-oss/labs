import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "voxel-dda",
  name: "Voxel DDA March",
  detail: "folof chrome garden · 1024×1024 × 40 steps",
  suite: "ozo-starfield",
  source: "ozo/modules/folof/voxel.ts — already WebGL fragment; compute twin",
};

const W = 1024;
const H = 1024;
const STEPS = 40;
const GRID = 48;
const TILE = 16;

function hash21(x, y) {
  let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function heightAt(cx, cy) {
  const h = hash21(cx, cy);
  return 0.08 + 0.55 * h * h;
}

export function cpuVoxel(time = 1.1) {
  const out = new Float32Array(W * H);
  const dirX = 0.35 / Math.hypot(0.35, 0.92);
  const dirY = 0.92 / Math.hypot(0.35, 0.92);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = ((x + 0.5) / W) * 2 - 1;
      const v = ((y + 0.5) / H) * 2 - 1;
      let px = u * 3 + time * 0.05;
      let py = v * 3;
      let hit = 0, depth = 0;
      for (let s = 0; s < STEPS; s++) {
        const cx = Math.floor(px * GRID);
        const cy = Math.floor(py * GRID);
        const h = heightAt(cx, cy);
        const rayH = 1 - s / STEPS;
        if (rayH < h) {
          hit = 1 - s / STEPS;
          depth = h - rayH;
          break;
        }
        px += dirX * (0.65 / GRID);
        py += dirY * (0.65 / GRID);
      }
      out[y * W + x] = hit * (0.35 + 0.65 * Math.min(1, Math.max(0, depth * 2)));
    }
  }
  return out;
}

function checksum(img) {
  let s = 0;
  for (let i = 0; i < img.length; i += 97) s += img[i];
  return s;
}

async function gpuVoxel(device) {
  const module = await loadShader(device, "./shaders/voxel-dda.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const outBuf = device.createBuffer({
    size: align(W * H * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const params = new ArrayBuffer(32);
  const u = new Uint32Array(params);
  const f = new Float32Array(params);
  u[0] = W; u[1] = H; u[2] = STEPS; u[3] = GRID;
  f[4] = 1.1;
  const pBuf = bufferFrom(device, new Uint8Array(params), GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: outBuf } },
      { binding: 1, resource: { buffer: pBuf } },
    ],
  });
  const gx = Math.ceil(W / TILE), gy = Math.ceil(H / TILE);

  const runOnce = async () => {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(gx, gy);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
  };

  for (let i = 0; i < 1; i++) await runOnce();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await runOnce();
    samples.push(performance.now() - t0);
  }
  const result = new Float32Array(await readBuffer(device, outBuf, W * H * 4));
  outBuf.destroy(); pBuf.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuVoxel();
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `folof voxel is already a WebGL fragment; this is the compute A-B`;

  if (device) {
    const gpu = await gpuVoxel(device);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · divergent march; quality modes use 24/40/64 steps`;
  }

  const rays = W * H;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: (rays * STEPS) / (cpuTiming.ms / 1000), unit: "ray-steps/s" },
    throughputGpu: gpuTiming
      ? { value: (rays * STEPS) / (gpuTiming.ms / 1000), unit: "ray-steps/s" }
      : undefined,
    note,
  };
}
