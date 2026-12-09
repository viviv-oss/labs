/**
 * WebGPU bootstrap helpers shared by every benchmark.
 */

export async function requestGpu() {
  if (!navigator.gpu) {
    throw new Error(
      "WebGPU is not available in this browser. Try Chrome 113+, Edge 113+, or Safari 17+ on a machine with GPU drivers."
    );
  }
  const adapter = await navigator.gpu.requestAdapter({
    powerPreference: "high-performance",
  });
  if (!adapter) {
    throw new Error("No WebGPU adapter found. Is a GPU available to this process?");
  }
  const device = await adapter.requestDevice();
  device.lost.then((info) => {
    console.error("WebGPU device lost:", info.message);
  });
  const info = {
    vendor: adapter.info?.vendor ?? "unknown",
    architecture: adapter.info?.architecture ?? "unknown",
    device: adapter.info?.device ?? "unknown",
    description: adapter.info?.description ?? "",
  };
  return { adapter, device, info };
}

export async function loadShader(device, url) {
  const code = await fetch(url).then((r) => {
    if (!r.ok) throw new Error(`Failed to load shader ${url}: ${r.status}`);
    return r.text();
  });
  return device.createShaderModule({ code, label: url });
}

export function createPipeline(device, module, entryPoint, layout = "auto") {
  return device.createComputePipeline({
    layout,
    compute: { module, entryPoint },
  });
}

export function dispatch(pass, pipeline, bindGroup, workgroupsX, workgroupsY = 1, workgroupsZ = 1) {
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(workgroupsX, workgroupsY, workgroupsZ);
}

/** Round size up to the next multiple of `align` (bytes). */
export function align(n, a = 256) {
  return Math.ceil(n / a) * a;
}

export function bufferFrom(device, data, usage) {
  const buf = device.createBuffer({
    size: align(data.byteLength),
    usage: usage | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint8Array(buf.getMappedRange()).set(
    new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  );
  buf.unmap();
  return buf;
}

export async function readBuffer(device, src, byteLength) {
  const staging = device.createBuffer({
    size: align(byteLength),
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(src, 0, staging, 0, byteLength);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(GPUMapMode.READ);
  const copy = staging.getMappedRange().slice(0, byteLength);
  staging.unmap();
  staging.destroy();
  return copy;
}
