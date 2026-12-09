// Main stress runner for frozen ozo Web Audio mixer + MIDI hub patterns (labs stub).
import { MidiHubStub } from './stubs/midi-hub.js';
import { MixerRouterStub } from './stubs/mixer-router.js';

const $ = (id) => document.getElementById(id);

function mean(xs) {
  if (!xs.length) return 0;
  let s = 0;
  for (const v of xs) s += v;
  return s / xs.length;
}

/**
 * Run one stress load analogous to harness:
 *   --midi-channels N --audio-channels M --duration 3 --midi-rate 1000
 */
export async function runStress({
  midiChannels = 100,
  audioChannels = 100,
  durationSec = 3,
  midiRate = 1000,
  connectDestination = true,
} = {}) {
  const setupOrigin = performance.now();
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  await ctx.resume();

  const mixer = new MixerRouterStub(ctx, { channels: audioChannels, connectDestination });
  for (let i = 0; i < audioChannels; i++) {
    const freq = 110 + (i % 48) * 12.5;
    mixer.mountVoice(i, freq);
  }
  // Yield so the audio graph can settle before the timed window (cold-start friendly).
  await new Promise((r) => setTimeout(r, 150));
  const setupMs = performance.now() - setupOrigin;
  const wallOrigin = performance.now();
  const audioTimeOrigin = ctx.currentTime;

  const hub = new MidiHubStub({ capacity: 8192 });
  let notesHandled = 0;
  let ccHandled = 0;
  const drainCosts = [];

  hub.listen((data, _input, meta) => {
    const ch = meta.channel % audioChannels;
    const status = data[0] & 0xf0;
    if (status === 0x90 && (data[2] ?? 0) > 0) {
      mixer.noteOn(ch, data[2] ?? 100);
      notesHandled += 1;
    } else if (status === 0xb0) {
      // CC7 → fader (like harness CC on mix bus)
      const db = -24 + ((data[2] ?? 64) / 127) * 18;
      mixer.setChannelDb(ch, db);
      ccHandled += 1;
    }
  });

  // AudioWorklet process timing probe
  let workletNode = null;
  let workletStats = null;
  try {
    await ctx.audioWorklet.addModule('./worklet-probe.js');
    workletNode = new AudioWorkletNode(ctx, 'stress-probe');
    const silent = ctx.createGain();
    silent.gain.value = 0;
    workletNode.connect(silent).connect(ctx.destination);
    workletNode.port.onmessage = (e) => {
      if (e.data?.type === 'stats') workletStats = e.data;
    };
  } catch (err) {
    console.warn('AudioWorklet unavailable', err);
  }

  // ScriptProcessor fallback timing (deprecated but useful when worklet blocked)
  const spCosts = [];
  let spDropouts = 0;
  let spLast = 0;
  let spCount = 0;
  const expectedSpMs = (256 / ctx.sampleRate) * 1000;
  let spNode = null;
  try {
    spNode = ctx.createScriptProcessor(256, 1, 1);
    spNode.onaudioprocess = () => {
      const t0 = performance.now();
      const drained = hub.drain(64);
      const cost = performance.now() - t0;
      spCosts.push(cost);
      if (drained === 0 && hub.ring.length === 0) {
        /* idle */
      }
      if (spLast > 0) {
        const period = t0 - spLast;
        if (period > expectedSpMs * 2) spDropouts += 1;
      }
      spLast = t0;
      spCount += 1;
    };
    const g = ctx.createGain();
    g.gain.value = 0;
    spNode.connect(g).connect(ctx.destination);
  } catch (err) {
    console.warn('ScriptProcessor unavailable', err);
  }

  // Cross-thread MIDI injector (Worker) — closer to harness producer≠consumer latency.
  let injected = 0;
  const worker = new Worker('./midi-inject-worker.js');
  // Stamp enqueue with main-thread performance.now at ring push.
  // Worker performance.now can disagree with the page clock in headless Chromium;
  // ring-dwell latency (push→drain) is the harness-analogous figure.
  let workerHopSum = 0;
  let workerHopN = 0;
  worker.onmessage = (e) => {
    const msg = e.data || {};
    if (msg.type !== 'midi') return;
    const now = performance.now();
    if (typeof msg.enqueuedAt === 'number') {
      workerHopSum += now - msg.enqueuedAt;
      workerHopN += 1;
    }
    hub.inject(
      new Uint8Array(msg.data),
      { id: 'stress', name: 'stress-inject' },
      msg.channel,
      now,
    );
    injected += 1;
  };
  worker.postMessage({ type: 'start', midiChannels, midiRate });

  // Drain on rAF + ScriptProcessor (audio-ish cadence).
  let rafAlive = true;
  const tick = () => {
    if (!rafAlive) return;
    const t0 = performance.now();
    hub.drain(128);
    drainCosts.push(performance.now() - t0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  await new Promise((r) => setTimeout(r, durationSec * 1000));

  worker.postMessage({ type: 'stop' });
  await new Promise((r) => {
    const t = setTimeout(r, 100);
    worker.addEventListener('message', (e) => {
      if (e.data?.type === 'stopped') {
        clearTimeout(t);
        r();
      }
    }, { once: true });
  });
  worker.terminate();
  rafAlive = false;
  // Final drain
  hub.drain(10_000);

  if (workletNode) {
    workletNode.port.postMessage({ type: 'flush' });
    await new Promise((r) => setTimeout(r, 50));
  }

  const wallMs = performance.now() - wallOrigin;
  const audioAdvanceSec = ctx.currentTime - audioTimeOrigin;
  const midi = hub.stats();
  const audio = mixer.latencyInfo();
  // Heuristic: if audio clock advanced much less than wall, the render quantum fell behind (underrun-ish).
  const audioUnderrunRatio = wallMs > 0 ? audioAdvanceSec / (wallMs / 1000) : 1;

  mixer.stopAll();
  if (spNode) {
    try {
      spNode.disconnect();
    } catch {
      /* */
    }
  }
  if (workletNode) {
    try {
      workletNode.disconnect();
    } catch {
      /* */
    }
  }
  await ctx.close();

  const processMeanMs = workletStats?.processMeanMs ?? mean(spCosts);
  const processMaxMs = workletStats?.processMaxMs ?? (spCosts.length ? Math.max(...spCosts) : 0);
  const jitterMeanMs = workletStats?.jitterMeanMs ?? 0;
  const jitterMaxMs = workletStats?.jitterMaxMs ?? 0;
  const dropouts = (workletStats?.dropouts ?? 0) + spDropouts;

  return {
    hostHint: 'browser',
    load: { midiChannels, audioChannels, durationSec, midiRate },
    setupMs,
    wallMs,
    audio: {
      ...audio,
      baseLatencyMs: audio.baseLatency != null ? audio.baseLatency * 1000 : null,
      outputLatencyMs: audio.outputLatency != null ? audio.outputLatency * 1000 : null,
      audioAdvanceSec,
      audioUnderrunRatio,
    },
    midi: {
      injected,
      ...midi,
      notesHandled,
      ccHandled,
      // report mean latency in µs to match harness print style
      latencyMeanUs: midi.latencyMeanMs * 1000,
      latencyMinUs: midi.latencyMinMs * 1000,
      latencyMaxUs: midi.latencyMaxMs * 1000,
      workerHopMeanMs: workerHopN ? workerHopSum / workerHopN : null,
      workerHopN,
      latencyNote: 'ring-dwell on main thread (Worker→main hop excluded from latency; see workerHopMeanMs)',
    },
    callback: {
      worklet: workletStats,
      scriptProcessor: {
        count: spCount,
        meanMs: mean(spCosts),
        maxMs: spCosts.length ? Math.max(...spCosts) : 0,
        dropouts: spDropouts,
        expectedMs: expectedSpMs,
      },
      rafDrainMeanMs: mean(drainCosts),
      processMeanMs,
      processMaxMs,
      jitterMeanMs,
      jitterMaxMs,
      dropouts,
    },
    timing: {
      performanceNowOriginSkewMs: 0,
      measuredWith: 'performance.now + AudioContext currentTime + AudioWorklet/ScriptProcessor',
    },
  };
}

async function runFromUi() {
  const midi = Number($('midi').value) || 100;
  const audio = Number($('audio').value) || 100;
  const duration = Number($('duration').value) || 3;
  $('out').textContent = 'running…';
  $('run').disabled = true;
  try {
    const report = await runStress({
      midiChannels: midi,
      audioChannels: audio,
      durationSec: duration,
    });
    $('out').textContent = JSON.stringify(report, null, 2);
    window.__lastStressReport = report;
    return report;
  } finally {
    $('run').disabled = false;
  }
}

window.runStress = runStress;
window.runFromUi = runFromUi;

document.getElementById('run')?.addEventListener('click', () => {
  void runFromUi();
});
