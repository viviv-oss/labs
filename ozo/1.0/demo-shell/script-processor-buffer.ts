/**
 * DEMO-SHELL ONLY. Session “buffer size” control (Ableton-ish + headroom).
 *
 * Manual sizes: 128/256/512/1024/2048/4096. Ableton on this machine runs CoreAudio ·
 * 500R8 · 48 kHz · buffer 128 (~9 ms overall). Chrome Web Audio cannot set that device
 * buffer — we only get `latencyHint` at AudioContext construction plus ScriptProcessor
 * callback quanta. Spec rejects 128 (min 256); preferred 128 → SP 256.
 *
 * Auto-adapt steps one size at a time: up on xrun/load, down after sustained calm.
 */

export const DEMO_SHELL_SP_BUFFERS = [128, 256, 512, 1024, 2048, 4096] as const;
export type DemoShellSpBuffer = (typeof DEMO_SHELL_SP_BUFFERS)[number];

/** Default after the ~10-track silence dig (256 starved; 1024 was the safe floor). */
export const DEMO_SHELL_SP_BUFFER: DemoShellSpBuffer = 1024;

const STORAGE_KEY = 'ozo-demo-shell-session-sp-buffer';
const AUTO_KEY = 'ozo-demo-shell-session-sp-buffer-auto';

export function normalizeSpBuffer(n: number): DemoShellSpBuffer {
  const allowed = DEMO_SHELL_SP_BUFFERS as readonly number[];
  if (allowed.includes(n)) return n as DemoShellSpBuffer;
  let best: DemoShellSpBuffer = DEMO_SHELL_SP_BUFFER;
  let bestDist = Infinity;
  for (const v of DEMO_SHELL_SP_BUFFERS) {
    const d = Math.abs(v - n);
    if (d < bestDist) {
      best = v;
      bestDist = d;
    }
  }
  return best;
}

export function nextSpBufferUp(current: number): DemoShellSpBuffer {
  const cur = normalizeSpBuffer(current);
  const idx = DEMO_SHELL_SP_BUFFERS.indexOf(cur);
  return DEMO_SHELL_SP_BUFFERS[Math.min(DEMO_SHELL_SP_BUFFERS.length - 1, idx + 1)]!;
}

export function nextSpBufferDown(current: number): DemoShellSpBuffer {
  const cur = normalizeSpBuffer(current);
  const idx = DEMO_SHELL_SP_BUFFERS.indexOf(cur);
  return DEMO_SHELL_SP_BUFFERS[Math.max(0, idx - 1)]!;
}

/**
 * Legal ScriptProcessor bufferSize. Spec: 256…16384 powers of two — not 128.
 * Preferred 128 maps to 256 (closest Chrome will take).
 */
export function spBufferForNode(
  preferred: number,
): 256 | 512 | 1024 | 2048 | 4096 | 8192 | 16384 {
  const p = normalizeSpBuffer(preferred);
  if (p <= 256) return 256;
  if (p <= 512) return 512;
  if (p <= 1024) return 1024;
  if (p <= 2048) return 2048;
  return 4096;
}

/** Target latency (seconds) for `new AudioContext({ latencyHint })`. */
export function audioContextLatencyHint(preferred: number, sampleRate = 48000): number {
  const p = normalizeSpBuffer(preferred);
  const sr = sampleRate > 0 ? sampleRate : 48000;
  return p / sr;
}

export function loadSpBuffer(): DemoShellSpBuffer {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw == null) return DEMO_SHELL_SP_BUFFER;
    return normalizeSpBuffer(Number(raw));
  } catch {
    return DEMO_SHELL_SP_BUFFER;
  }
}

export function saveSpBuffer(size: DemoShellSpBuffer): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(size));
  } catch {
    /* */
  }
}

/** Default auto on — silence dig showed fixed 256 failing under load. */
export function loadSpBufferAuto(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_KEY);
    if (raw == null) return true;
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

export function saveSpBufferAuto(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, on ? '1' : '0');
  } catch {
    /* */
  }
}

/** Quantum length in ms for a buffer at a sample rate. */
export function spBufferMs(size: number, sampleRate: number): number {
  if (!(sampleRate > 0)) return 0;
  return Math.round((size / sampleRate) * 1000 * 10) / 10;
}

/** Load above this → step up one size. */
export const ADAPT_LOAD_UP = 1.25;
/** Sustained load below this → allow step down. */
export const ADAPT_LOAD_DOWN = 0.8;
/** Stable ticks (~250 ms) before stepping down. */
export const ADAPT_STABLE_TICKS = 12;
/** Cooldown after an up step (ticks). */
export const ADAPT_COOLDOWN_UP = 4;
/** Cooldown after a down step (ticks) — slower recover toward low latency. */
export const ADAPT_COOLDOWN_DOWN = 10;

export type AdaptReason = 'xrun' | 'load-high' | 'stable-down' | 'hold' | 'cooldown';

export interface AdaptInput {
  current: number;
  audioLoad: number | null;
  /** New callback drops since previous tick. */
  callbackDropsDelta: number;
  stableTicks: number;
  cooldownTicks: number;
}

export interface AdaptOutput {
  next: DemoShellSpBuffer;
  changed: boolean;
  reason: AdaptReason;
  stableTicks: number;
  cooldownTicks: number;
}

/**
 * One tick of smooth buffer auto-adapt: at most one size step, with hysteresis.
 * Pure — caller applies `next` via setBufferSize when `changed`.
 */
export function decideBufferAdapt(input: AdaptInput): AdaptOutput {
  const current = normalizeSpBuffer(input.current);
  let { stableTicks, cooldownTicks } = input;

  if (cooldownTicks > 0) {
    return {
      next: current,
      changed: false,
      reason: 'cooldown',
      stableTicks: 0,
      cooldownTicks: cooldownTicks - 1,
    };
  }

  const load = input.audioLoad;
  const xrun = input.callbackDropsDelta > 0;
  const high = load != null && load >= ADAPT_LOAD_UP;

  if (xrun || high) {
    const next = nextSpBufferUp(current);
    if (next !== current) {
      return {
        next,
        changed: true,
        reason: xrun ? 'xrun' : 'load-high',
        stableTicks: 0,
        cooldownTicks: ADAPT_COOLDOWN_UP,
      };
    }
    return {
      next: current,
      changed: false,
      reason: 'hold',
      stableTicks: 0,
      cooldownTicks: ADAPT_COOLDOWN_UP,
    };
  }

  const calm =
    input.callbackDropsDelta === 0 && (load == null || load <= ADAPT_LOAD_DOWN);
  if (calm) {
    stableTicks += 1;
    if (stableTicks >= ADAPT_STABLE_TICKS) {
      const next = nextSpBufferDown(current);
      if (next !== current) {
        return {
          next,
          changed: true,
          reason: 'stable-down',
          stableTicks: 0,
          cooldownTicks: ADAPT_COOLDOWN_DOWN,
        };
      }
    }
    return {
      next: current,
      changed: false,
      reason: 'hold',
      stableTicks,
      cooldownTicks: 0,
    };
  }

  // Mid-band load: neither raise nor accumulate stability.
  return {
    next: current,
    changed: false,
    reason: 'hold',
    stableTicks: 0,
    cooldownTicks: 0,
  };
}
