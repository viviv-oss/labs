import { QUAD_VS, link } from './shaders/common.js';
import * as voxel from './shaders/voxel-dda.js';
import * as sacred from './shaders/sacred-ray.js';

export const LOOKS = {
  'voxel-dda': {
    id: 'voxel-dda',
    productRefs: ['folof voxel / voxel-shell / voxel-ecto-bloom'],
    params: voxel.PARAMS,
    fs: voxel.FS,
  },
  'sacred-ray': {
    id: 'sacred-ray',
    productRefs: ['folof sacred kifs / platonic / tesseract'],
    params: sacred.PARAMS,
    fs: sacred.FS,
  },
};

export function createEngine(canvas, lookId = 'sacred-ray') {
  const look = LOOKS[lookId] ?? LOOKS['sacred-ray'];
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error('WebGL2 unavailable');

  const prog = link(gl, QUAD_VS, look.fs);
  const u = (name) => gl.getUniformLocation(prog, name);
  const locs = {
    uRes: u('uRes'),
    uTime: u('uTime'),
    uRms: u('uRms'),
    uLow: u('uLow'),
    uHigh: u('uHigh'),
    uKick: u('uKick'),
  };
  /** @type {Record<string, WebGLUniformLocation|null>} */
  const pLocs = {};
  for (const id of Object.keys(look.params)) pLocs[id] = u(`p_${id}`);

  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let pendingQuery = null;
  /** @type {null|(() => boolean)} */
  let pollGpuFn = null;
  let lastGpuMs = null;

  function resize(w, h) {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  /**
   * @param {{
   *   t: number,
   *   signals: Record<string, number>,
   *   params: Record<string, number>,
   * }} frame
   */
  function draw(frame) {
    const w = canvas.width;
    const h = canvas.height;
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog);
    gl.uniform2f(locs.uRes, w, h);
    gl.uniform1f(locs.uTime, frame.t);
    gl.uniform1f(locs.uRms, frame.signals.rms ?? 0);
    gl.uniform1f(locs.uLow, frame.signals.low ?? 0);
    if (locs.uHigh) gl.uniform1f(locs.uHigh, frame.signals.high ?? 0);
    gl.uniform1f(locs.uKick, frame.signals.kick ?? 0);
    for (const [id, loc] of Object.entries(pLocs)) {
      if (loc) gl.uniform1f(loc, frame.params[id] ?? look.params[id].value);
    }

    if (timerExt && !pendingQuery && !pollGpuFn) {
      pendingQuery = gl.createQuery();
      gl.beginQuery(timerExt.TIME_ELAPSED_EXT, pendingQuery);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (timerExt && pendingQuery) {
      gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      const q = pendingQuery;
      pendingQuery = null;
      pollGpuFn = () => {
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return false;
        if (!gl.getParameter(timerExt.GPU_DISJOINT_EXT)) {
          lastGpuMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        }
        gl.deleteQuery(q);
        return true;
      };
    }
  }

  function pollGpu() {
    if (pollGpuFn && pollGpuFn()) pollGpuFn = null;
    return lastGpuMs;
  }

  function dispose() {
    gl.deleteProgram(prog);
  }

  return { look, gl, resize, draw, pollGpu, dispose, gpuMs: () => lastGpuMs };
}
