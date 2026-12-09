import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "feedback-warp",
  name: "Feedback Flow Warp",
  detail: "Holo/iris feedback · 1024×1024 noise-displaced field",
  suite: "ozo-starfield",
  source: "ozo/modules/holo feedback fragment path — already GPU as WebGL; compute twin",
};

const W = 1024;
const H = 1024;
const TILE = 16;

function hash21(x, y) {
  let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy), b = hash21(ix + 1, iy), c = hash21(ix, iy + 1), d = hash21(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function makeField() {
  const src = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      src[y * W + x] = 0.35 + 0.35 * Math.sin(x * 0.02) * Math.cos(y * 0.017);
    }
  }
  return src;
}

export function cpuWarp(src, smear = 0.55, time = 1.2) {
  const dst = new Float32Array(src.length);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      const fx = noise(u * 4 + time * 0.11, v * 4) * 2 - 1;
      const fy = noise(u * 4 + 7.1, v * 4 + time * 0.09) * 2 - 1;
      let sx = x + Math.round(fx * smear * 0.035 * W);
      let sy = y + Math.round(fy * smear * 0.035 * H);
      sx = Math.max(0, Math.min(W - 1, sx));
      sy = Math.max(0, Math.min(H - 1, sy));
      const sample = src[sy * W + sx];
      const selfv = src[y * W + x];
      dst[y * W + x] = sample * 0.92 + selfv * 0.08 * 0.25;
    }
  }
  return dst;
}

function checksum(img) {
  let s = 0;
  for (let i = 0; i < img.length; i += 128) s += img[i];
  return s;
}

async function gpuWarp(device, src) {
  const module = await loadShader(device, "./shaders/feedback-warp.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const srcBuf = bufferFrom(device, src, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
  const dstBuf = device.createBuffer({
    size: align(src.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const staging = bufferFrom(device, src, GPUBufferUsage.COPY_SRC);
  const params = new ArrayBuffer(16);
  const u = new Uint32Array(params);
  const f = new Float32Array(params);
  u[0] = W; u[1] = H; f[2] = 0.55; f[3] = 1.2;
  const pBuf = bufferFrom(device, new Uint8Array(params), GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: srcBuf } },
      { binding: 1, resource: { buffer: dstBuf } },
      { binding: 2, resource: { buffer: pBuf } },
    ],
  });
  const gx = Math.ceil(W / TILE), gy = Math.ceil(H / TILE);

  const runOnce = async () => {
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(staging, 0, srcBuf, 0, src.byteLength);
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
  const result = new Float32Array(await readBuffer(device, dstBuf, src.byteLength));
  for (const b of [srcBuf, dstBuf, staging, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const field = makeField();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuWarp(field);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `fragment path already GPU; compute twin for portability experiments`;

  if (device) {
    const gpu = await gpuWarp(device, field);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · WebGL feedback stays the production path`;
  }

  const pixels = W * H;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: pixels / (cpuTiming.ms / 1000), unit: "px/s" },
    throughputGpu: gpuTiming
      ? { value: pixels / (gpuTiming.ms / 1000), unit: "px/s" }
      : undefined,
    note,
  };
}
