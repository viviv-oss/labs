import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "lufs",
  name: "LUFS Block Meter",
  detail: "bus/balab · 4,096 blocks × 4,096 samples",
  suite: "audio-bus",
  source: "ozo/modules/bus/meters.ts + master/balab MeterDsp mean-square → LUFS",
};

const BLOCKS = 4096;
const BLOCK = 4096;
const WG = 64;

/** Tiny highshelf+hp stand-in for K-weight (shared by CPU/GPU input). */
function kWeightApprox(pcm) {
  const out = new Float32Array(pcm.length);
  let z1 = 0, z2 = 0;
  for (let i = 0; i < pcm.length; i++) {
    // crude one-pole cascade — same buffer fed to both paths
    const x = pcm[i];
    z1 = z1 * 0.95 + x * 0.05;
    z2 = z2 * 0.98 + (x - z1) * 0.4;
    out[i] = x * 1.2 + z2;
  }
  return out;
}

function makePcm() {
  const raw = new Float32Array(BLOCKS * BLOCK);
  for (let i = 0; i < raw.length; i++) {
    raw[i] = Math.sin(i * 0.011) * 0.35 + ((i % 97) / 97 - 0.5) * 0.05;
  }
  return kWeightApprox(raw);
}

export function cpuLufs(pcm, blocks = BLOCKS, blockSize = BLOCK) {
  const out = new Float32Array(blocks);
  for (let b = 0; b < blocks; b++) {
    const base = b * blockSize;
    let ss = 0;
    for (let i = 0; i < blockSize; i++) {
      const v = pcm[base + i];
      ss += v * v;
    }
    const ms = ss / blockSize;
    out[b] = ms > 1e-12 ? -0.691 + 10 * Math.log10(ms) : -120;
  }
  return out;
}

function checksum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i += 8) s += buf[i];
  return s;
}

async function gpuLufs(device, pcm) {
  const module = await loadShader(device, "./shaders/lufs-blocks.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const pcmBuf = bufferFrom(device, pcm, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(BLOCKS * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([BLOCKS, BLOCK, 0, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: pcmBuf } },
      { binding: 1, resource: { buffer: outBuf } },
      { binding: 2, resource: { buffer: pBuf } },
    ],
  });
  const groups = Math.ceil(BLOCKS / WG);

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
  const result = new Float32Array(await readBuffer(device, outBuf, BLOCKS * 4));
  for (const b of [pcmBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const pcm = makePcm();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuLufs(pcm);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `multi-channel meter / master LUFS family`;

  if (device) {
    const gpu = await gpuLufs(device, pcm);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · offline/batch metering headroom`;
  }

  const work = BLOCKS * BLOCK;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: work / (cpuTiming.ms / 1000), unit: "samples/s" },
    throughputGpu: gpuTiming
      ? { value: work / (gpuTiming.ms / 1000), unit: "samples/s" }
      : undefined,
    note,
  };
}
