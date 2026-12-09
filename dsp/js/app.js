import { LabRouter } from "./bus/router.js";
import { connectLiveIn } from "./io/live-in.js";
import { blockMeter, mixToBus } from "./dsp/mix.js";

const els = {
  status: document.getElementById("status"),
  rms: document.getElementById("rms"),
  peak: document.getElementById("peak"),
  start: document.getElementById("start"),
  live: document.getElementById("live"),
  tone: document.getElementById("tone"),
  stream: document.getElementById("stream"),
  log: document.getElementById("log"),
};

function log(msg) {
  const line = document.createElement("div");
  line.textContent = msg;
  els.log.prepend(line);
}

let router = null;
let meterNode = null;
let live = null;
let osc = null;
let streamUrl = null;

async function ensure() {
  if (router) return router;
  router = new LabRouter();
  await router.ctx.audioWorklet.addModule("./worklets/block-meter.js");
  meterNode = new AudioWorkletNode(router.ctx, "block-meter");
  router.masterGain.connect(meterNode);
  // meter is observe-only; also keep speakers
  meterNode.port.onmessage = (e) => {
    els.rms.textContent = e.data.rms.toFixed(3);
    els.peak.textContent = e.data.peak.toFixed(3);
  };
  els.status.textContent = `AudioContext ${router.ctx.state} · sampleRate ${router.ctx.sampleRate}`;
  log("Router ready (ch → master).");
  return router;
}

els.start.addEventListener("click", async () => {
  const r = await ensure();
  await r.ctx.resume();
  els.status.textContent = `AudioContext ${r.ctx.state} · sampleRate ${r.ctx.sampleRate}`;
  log("Context resumed.");
});

els.tone.addEventListener("click", async () => {
  const r = await ensure();
  await r.ctx.resume();
  const ch = r.channel("tone", "Test tone");
  if (osc) {
    osc.stop();
    osc.disconnect();
  }
  osc = r.ctx.createOscillator();
  const g = r.ctx.createGain();
  g.gain.value = 0.08;
  osc.frequency.value = 220;
  osc.connect(g);
  g.connect(ch.input);
  osc.start();
  log("Tone → channel:tone → master.");
});

els.live.addEventListener("click", async () => {
  const r = await ensure();
  await r.ctx.resume();
  if (live) {
    live.stop();
    live = null;
    log("Live input stopped.");
    return;
  }
  const ch = r.channel("live", "Live in");
  live = await connectLiveIn(r.ctx, ch.input);
  log("Live in → channel:live → master.");
});

els.stream.addEventListener("click", async () => {
  const r = await ensure();
  const stream = r.tapStream("master");
  if (!stream) {
    log("No master tap.");
    return;
  }
  if (streamUrl) URL.revokeObjectURL(streamUrl);
  // Demo: attach to a hidden audio element so the tap is audible as a second path check
  let a = document.getElementById("tap-audio");
  if (!a) {
    a = document.createElement("audio");
    a.id = "tap-audio";
    a.controls = true;
    document.querySelector("main").appendChild(a);
  }
  a.srcObject = stream;
  await a.play().catch(() => {});
  log(`Stream tap active · ${stream.getAudioTracks().length} track(s) from master post.`);
});

{
  const frames = 128;
  const ch = 4;
  const inputs = new Float32Array(ch * frames);
  const gains = new Float32Array([0.2, 0.2, 0.2, 0.2]);
  const out = mixToBus(inputs, gains, frames, ch);
  const m = blockMeter(out);
  log(`Pure mix smoke · rms ${m.rms.toFixed(4)}`);
}
