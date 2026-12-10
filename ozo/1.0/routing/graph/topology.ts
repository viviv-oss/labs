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

  // Cycle check on main outs (sends may form diamonds; main path must be DAG into master).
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
