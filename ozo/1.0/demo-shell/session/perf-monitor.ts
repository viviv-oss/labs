/**
 * DEMO-SHELL ONLY. Session perf sample ring for the nerd overlay + JSON export.
 * Tracks callback interval load (ScriptProcessor probe), MIDI pipe drops, track count,
 * optional master meter. Not a product meter.
 */

import type { MidiPipe } from '../../midi/pipe/pipe';
import {
  DEMO_SHELL_SP_BUFFER,
  spBufferForNode,
  spBufferMs,
} from '../script-processor-buffer';
import { readMeter } from './meter';

export interface SessionPerfSample {
  /** ISO wall clock when the sample was taken. */
  t: string;
  /** performance.now() ms since navigation (monotonic). */
  monoMs: number;
  tracks: number;
  midiPushed: number;
  midiPopped: number;
  midiDropped: number;
  midiLagMs: number;
  /** Callback interval / quantum (1 = filling the buffer; >1 late). null if probe unavailable. */
  audioLoad: number | null;
  callbackMs: number | null;
  callbackDrops: number;
  ctxState: string;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  /** Preferred Ableton-ish buffer (may be 128). */
  bufferSize: number;
  /** Effective ScriptProcessor size (128 → 256). */
  spBufferSize: number;
  /** Preferred buffer length in ms at ctx.sampleRate. */
  bufferMs: number;
  /** Optional master peak 0..1 (pre-limiter tap). */
  masterPeak: number | null;
  /** DynamicsCompressor.reduction in dB (0 = idle; more negative = harder squash). */
  limiterReductionDb: number | null;
}

export interface SessionPerfExport {
  kind: 'ozo-1.0-demo-shell-session-perf';
  version: 1;
  startedAt: string;
  exportedAt: string;
  sampleIntervalMs: number;
  note: string;
  samples: SessionPerfSample[];
}

const POS_KEY = 'ozo-demo-shell-session-perf-pos';
const PLACE_KEY = 'ozo-demo-shell-session-perf-place';

export type PerfPlacement = 'float' | 'dock';

export function loadOverlayPos(): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (!raw) return { x: 16, y: 72 };
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    const x = typeof parsed.x === 'number' ? parsed.x : 16;
    const y = typeof parsed.y === 'number' ? parsed.y : 72;
    return { x, y };
  } catch {
    return { x: 16, y: 72 };
  }
}

export function saveOverlayPos(pos: { x: number; y: number }): void {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify(pos));
  } catch {
    /* */
  }
}

/** Prefer docked under the session top bar; float keeps the draggable overlay. */
export function loadPerfPlacement(): PerfPlacement {
  try {
    const raw = localStorage.getItem(PLACE_KEY);
    return raw === 'float' ? 'float' : 'dock';
  } catch {
    return 'dock';
  }
}

export function savePerfPlacement(place: PerfPlacement): void {
  try {
    localStorage.setItem(PLACE_KEY, place);
  } catch {
    /* */
  }
}

export class SessionPerfMonitor {
  readonly startedAt: string;
  readonly samples: SessionPerfSample[] = [];
  private readonly maxSamples: number;
  private readonly sampleIntervalMs: number;
  private probe: {
    sp: ScriptProcessorNode;
    sink: GainNode;
    dummy: GainNode;
  } | null = null;
  private lastCb = 0;
  private callbackMs: number | null = null;
  private audioLoad: number | null = null;
  private callbackDrops = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private live: SessionPerfSample | null = null;
  private readonly getLimiterReductionDb: () => number | null;
  private bufferSize: number;
  private spSize: number;

  constructor(
    private readonly ctx: AudioContext,
    private readonly pipe: MidiPipe,
    private readonly getTrackCount: () => number,
    private readonly getMasterAnalyser: () => AnalyserNode | null,
    opts?: {
      maxSamples?: number;
      sampleIntervalMs?: number;
      /** Preferred buffer 128/256/512/1024. */
      bufferSize?: number;
      /** Optional live DynamicsCompressor.reduction (dB). */
      getLimiterReductionDb?: () => number | null;
    },
  ) {
    this.startedAt = new Date().toISOString();
    this.maxSamples = opts?.maxSamples ?? 2400; // ~10 min @ 250ms
    this.sampleIntervalMs = opts?.sampleIntervalMs ?? 250;
    this.getLimiterReductionDb = opts?.getLimiterReductionDb ?? (() => null);
    this.bufferSize = opts?.bufferSize ?? DEMO_SHELL_SP_BUFFER;
    this.spSize = spBufferForNode(this.bufferSize);
  }

  /** Retarget probe quantum after Session.setBufferSize (no full remount needed). */
  setBufferSize(preferred: number): void {
    this.bufferSize = preferred;
    this.spSize = spBufferForNode(preferred);
    if (this.timer) {
      this.attachProbe();
    }
  }

  get latest(): SessionPerfSample | null {
    return this.live;
  }

  start(): void {
    this.attachProbe();
    this.sample();
    this.timer = setInterval(() => this.sample(), this.sampleIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.detachProbe();
  }

  exportJson(): SessionPerfExport {
    return {
      kind: 'ozo-1.0-demo-shell-session-perf',
      version: 1,
      startedAt: this.startedAt,
      exportedAt: new Date().toISOString(),
      sampleIntervalMs: this.sampleIntervalMs,
      note:
        'demo-shell session nerd stats — callback load is interval/quantum from ScriptProcessor probe; bufferSize is the preferred size (128…4096), spBufferSize is what Chrome accepts (128→256). WebAudio cannot set the CoreAudio device buffer.',
      samples: [...this.samples],
    };
  }

  download(filename?: string): void {
    const payload = this.exportJson();
    const stamp = payload.exportedAt.replace(/[:.]/g, '-');
    const name = filename ?? `ozo-session-perf-${stamp}.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  clearSamples(): void {
    this.samples.length = 0;
  }

  private attachProbe(): void {
    this.detachProbe();
    if (typeof this.ctx.createScriptProcessor !== 'function') return;
    const sp = this.ctx.createScriptProcessor(this.spSize, 1, 1);
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    const dummy = this.ctx.createGain();
    dummy.gain.value = 0;
    dummy.connect(sp);
    sp.connect(sink);
    sink.connect(this.ctx.destination);
    const quantum = (this.spSize / this.ctx.sampleRate) * 1000;
    this.lastCb = performance.now();
    sp.onaudioprocess = () => {
      const now = performance.now();
      const dt = now - this.lastCb;
      this.lastCb = now;
      this.callbackMs = dt;
      this.audioLoad = quantum > 0 ? Math.min(8, dt / quantum) : null;
      if (dt > quantum * 1.75) this.callbackDrops += 1;
    };
    this.probe = { sp, sink, dummy };
  }

  private detachProbe(): void {
    const p = this.probe;
    if (!p) return;
    p.sp.onaudioprocess = null;
    try {
      p.sp.disconnect();
    } catch {
      /* */
    }
    try {
      p.sink.disconnect();
    } catch {
      /* */
    }
    try {
      p.dummy.disconnect();
    } catch {
      /* */
    }
    this.probe = null;
  }

  private sample(): void {
    const stats = this.pipe.stats();
    const analyser = this.getMasterAnalyser();
    const masterPeak = analyser ? readMeter(analyser).peak : null;
    const base =
      typeof this.ctx.baseLatency === 'number' ? this.ctx.baseLatency * 1000 : null;
    const out =
      typeof (this.ctx as AudioContext & { outputLatency?: number }).outputLatency === 'number'
        ? (this.ctx as AudioContext & { outputLatency: number }).outputLatency * 1000
        : null;

    const limRaw = this.getLimiterReductionDb();
    const row: SessionPerfSample = {
      t: new Date().toISOString(),
      monoMs: Math.round(performance.now() * 100) / 100,
      tracks: this.getTrackCount(),
      midiPushed: stats.pushed,
      midiPopped: stats.popped,
      midiDropped: stats.dropped,
      midiLagMs: Math.round(stats.meanLagMs * 1000) / 1000,
      audioLoad: this.audioLoad == null ? null : Math.round(this.audioLoad * 1000) / 1000,
      callbackMs: this.callbackMs == null ? null : Math.round(this.callbackMs * 100) / 100,
      callbackDrops: this.callbackDrops,
      ctxState: this.ctx.state,
      baseLatencyMs: base == null ? null : Math.round(base * 100) / 100,
      outputLatencyMs: out == null ? null : Math.round(out * 100) / 100,
      bufferSize: this.bufferSize,
      spBufferSize: this.spSize,
      bufferMs: spBufferMs(this.bufferSize, this.ctx.sampleRate),
      masterPeak: masterPeak == null ? null : Math.round(masterPeak * 1000) / 1000,
      limiterReductionDb:
        limRaw == null || !Number.isFinite(limRaw) ? null : Math.round(limRaw * 100) / 100,
    };
    this.live = row;
    this.samples.push(row);
    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples);
    }
  }
}
