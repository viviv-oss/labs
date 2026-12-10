import { describe, expect, test } from 'bun:test';
import {
  ADAPT_COOLDOWN_UP,
  ADAPT_STABLE_TICKS,
  DEMO_SHELL_SP_BUFFER,
  DEMO_SHELL_SP_BUFFERS,
  audioContextLatencyHint,
  decideBufferAdapt,
  nextSpBufferDown,
  nextSpBufferUp,
  normalizeSpBuffer,
  spBufferForNode,
  spBufferMs,
} from './script-processor-buffer';

describe('demo-shell buffer sizes (Ableton-ish + headroom)', () => {
  test('exposes 128…4096', () => {
    expect([...DEMO_SHELL_SP_BUFFERS]).toEqual([128, 256, 512, 1024, 2048, 4096]);
    expect(DEMO_SHELL_SP_BUFFER).toBe(1024);
  });

  test('128 clamps ScriptProcessor to 256 (Chrome/spec); 2048/4096 pass through', () => {
    expect(spBufferForNode(128)).toBe(256);
    expect(spBufferForNode(256)).toBe(256);
    expect(spBufferForNode(512)).toBe(512);
    expect(spBufferForNode(1024)).toBe(1024);
    expect(spBufferForNode(2048)).toBe(2048);
    expect(spBufferForNode(4096)).toBe(4096);
  });

  test('latency ms at 48 kHz matches Ableton-ish quantum math', () => {
    expect(spBufferMs(128, 48000)).toBeCloseTo(2.7, 1);
    expect(spBufferMs(256, 48000)).toBeCloseTo(5.3, 1);
    expect(spBufferMs(512, 48000)).toBeCloseTo(10.7, 1);
    expect(spBufferMs(1024, 48000)).toBeCloseTo(21.3, 1);
    expect(spBufferMs(2048, 48000)).toBeCloseTo(42.7, 1);
  });

  test('AudioContext latencyHint is preferred/sr seconds', () => {
    expect(audioContextLatencyHint(128, 48000)).toBeCloseTo(128 / 48000, 8);
    expect(normalizeSpBuffer(200)).toBe(256);
    expect(normalizeSpBuffer(3000)).toBe(2048);
  });

  test('step helpers move one size', () => {
    expect(nextSpBufferUp(1024)).toBe(2048);
    expect(nextSpBufferUp(4096)).toBe(4096);
    expect(nextSpBufferDown(1024)).toBe(512);
    expect(nextSpBufferDown(128)).toBe(128);
  });
});

describe('buffer auto-adapt', () => {
  test('steps up on xrun or high load', () => {
    const xrun = decideBufferAdapt({
      current: 1024,
      audioLoad: 0.5,
      callbackDropsDelta: 2,
      stableTicks: 5,
      cooldownTicks: 0,
    });
    expect(xrun.changed).toBe(true);
    expect(xrun.next).toBe(2048);
    expect(xrun.reason).toBe('xrun');
    expect(xrun.cooldownTicks).toBe(ADAPT_COOLDOWN_UP);

    const load = decideBufferAdapt({
      current: 512,
      audioLoad: 1.4,
      callbackDropsDelta: 0,
      stableTicks: 0,
      cooldownTicks: 0,
    });
    expect(load.changed).toBe(true);
    expect(load.next).toBe(1024);
    expect(load.reason).toBe('load-high');
  });

  test('holds during cooldown then can move again', () => {
    const hold = decideBufferAdapt({
      current: 1024,
      audioLoad: 2,
      callbackDropsDelta: 5,
      stableTicks: 0,
      cooldownTicks: 2,
    });
    expect(hold.changed).toBe(false);
    expect(hold.reason).toBe('cooldown');
    expect(hold.cooldownTicks).toBe(1);
  });

  test('steps down only after sustained calm', () => {
    let stable = 0;
    let cooldown = 0;
    let current = 1024;
    for (let i = 0; i < ADAPT_STABLE_TICKS - 1; i++) {
      const tick = decideBufferAdapt({
        current,
        audioLoad: 0.5,
        callbackDropsDelta: 0,
        stableTicks: stable,
        cooldownTicks: cooldown,
      });
      expect(tick.changed).toBe(false);
      stable = tick.stableTicks;
      cooldown = tick.cooldownTicks;
    }
    const down = decideBufferAdapt({
      current,
      audioLoad: 0.5,
      callbackDropsDelta: 0,
      stableTicks: stable,
      cooldownTicks: cooldown,
    });
    expect(down.changed).toBe(true);
    expect(down.next).toBe(512);
    expect(down.reason).toBe('stable-down');
  });
});
