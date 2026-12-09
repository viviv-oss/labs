// Browser-side AV stress: heavy WebGL look + spectral SignalMap + MIDI-CC assigns
// driven from an AudioContext timeline (sample-clock stamps).
import { createEngine, LOOKS } from './gl-engine.js';
import {
  spectralAssigns,
  midiCcAssigns,
  resolveParams,
  applyMap,
} from './signal-map.js';

function mean(xs) {
  if (!xs.length) return 0;
  let s = 0;
  for (const v of xs) s += v;
  return s / xs.length;
}

function percentile(xs, p) {
  if (!xs.length) return 0;
  const a = [...xs].sort((x, y) => x - y);
  const i = Math.min(a.length - 1, Math.max(0, Math.floor((p / 100) * (a.length - 1))));
  return a[i];
}

/** @param {number[]} xs */
function minMaxMean(xs) {
  if (!xs.length) return { min: 0, max: 0, mean: 0, n: 0 };
  let s = 0;
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of xs) {
    s += v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  return { min: mn, max: mx, mean: s / xs.length, n: xs.length };
}

/** Convert ms deltas → sample counts at the AudioContext sample rate. */
function msToSamples(ms, sampleRate) {
  return (ms / 1000) * sampleRate;
}

/** @param {number[]} msList @param {number} sampleRate */
function driftReport(msList, sampleRate) {
  const ms = minMaxMean(msList);
  const samplesList = msList.map((m) => msToSamples(m, sampleRate));
  const samples = minMaxMean(samplesList);
  return {
    sampleRate,
    ms: {
      min: ms.min,
      max: ms.max,
      mean: ms.mean,
      p50: percentile(msList, 50),
      p95: percentile(msList, 95),
      n: ms.n,
    },
    samples: {
      min: samples.min,
      max: samples.max,
      mean: samples.mean,
      n: samples.n,
    },
  };
}

/**
 * @param {{
 *   load?: number,
 *   durationSec?: number,
 *   look?: string,
 *   width?: number,
 *   height?: number,
 *   midiRate?: number,
 *   audioVoices?: number,
 * }} opts
 */
export async function runAvStress(opts = {}) {
  const load = opts.load ?? 100;
  const durationSec = opts.durationSec ?? 3;
  const lookId = opts.look ?? 'sacred-ray';
  const width = opts.width ?? 1280;
  const height = opts.height ?? 720;
  const midiRate = opts.midiRate ?? 1000;
  const audioVoices = opts.audioVoices ?? Math.min(load, 64);

  const canvas = document.getElementById('gl');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#gl canvas missing');
  const engine = createEngine(canvas, lookId);
  engine.resize(width, height);

  const paramIds = Object.keys(engine.look.params);
  const ranges = Object.fromEntries(
    Object.entries(engine.look.params).map(([k, v]) => [k, { min: v.min, max: v.max }]),
  );
  const base = Object.fromEntries(
    Object.entries(engine.look.params).map(([k, v]) => [k, v.value]),
  );

  // Load N = concurrent spectral maps + CC assigns (architecture SignalMap scale)
  const maps = spectralAssigns(load, paramIds);
  const ccAssigns = midiCcAssigns(load, paramIds);
  /** @type {Record<string, number>} */
  const ccState = {};
  const smoothState = new Map();

  // Isolated drift probes (smooth=0) so a stamped change maps 1:1 onto a uniform.
  // Load N still stresses CPU/GPU; probe params are overwritten after resolve for measurement.
  const midiProbeParam = paramIds[0];
  const spectralProbeParam = paramIds[1] ?? paramIds[0];
  const midiProbeAssign = {
    param: midiProbeParam,
    cc: 119,
    channel: 15,
    amount: 1,
    smooth: 0,
  };
  /** @type {import('./signal-map.js').SignalMap} */
  const spectralProbeMap = {
    param: spectralProbeParam,
    source: 'low',
    amount: 1,
    smooth: 0,
    curve: 'linear',
    lo: 0,
    hi: 1,
  };
  const midiProbeRange = ranges[midiProbeParam] ?? { min: 0, max: 1 };
  const spectralProbeRange = ranges[spectralProbeParam] ?? { min: 0, max: 1 };
  const midiProbeBase = midiProbeRange.min;
  const spectralProbeBase = spectralProbeRange.min;
  /** @type {Record<string, number>} */
  const midiProbeCcState = {};
  const midiProbeSmooth = new Map();
  const spectralProbeSmooth = new Map();

  // --- Audio timeline + synthetic spectrum ---
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  await ctx.resume();
  const sampleRate = ctx.sampleRate;
  const master = ctx.createGain();
  master.gain.value = 0.0001; // near-silent; keep graph alive
  master.connect(ctx.destination);

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.5;
  master.connect(analyser);
  const freq = new Uint8Array(analyser.frequencyBinCount);
  const time = new Uint8Array(analyser.fftSize);

  /** @type {OscillatorNode[]} */
  const oscs = [];
  for (let i = 0; i < audioVoices; i++) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = 55 + (i % 48) * 12.5;
    g.gain.value = 0.02 / Math.sqrt(audioVoices);
    osc.connect(g).connect(master);
    osc.start();
    oscs.push(osc);
  }

  // MIDI-CC injector stamped with audioCtx.currentTime (sample timeline)
  /** @type {{ audioTime: number, ch: number, cc: number, value: number }[]} */
  const ccQueue = [];
  /** @type {{ audioTime: number, value: number, expectedUniform: number }[]} */
  const midiDriftQueue = [];
  /** @type {{ audioTime: number, band: string, value: number, expectedUniform: number }[]} */
  const spectralDriftQueue = [];
  let injected = 0;
  let midiCh = 0;
  let ccPhase = 0;
  let driftPhase = 0;
  const injectMs = 1000 / Math.max(1, midiRate);
  // Drift probes ~every 40 ms (enough samples over a 3s run; not tied to midiRate flood)
  const driftInjectMs = 40;
  const injectTimer = setInterval(() => {
    const audioTime = ctx.currentTime;
    const a = ccAssigns[ccPhase % ccAssigns.length];
    const value = (Math.sin(audioTime * 3 + ccPhase) * 0.5 + 0.5);
    ccQueue.push({ audioTime, ch: a.channel ?? 0, cc: a.cc, value });
    injected += 1;
    // also nudge an oscillator so spectrum moves with load
    const osc = oscs[ccPhase % oscs.length];
    if (osc) osc.frequency.setValueAtTime(55 + ((ccPhase + injected) % 48) * 12.5, audioTime);
    ccPhase = (ccPhase + 1) % Math.max(1, load);
    midiCh = (midiCh + 1) & 0xf;
  }, injectMs);

  const driftTimer = setInterval(() => {
    const audioTime = ctx.currentTime;
    const midiVal = (driftPhase % 2 === 0) ? 0.125 + (driftPhase % 7) * 0.12 : 0.9 - (driftPhase % 5) * 0.1;
    const midiExpected = applyMap(
      midiProbeBase, midiProbeRange.min, midiProbeRange.max, 1, midiVal, 1,
    );
    midiDriftQueue.push({ audioTime, value: midiVal, expectedUniform: midiExpected });

    const bandVal = (driftPhase % 2 === 0) ? 0.2 + (driftPhase % 6) * 0.1 : 0.85 - (driftPhase % 4) * 0.15;
    const spectralExpected = applyMap(
      spectralProbeBase, spectralProbeRange.min, spectralProbeRange.max, 1, bandVal, 1,
    );
    spectralDriftQueue.push({
      audioTime,
      band: 'low',
      value: bandVal,
      expectedUniform: spectralExpected,
    });
    driftPhase += 1;
  }, driftInjectMs);

  // Sample-vs-frame drift: stamp → first visual frame where mapped uniform reflects stamp.
  /** @type {number[]} */
  const applySkewMs = [];
  /** @type {number[]} */
  const midiUniformDriftMs = [];
  /** @type {number[]} */
  const spectralUniformDriftMs = [];
  /** @type {number[]} */
  const frameMs = [];
  /** @type {number[]} */
  const gpuMsSamples = [];
  let frames = 0;
  let appliedCc = 0;
  let lateCc = 0; // applied more than one audio buffer (256/48000) late
  const bufferSec = 256 / sampleRate;
  let spectralOverride = /** @type {null | { value: number }} */ (null);
  let midiReflectMismatches = 0;
  let spectralReflectMismatches = 0;

  const signals = {
    rms: 0, low: 0, mid: 0, high: 0, centroid: 0, onset: 0, kick: 0,
  };
  let prevRms = 0;
  const t0 = performance.now();
  const audioOrigin = ctx.currentTime;
  let lastRaf = t0;
  const EPS = 1e-4;

  await new Promise((resolve) => {
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastRaf) / 1000);
      lastRaf = now;
      const audioTime = ctx.currentTime;

      // drain load CC due on or before this audio time (sample-accurate schedule)
      while (ccQueue.length && ccQueue[0].audioTime <= audioTime) {
        const ev = ccQueue.shift();
        ccState[`${ev.ch}:${ev.cc}`] = ev.value;
        const skew = (audioTime - ev.audioTime) * 1000;
        applySkewMs.push(skew);
        appliedCc += 1;
        if (audioTime - ev.audioTime > bufferSec) lateCc += 1;
      }

      /** @type {{ audioTime: number, value: number, expectedUniform: number }[]} */
      const midiAppliedThisFrame = [];
      while (midiDriftQueue.length && midiDriftQueue[0].audioTime <= audioTime) {
        midiAppliedThisFrame.push(midiDriftQueue.shift());
      }
      if (midiAppliedThisFrame.length) {
        const last = midiAppliedThisFrame[midiAppliedThisFrame.length - 1];
        midiProbeCcState[`${midiProbeAssign.channel}:${midiProbeAssign.cc}`] = last.value;
      }

      /** @type {{ audioTime: number, band: string, value: number, expectedUniform: number }[]} */
      const spectralAppliedThisFrame = [];
      while (spectralDriftQueue.length && spectralDriftQueue[0].audioTime <= audioTime) {
        spectralAppliedThisFrame.push(spectralDriftQueue.shift());
      }
      if (spectralAppliedThisFrame.length) {
        const last = spectralAppliedThisFrame[spectralAppliedThisFrame.length - 1];
        spectralOverride = { value: last.value };
      }

      analyser.getByteFrequencyData(freq);
      analyser.getByteTimeDomainData(time);
      let sumSq = 0;
      for (let i = 0; i < time.length; i++) {
        const v = (time[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / time.length);
      const n = freq.length;
      const band = (a, b) => {
        let s = 0; let c = 0;
        for (let i = a; i < b; i++) { s += freq[i] / 255; c++; }
        return c ? s / c : 0;
      };
      signals.rms = rms;
      signals.low = band(0, Math.floor(n * 0.08));
      signals.mid = band(Math.floor(n * 0.08), Math.floor(n * 0.4));
      signals.high = band(Math.floor(n * 0.4), n);
      let cent = 0; let w = 0;
      for (let i = 0; i < n; i++) { const v = freq[i] / 255; cent += v * i; w += v; }
      signals.centroid = w ? (cent / w) / n : 0;
      signals.onset = Math.max(0, rms - prevRms) * 4;
      signals.kick = signals.low * signals.onset;
      prevRms = rms;

      const params = resolveParams(
        base, ranges, maps, signals, ccAssigns, ccState, smoothState, dt, 1,
      );

      // Isolated probe resolve (smooth=0) → exact expected uniforms for drift stamps
      const probeSignals = {
        ...signals,
        low: spectralOverride ? spectralOverride.value : signals.low,
      };
      const midiProbeParams = resolveParams(
        { [midiProbeParam]: midiProbeBase },
        { [midiProbeParam]: midiProbeRange },
        [],
        probeSignals,
        [midiProbeAssign],
        midiProbeCcState,
        midiProbeSmooth,
        dt,
        1,
      );
      const spectralProbeParams = resolveParams(
        { [spectralProbeParam]: spectralProbeBase },
        { [spectralProbeParam]: spectralProbeRange },
        [spectralProbeMap],
        probeSignals,
        [],
        {},
        spectralProbeSmooth,
        dt,
        1,
      );
      params[midiProbeParam] = midiProbeParams[midiProbeParam];
      params[spectralProbeParam] = spectralProbeParams[spectralProbeParam];

      // Drift = frame audioTime − stamp. smooth=0 ⇒ uniform reflects on this same frame;
      // verify last-applied expected value actually landed in the param bag written to GL.
      if (midiAppliedThisFrame.length) {
        const last = midiAppliedThisFrame[midiAppliedThisFrame.length - 1];
        if (Math.abs((params[midiProbeParam] ?? 0) - last.expectedUniform) > EPS) {
          midiReflectMismatches += 1;
        } else {
          for (const ev of midiAppliedThisFrame) {
            midiUniformDriftMs.push((audioTime - ev.audioTime) * 1000);
          }
        }
      }
      if (spectralAppliedThisFrame.length) {
        const last = spectralAppliedThisFrame[spectralAppliedThisFrame.length - 1];
        if (Math.abs((params[spectralProbeParam] ?? 0) - last.expectedUniform) > EPS) {
          spectralReflectMismatches += 1;
        } else {
          for (const ev of spectralAppliedThisFrame) {
            spectralUniformDriftMs.push((audioTime - ev.audioTime) * 1000);
          }
        }
      }

      const drawT0 = performance.now();
      engine.draw({
        t: audioTime - audioOrigin,
        signals: probeSignals,
        params,
      });
      const drawDt = performance.now() - drawT0;
      frameMs.push(drawDt);
      const g = engine.pollGpu();
      if (g != null) gpuMsSamples.push(g);
      frames += 1;

      if ((now - t0) / 1000 < durationSec) requestAnimationFrame(tick);
      else resolve(undefined);
    };
    requestAnimationFrame(tick);
  });

  clearInterval(injectTimer);
  clearInterval(driftTimer);
  for (const osc of oscs) try { osc.stop(); } catch { /* */ }
  await ctx.close();
  const productRefs = engine.look.productRefs;
  const hadGpuTimer = !!engine.gl.getExtension('EXT_disjoint_timer_query_webgl2') || gpuMsSamples.length > 0;
  engine.dispose();

  const wallSec = (performance.now() - t0) / 1000;
  const loadCcDrift = driftReport(applySkewMs, sampleRate);
  const midiUniformDrift = driftReport(midiUniformDriftMs, sampleRate);
  const spectralUniformDrift = driftReport(spectralUniformDriftMs, sampleRate);
  const result = {
    look: lookId,
    productRefs,
    load,
    audioVoices,
    width,
    height,
    durationSec,
    wallSec,
    frames,
    fps: frames / wallSec,
    sampleRate,
    frameMs: {
      mean: mean(frameMs),
      p50: percentile(frameMs, 50),
      p95: percentile(frameMs, 95),
      max: frameMs.length ? Math.max(...frameMs) : 0,
    },
    gpuMs: gpuMsSamples.length ? {
      mean: mean(gpuMsSamples),
      p50: percentile(gpuMsSamples, 50),
      p95: percentile(gpuMsSamples, 95),
      max: Math.max(...gpuMsSamples),
      samples: gpuMsSamples.length,
    } : null,
    gpuTimerExt: hadGpuTimer,
    midi: {
      rate: midiRate,
      injected,
      appliedCc,
      queueLeft: ccQueue.length,
    },
    // Primary deliverable: sample-vs-frame drift until mapped uniform reflects stamp
    uniformDrift: {
      midiCc: midiUniformDrift,
      spectralBand: spectralUniformDrift,
      midiReflectMismatches,
      spectralReflectMismatches,
      queueLeftMidi: midiDriftQueue.length,
      queueLeftSpectral: spectralDriftQueue.length,
      probe: {
        midiParam: midiProbeParam,
        spectralParam: spectralProbeParam,
        midiCc: midiProbeAssign.cc,
        spectralBand: spectralProbeMap.source,
      },
    },
    sampleAccuracy: {
      // Load-path CC apply skew (queue drain → same-frame uniform write path)
      skewMs: {
        min: loadCcDrift.ms.min,
        mean: loadCcDrift.ms.mean,
        p50: loadCcDrift.ms.p50,
        p95: loadCcDrift.ms.p95,
        max: loadCcDrift.ms.max,
        n: loadCcDrift.ms.n,
      },
      skewSamples: loadCcDrift.samples,
      lateBeyondBuffer: lateCc,
      bufferSec,
      sampleRate,
      // "sample-accurate to audio timeline" = applied on first visual frame at/after stamp,
      // with skew typically ≤ one rAF (~16ms) and ideally near one audio buffer (~5.3ms).
      withinOneBufferPct: applySkewMs.length
        ? (100 * applySkewMs.filter((s) => s <= bufferSec * 1000).length) / applySkewMs.length
        : 100,
      withinOneRafPct: applySkewMs.length
        ? (100 * applySkewMs.filter((s) => s <= 16.7).length) / applySkewMs.length
        : 100,
    },
    maps: maps.length,
    ccAssigns: ccAssigns.length,
  };
  return result;
}

export { LOOKS };

// Expose for page + puppeteer
if (typeof window !== 'undefined') {
  window.__ozoAv = { runAvStress, LOOKS };
}
