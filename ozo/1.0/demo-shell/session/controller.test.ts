import { describe, expect, test } from 'bun:test';
import { getStatus, runCommand } from './controller';

describe('session controller (unbound)', () => {
  test('status ready=false before bind', () => {
    const s = getStatus();
    expect(s.ready).toBe(false);
    expect(s.trackCount).toBe(0);
  });

  test('runCommand status ok', async () => {
    const r = await runCommand({ op: 'status' });
    expect(r.ok).toBe(true);
    expect((r.status as { ready: boolean }).ready).toBe(false);
  });

  test('play without session throws via runCommand', async () => {
    const r = await runCommand({ op: 'play' }).catch((e: Error) => ({
      ok: false,
      error: e.message,
    }));
    // runCommand throws — catch shape
    expect(r).toEqual({ ok: false, error: 'session not ready' });
  });
});
