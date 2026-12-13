/**
 * DEMO-SHELL ONLY. Session perf monitor: dock under the top bar, or float/drag.
 * Shows track count, MIDI ring drops, callback/CPU load, buffer latency; JSON export.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { spBufferMs } from '../script-processor-buffer';
import {
  loadOverlayPos,
  loadPerfPlacement,
  saveOverlayPos,
  savePerfPlacement,
  SessionPerfMonitor,
  type PerfPlacement,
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

function fmtReduction(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)} dB`;
}

function PerfStats({
  row,
  preferred,
  spSize,
  bufMs,
  spMs,
  baseMs,
  outMs,
  overallMs,
  sampleCount,
}: {
  row: SessionPerfSample | null;
  preferred: number;
  spSize: number;
  bufMs: number;
  spMs: number;
  baseMs: number | null;
  outMs: number | null;
  overallMs: number | null;
  sampleCount: number;
}) {
  return (
    <>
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
        <dt>buffer</dt>
        <dd title="Preferred size · quantum ms">
          {preferred} · {bufMs} ms
        </dd>
        <dt>SP</dt>
        <dd title="Effective ScriptProcessor size (Chrome min 256)">
          {spSize} · {spMs} ms
          {preferred < spSize ? ' *' : ''}
        </dd>
        <dt>base/out</dt>
        <dd title="AudioContext baseLatency + outputLatency (Chrome-chosen device path)">
          {fmtMs(baseMs)} / {fmtMs(outMs)}
        </dd>
        <dt>overall</dt>
        <dd title="base + output (not Ableton's ~9 ms CoreAudio figure)">{fmtMs(overallMs)}</dd>
        <dt>master</dt>
        <dd>{fmtPeak(row?.masterPeak ?? null)}</dd>
        <dt>limiter</dt>
        <dd
          className={
            row && row.limiterReductionDb != null && row.limiterReductionDb < -6
              ? 'warn'
              : undefined
          }
        >
          {fmtReduction(row?.limiterReductionDb ?? null)}
        </dd>
        <dt>ctx</dt>
        <dd>{row?.ctxState ?? '—'}</dd>
        <dt>samples</dt>
        <dd>{sampleCount}</dd>
      </dl>
      <p className="sv-perf-note">
        Chrome Web Audio can&apos;t set the CoreAudio device buffer (500R8 · 128 · ~9 ms).
        * = preferred 128 clamped to SP 256.
      </p>
    </>
  );
}

export function SessionPerfOverlay({ session }: { session: LiveSession }) {
  const [live, setLive] = useState<SessionPerfSample | null>(null);
  const [pos, setPos] = useState(loadOverlayPos);
  const [placement, setPlacement] = useState<PerfPlacement>(loadPerfPlacement);
  const [collapsed, setCollapsed] = useState(false);
  const monRef = useRef<SessionPerfMonitor | null>(null);
  const drag = useRef<{ ox: number; oy: number; sx: number; sy: number } | null>(null);

  useEffect(() => {
    const mon = new SessionPerfMonitor(
      session.ctx,
      session.pipe,
      () => session.tracks.length,
      () => session.graph.master.meter,
      {
        bufferSize: session.bufferSize,
        getLimiterReductionDb: () => {
          const r = session.graph.master.limiter.reduction;
          return typeof r === 'number' ? r : null;
        },
      },
    );
    monRef.current = mon;
    mon.start();
    const id = window.setInterval(() => {
      setLive(mon.latest);
    }, 250);
    const unsub = session.onBufferSizeChange((size) => {
      mon.setBufferSize(size);
    });
    return () => {
      window.clearInterval(id);
      unsub();
      mon.stop();
      monRef.current = null;
    };
  }, [session]);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (placement !== 'float') return;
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

  const togglePlacement = () => {
    setPlacement((cur) => {
      const next: PerfPlacement = cur === 'dock' ? 'float' : 'dock';
      savePerfPlacement(next);
      return next;
    });
  };

  const row = live;
  const preferred = row?.bufferSize ?? session.bufferSize;
  const spSize = row?.spBufferSize ?? session.spBufferSize;
  const bufMs = row?.bufferMs ?? spBufferMs(preferred, session.ctx.sampleRate);
  const spMs = spBufferMs(spSize, session.ctx.sampleRate);
  const baseMs = row?.baseLatencyMs ?? null;
  const outMs = row?.outputLatencyMs ?? null;
  const overallMs =
    baseMs != null && outMs != null ? Math.round((baseMs + outMs) * 10) / 10 : null;
  const sampleCount = monRef.current?.samples.length ?? 0;
  const docked = placement === 'dock';

  return (
    <aside
      className={`sv-perf ${collapsed ? 'sv-perf-collapsed' : ''} ${docked ? 'sv-perf-dock' : 'sv-perf-float'}`}
      data-demo-shell-only="true"
      data-placement={placement}
      style={docked ? undefined : { left: pos.x, top: pos.y }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <header className="sv-perf-head" title={docked ? 'docked under top bar' : 'drag to move'}>
        <span>perf</span>
        <div className="sv-perf-actions">
          <button
            type="button"
            onClick={togglePlacement}
            title={docked ? 'Undock to floating overlay' : 'Dock under the session top bar'}
          >
            {docked ? 'float' : 'dock'}
          </button>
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
        <PerfStats
          row={row}
          preferred={preferred}
          spSize={spSize}
          bufMs={bufMs}
          spMs={spMs}
          baseMs={baseMs}
          outMs={outMs}
          overallMs={overallMs}
          sampleCount={sampleCount}
        />
      )}
    </aside>
  );
}
