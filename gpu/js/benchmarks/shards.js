import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "shards",
  name: "Holo Shard Flock",
  detail: "ozo Holo · 4,096 spring-driven shards × 60 steps",
  suite: "ozo-starfield",
  source: "ozo/modules/holo/{shards,wasm/shards}.ts — currently WASM/JS on CPU",
};

const N = 4096;
const STEPS = 60;
const STATE = 16;
const OUT = 6;
const WG = 256;

function initState(n = N) {
  const state = new Float32Array(n * STATE);
  let rng = 7;
  const rand = () => {
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
    return (rng & 0xffffff) / 0x1000000;
  };
  for (let i = 0; i < n; i++) {
    const b = i * STATE;
    const th = (i / n) * Math.PI * 2;
    const r = 0.22 + (i % 40) * 0.055;
    state[b + 0] = Math.cos(th) * r * 0.2;
    state[b + 1] = Math.sin(th) * r * 0.2;
    state[b + 6] = (rand() * 2 - 1) * 1.6;
    state[b + 7] = (rand() * 2 - 1);
    state[b + 8] = Math.cos(th) * r;
    state[b + 9] = Math.sin(th) * r;
    state[b + 10] = th + 0.785;
    state[b + 11] = rand();
    state[b + 13] = rand() * 100;
    state[b + 14] = 0.75 + r * 0.9;
  }
  return state;
}

export function cpuShards(state, steps = STEPS) {
  const n = state.length / STATE;
  const out = new Float32Array(n * OUT);
  const dt = 1 / 60;
  let t = 0;
  const order = 0.55, energy = 0.4, onset = 0.08, reaction = 1.1;
  for (let s = 0; s < steps; s++) {
    t += dt;
    for (let i = 0; i < n; i++) {
      const b = i * STATE;
      let x = state[b], y = state[b + 1], vx = state[b + 2], vy = state[b + 3];
      let ang = state[b + 4], va = state[b + 5];
      const seed = state[b + 13];
      const wob = t * 0.07;
      const hx = state[b + 6] + Math.sin(wob + seed) * 0.08;
      const hy = state[b + 7] + Math.cos(wob * 1.3 + seed * 1.7) * 0.06;
      const spin = t * 0.03, cs = Math.cos(spin), sn = Math.sin(spin);
      const breathe = 1 + energy * 0.04 * reaction;
      const qx = state[b + 8], qy = state[b + 9];
      const rosx = (qx * cs - qy * sn) * breathe;
      const rosy = (qx * sn + qy * cs) * breathe;
      const tx = hx + (rosx - hx) * order;
      const ty = hy + (rosy - hy) * order;
      vx += (tx - x) * 5.5 * dt;
      vy += (ty - y) * 5.5 * dt;
      if (onset > 0.02) {
        const len = Math.hypot(x, y) + 0.05;
        const kick = onset * reaction * (0.35 + ((seed * 0.017) % 1) * 0.9);
        vx += (x / len) * kick;
        vy += (y / len) * kick;
      }
      const damp = Math.exp(-dt * 3.2);
      vx *= damp; vy *= damp;
      x += vx * dt; y += vy * dt;
      let da = state[b + 10] + spin - ang;
      da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
      va += da * order * 6 * dt;
      va *= Math.exp(-dt * 2.2);
      ang += va * dt;
      const heat = state[b + 12] * Math.exp(-dt * 1.6);
      state[b] = x; state[b + 1] = y; state[b + 2] = vx; state[b + 3] = vy;
      state[b + 4] = ang; state[b + 5] = va; state[b + 12] = heat;
      const o = i * OUT;
      out[o] = x; out[o + 1] = y; out[o + 2] = ang;
      out[o + 3] = state[b + 14] * (0.55 + 0.45 * order);
      out[o + 4] = heat + energy * 0.3;
      out[o + 5] = state[b + 11];
    }
  }
  return out;
}

function checksum(out) {
  let s = 0;
  for (let i = 0; i < out.length; i += 16) s += Math.abs(out[i]) + Math.abs(out[i + 1] || 0);
  return s;
}

function writeParams(device, n, dt, t, order, energy, onset, reaction) {
  const buf = new ArrayBuffer(32);
  const u = new Uint32Array(buf);
  const f = new Float32Array(buf);
  u[0] = n; u[1] = 0;
  f[2] = dt; f[3] = t; f[4] = order; f[5] = energy; f[6] = onset; f[7] = reaction;
  return bufferFrom(device, new Uint8Array(buf), GPUBufferUsage.UNIFORM);
}

async function gpuShards(device, initial) {
  const module = await loadShader(device, "./shaders/shards.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const stateBuf = bufferFrom(device, initial, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
  const outBuf = device.createBuffer({
    size: align(N * OUT * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const staging = bufferFrom(device, initial, GPUBufferUsage.COPY_SRC);
  const groups = Math.ceil(N / WG);

  const runClean = async () => {
    const paramsAlive = [];
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(staging, 0, stateBuf, 0, initial.byteLength);
    let t = 0;
    const dt = 1 / 60;
    for (let s = 0; s < STEPS; s++) {
      t += dt;
      const p = writeParams(device, N, dt, t, 0.55, 0.4, 0.08, 1.1);
      paramsAlive.push(p);
      const bg = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: stateBuf } },
          { binding: 1, resource: { buffer: outBuf } },
          { binding: 2, resource: { buffer: p } },
        ],
      });
      const pass = enc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(groups);
      pass.end();
    }
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    for (const p of paramsAlive) p.destroy();
  };

  for (let i = 0; i < 1; i++) await runClean();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await runClean();
    samples.push(performance.now() - t0);
  }
  const result = new Float32Array(await readBuffer(device, outBuf, N * OUT * 4));
  stateBuf.destroy(); outBuf.destroy(); staging.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const initial = initState();
  const cpuState = initial.slice();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuShards(cpuState);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `Holo look uses ~500–1800 shards on WASM/JS today`;

  if (device) {
    const gpu = await gpuShards(device, initial.slice());
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · candidate to move off WASM main-thread sim`;
  }

  const work = N * STEPS;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: work / (cpuTiming.ms / 1000), unit: "shard-steps/s" },
    throughputGpu: gpuTiming
      ? { value: work / (gpuTiming.ms / 1000), unit: "shard-steps/s" }
      : undefined,
    note,
  };
}
