/**
 * DEMO-SHELL ONLY. Session perf sample ring for the nerd overlay + JSON export.
 * Tracks callback interval load (ScriptProcessor probe), MIDI pipe drops, track count,
 * optional master meter. Not a product meter.
 */

import type { MidiPipe } from '../../midi/pipe/pipe';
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
  /** Optional master peak 0..1. */
  masterPeak: number | null;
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

  constructor(
    private readonly ctx: AudioContext,
    private readonly pipe: MidiPipe,
    private readonly getTrackCount: () => number,
    private readonly getMasterAnalyser: () => AnalyserNode | null,
    opts?: { maxSamples?: number; sampleIntervalMs?: number },
  ) {
    this.startedAt = new Date().toISOString();
    this.maxSamples = opts?.maxSamples ?? 2400; // ~10 min @ 250ms
    this.sampleIntervalMs = opts?.sampleIntervalMs ?? 250;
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
      note: 'demo-shell session nerd stats — callback load is interval/quantum from ScriptProcessor probe',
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
    const sp = this.ctx.createScriptProcessor(256, 1, 1);
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    const dummy = this.ctx.createGain();
    dummy.gain.value = 0;
    dummy.connect(sp);
    sp.connect(sink);
    sink.connect(this.ctx.destination);
    const quantum = (256 / this.ctx.sampleRate) * 1000;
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
      masterPeak: masterPeak == null ? null : Math.round(masterPeak * 1000) / 1000,
    };
    this.live = row;
    this.samples.push(row);
    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples);
    }
  }
}
