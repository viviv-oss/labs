import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "point-cloud",
  name: "Timeline Point Pack",
  detail: "starfield command timeline · 262,144 points transform+pack",
  suite: "ozo-starfield",
  source: "starfield web timeline Space/gl — point attrs for the 4D feature view",
};

const N = 1 << 18; // 262144
const WG = 256;

function makePoints() {
  const pts = new Float32Array(N * 4);
  let s = 99;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s & 0xffff) / 0xffff;
  };
  for (let i = 0; i < N; i++) {
    const b = i * 4;
    pts[b] = (rnd() - 0.5) * 8;
    pts[b + 1] = (rnd() - 0.5) * 4;
    pts[b + 2] = (rnd() - 0.5) * 6;
    pts[b + 3] = (i % 4); // kind
  }
  return pts;
}

const M = [
  0.92, 0.08, 0.02, 0.1,
  -0.05, 0.95, 0.1, -0.05,
  0.03, -0.04, 0.9, 0.2,
];

export function cpuPoints(pts, time = 1.7, scale = 1.15) {
  const out = new Float32Array(N * 8);
  for (let i = 0; i < N; i++) {
    const b = i * 4;
    const x = pts[b], y = pts[b + 1], z = pts[b + 2], kind = pts[b + 3];
    const tx = M[0] * x + M[1] * y + M[2] * z + M[3];
    const ty = M[4] * x + M[5] * y + M[6] * z + M[7];
    const tz = M[8] * x + M[9] * y + M[10] * z + M[11];
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.2 + kind * 1.7 + i * 0.01);
    const glow = (kind > 1.5 ? 0.9 : 0.35) * (0.7 + 0.3 * pulse);
    const size = scale * (0.6 + 0.4 * ((kind * 0.37) % 1));
    const o = i * 8;
    out[o] = tx; out[o + 1] = ty; out[o + 2] = tz;
    out[o + 3] = size; out[o + 4] = glow; out[o + 5] = pulse;
    out[o + 6] = kind; out[o + 7] = 0;
  }
  return out;
}

function checksum(out) {
  let s = 0;
  for (let i = 0; i < out.length; i += 32) s += out[i] + out[i + 4];
  return s;
}

async function gpuPoints(device, pts) {
  const module = await loadShader(device, "./shaders/point-cloud.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const inBuf = bufferFrom(device, pts, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(N * 8 * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const params = new ArrayBuffer(64);
  const u = new Uint32Array(params);
  const f = new Float32Array(params);
  u[0] = N; u[1] = 0;
  f[2] = 1.7; f[3] = 1.15;
  for (let i = 0; i < 12; i++) f[4 + i] = M[i];
  const pBuf = bufferFrom(device, new Uint8Array(params), GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: inBuf } },
      { binding: 1, resource: { buffer: outBuf } },
      { binding: 2, resource: { buffer: pBuf } },
    ],
  });
  const groups = Math.ceil(N / WG);

  const runOnce = async () => {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(groups);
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
  const result = new Float32Array(await readBuffer(device, outBuf, N * 8 * 4));
  for (const b of [inBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const pts = makePoints();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuPoints(pts);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `packing for WebGL point draws in the 4D timeline`;

  if (device) {
    const gpu = await gpuPoints(device, pts);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · transform stays cheap; useful when CPU packs every frame`;
  }

  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: N / (cpuTiming.ms / 1000), unit: "points/s" },
    throughputGpu: gpuTiming
      ? { value: N / (gpuTiming.ms / 1000), unit: "points/s" }
      : undefined,
    note,
  };
}
