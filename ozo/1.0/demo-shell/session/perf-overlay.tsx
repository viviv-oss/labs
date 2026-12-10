/**
 * DEMO-SHELL ONLY. Draggable nerd-stats overlay for durable session.
 * Shows track count, MIDI ring drops, callback/CPU load, buffer latency, optional meter; JSON export.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { spBufferMs } from '../script-processor-buffer';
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

function fmtReduction(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)} dB`;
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
      const latest = mon.latest;
      setLive(latest);
      if (latest) session.bufferAdapt.onSample(latest);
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

  const [adapt, setAdapt] = useState(session.bufferAdapt.status);
  useEffect(() => session.bufferAdapt.onStatus(setAdapt), [session]);

  const row = live;
  const preferred = row?.bufferSize ?? session.bufferSize;
  const spSize = row?.spBufferSize ?? session.spBufferSize;
  const bufMs = row?.bufferMs ?? spBufferMs(preferred, session.ctx.sampleRate);
  const spMs = spBufferMs(spSize, session.ctx.sampleRate);
  const baseMs = row?.baseLatencyMs;
  const outMs = row?.outputLatencyMs;
  const overallMs =
    baseMs != null && outMs != null ? Math.round((baseMs + outMs) * 10) / 10 : null;
  const adaptLabel = !adapt.enabled
    ? 'off'
    : adapt.lastReason === 'xrun' || adapt.lastReason === 'load-high'
      ? `↑ ${adapt.lastReason}`
      : adapt.lastReason === 'stable-down'
        ? '↓ stable'
        : adapt.lastReason === 'cooldown'
          ? 'cooldown'
          : 'auto';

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
            <dd title="Preferred Ableton-ish size · quantum ms">
              {preferred} · {bufMs} ms
            </dd>
            <dt>adapt</dt>
            <dd title="Auto steps one size: up on xrun/load, down when stable">{adaptLabel}</dd>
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
            <dd>{monRef.current?.samples.length ?? 0}</dd>
          </dl>
          <p className="sv-perf-note">
            Chrome Web Audio can&apos;t set the CoreAudio device buffer like Ableton (500R8 · 128 ·
            ~9 ms). Auto steps 128…4096. * = preferred 128 clamped to SP 256.
          </p>
        </>
      )}
    </aside>
  );
}
