import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "multitap",
  name: "Multitap Delay Sum",
  detail: "kerek multitap · 16 taps × 262,144 outs",
  suite: "audio-bus",
  source: "ozo/modules/fx/effects/multitap.ts — explicit multi-tap accumulate/pan",
};

const FRAMES = 1 << 18;
const TAPS = 16;
const DELAY = 1 << 16; // 65536
const WG = 256;

function makeDelay() {
  const line = new Float32Array(DELAY);
  for (let i = 0; i < DELAY; i++) line[i] = Math.sin(i * 0.017) * 0.5;
  const tapPos = new Float32Array(TAPS);
  const tapGainL = new Float32Array(TAPS);
  const tapGainR = new Float32Array(TAPS);
  for (let t = 0; t < TAPS; t++) {
    tapPos[t] = 200 + t * 1100 + (t % 3) * 37;
    const pan = (t / (TAPS - 1)) * 2 - 1;
    const g = 0.55 / Math.sqrt(TAPS);
    tapGainL[t] = g * Math.cos((pan + 1) * 0.25 * Math.PI);
    tapGainR[t] = g * Math.sin((pan + 1) * 0.25 * Math.PI);
  }
  return { line, tapPos, tapGainL, tapGainR };
}

function readLinear(line, writeHead, pos) {
  const exact = writeHead - pos;
  let i0 = Math.floor(exact);
  const frac = exact - i0;
  const len = line.length;
  i0 = ((i0 % len) + len) % len;
  const i1 = i0 + 1 >= len ? 0 : i0 + 1;
  return line[i0] + (line[i1] - line[i0]) * frac;
}

export function cpuMultitap(line, tapPos, tapGainL, tapGainR, frames = FRAMES) {
  const out = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const writeHead = i % line.length;
    let l = 0, r = 0;
    for (let t = 0; t < tapPos.length; t++) {
      const s = readLinear(line, writeHead, tapPos[t]);
      l += s * tapGainL[t];
      r += s * tapGainR[t];
    }
    out[i * 2] = l;
    out[i * 2 + 1] = r;
  }
  return out;
}

function checksum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i += 32) s += buf[i];
  return s;
}

async function gpuMultitap(device, line, tapPos, tapGainL, tapGainR) {
  const module = await loadShader(device, "./shaders/multitap.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const lineBuf = bufferFrom(device, line, GPUBufferUsage.STORAGE);
  const posBuf = bufferFrom(device, tapPos, GPUBufferUsage.STORAGE);
  const lBuf = bufferFrom(device, tapGainL, GPUBufferUsage.STORAGE);
  const rBuf = bufferFrom(device, tapGainR, GPUBufferUsage.STORAGE);
  const outBuf = device.createBuffer({
    size: align(FRAMES * 2 * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const p = new Uint32Array([FRAMES, TAPS, DELAY, 0]);
  const pBuf = bufferFrom(device, p, GPUBufferUsage.UNIFORM);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: lineBuf } },
      { binding: 1, resource: { buffer: posBuf } },
      { binding: 2, resource: { buffer: lBuf } },
      { binding: 3, resource: { buffer: rBuf } },
      { binding: 4, resource: { buffer: outBuf } },
      { binding: 5, resource: { buffer: pBuf } },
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
  const result = new Float32Array(await readBuffer(device, outBuf, FRAMES * 2 * 4));
  for (const b of [lineBuf, posBuf, lBuf, rBuf, outBuf, pBuf]) b.destroy();
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const { line, tapPos, tapGainL, tapGainR } = makeDelay();
  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuMultitap(line, tapPos, tapGainL, tapGainR);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `closest sample kernel to “many taps on one bus line”`;

  if (device) {
    const gpu = await gpuMultitap(device, line, tapPos, tapGainL, tapGainR);
    gpuTiming = gpu.timing;
    const rel = Math.abs(checksum(gpu.result) - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `Δ ${(rel * 100).toFixed(3)}% · kerek multitap / bus return flavour`;
  }

  const work = FRAMES * TAPS;
  return {
    ...meta,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: work / (cpuTiming.ms / 1000), unit: "tap-reads/s" },
    throughputGpu: gpuTiming
      ? { value: work / (gpuTiming.ms / 1000), unit: "tap-reads/s" }
      : undefined,
    note,
  };
}
