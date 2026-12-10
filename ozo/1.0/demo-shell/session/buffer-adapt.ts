/**
 * DEMO-SHELL ONLY. Smooth Session buffer auto-adapt driven by perf samples.
 * Steps one size at a time: up on xrun/load, down after sustained calm.
 */
import {
  decideBufferAdapt,
  loadSpBufferAuto,
  normalizeSpBuffer,
  saveSpBufferAuto,
  type AdaptReason,
  type DemoShellSpBuffer,
} from '../script-processor-buffer';
import type { SessionPerfSample } from './perf-monitor';

export interface BufferAdaptStatus {
  enabled: boolean;
  lastReason: AdaptReason;
  lastChangeAt: string | null;
}

export class SessionBufferAdapter {
  private enabled = loadSpBufferAuto();
  private stableTicks = 0;
  private cooldownTicks = 0;
  private lastDrops = 0;
  private lastReason: AdaptReason = 'hold';
  private lastChangeAt: string | null = null;
  private applying = false;
  private readonly listeners = new Set<(s: BufferAdaptStatus) => void>();

  constructor(
    private readonly getBufferSize: () => number,
    private readonly setBufferSize: (n: number) => Promise<void>,
  ) {}

  get status(): BufferAdaptStatus {
    return {
      enabled: this.enabled,
      lastReason: this.lastReason,
      lastChangeAt: this.lastChangeAt,
    };
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    saveSpBufferAuto(on);
    if (!on) {
      this.stableTicks = 0;
      this.cooldownTicks = 0;
      this.lastReason = 'hold';
    }
    this.emit();
  }

  onStatus(fn: (s: BufferAdaptStatus) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Feed each perf sample (~250 ms). */
  onSample(sample: SessionPerfSample): void {
    if (!this.enabled || this.applying) return;
    const dropsDelta = Math.max(0, sample.callbackDrops - this.lastDrops);
    this.lastDrops = sample.callbackDrops;

    const out = decideBufferAdapt({
      current: this.getBufferSize(),
      audioLoad: sample.audioLoad,
      callbackDropsDelta: dropsDelta,
      stableTicks: this.stableTicks,
      cooldownTicks: this.cooldownTicks,
    });
    this.stableTicks = out.stableTicks;
    this.cooldownTicks = out.cooldownTicks;
    this.lastReason = out.reason;

    if (!out.changed) {
      this.emit();
      return;
    }

    const next = normalizeSpBuffer(out.next) as DemoShellSpBuffer;
    this.applying = true;
    void this.setBufferSize(next)
      .then(() => {
        this.lastChangeAt = new Date().toISOString();
        this.emit();
      })
      .finally(() => {
        this.applying = false;
      });
  }

  private emit(): void {
    const s = this.status;
    for (const fn of this.listeners) fn(s);
  }
}
