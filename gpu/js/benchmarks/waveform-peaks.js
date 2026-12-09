import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "waveform-peaks",
  name: "Waveform Peak Buckets",
  detail: "ozo library · 16M samples → 2,048 min/max pairs",
  suite: "ozo-starfield",
  source: "ozo/modules/library peaks() — stride min/max for waveform UI",
};

const SAMPLES = 1 << 24; // 16M
const BUCKETS = 2048;
const PER = SAMPLES / BUCKETS;
const WG = 256;

function makePcm() {
  const pcm = new Float32Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    pcm[i] = Math.sin(i * 0.0017) * 0.6 + Math.sin(i * 0.00013) * 0.3;
  }
  return pcm;
}

export function cpuPeaks(pcm, buckets = BUCKETS) {
  const per = Math.floor(pcm.length / buckets);
  const out = new Float32Array(buckets * 2);
  for (let b = 0; b < buckets; b++) {
    const start = b * per;
    const end = Math.min(start + per, pcm.length);
    let lo = 0, hi = 0;
    for (let i = start; i < end; i++) {
      const v = pcm[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    out[b * 2] = lo;
    out[b * 2 + 1] = hi;
  }
  return out;
}

function checksum(peaks) {
  let s = 0;
  for (let i = 0; i < peaks.length; i++) s += Math.abs(peaks[i]);
  return s;
}

async function gpuPeaks(device, pcm) {
  const module = await loadShader(device, "./shaders/waveform-peaks.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const pcmBuf = bufferFrom(device, pcm, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(BUCKETS * 2 * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([SAMPLES, BUCKETS, PER, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: pcmBuf } },
      { binding: 1, resource: { buffer: outBuf } },
      { binding: 2, resource: { buffer: pBuf } },
    ],
  });
  const groups = Math.ceil(BUCKETS / WG);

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
  const result = new Float32Array(await readBuffer(device, outBuf, BUCKETS * 2 * 4));
  for (const b of [pcmBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const pcm = makePcm();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuPeaks(pcm);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `same class as array reduction — often bandwidth-bound`;

  if (device) {
    const gpu = await gpuPeaks(device, pcm);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · explains why plain reduction can lose`;
  }

  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: SAMPLES / (cpuTiming.ms / 1000), unit: "samples/s" },
    throughputGpu: gpuTiming
      ? { value: SAMPLES / (gpuTiming.ms / 1000), unit: "samples/s" }
      : undefined,
    note,
  };
}
