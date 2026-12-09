import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "fx-wetdry",
  name: "FX Rack Wet/Dry Chain",
  detail: "kerek insert chain · 8 slots × 1,048,576 samples",
  suite: "audio-bus",
  source: "ozo/modules/fx/rack.ts — per-slot process + linear wet crossfade",
};

const FRAMES = 1 << 20;
const SLOTS = 8;
const WG = 256;

function makeInput() {
  const pcm = new Float32Array(FRAMES);
  for (let i = 0; i < FRAMES; i++) pcm[i] = Math.sin(i * 0.013) * 0.5;
  const mixes = new Float32Array(SLOTS);
  const drives = new Float32Array(SLOTS);
  for (let s = 0; s < SLOTS; s++) {
    mixes[s] = 0.25 + s * 0.05;
    drives[s] = 1.2 + s * 0.35;
  }
  return { pcm, mixes, drives };
}

function shape(x, drive) {
  return Math.tanh(x * drive);
}

export function cpuWetDry(pcm, mixes, drives) {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let x = pcm[i];
    for (let s = 0; s < mixes.length; s++) {
      const wet = shape(x, drives[s]);
      x = x * (1 - mixes[s]) + wet * mixes[s];
    }
    out[i] = x;
  }
  return out;
}

function checksum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i += 64) s += buf[i];
  return s;
}

async function gpuWetDry(device, pcm, mixes, drives) {
  const module = await loadShader(device, "./shaders/fx-wetdry.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const inBuf = bufferFrom(device, pcm, GPUBufferUsage.STORAGE);
  const mBuf = bufferFrom(device, mixes, GPUBufferUsage.STORAGE);
  const dBuf = bufferFrom(device, drives, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(FRAMES * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([FRAMES, SLOTS, 0, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: inBuf } },
      { binding: 1, resource: { buffer: mBuf } },
      { binding: 2, resource: { buffer: dBuf } },
      { binding: 3, resource: { buffer: outBuf } },
      { binding: 4, resource: { buffer: pBuf } },
    ],
  });
  const groups = Math.ceil(FRAMES / WG);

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
  const result = new Float32Array(await readBuffer(device, outBuf, FRAMES * 4));
  for (const b of [inBuf, mBuf, dBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const { pcm, mixes, drives } = makeInput();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuWetDry(pcm, mixes, drives);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `scripts/FX that alter audio on the bus insert chain`;

  if (device) {
    const gpu = await gpuWetDry(device, pcm, mixes, drives);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · insert wet/dry chain stand-in`;
  }

  const work = FRAMES * SLOTS;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: work / (cpuTiming.ms / 1000), unit: "slot-samples/s" },
    throughputGpu: gpuTiming
      ? { value: work / (gpuTiming.ms / 1000), unit: "slot-samples/s" }
      : undefined,
    note,
  };
}
