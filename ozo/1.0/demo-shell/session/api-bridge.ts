/**
 * Tauri event bridge: Rust loopback HTTP ↔ Session controller.
 * No-ops outside Tauri (dynamic import so Vite browser demo stays clean).
 */
import {
  getStatus,
  onStatus,
  runCommand,
  type SessionCommand,
  type SessionStatus,
} from './controller';

const CMD = 'session-api-cmd';
const REPLY = 'session-api-reply';
const EVENT = 'session-api-event';

interface CmdPayload {
  id: number;
  op: SessionCommand['op'];
  barsPerScene?: number;
  count?: number;
  index?: number;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function startSessionApiBridge(): Promise<() => void> {
  if (!isTauri()) {
    (window as unknown as { __ozoSession?: unknown }).__ozoSession = {
      getStatus,
      runCommand,
    };
    return () => {
      try {
        delete (window as unknown as { __ozoSession?: unknown }).__ozoSession;
      } catch {
        /* */
      }
    };
  }

  const { emit, listen } = await import('@tauri-apps/api/event');
  const unsubs: Array<() => void> = [];
  unsubs.push(
    await listen<CmdPayload>(CMD, (ev) => {
      void (async () => {
        const p = ev.payload;
        try {
          const cmd = toCommand(p);
          const result = await runCommand(cmd);
          await emit(REPLY, { id: p.id, ...result });
        } catch (e) {
          await emit(REPLY, {
            id: p.id,
            ok: false,
            error: e instanceof Error ? e.message : String(e),
            status: getStatus(),
          });
        }
      })();
    }),
  );

  const offStatus = onStatus((status: SessionStatus) => {
    void emit(EVENT, { status });
  });

  (window as unknown as { __ozoSession?: unknown }).__ozoSession = {
    getStatus,
    runCommand,
  };

  return () => {
    offStatus();
    for (const u of unsubs) u();
    try {
      delete (window as unknown as { __ozoSession?: unknown }).__ozoSession;
    } catch {
      /* */
    }
  };
}

function toCommand(p: CmdPayload): SessionCommand {
  switch (p.op) {
    case 'status':
      return { op: 'status' };
    case 'resume':
      return { op: 'resume' };
    case 'stop':
      return { op: 'stop' };
    case 'play':
      return { op: 'play', barsPerScene: p.barsPerScene };
    case 'build':
      return { op: 'build', count: p.count };
    case 'scene':
      return { op: 'scene', index: p.index ?? 0 };
    case 'advance':
      return { op: 'advance' };
    default:
      throw new Error(`unknown op ${String(p.op)}`);
  }
}
