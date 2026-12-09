import { loadShader, createPipeline, bufferFrom, readBuffer, align } from "../webgpu.js";
import { timeSync } from "../timing.js";

export const meta = {
  id: "reduction",
  name: "Array Summation",
  detail: "Parallel reduction over 16,777,216 floats",
};

const N = 1 << 24; // 16M
const WG = 256;
/** Stay under WebGPU maxComputeWorkgroupsPerDimension (65535). */
const MAX_GROUPS = 65535;

export function cpuSum(data) {
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i];
  return s;
}

function makeInput() {
  const data = new Float32Array(N);
  for (let i = 0; i < data.length; i++) data[i] = ((i % 97) + 1) * 0.001;
  return data;
}

function groupsFor(n) {
  return Math.min(MAX_GROUPS, Math.max(1, Math.ceil(n / WG)));
}

/**
 * Encode every reduction pass into one command buffer, then wait once.
 * Intermediate partial buffers stay alive until the submit finishes.
 */
async function timedGpuReduce(device, data) {
  const module = await loadShader(device, "./shaders/reduction.wgsl");
  const pipeline = createPipeline(device, module, "main");
  const layout = pipeline.getBindGroupLayout(0);

  const runOnce = async () => {
    const toDestroy = [];
    let n = data.length;
    let inputBuf = bufferFrom(
      device,
      data,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    );
    toDestroy.push(inputBuf);

    const encoder = device.createCommandEncoder();

    while (n > 1) {
      const groups = groupsFor(n);
      const grid = groups * WG;
      const partial = device.createBuffer({
        size: align(groups * 4),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      toDestroy.push(partial);

      const params = new Uint32Array([n, grid, 0, 0]);
      const paramBuf = bufferFrom(device, params, GPUBufferUsage.UNIFORM);
      toDestroy.push(paramBuf);

      const bindGroup = device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: inputBuf } },
          { binding: 1, resource: { buffer: partial } },
          { binding: 2, resource: { buffer: paramBuf } },
        ],
      });

      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(groups);
      pass.end();

      inputBuf = partial;
      n = groups;
    }

    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();

    const out = new Float32Array(await readBuffer(device, inputBuf, 4));
    for (const b of toDestroy) b.destroy();
    return out[0];
  };

  let last = 0;
  for (let i = 0; i < 1; i++) last = await runOnce();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    last = await runOnce();
    samples.push(performance.now() - t0);
  }
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { sum: last, timing: { mean, ms: mean, samples } };
}

export async function run({ device } = {}) {
  const data = makeInput();

  let cpuSumValue = 0;
  const cpuTiming = timeSync(() => {
    cpuSumValue = cpuSum(data);
  }, { warmup: 1, iters: 3 });

  let gpuTiming = null;
  let note = `Σ cpu=${cpuSumValue.toFixed(3)}`;

  if (device) {
    const gpu = await timedGpuReduce(device, data);
    gpuTiming = gpu.timing;
    const rel = Math.abs(gpu.sum - cpuSumValue) / Math.max(1, Math.abs(cpuSumValue));
    note = `checksum Δ ${(rel * 100).toFixed(4)}% · Σ=${cpuSumValue.toExponential(4)}`;
  }

  const ops = N;
  return {
    id: meta.id,
    name: meta.name,
    detail: meta.detail,
    cpuMs: cpuTiming.ms,
    gpuMs: gpuTiming?.ms,
    throughputCpu: { value: ops / (cpuTiming.ms / 1000), unit: "adds/s" },
    throughputGpu: gpuTiming
      ? { value: ops / (gpuTiming.ms / 1000), unit: "adds/s" }
      : undefined,
    note,
  };
}
