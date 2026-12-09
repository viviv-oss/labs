import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "audio-bands",
  name: "Audio Bands + Onset",
  detail: "ozo analyser · 8,192 frames × 1,024 bins",
  suite: "ozo-starfield",
  source: "ozo/modules/audio/index.ts read() — band(), flux, brightness",
};

const FRAMES = 8192;
const BINS = 1024;
const WG = 64;

function makeSpectra() {
  const cur = new Float32Array(FRAMES * BINS);
  const prev = new Float32Array(FRAMES * BINS);
  for (let f = 0; f < FRAMES; f++) {
    for (let b = 0; b < BINS; b++) {
      const v = 0.15 + 0.35 * Math.sin((f * 0.01 + b * 0.03)) * Math.exp(-b / 180);
      cur[f * BINS + b] = Math.max(0, v);
      prev[f * BINS + b] = Math.max(0, v * 0.92 + ((b + f) % 17) * 0.001);
    }
  }
  return { cur, prev };
}

/** Mirrors ozo AudioBus.read band/flux/brightness maths over many frames. */
export function cpuBands(cur, prev, frames = FRAMES, bins = BINS) {
  const out = new Float32Array(frames * 6);
  // Approximate analyser hz mapping at 48k: bin width ~23.4 Hz for 1024 bins → edges in bins
  const bassLo = 1, bassHi = 7, lowHi = 22, midHi = 128, highHi = 600;
  for (let f = 0; f < frames; f++) {
    const base = f * bins;
    const avg = (lo, hi) => {
      let s = 0, c = 0;
      for (let i = lo; i < hi && i < bins; i++) { s += cur[base + i]; c++; }
      return c ? s / c : 0;
    };
    let num = 0, den = 0, flux = 0;
    for (let i = 1; i < bins; i++) {
      const v = cur[base + i];
      const dlt = v - prev[base + i];
      if (dlt > 0) flux += dlt;
      num += v * i; den += v;
    }
    const o = f * 6;
    out[o] = avg(bassLo, bassHi);
    out[o + 1] = avg(bassHi, lowHi);
    out[o + 2] = avg(lowHi, midHi);
    out[o + 3] = avg(midHi, highHi);
    out[o + 4] = den ? Math.min(1, (num / den) / bins) : 0;
    out[o + 5] = flux / bins;
  }
  return out;
}

function checksum(out) {
  let s = 0;
  for (let i = 0; i < out.length; i += 24) s += out[i] + out[i + 5];
  return s;
}

async function gpuBands(device, cur, prev) {
  const module = await loadShader(device, "./shaders/audio-bands.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const curBuf = bufferFrom(device, cur, GPUBufferUsage.STORAGE);
  const prevBuf = bufferFrom(device, prev, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(FRAMES * 6 * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([FRAMES, BINS, 1, 7, 22, 128, 600, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: curBuf } },
      { binding: 1, resource: { buffer: prevBuf } },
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
  const result = new Float32Array(await readBuffer(device, outBuf, FRAMES * 6 * 4));
  for (const b of [curBuf, prevBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const { cur, prev } = makeSpectra();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuBands(cur, prev);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `drives HoloSignal bass/low/mid/high/onset each frame`;

  if (device) {
    const gpu = await gpuBands(device, cur, prev);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · tiny per-frame; batch shows parallel headroom`;
  }

  const work = FRAMES * BINS;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: work / (cpuTiming.ms / 1000), unit: "bin-reads/s" },
    throughputGpu: gpuTiming
      ? { value: work / (gpuTiming.ms / 1000), unit: "bin-reads/s" }
      : undefined,
    note,
  };
}
