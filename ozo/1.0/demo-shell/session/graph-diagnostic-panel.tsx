/**
 * Read-only audio-graph diagnostic (OZO-121).
 * Renders the five holders. Does not stop, disconnect, or dispose.
 */
import { useEffect, useRef, useState } from 'react';
import { PolyEngine } from '../../engines/synths/engine/poly';
import type { LaunchState } from './launcher';
import type { LiveSession } from './session';
import { markHolder, type HolderMark } from './graph-diagnostic';

interface Row {
  sourceId: string;
  engine: string;
  poly: boolean;
  live: string;
  pans: string;
  master: string;
  strip: string;
  route: string;
  marks: Record<'live' | 'pans' | 'master' | 'strip' | 'route', HolderMark>;
}

function cell(mark: HolderMark, text: string): string {
  return `${text} · ${mark}`;
}

function readRows(
  session: LiveSession,
  transportRunning: boolean,
  played: ReadonlySet<string>,
): Row[] {
  const playing = new Set(Object.keys(session.launcher.state.playing));
  const routeIds = new Set(session.pipe.route.sourceIds());
  const ids = new Set<string>([
    ...session.sources.map((s) => s.def.sourceId),
    ...session.graph.sources.keys(),
    ...routeIds,
  ]);
  const rows: Row[] = [];
  for (const sourceId of ids) {
    const runtime = session.sources.find((s) => s.def.sourceId === sourceId);
    const engine = runtime?.engine;
    const poly = engine instanceof PolyEngine ? engine.holderSnapshot() : null;
    const strip = session.graph.sources.get(sourceId);
    const sourcePlaying = playing.has(sourceId);
    const playedThisSource = played.has(sourceId);
    const idleHost = session.idleHosts.has(sourceId);
    const base = { transportRunning, sourcePlaying, playedThisSource, idleHost };
    const livePresent = (poly?.liveOccupied ?? 0) > 0;
    const pansPresent = (poly?.pans ?? 0) > 0;
    const masterPresent = poly?.master != null;
    const stripPresent = strip != null;
    const routePresent = routeIds.has(sourceId);
    const marks = {
      live: markHolder({ ...base, present: livePresent, idleHost: idleHost && !livePresent }),
      pans: markHolder({ ...base, present: pansPresent }),
      master: markHolder({ ...base, present: masterPresent }),
      strip: markHolder({ ...base, present: stripPresent }),
      route: markHolder({ ...base, present: routePresent }),
    };
    const masterText = poly?.master
      ? `input ${poly.master.input ? 'yes' : 'no'} · limiter ${poly.master.limiter ? 'yes' : 'no'} · analyser ${poly.master.analyser ? 'yes' : 'no'}`
      : 'none';
    const stripText = strip
      ? `muteSolo ${strip.muteSolo.gain.value.toFixed(2)} · fader ${strip.fader.gain.value.toFixed(2)} · meter yes`
      : 'none';
    rows.push({
      sourceId,
      engine: engine ? `${engine.name} (${engine.id})` : 'missing runtime',
      poly: poly != null,
      live: poly ? `${poly.liveOccupied}/${poly.liveSlots}` : 'n/a',
      pans: poly ? String(poly.pans) : 'n/a',
      master: masterText,
      strip: stripText,
      route: routePresent ? 'registered' : 'absent',
      marks,
    });
  }
  rows.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  return rows;
}

export function GraphDiagnostic(props: { session: LiveSession; launch: LaunchState }) {
  const { session, launch } = props;
  const played = useRef(new Set<string>());
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    const pull = () => {
      const state = session.launcher.state;
      if (state.running) {
        for (const id of Object.keys(state.playing)) played.current.add(id);
      }
      setRows(readRows(session, state.running, played.current));
    };
    pull();
    const id = window.setInterval(pull, 200);
    return () => window.clearInterval(id);
  }, [session]);

  const running = launch.running;
  return (
    <aside className="sv-graph-diag" aria-label="Audio graph diagnostic">
      <header>
        <strong>Audio graph</strong>
        <span>{running ? 'transport running' : 'transport stopped'}</span>
      </header>
      <p>
        Read-only. active = playing and still held. orphaned = stopped after play, holder still
        has the node. held = present, not played yet. clear = empty, or a silent re-host after
        global stop. Not a teardown control.
      </p>
      <table>
        <thead>
          <tr>
            <th>source</th>
            <th>PolyEngine.live</th>
            <th>PolyEngine.pans</th>
            <th>PolyEngine.master</th>
            <th>SourceStrip</th>
            <th>ChannelRoute.byId</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.sourceId}>
              <td>
                <div>{row.sourceId}</div>
                <div className="sv-graph-diag-meta">
                  {row.engine}
                  {row.poly ? '' : ' · not a PolyEngine'}
                  {session.sources.some((s) => s.def.sourceId === row.sourceId)
                    ? ' · LiveSession.sources'
                    : ' · missing from LiveSession.sources'}
                </div>
              </td>
              <td className={`sv-graph-mark ${row.marks.live}`}>{cell(row.marks.live, row.live)}</td>
              <td className={`sv-graph-mark ${row.marks.pans}`}>{cell(row.marks.pans, row.pans)}</td>
              <td className={`sv-graph-mark ${row.marks.master}`}>
                {cell(row.marks.master, row.master)}
              </td>
              <td className={`sv-graph-mark ${row.marks.strip}`}>{cell(row.marks.strip, row.strip)}</td>
              <td className={`sv-graph-mark ${row.marks.route}`}>
                {cell(row.marks.route, row.route)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </aside>
  );
}
