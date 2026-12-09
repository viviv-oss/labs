import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "true-peak",
  name: "True-Peak FIR",
  detail: "balab · 4× oversample × 16 taps × 192k samples",
  suite: "audio-bus",
  source: "ozo/modules/master/balab.worklet.js TruePeak",
};

const SAMPLES = 192000;
const TAPS = 16;
const PHASES = 4;
const WG = 256;

function makeKernel() {
  // Simple windowed-sinc phases (not bit-identical to balab; same shape/cost).
  const k = new Float32Array(PHASES * TAPS);
  for (let p = 0; p < PHASES; p++) {
    const phase = (p + 0.5) / PHASES;
    let sum = 0;
    for (let t = 0; t < TAPS; t++) {
      const x = t - (TAPS - 1) / 2 - phase;
      const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * t) / (TAPS - 1));
      const s = Math.abs(x) < 1e-6 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      k[p * TAPS + t] = s * w;
      sum += k[p * TAPS + t];
    }
    for (let t = 0; t < TAPS; t++) k[p * TAPS + t] /= sum;
  }
  return k;
}

function makePcm() {
  const pcm = new Float32Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    pcm[i] = Math.sin(i * 0.02) * 0.7 + Math.sin(i * 0.201) * 0.25;
  }
  return pcm;
}

export function cpuTruePeak(pcm, kernel) {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let peak = Math.abs(pcm[i]);
    for (let p = 0; p < PHASES; p++) {
      let acc = 0;
      for (let t = 0; t < TAPS; t++) {
        const idx = i - t;
        const s = idx >= 0 ? pcm[idx] : 0;
        acc += s * kernel[p * TAPS + t];
      }
      peak = Math.max(peak, Math.abs(acc));
    }
    out[i] = peak;
  }
  return out;
}

function checksum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i += 48) s += buf[i];
  return s;
}

async function gpuTruePeak(device, pcm, kernel) {
  const module = await loadShader(device, "./shaders/true-peak.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const pcmBuf = bufferFrom(device, pcm, GPUBufferUsage.STORAGE);
  const kBuf = bufferFrom(device, kernel, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(SAMPLES * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([SAMPLES, TAPS, PHASES, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: pcmBuf } },
      { binding: 1, resource: { buffer: kBuf } },
      { binding: 2, resource: { buffer: outBuf } },
      { binding: 3, resource: { buffer: pBuf } },
    ],
  });
  const groups = Math.ceil(SAMPLES / WG);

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
  const result = new Float32Array(await readBuffer(device, outBuf, SAMPLES * 4));
  for (const b of [pcmBuf, kBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const pcm = makePcm();
  const kernel = makeKernel();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuTruePeak(pcm, kernel);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `master true-peak / limiter lookahead family`;

  if (device) {
    const gpu = await gpuTruePeak(device, pcm, kernel);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · balab TruePeak-shaped cost`;
  }

  const work = SAMPLES * PHASES * TAPS;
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
