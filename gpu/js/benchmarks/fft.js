import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "fft",
  name: "Fast Fourier Transform",
  detail: "1,048,576-point radix-2 complex FFT",
};

const N = 1 << 20; // 1M
const WG = 256;
const PI = Math.PI;

function makeSignal() {
  const data = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const t = i / N;
    data[i * 2] = Math.sin(2 * PI * 8 * t) + 0.5 * Math.sin(2 * PI * 32 * t);
    data[i * 2 + 1] = 0;
  }
  return data;
}

function bitReverseCopy(src, n = N) {
  const dst = new Float32Array(src.length);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let v = i;
    let rev = 0;
    for (let b = 0; b < bits; b++) {
      rev = (rev << 1) | (v & 1);
      v >>= 1;
    }
    dst[rev * 2] = src[i * 2];
    dst[rev * 2 + 1] = src[i * 2 + 1];
  }
  return dst;
}

export function cpuFft(input, inverse = false) {
  const n = input.length / 2;
  let a = bitReverseCopy(input, n);
  const sign = inverse ? 1 : -1;

  for (let stage = 0; (1 << (stage + 1)) <= n; stage++) {
    const m = 1 << (stage + 1);
    const half = m / 2;
    const next = new Float32Array(a.length);
    for (let k = 0; k < n; k += m) {
      for (let j = 0; j < half; j++) {
        const i0 = k + j;
        const i1 = i0 + half;
        const angle = (sign * 2 * PI * j) / m;
        const wRe = Math.cos(angle);
        const wIm = Math.sin(angle);
        const aRe = a[i0 * 2], aIm = a[i0 * 2 + 1];
        const bRe = a[i1 * 2], bIm = a[i1 * 2 + 1];
        const tRe = wRe * bRe - wIm * bIm;
        const tIm = wRe * bIm + wIm * bRe;
        next[i0 * 2] = aRe + tRe;
        next[i0 * 2 + 1] = aIm + tIm;
        next[i1 * 2] = aRe - tRe;
        next[i1 * 2 + 1] = aIm - tIm;
      }
    }
    a = next;
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < a.length; i++) a[i] *= invN;
  }
  return a;
}

function powerChecksum(spectrum) {
  let s = 0;
  for (let i = 0; i < spectrum.length; i += 2) {
    const re = spectrum[i], im = spectrum[i + 1];
    s += re * re + im * im;
  }
  return s;
}

function paramsBuffer(device, n, stage, inverse) {
  const buf = new ArrayBuffer(16);
  const u = new Uint32Array(buf);
  u[0] = n;
  u[1] = stage;
  u[2] = inverse ? 1 : 0;
  u[3] = 0;
  return bufferFrom(device, new Uint8Array(buf), GPUBufferUsage.UNIFORM);
}

async function gpuFft(device, input) {
  const module = await loadShader(device, "./shaders/fft.wgsl");
  const pipeRev = createPipeline(device, module, "bitReverse");
  const pipeBut = createPipeline(device, module, "butterfly");
  const layoutRev = pipeRev.getBindGroupLayout(0);
  const layoutBut = pipeBut.getBindGroupLayout(0);

  const bytes = input.byteLength;
  const bufA = device.createBuffer({
    size: align(bytes),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const bufB = device.createBuffer({
    size: align(bytes),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const staging = bufferFrom(device, input, GPUBufferUsage.COPY_SRC);

  const stages = Math.log2(N);
  const halfPairs = N / 2;

  const runOnce = async () => {
    const toDestroy = [];
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(staging, 0, bufA, 0, bytes);

    // Bit-reverse A -> B
    {
      const p = paramsBuffer(device, N, 0, 0);
      toDestroy.push(p);
      const bg = device.createBindGroup({
        layout: layoutRev,
        entries: [
          { binding: 0, resource: { buffer: bufA } },
          { binding: 1, resource: { buffer: bufB } },
          { binding: 2, resource: { buffer: p } },
        ],
      });
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeRev);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(Math.ceil(N / WG));
      pass.end();
    }

    // Ping-pong: after bit-reverse, data is in B. Stage 0 reads B writes A, etc.
    let src = bufB;
    let dst = bufA;
    for (let stage = 0; stage < stages; stage++) {
      const p = paramsBuffer(device, N, stage, 0);
      toDestroy.push(p);
      const bg = device.createBindGroup({
        layout: layoutBut,
        entries: [
          { binding: 0, resource: { buffer: src } },
          { binding: 1, resource: { buffer: dst } },
          { binding: 2, resource: { buffer: p } },
        ],
      });
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeBut);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(Math.ceil(halfPairs / WG));
      pass.end();
      const tmp = src;
      src = dst;
      dst = tmp;
    }

    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    for (const b of toDestroy) b.destroy();
    return src; // final buffer holding the spectrum
  };

  let finalBuf = bufA;
  for (let i = 0; i < 1; i++) finalBuf = await runOnce();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    finalBuf = await runOnce();
    samples.push(performance.now() - t0);
  }

  const result = new Float32Array(await readBuffer(device, finalBuf, bytes));
  bufA.destroy();
  bufB.destroy();
  staging.destroy();

  const mean = samples.reduce((x, y) => x + y, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const signal = makeSignal();

  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuFft(signal);
  }, { warmup: 0, iters: 1 });
  const cpuPower = powerChecksum(cpuOut);

  const butterflies = (N / 2) * Math.log2(N);

  let gpuTiming = null;
  let note = `power ${cpuPower.toExponential(3)}`;

  if (device) {
    const gpu = await gpuFft(device, signal);
    gpuTiming = gpu.timing;
    const gpuPower = powerChecksum(gpu.result);
    const rel = Math.abs(gpuPower - cpuPower) / Math.max(1, Math.abs(cpuPower));
    note = `Parseval check Δ ${(rel * 100).toFixed(3)}% · ${Math.log2(N)} stages`;
  }

  return {
    id: meta.id,
    name: meta.name,
    detail: meta.detail,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: butterflies / (cpuTiming.ms / 1000), unit: "butterflies/s" },
    throughputGpu: gpuTiming
      ? { value: butterflies / (gpuTiming.ms / 1000), unit: "butterflies/s" }
      : undefined,
    note,
  };
}
