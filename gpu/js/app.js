import { requestGpu } from "./webgpu.js";
import { renderGpuBanner, renderScoreboard, logLine } from "./scoreboard.js";
import * as reduction from "./benchmarks/reduction.js";
import * as matmul from "./benchmarks/matmul.js";
import * as nbody from "./benchmarks/nbody.js";
import * as blur from "./benchmarks/blur.js";
import * as fft from "./benchmarks/fft.js";
import * as shards from "./benchmarks/shards.js";
import * as audioBands from "./benchmarks/audio-bands.js";
import * as waveformPeaks from "./benchmarks/waveform-peaks.js";
import * as feedbackWarp from "./benchmarks/feedback-warp.js";
import * as pointCloud from "./benchmarks/point-cloud.js";
import * as voxelDda from "./benchmarks/voxel-dda.js";
import * as overlapFir from "./benchmarks/overlap-fir.js";
import * as busMix from "./benchmarks/bus-mix.js";
import * as multitap from "./benchmarks/multitap.js";
import * as truePeak from "./benchmarks/true-peak.js";
import * as lufs from "./benchmarks/lufs.js";
import * as fxWetdry from "./benchmarks/fx-wetdry.js";

const CLASSIC = [reduction, matmul, nbody, blur, fft];
const OZO = [
  shards,
  audioBands,
  waveformPeaks,
  feedbackWarp,
  pointCloud,
  voxelDda,
  overlapFir,
];
const AUDIO = [busMix, multitap, truePeak, lufs, fxWetdry];
const BENCHMARKS = [...CLASSIC, ...OZO, ...AUDIO];

for (const b of CLASSIC) {
  if (!b.meta.suite) b.meta.suite = "classic";
}

const state = {
  device: null,
  gpuInfo: null,
  gpuError: null,
  filter: "all",
  rows: BENCHMARKS.map((b) => ({
    id: b.meta.id,
    name: b.meta.name,
    detail: b.meta.detail,
    suite: b.meta.suite || "classic",
    status: "idle",
  })),
};

const els = {
  gpuStatus: document.getElementById("gpu-status"),
  tbody: document.getElementById("scoreboard-body"),
  log: document.getElementById("log"),
  runAll: document.getElementById("run-all"),
  runCpu: document.getElementById("run-cpu"),
  runGpu: document.getElementById("run-gpu"),
  runOzo: document.getElementById("run-ozo"),
  runAudio: document.getElementById("run-audio"),
  filter: document.getElementById("suite-filter"),
};

function visibleRows() {
  if (state.filter === "all") return state.rows;
  return state.rows.filter((r) => r.suite === state.filter);
}

function paint() {
  renderScoreboard(els.tbody, visibleRows());
  bindRowButtons();
}

function bindRowButtons() {
  els.tbody.querySelectorAll("[data-run]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-run");
      runOne(id, { useGpu: true });
    });
  });
}

function updateRow(id, patch) {
  state.rows = state.rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
  paint();
}

function setBusy(busy) {
  for (const el of [els.runAll, els.runCpu, els.runGpu, els.runOzo, els.runAudio]) {
    if (el) el.disabled = busy;
  }
}

function listForRun(mode) {
  if (mode === "ozo") return OZO;
  if (mode === "audio") return AUDIO;
  return BENCHMARKS.filter((b) => {
    if (state.filter === "all") return true;
    return (b.meta.suite || "classic") === state.filter;
  });
}

async function runOne(id, { useGpu = true } = {}) {
  const mod = BENCHMARKS.find((b) => b.meta.id === id);
  if (!mod) return;

  updateRow(id, { status: "running", error: undefined, cpuMs: undefined, gpuMs: undefined });
  logLine(els.log, `Starting ${mod.meta.name}${useGpu ? "" : " (CPU only)"}…`);

  try {
    const device = useGpu ? state.device : null;
    if (useGpu && !state.device) {
      logLine(els.log, "GPU unavailable — running CPU path only.", "warn");
    }
    const result = await mod.run({ device });
    updateRow(id, {
      ...result,
      suite: mod.meta.suite || "classic",
      status: "done",
      error: undefined,
    });
    const factor =
      result.gpuMs != null ? (result.cpuMs / result.gpuMs).toFixed(2) : "n/a";
    logLine(
      els.log,
      `${mod.meta.name}: CPU ${result.cpuMs.toFixed(2)} ms` +
        (result.gpuMs != null ? ` · GPU ${result.gpuMs.toFixed(2)} ms · ${factor}×` : ""),
      "ok"
    );
  } catch (err) {
    console.error(err);
    updateRow(id, { status: "error", error: err.message || String(err) });
    logLine(els.log, `${mod.meta.name} failed: ${err.message || err}`, "err");
  }
}

async function runList(mods, useGpu) {
  setBusy(true);
  for (const b of mods) {
    await runOne(b.meta.id, { useGpu });
  }
  setBusy(false);
  logLine(els.log, "Selected benchmarks finished.", "ok");
}

async function init() {
  paint();
  try {
    const { device, info } = await requestGpu();
    state.device = device;
    state.gpuInfo = info;
    renderGpuBanner(els.gpuStatus, info, null);
    logLine(els.log, `WebGPU ready (${info.vendor || "adapter"}).`, "ok");
  } catch (err) {
    state.gpuError = err.message || String(err);
    renderGpuBanner(els.gpuStatus, null, state.gpuError);
    logLine(els.log, state.gpuError, "warn");
  }

  els.runAll.addEventListener("click", () => runList(listForRun("all"), true));
  els.runCpu.addEventListener("click", () => runList(listForRun("all"), false));
  els.runGpu.addEventListener("click", () => runList(listForRun("all"), true));
  els.runOzo.addEventListener("click", () => runList(listForRun("ozo"), true));
  els.runAudio.addEventListener("click", () => runList(listForRun("audio"), true));
  els.filter.addEventListener("change", () => {
    state.filter = els.filter.value;
    paint();
  });
}

init();
