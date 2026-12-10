// tumut's signature visuals, all drawn from the kit's own numbers (nothing is a fixed picture): the tail sparkline on a
// lane, the stereo stage, the anatomy of one hit (rendered offline from the real voice core) and the swing and weight
// ruler. Every handle is also a keyboard control (a slider with a name and a value) and is mirrored by a maia-ui Param.
import { type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, useMemo, useRef } from 'react';
import { renderHit } from './hitShape';
import { fmtParam, stepWeights, swingShare, VOICE_IDS, VOICE_LABELS, VOICE_SHORT, type VoiceId } from './model';
import { PARAMS, fromUnit, toUnit, type TumutStore } from './store';

const spec = (id: string) => PARAMS.find((p) => p.id === id)!;
const val = (t: TumutStore, id: string) => t.param(id);
const unit = (t: TumutStore, id: string) => toUnit(spec(id), val(t, id));
const setUnit = (t: TumutStore, id: string, u: number) => t.setParam(id, fromUnit(spec(id), u));

/** Pointer drag on an SVG element: reports the pointer as 0..1 of the drawing (it works at any scale). */
function dragProps(fn: (fx: number, fy: number, e: RPointerEvent<SVGElement>) => void, onStart?: (e: RPointerEvent<SVGElement>) => void) {
  const at = (e: RPointerEvent<SVGElement>) => {
    const svg = e.currentTarget.ownerSVGElement ?? (e.currentTarget as unknown as SVGSVGElement);
    const r = svg.getBoundingClientRect();
    fn(Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))), Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1))), e);
  };
  return {
    onPointerDown: (e: RPointerEvent<SVGElement>) => { e.currentTarget.setPointerCapture(e.pointerId); onStart?.(e); at(e); },
    onPointerMove: (e: RPointerEvent<SVGElement>) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e); },
    onPointerUp: (e: RPointerEvent<SVGElement>) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); },
  };
}

// ---- A. the tail sparkline: length is the decay (log time to -60 dB), fill follows tone, a flat top is drive, the hook is tune ----

export function TailSpark({ t, v, w = 150, h = 26 }: { t: TumutStore; v: VoiceId; w?: number; h?: number }) {
  const d = val(t, `${v}.decay`), tone = val(t, `${v}.tone`), drive = val(t, `${v}.drive`), tune = val(t, `${v}.tune`);
  const punch = v === 'kick' ? val(t, 'kick.punch') : 0;
  const L = 10 + unit(t, `${v}.decay`) * (w - 18);
  const ceil = 3 + drive * (h * 0.45);
  const pts: string[] = [];
  for (let i = 0; i <= 40; i++) pts.push(`${(6 + (i / 40) * (L - 6)).toFixed(1)},${Math.max(ceil, 3 + (h - 6) * (1 - Math.exp(-5 * (i / 40)))).toFixed(1)}`);
  const hook = Math.max(-1, Math.min(1, tune / 24 + punch * 0.6)) * (h / 2 - 3);
  return (
    <svg className="tm-tail" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img"
      aria-label={`${VOICE_LABELS[v]} tail: decay ${fmtParam(`${v}.decay`, d)}, tone ${fmtParam(`${v}.tone`, tone)}, drive ${fmtParam(`${v}.drive`, drive)}, tune ${fmtParam(`${v}.tune`, tune)}`}>
      <path d={`M6,${h - 3} L6,${ceil} L${pts.join(' L')} L${L},${h - 3} Z`} className="tm-tail-fill" style={{ opacity: 0.25 + tone * 0.75 }} />
      <polyline points={`6,${ceil} ${pts.join(' ')}`} className="tm-tail-line" />
      {drive > 0.02 ? <line x1={6} x2={6 + (L - 6) * 0.3} y1={ceil} y2={ceil} className="tm-tail-drive" /> : null}
      <path d={`M2,${h / 2 - hook} Q4,${h / 2} 6,${ceil}`} className="tm-tail-hook" />
      <circle cx={L} cy={h - 3} r={5} className="tm-handle" {...dragProps((fx) => setUnit(t, `${v}.decay`, (fx * w - 10) / (w - 18)))}><title>Drag to change decay</title></circle>
    </svg>
  );
}

// ---- B. the stage: across is pan, toward you is level, size is decay, ring is drive, the tick is tune ----

export function Stage({ t, onOpen, reduced, w = 820, h = 300 }: { t: TumutStore; onOpen: (v: VoiceId) => void; reduced: boolean; w?: number; h?: number }) {
  const px = 44, py = 34;
  const drag = useRef<{ mode: 'move' | 'tune' | 'drive' | 'decay'; v: VoiceId } | null>(null);
  const pos = (v: VoiceId) => ({ x: px + ((val(t, `${v}.pan`) + 1) / 2) * (w - 2 * px), y: py + val(t, `${v}.level`) * (h - 2 * py) });
  const radius = (v: VoiceId) => 12 + unit(t, `${v}.decay`) * 22;
  const order = [...VOICE_IDS].sort((a, b) => (a === t.selected ? 1 : b === t.selected ? -1 : 0));
  const words = (v: VoiceId) => `${VOICE_LABELS[v]}, pan ${fmtParam(`${v}.pan`, val(t, `${v}.pan`))}, level ${fmtParam(`${v}.level`, val(t, `${v}.level`))}, tune ${fmtParam(`${v}.tune`, val(t, `${v}.tune`))}, decay ${fmtParam(`${v}.decay`, val(t, `${v}.decay`))}`;

  const tokenKeys = (v: VoiceId) => (e: KeyboardEvent<SVGElement>) => {
    const fine = e.shiftKey;
    const k = e.key;
    let handled = true;
    if (k === 'ArrowLeft') t.nudge(`${v}.pan`, -1, fine);
    else if (k === 'ArrowRight') t.nudge(`${v}.pan`, 1, fine);
    else if (k === 'ArrowUp') t.nudge(`${v}.level`, -1, fine);
    else if (k === 'ArrowDown') t.nudge(`${v}.level`, 1, fine);
    else if (k === 't' || k === 'T') t.setParam(`${v}.tune`, val(t, `${v}.tune`) + (k === 'T' ? -1 : 1));
    else if (k === 'd' || k === 'D') t.nudge(`${v}.decay`, k === 'D' ? -1 : 1, true);
    else if (k === 'Enter') onOpen(v);
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };

  return (
    <svg className="tm-stage" viewBox={`0 0 ${w} ${h}`} role="group" aria-label="Stereo stage: across is pan, toward the front is louder. Arrows move a voice, Shift for fine, T tune, D decay, Enter opens its controls">
      <rect x={px} y={py} width={w - 2 * px} height={h - 2 * py} rx={10} className="tm-stage-floor" />
      {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={px} x2={w - px} y1={py + f * (h - 2 * py)} y2={py + f * (h - 2 * py)} className="tm-grid-line" />)}
      <line x1={w / 2} x2={w / 2} y1={py} y2={h - py} className="tm-grid-line" />
      <text x={px} y={py - 12} className="tm-axis">L</text>
      <text x={w - px} y={py - 12} className="tm-axis" textAnchor="end">R</text>
      <text x={w / 2} y={py - 12} className="tm-axis" textAnchor="middle">back, quiet</text>
      <text x={w / 2} y={h - 10} className="tm-axis" textAnchor="middle">front, loud</text>
      {order.map((v) => {
        const { x, y } = pos(v);
        const r = radius(v), ring = 1.2 + val(t, `${v}.drive`) * 6, lv = val(t, `${v}.level`), on = v === t.selected;
        const a = (val(t, `${v}.tune`) / 24) * (Math.PI / 2);
        const hits = t.hits[v] ?? 0;
        return (
          <g key={v} className="tm-token" tabIndex={0} role="group" aria-label={words(v)} aria-roledescription="stage voice" data-on={on || undefined}
            data-lit={(!reduced && t.lit.has(v)) || undefined}
            onFocus={() => { if (t.selected !== v) t.select(v); }} onKeyDown={tokenKeys(v)} onDoubleClick={() => onOpen(v)}
            {...dragProps((fx, fy, e) => {
              const d = drag.current;
              if (!d) return;
              if (d.mode === 'tune') setUnit(t, `${v}.tune`, 1 - fy);
              else if (d.mode === 'drive') setUnit(t, `${v}.drive`, 1 - fy);
              else if (d.mode === 'decay') { const c = pos(v); setUnit(t, `${v}.decay`, (Math.hypot(fx * w - c.x, fy * h - c.y) - 12) / 22); }
              else { setUnit(t, `${v}.pan`, (fx * w - px) / (w - 2 * px)); setUnit(t, `${v}.level`, (fy * h - py) / (h - 2 * py)); }
              void e;
            }, (e) => {
              const svg = e.currentTarget.ownerSVGElement!;
              const rect = svg.getBoundingClientRect();
              const c = pos(v);
              const dist = Math.hypot(((e.clientX - rect.left) / rect.width) * w - c.x, ((e.clientY - rect.top) / rect.height) * h - c.y);
              drag.current = { v, mode: e.shiftKey ? 'tune' : e.altKey ? 'drive' : dist > r - 3 && dist < r + 10 && dist > 14 ? 'decay' : 'move' };
              if (t.selected !== v) t.select(v);
            })}>
            <circle cx={x} cy={y} r={Math.max(16, r + 6)} className="tm-hit" />
            <circle cx={x} cy={y} r={r} className="tm-token-body" strokeWidth={ring} />
            {on ? <circle cx={x} cy={y} r={r + ring + 4} className="tm-token-focus" /> : null}
            <line x1={x} y1={y - r} x2={x + Math.sin(a) * 9} y2={y - r - Math.cos(a) * 9} className="tm-token-tick" />
            <text x={x} y={y + 4} textAnchor="middle" className="tm-token-name" style={{ fontSize: 10 + lv * 6 }}>{VOICE_SHORT[v]}</text>
            {reduced && hits > 0 ? <text x={x} y={y + r + 13} textAnchor="middle" className="tm-axis">{hits}</text> : null}
          </g>
        );
      })}
    </svg>
  );
}

// ---- C. the anatomy of one hit ----

interface HandleProps {
  id: string; name: string; x: number; y: number; shape: 'diamond' | 'square' | 'triangle' | 'circle' | 'pill' | 'cross' | 'ring' | 'bar';
  onMove: (fx: number, fy: number) => void; t: TumutStore;
}
function Handle({ id, name, x, y, shape, onMove, t }: HandleProps) {
  const s = spec(id), v = val(t, id);
  const key = (e: KeyboardEvent<SVGElement>) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault(); e.stopPropagation();
    t.nudge(id, dir, e.shiftKey);
  };
  const shapes: Record<HandleProps['shape'], ReactNode> = {
    diamond: <polygon points={`${x},${y - 11} ${x + 11},${y} ${x},${y + 11} ${x - 11},${y}`} />,
    square: <rect x={x - 9} y={y - 9} width={18} height={18} rx={3} />,
    triangle: <polygon points={`${x},${y - 11} ${x + 11},${y + 9} ${x - 11},${y + 9}`} />,
    circle: <circle cx={x} cy={y} r={9} />,
    pill: <rect x={x - 22} y={y - 7} width={44} height={14} rx={7} />,
    cross: <path d={`M${x - 10},${y} H${x + 10} M${x},${y - 10} V${y + 10}`} strokeWidth={3} />,
    ring: <circle cx={x} cy={y} r={9} fill="none" strokeWidth={3} />,
    bar: <rect x={x - 5} y={y - 8} width={10} height={16} rx={2} />,
  };
  return (
    <g className="tm-anat-handle" tabIndex={0} role="slider" aria-label={`${name}, ${fmtParam(id, v)}`} aria-valuemin={s.min} aria-valuemax={s.max} aria-valuenow={v}
      aria-valuetext={fmtParam(id, v)} onKeyDown={key} {...dragProps((fx, fy) => onMove(fx, fy))}>
      <circle cx={x} cy={y} r={16} className="tm-hit" />
      {shapes[shape]}
    </g>
  );
}

export function HitAnatomy({ t, v, w = 620, h = 340 }: { t: TumutStore; v: VoiceId; w?: number; h?: number }) {
  const values = t.values();
  const key = [`${v}.tune`, `${v}.decay`, `${v}.tone`, `${v}.level`, `${v}.drive`, `${v}.punch`, `${v}.click`, `${v}.snap`, 'mix.drive', 'mix.crush', 'mix.model'].map((k) => values[k] ?? '').join('|');
  const shape = useMemo(() => renderHit(v, values, 220), [v, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const top = 30, amp = (h - 112) / 2, mid = top + amp;
  const X = (sec: number) => 24 + (sec / shape.seconds) * (w - 48);
  const n = shape.peaks.length;
  const scale = amp / 0.5; // half scale is 0.5 of full: the drawing shows how loud the hit really is
  const up = Array.from({ length: n }, (_, i) => `${X((i / n) * shape.seconds).toFixed(1)},${(mid - Math.min(amp, shape.max[i]! * scale)).toFixed(1)}`);
  const down = Array.from({ length: n }, (_, k) => { const i = n - 1 - k; return `${X((i / n) * shape.seconds).toFixed(1)},${(mid - Math.max(-amp, shape.min[i]! * scale)).toFixed(1)}`; });
  const d = val(t, `${v}.decay`), tune = val(t, `${v}.tune`), tone = unit(t, `${v}.tone`), drive = val(t, `${v}.drive`), pan = val(t, `${v}.pan`);
  const extra = v === 'kick' ? 'kick.click' : v === 'snare' ? 'snare.snap' : null;
  const punch = v === 'kick' ? val(t, 'kick.punch') : 0;
  const pitchBase = h - 78;
  const pitchY = (st: number) => pitchBase - ((st + 24) / 48) * 40;
  const ceilY = mid - amp * (1 - drive * 0.6);
  const lvY = mid - val(t, `${v}.level`) * amp;
  return (
    <svg className="tm-anatomy" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`${VOICE_LABELS[v]} hit, drawn from the voice itself. Each handle is a slider; arrows nudge it, Shift for fine.`}>
      <rect x={24} y={top} width={w - 48} height={2 * amp} rx={8} className="tm-stage-floor" />
      <line x1={24} x2={w - 24} y1={mid} y2={mid} className="tm-grid-line" />
      <polygon points={[...up, ...down].join(' ')} className="tm-wave" />
      <line x1={24} x2={w - 24} y1={ceilY} y2={ceilY} className="tm-ceiling" />
      {/* pitch, in its own strip: starts at tune plus punch and settles on tune */}
      <path d={`M${X(0)},${pitchY(Math.min(24, tune + punch * 24))} Q${X(shape.seconds * 0.08)},${pitchY(tune)} ${X(shape.seconds)},${pitchY(tune)}`} className="tm-pitch" />
      <text x={X(shape.seconds) - 38} y={pitchY(tune) - 12} className="tm-axis" textAnchor="end">pitch {fmtParam(`${v}.tune`, tune)}</text>
      <rect x={24 + tone * (w - 48 - 120)} y={h - 46} width={120} height={8} rx={4} className="tm-band" />
      <text x={24} y={h - 50} className="tm-axis">tone: dark to bright</text>
      <line x1={24} x2={w - 24} y1={h - 18} y2={h - 18} className="tm-grid-line" />
      <text x={24} y={h - 4} className="tm-axis">L</text>
      <text x={w - 24} y={h - 4} className="tm-axis" textAnchor="end">R · {shape.seconds.toFixed(2)} s shown</text>
      <text x={X(d) + 14} y={mid - 14} className="tm-axis">decay {fmtParam(`${v}.decay`, d)}</text>
      <text x={34} y={lvY - 14} className="tm-axis">level</text>
      {/* handles, in the order Tab reaches them: tune, punch, click or snap, tone, drive, decay, pan, level */}
      <Handle t={t} id={`${v}.tune`} name="Tune" shape="cross" x={X(shape.seconds) - 14} y={pitchY(tune)} onMove={(_, fy) => setUnit(t, `${v}.tune`, 1 - (fy * h - (pitchBase - 40)) / 40)} />
      {v === 'kick' ? <Handle t={t} id="kick.punch" name="Punch" shape="ring" x={X(0) + 14} y={pitchY(Math.min(24, tune + punch * 24))} onMove={(_, fy) => setUnit(t, 'kick.punch', (pitchY(tune) - fy * h) / 40)} /> : null}
      {extra ? <Handle t={t} id={extra} name={v === 'kick' ? 'Click' : 'Snap'} shape="bar" x={X(0) + 52} y={mid - val(t, extra) * amp} onMove={(_, fy) => setUnit(t, extra, (mid - fy * h) / amp)} /> : null}
      <Handle t={t} id={`${v}.tone`} name="Tone" shape="pill" x={24 + tone * (w - 48 - 120) + 60} y={h - 42} onMove={(fx) => setUnit(t, `${v}.tone`, (fx * w - 24 - 60) / (w - 48 - 120))} />
      <Handle t={t} id={`${v}.drive`} name="Drive" shape="triangle" x={w - 46} y={ceilY} onMove={(_, fy) => setUnit(t, `${v}.drive`, (1 - (mid - fy * h) / amp) / 0.6)} />
      <Handle t={t} id={`${v}.decay`} name="Decay" shape="diamond" x={X(d)} y={mid} onMove={(fx) => setUnit(t, `${v}.decay`, toUnit(spec(`${v}.decay`), Math.max(0.01, ((fx * w - 24) / (w - 48)) * shape.seconds)))} />
      <Handle t={t} id={`${v}.pan`} name="Pan" shape="circle" x={24 + ((pan + 1) / 2) * (w - 48)} y={h - 18} onMove={(fx) => setUnit(t, `${v}.pan`, (fx * w - 24) / (w - 48))} />
      <Handle t={t} id={`${v}.level`} name="Level" shape="square" x={40} y={lvY} onMove={(_, fy) => setUnit(t, `${v}.level`, (mid - fy * h) / amp)} />
    </svg>
  );
}

// ---- D. swing and weight ruler: each row's onset pushed by swing, a bar for what is happening there, split ticks for ratchets ----

export function WeightRuler({ t, rowH = 32, headH = 0, w = 120 }: { t: TumutStore; rowH?: number; headH?: number; w?: number }) {
  const p = t.pattern;
  const rows = stepWeights(p, (v) => val(t, `${v}.level`));
  const max = Math.max(1, ...rows.map((r) => r.weight));
  const swing = t.settings.swing;
  const heavy = rows.map((r, i) => [i, r.weight] as const).sort((a, b) => b[1] - a[1]).filter((x) => x[1] > 0).slice(0, 2).map(([i]) => i + 1);
  const push = (i: number) => swingShare(i, swing) * rowH;
  return (
    <svg className="tm-ruler" width={w} height={headH + rowH * p.length} viewBox={`0 0 ${w} ${headH + rowH * p.length}`} role="img"
      aria-label={`Swing ${Math.round(swing * 100)} percent plays every second step ${Math.round(swingShare(1, swing) * 100)} percent of a step late.${heavy.length ? ` Heaviest steps: ${heavy.join(' and ')}.` : ''}`}>
      {rows.map((r, i) => {
        const y0 = headH + i * rowH;
        const bar = (r.weight / max) * (w - 44);
        return (
          <g key={i}>
            <line x1={4} x2={14} y1={y0 + rowH / 2 + push(i) - rowH * 0.25} y2={y0 + rowH / 2 + push(i) - rowH * 0.25} className={i % 2 ? 'tm-late' : 'tm-on-time'} />
            <rect x={22} y={y0 + 7} width={Math.max(0, bar)} height={rowH - 14} rx={3} className="tm-weight" />
            {Array.from({ length: r.ratchet - 1 }, (_, j) => <line key={j} x1={22 + ((j + 1) / r.ratchet) * Math.max(bar, 8)} x2={22 + ((j + 1) / r.ratchet) * Math.max(bar, 8)} y1={y0 + 4} y2={y0 + rowH - 4} className="tm-split" />)}
          </g>
        );
      })}
    </svg>
  );
}
