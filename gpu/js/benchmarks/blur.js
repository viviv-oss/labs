import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "blur",
  name: "Image Convolution",
  detail: "1024×1024 separable box blur · radius 8",
};

const W = 1024;
const H = 1024;
const RADIUS = 8;
const TILE = 16;

function makeImage() {
  const img = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Soft circles + gradient so blur is visible in checksums.
      const dx = x - W / 2;
      const dy = y - H / 2;
      const r = Math.sqrt(dx * dx + dy * dy);
      img[y * W + x] = 0.35 + 0.35 * Math.sin(r * 0.04) + 0.3 * (x / W);
    }
  }
  return img;
}

export function cpuBlur(src, w = W, h = H, radius = RADIUS) {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  // Horizontal
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let count = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        const xx = Math.min(w - 1, Math.max(0, x + dx));
        sum += src[y * w + xx];
        count++;
      }
      tmp[y * w + x] = sum / count;
    }
  }
  // Vertical
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let count = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        sum += tmp[yy * w + x];
        count++;
      }
      dst[y * w + x] = sum / count;
    }
  }
  return dst;
}

function checksum(img) {
  let s = 0;
  for (let i = 0; i < img.length; i += 128) s += img[i];
  return s;
}

function writeParams(device, width, height, radius, axis) {
  const buf = new ArrayBuffer(16);
  const u = new Uint32Array(buf);
  u[0] = width;
  u[1] = height;
  u[2] = radius;
  u[3] = axis;
  return bufferFrom(device, new Uint8Array(buf), GPUBufferUsage.UNIFORM);
}

async function gpuBlur(device, src) {
  const module = await loadShader(device, "./shaders/blur.wgsl");
  const pipeline = createPipeline(device, module, "main");

  const srcBuf = bufferFrom(device, src, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
  const tmpBuf = device.createBuffer({
    size: align(src.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const dstBuf = device.createBuffer({
    size: align(src.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const staging = bufferFrom(device, src, GPUBufferUsage.COPY_SRC);

  const pH = writeParams(device, W, H, RADIUS, 0);
  const pV = writeParams(device, W, H, RADIUS, 1);

  const bgH = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: srcBuf } },
      { binding: 1, resource: { buffer: tmpBuf } },
      { binding: 2, resource: { buffer: pH } },
    ],
  });
  const bgV = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: tmpBuf } },
      { binding: 1, resource: { buffer: dstBuf } },
      { binding: 2, resource: { buffer: pV } },
    ],
  });

  const gx = Math.ceil(W / TILE);
  const gy = Math.ceil(H / TILE);

  const runOnce = async () => {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(staging, 0, srcBuf, 0, src.byteLength);
    let pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bgH);
    pass.dispatchWorkgroups(gx, gy);
    pass.end();
    pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bgV);
    pass.dispatchWorkgroups(gx, gy);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  };

  for (let i = 0; i < 1; i++) await runOnce();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await runOnce();
    samples.push(performance.now() - t0);
  }

  const result = new Float32Array(await readBuffer(device, dstBuf, src.byteLength));
  for (const b of [srcBuf, tmpBuf, dstBuf, staging, pH, pV]) b.destroy();

  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { result, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const img = makeImage();
  const pixels = W * H;

  let cpuOut;
  const cpuTiming = timeSync(() => {
    cpuOut = cpuBlur(img);
  }, { warmup: 0, iters: 1 });
  const cpuCheck = checksum(cpuOut);

  let gpuTiming = null;
  let note = `${W}×${H} px`;

  if (device) {
    const gpu = await gpuBlur(device, img);
    gpuTiming = gpu.timing;
    const gpuCheck = checksum(gpu.result);
    const rel = Math.abs(gpuCheck - cpuCheck) / Math.max(1e-6, Math.abs(cpuCheck));
    note = `radius ${RADIUS} · checksum Δ ${(rel * 100).toFixed(3)}%`;
  }

  return {
    id: meta.id,
    name: meta.name,
    detail: meta.detail,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: pixels / (cpuTiming.ms / 1000), unit: "px/s" },
    throughputGpu: gpuTiming
      ? { value: pixels / (gpuTiming.ms / 1000), unit: "px/s" }
      : undefined,
    note,
  };
}
