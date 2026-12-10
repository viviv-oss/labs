/**
 * DEMO-SHELL ONLY. Draggable nerd-stats overlay for durable session.
 * Shows track count, MIDI ring drops, callback/CPU load, optional meter; JSON export.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  loadOverlayPos,
  saveOverlayPos,
  SessionPerfMonitor,
  type SessionPerfSample,
} from './perf-monitor';
import type { LiveSession } from './session';

function fmtLoad(v: number | null): string {
  if (v == null) return '—';
  return `${v.toFixed(2)}×`;
}

function fmtMs(v: number | null): string {
  if (v == null) return '—';
  return `${v.toFixed(1)} ms`;
}

function fmtPeak(v: number | null): string {
  if (v == null || v <= 0.0001) return '-inf';
  return `${(20 * Math.log10(v)).toFixed(1)} dB`;
}

export function SessionPerfOverlay({ session }: { session: LiveSession }) {
  const [live, setLive] = useState<SessionPerfSample | null>(null);
  const [pos, setPos] = useState(loadOverlayPos);
  const [collapsed, setCollapsed] = useState(false);
  const monRef = useRef<SessionPerfMonitor | null>(null);
  const drag = useRef<{ ox: number; oy: number; sx: number; sy: number } | null>(null);

  useEffect(() => {
    const mon = new SessionPerfMonitor(
      session.ctx,
      session.pipe,
      () => session.tracks.length,
      () => session.graph.master.meter,
    );
    monRef.current = mon;
    mon.start();
    const id = window.setInterval(() => setLive(mon.latest), 250);
    return () => {
      window.clearInterval(id);
      mon.stop();
      monRef.current = null;
    };
  }, [session]);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { ox: e.clientX, oy: e.clientY, sx: pos.x, sy: pos.y };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const next = {
      x: Math.max(0, d.sx + (e.clientX - d.ox)),
      y: Math.max(0, d.sy + (e.clientY - d.oy)),
    };
    setPos(next);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* */
    }
    setPos((p) => {
      saveOverlayPos(p);
      return p;
    });
  };

  const row = live;

  return (
    <aside
      className={`sv-perf ${collapsed ? 'sv-perf-collapsed' : ''}`}
      data-demo-shell-only="true"
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <header className="sv-perf-head" title="drag to move">
        <span>perf</span>
        <div className="sv-perf-actions">
          <button
            type="button"
            onClick={() => monRef.current?.download()}
            title="Download JSON run log"
          >
            export
          </button>
          <button
            type="button"
            onClick={() => {
              monRef.current?.clearSamples();
              setLive(monRef.current?.latest ?? null);
            }}
            title="Clear recorded samples"
          >
            clear
          </button>
          <button type="button" onClick={() => setCollapsed((c) => !c)}>
            {collapsed ? '▸' : '▾'}
          </button>
        </div>
      </header>
      {!collapsed && (
        <dl className="sv-perf-grid">
          <dt>tracks</dt>
          <dd>{row?.tracks ?? '—'}</dd>
          <dt>MIDI drop</dt>
          <dd className={row && row.midiDropped > 0 ? 'warn' : undefined}>
            {row?.midiDropped ?? '—'}
          </dd>
          <dt>audio load</dt>
          <dd className={row && row.audioLoad != null && row.audioLoad > 1.2 ? 'warn' : undefined}>
            {fmtLoad(row?.audioLoad ?? null)}
          </dd>
          <dt>callback</dt>
          <dd>{fmtMs(row?.callbackMs ?? null)}</dd>
          <dt>cb drops</dt>
          <dd className={row && row.callbackDrops > 0 ? 'warn' : undefined}>
            {row?.callbackDrops ?? '—'}
          </dd>
          <dt>master</dt>
          <dd>{fmtPeak(row?.masterPeak ?? null)}</dd>
          <dt>ctx</dt>
          <dd>{row?.ctxState ?? '—'}</dd>
          <dt>samples</dt>
          <dd>{monRef.current?.samples.length ?? 0}</dd>
        </dl>
      )}
    </aside>
  );
}
