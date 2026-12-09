import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "nbody",
  name: "N-Body Gravity",
  detail: "4,096 bodies · one all-pairs integration step",
};

const N = 4096;
const DT = 0.001;
const SOFTENING = 0.05;
const G = 1.0;
const WG = 256;

function makeBodies() {
  const bodies = new Float32Array(N * 8);
  let s = 42;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s & 0xffff) / 0xffff;
  };
  for (let i = 0; i < N; i++) {
    const b = i * 8;
    bodies[b + 0] = (rnd() - 0.5) * 10;
    bodies[b + 1] = (rnd() - 0.5) * 10;
    bodies[b + 2] = (rnd() - 0.5) * 10;
    bodies[b + 3] = 0.5 + rnd(); // mass
    bodies[b + 4] = (rnd() - 0.5) * 0.1;
    bodies[b + 5] = (rnd() - 0.5) * 0.1;
    bodies[b + 6] = (rnd() - 0.5) * 0.1;
    bodies[b + 7] = 0;
  }
  return bodies;
}

export function cpuNBody(bodies, n = N) {
  const out = new Float32Array(bodies.length);
  const eps2 = SOFTENING * SOFTENING;
  for (let i = 0; i < n; i++) {
    const bi = i * 8;
    const pix = bodies[bi], piy = bodies[bi + 1], piz = bodies[bi + 2];
    const mi = bodies[bi + 3];
    let vx = bodies[bi + 4], vy = bodies[bi + 5], vz = bodies[bi + 6];
    let ax = 0, ay = 0, az = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const bj = j * 8;
      const rx = bodies[bj] - pix;
      const ry = bodies[bj + 1] - piy;
      const rz = bodies[bj + 2] - piz;
      const mj = bodies[bj + 3];
      const dist2 = rx * rx + ry * ry + rz * rz + eps2;
      const inv = 1 / Math.sqrt(dist2);
      const inv3 = inv * inv * inv;
      const s = G * mj * inv3;
      ax += s * rx;
      ay += s * ry;
      az += s * rz;
    }
    vx += ax * DT;
    vy += ay * DT;
    vz += az * DT;
    out[bi] = pix + vx * DT;
    out[bi + 1] = piy + vy * DT;
    out[bi + 2] = piz + vz * DT;
    out[bi + 3] = mi;
    out[bi + 4] = vx;
    out[bi + 5] = vy;
    out[bi + 6] = vz;
    out[bi + 7] = 0;
  }
  return out;
}

function energyProxy(bodies) {
  let s = 0;
  for (let i = 0; i < bodies.length; i += 8) {
    s += Math.abs(bodies[i]) + Math.abs(bodies[i + 4]);
  }
  return s;
}

async function gpuNBody(device, bodies) {
  const module = await loadShader(device, "./shaders/nbody.wgsl");
  const pipeline = createPipeline(device, module, "main");

  const inBuf = bufferFrom(device, bodies, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
  const outBuf = device.createBuffer({
    size: align(bodies.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  // Params: n:u32, dt:f32, softening:f32, g:f32
  const params = new ArrayBuffer(16);
  const u32 = new Uint32Array(params);
  const f32 = new Float32Array(params);
  u32[0] = N;
  f32[1] = DT;
  f32[2] = SOFTENING;
  f32[3] = G;
  const pBuf = bufferFrom(device, new Uint8Array(params), GPUBufferUsage.UNIFORM);

  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: inBuf } },
      { binding: 1, resource: { buffer: outBuf } },
      { binding: 2, resource: { buffer: pBuf } },
    ],
  });

  const groups = Math.ceil(N / WG);

  // Reset input each timed run from a staging copy.
  const staging = bufferFrom(device, bodies, GPUBufferUsage.COPY_SRC);

  const runOnce = async () => {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(staging, 0, inBuf, 0, bodies.byteLength);
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(groups);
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

  const result = new Float32Array(await readBuffer(device, outBuf, bodies.byteLength));
  inBuf.destroy();
  outBuf.destroy();
  pBuf.destroy();
  staging.destroy();

  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const bodies = makeBodies();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuNBody(bodies);
  }, { warmup: 0, iters: 1 });
  const cpuE = energyProxy(cpuOut);

  // Interactions ~ N^2
  const interactions = N * (N - 1);

  let gpuTiming = null;
  let note = `proxy ${cpuE.toFixed(2)}`;

  if (device) {
    const gpu = await gpuNBody(device, bodies);
    gpuTiming = gpu.timing;
    const gpuE = energyProxy(gpu.result);
    const rel = Math.abs(gpuE - cpuE) / Math.max(1, Math.abs(cpuE));
    note = `force pairs ${(interactions / 1e6).toFixed(1)}M · Δ ${(rel * 100).toFixed(3)}%`;
  }

  return {
    id: meta.id,
    name: meta.name,
    detail: meta.detail,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: interactions / (cpuTiming.ms / 1000), unit: "pairs/s" },
    throughputGpu: gpuTiming
      ? { value: interactions / (gpuTiming.ms / 1000), unit: "pairs/s" }
      : undefined,
    note,
  };
}
