import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "overlap-fir",
  name: "Overlap-save FIR",
  detail: "beleb-style · 1,048,576 outs × 256 taps",
  suite: "ozo-starfield",
  source: "ozo/modules/eq/linear.ts overlap-save FIR stage (FFT cousin)",
};

const OUT = 1 << 20; // 1M
const TAPS = 256;
const WG = 256;

function makeKernel() {
  const k = new Float32Array(TAPS);
  let s = 0;
  for (let i = 0; i < TAPS; i++) {
    const x = (i - (TAPS - 1) / 2) / ((TAPS - 1) / 2);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (TAPS - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (TAPS - 1));
    k[i] = Math.sin(x * Math.PI * 0.35 + 1e-6) / (x * Math.PI * 0.35 + 1e-6) * w;
    s += k[i];
  }
  for (let i = 0; i < TAPS; i++) k[i] /= s;
  return k;
}

function makeInput() {
  // Padded so output sample i reads input[i .. i+taps)
  const pcm = new Float32Array(OUT + TAPS - 1);
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = Math.sin(i * 0.01) * 0.5 + Math.sin(i * 0.0013) * 0.25;
  }
  return pcm;
}

export function cpuFir(input, kernel) {
  const out = new Float32Array(OUT);
  for (let i = 0; i < OUT; i++) {
    let sum = 0;
    for (let t = 0; t < TAPS; t++) sum += input[i + t] * kernel[t];
    out[i] = sum;
  }
  return out;
}

function checksum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i += 64) s += buf[i];
  return s;
}

async function gpuFir(device, input, kernel) {
  const module = await loadShader(device, "./shaders/overlap-fir.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const inBuf = bufferFrom(device, input, GPUBufferUsage.STORAGE);
  const kBuf = bufferFrom(device, kernel, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(OUT * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([OUT, TAPS, 0, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: inBuf } },
      { binding: 1, resource: { buffer: kBuf } },
      { binding: 2, resource: { buffer: outBuf } },
      { binding: 3, resource: { buffer: pBuf } },
    ],
  });
  const groups = Math.ceil(OUT / WG);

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
  const result = new Float32Array(await readBuffer(device, outBuf, OUT * 4));
  for (const b of [inBuf, kBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const input = makeInput();
  const kernel = makeKernel();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuFir(input, kernel);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `proxy for beleb overlap-save FIR (live path uses 8192 FFT + 4096 taps)`;

  if (device) {
    const gpu = await gpuFir(device, input, kernel);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · dense gather FIR; pairs with classic FFT`;
  }

  const macs = OUT * TAPS;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: macs / (cpuTiming.ms / 1000), unit: "MACs/s" },
    throughputGpu: gpuTiming
      ? { value: macs / (gpuTiming.ms / 1000), unit: "MACs/s" }
      : undefined,
    note,
  };
}
