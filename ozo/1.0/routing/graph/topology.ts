/**
 * Topology validation for gates 0–3 (architecture/pipeline.md).
 * Schema-only — no Web Audio, no UI.
 */
import {
  acceptsInputPath,
  busLocked,
  isTrackType,
  type TrackSpec,
  type TrackType,
} from './types';

export interface TopologyIssue {
  code: string;
  trackId?: string;
  detail: string;
}

/** Minimal default skeleton used by gate tests (not a product bus clone). */
export const CORE_SKELETON: readonly TrackSpec[] = [
  { id: 'bus:drums', type: 'bus', lock: true, out: 'master', gain: 1 },
  { id: 'bus:music', type: 'bus', lock: false, out: 'master', gain: 1 },
  { id: 'return:reverb', type: 'return', out: 'master', gain: 0.8 },
  { id: 'return:delay', type: 'return', out: 'master', gain: 0.8 },
  { id: 'master', type: 'master', out: null, gain: 0.85 },
] as const;

/**
 * Track ids ordered so each runs after everything that feeds it, by main out or send.
 * `looped` lists tracks in, or fed by, a loop; they have no valid order.
 */
export function routingOrder(tracks: readonly TrackSpec[]): { order: string[]; looped: string[] } {
  const waiting = new Map(tracks.map((t) => [t.id, 0]));
  const targets = new Map(
    tracks.map((t) => [
      t.id,
      [...(t.out == null ? [] : [t.out]), ...(t.sends ?? []).map((s) => s.target)].filter((id) => waiting.has(id)),
    ]),
  );
  for (const ids of targets.values()) for (const id of ids) waiting.set(id, waiting.get(id)! + 1);

  const order = tracks.filter((t) => waiting.get(t.id) === 0).map((t) => t.id);
  for (let i = 0; i < order.length; i++) {
    for (const id of targets.get(order[i]!)!) {
      const left = waiting.get(id)! - 1;
      waiting.set(id, left);
      if (left === 0) order.push(id);
    }
  }
  const done = new Set(order);
  return { order, looped: tracks.filter((t) => !done.has(t.id)).map((t) => t.id) };
}

export function validateTopology(tracks: readonly TrackSpec[]): TopologyIssue[] {
  const issues: TopologyIssue[] = [];
  const byId = new Map<string, TrackSpec>();

  for (const t of tracks) {
    if (!isTrackType(t.type)) {
      issues.push({ code: 'bad-type', trackId: t.id, detail: `unknown type ${String(t.type)}` });
      continue;
    }
    if (byId.has(t.id)) {
      issues.push({ code: 'dup-id', trackId: t.id, detail: 'duplicate track id' });
    }
    byId.set(t.id, t);

    if (t.type !== 'bus' && t.lock) {
      issues.push({
        code: 'lock-on-non-bus',
        trackId: t.id,
        detail: 'lock is only meaningful on type === bus',
      });
    }
    if (t.type === 'master' && t.out != null) {
      issues.push({ code: 'master-out', trackId: t.id, detail: 'master.out must be null' });
    }
    if (t.type !== 'master' && (t.out == null || t.out === '')) {
      issues.push({ code: 'missing-out', trackId: t.id, detail: 'non-master tracks need out' });
    }
  }

  const masters = tracks.filter((t) => t.type === 'master');
  if (masters.length !== 1) {
    issues.push({
      code: 'master-count',
      detail: `expected exactly one master, got ${masters.length}`,
    });
  }

  for (const t of tracks) {
    if (t.out != null && !byId.has(t.out)) {
      issues.push({ code: 'dangling-out', trackId: t.id, detail: `out ${t.out} missing` });
    }
    for (const s of t.sends ?? []) {
      if (!byId.has(s.target)) {
        issues.push({
          code: 'dangling-send',
          trackId: t.id,
          detail: `send target ${s.target} missing`,
        });
      }
      if (s.target === t.id) {
        issues.push({
          code: 'send-self',
          trackId: t.id,
          detail: 'send target must not be self',
        });
      }
    }
  }

  // Cycle check on main outs, then on the whole graph. Sends may meet again downstream, but not loop.
  for (const t of tracks) {
    if (t.type === 'master') continue;
    const seen = new Set<string>();
    let cur: string | null = t.id;
    while (cur) {
      if (seen.has(cur)) {
        issues.push({ code: 'cycle', trackId: t.id, detail: `main-out cycle at ${cur}` });
        break;
      }
      seen.add(cur);
      const node = byId.get(cur);
      cur = node?.out ?? null;
    }
  }

  // Skip when a main-out or self-send loop was already reported: it is the same loop.
  if (!issues.some((i) => i.code === 'cycle' || i.code === 'send-self')) {
    const { looped } = routingOrder(tracks);
    if (looped.length) {
      issues.push({ code: 'send-cycle', detail: `sends loop back, reaching: ${looped.join(', ')}` });
    }
  }

  return issues;
}

export function typesPresent(tracks: readonly TrackSpec[]): TrackType[] {
  return [...new Set(tracks.map((t) => t.type))].sort() as TrackType[];
}

export function lockedBuses(tracks: readonly TrackSpec[]): TrackSpec[] {
  return tracks.filter(busLocked);
}

export function inputPathAllowed(tracks: readonly TrackSpec[], id: string): boolean {
  const t = tracks.find((x) => x.id === id);
  if (!t) return false;
  return acceptsInputPath(t);
}
