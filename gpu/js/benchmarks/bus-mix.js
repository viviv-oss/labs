import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "bus-mix",
  name: "Bus Multi-Send Mix",
  detail: "ozo bus · 64 channels × 262,144 frames → one bus",
  suite: "audio-bus",
  source: "ozo/modules/bus — N post-fader sends into a bus (native Web Audio sum; this is the sample-domain twin)",
};

const FRAMES = 1 << 18; // 262144
const CHANNELS = 64;
const WG = 256;

function makeInputs() {
  const inputs = new Float32Array(CHANNELS * FRAMES);
  const gains = new Float32Array(CHANNELS);
  for (let c = 0; c < CHANNELS; c++) {
    gains[c] = 0.15 / Math.sqrt(CHANNELS) * (0.7 + (c % 5) * 0.08);
    for (let i = 0; i < FRAMES; i++) {
      inputs[c * FRAMES + i] = Math.sin((i + c * 17) * 0.01) * 0.4;
    }
  }
  return { inputs, gains };
}

export function cpuBusMix(inputs, gains, frames = FRAMES, channels = CHANNELS) {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) s += inputs[c * frames + i] * gains[c];
    out[i] = s;
  }
  return out;
}

function checksum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i += 64) s += buf[i];
  return s;
}

async function gpuBusMix(device, inputs, gains) {
  const module = await loadShader(device, "./shaders/bus-mix.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const inBuf = bufferFrom(device, inputs, GPUBufferUsage.STORAGE);
  const gBuf = bufferFrom(device, gains, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(FRAMES * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([FRAMES, CHANNELS, 0, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: inBuf } },
      { binding: 1, resource: { buffer: gBuf } },
      { binding: 2, resource: { buffer: outBuf } },
      { binding: 3, resource: { buffer: pBuf } },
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
  for (const b of [inBuf, gBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const { inputs, gains } = makeInputs();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuBusMix(inputs, gains);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `graph rewiring stays on Web Audio; this measures the summing maths`;

  if (device) {
    const gpu = await gpuBusMix(device, inputs, gains);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · stand-in for many taps/sends → one bus line`;
  }

  const work = FRAMES * CHANNELS;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: work / (cpuTiming.ms / 1000), unit: "MAC/s" },
    throughputGpu: gpuTiming
      ? { value: work / (gpuTiming.ms / 1000), unit: "MAC/s" }
      : undefined,
    note,
  };
}
