import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "matmul",
  name: "Matrix Multiply",
  detail: "512×512 · naive CPU vs tiled GPU",
};

const N = 512;
const TILE = 16;

function makeMatrix(seed) {
  const m = new Float32Array(N * N);
  let s = seed;
  for (let i = 0; i < m.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    m[i] = (s & 0xffff) / 0xffff;
  }
  return m;
}

export function cpuMatmul(a, b, n = N) {
  const c = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      const aik = a[i * n + k];
      const brow = k * n;
      const crow = i * n;
      for (let j = 0; j < n; j++) {
        c[crow + j] += aik * b[brow + j];
      }
    }
  }
  return c;
}

function checksum(m) {
  let s = 0;
  for (let i = 0; i < m.length; i += 64) s += m[i];
  return s;
}

async function gpuMatmul(device, a, b, entryPoint) {
  const module = await loadShader(device, "./shaders/matmul.wgsl");
  const pipeline = createPipeline(device, module, entryPoint);

  const aBuf = bufferFrom(device, a, GPUBufferUsage.STORAGE);
  const bBuf = bufferFrom(device, b, GPUBufferUsage.STORAGE);
  const cBuf = device.createBuffer({
    size: align(N * N * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const params = new Uint32Array([N, 0, 0, 0]);
  const pBuf = bufferFrom(device, params, GPUBufferUsage.UNIFORM);

  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: aBuf } },
      { binding: 1, resource: { buffer: bBuf } },
      { binding: 2, resource: { buffer: cBuf } },
      { binding: 3, resource: { buffer: pBuf } },
    ],
  });

  const groups = Math.ceil(N / TILE);

  const runOnce = async () => {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(groups, groups);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  };

  for (let i = 0; i < 1; i++) await runOnce();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await runOnce();
    samples.push(performance.now() - t0);
  }

  const out = new Float32Array(await readBuffer(device, cBuf, N * N * 4));
  aBuf.destroy();
  bBuf.destroy();
  cBuf.destroy();
  pBuf.destroy();

  const mean = samples.reduce((x, y) => x + y, 0) / samples.length;
  return { result: out, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const a = makeMatrix(1);
  const b = makeMatrix(2);

  let cpuResult;
  const cpuTiming = timeSync(() => {
    cpuResult = cpuMatmul(a, b);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuResult);

  // FLOPs: 2 * N^3
  const flops = 2 * N * N * N;

  let gpuTiming = null;
  let note = `CPU checksum ${cpuCheck.toFixed(3)}`;

  if (device) {
    // Prefer tiled; also time naive for the note.
    const tiled = await gpuMatmul(device, a, b, "tiled");
    const naive = await gpuMatmul(device, a, b, "naive");
    gpuTiming = tiled.timing;
    const gpuCheck = checksum(tiled.result);
    const rel = Math.abs(gpuCheck - cpuCheck) / Math.max(1, Math.abs(cpuCheck));
    note = `tiled vs naive GPU ${tiled.timing.ms.toFixed(2)} / ${naive.timing.ms.toFixed(2)} ms · Δ ${(rel * 100).toFixed(3)}%`;
  }

  return {
    id: meta.id,
    name: meta.name,
    detail: meta.detail,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: flops / (cpuTiming.ms / 1000), unit: "FLOP/s" },
    throughputGpu: gpuTiming
      ? { value: flops / (gpuTiming.ms / 1000), unit: "FLOP/s" }
      : undefined,
    note,
  };
}
