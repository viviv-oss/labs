// A channel's strip in the grid header and on the map's channel cards: mute and solo, a scope drawn from what the
// channel plays this tick (wave, pitch, width, level), and a standing meter. Reads the live store, so only the
// strip re-renders as levels move. Under Reduce Motion the scope and meter change once per row.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Meter, PillButton } from 'maia-ui';
import { WAVES } from '../synths/chip/format';
import type { ChanOut } from '../synths/chip/sequencer';

/** What the page publishes each animation frame: the sounding tick's channel states, and its row. */
class LiveStore {
  ch: ChanOut[] = [];
  row = -1;
  subs = new Set<() => void>();
  set(ch: ChanOut[], row: number, perRow: boolean) {
    if (perRow && row === this.row) return;
    this.ch = ch; this.row = row;
    this.subs.forEach((f) => f());
  }
  clear() { this.ch = []; this.row = -1; this.subs.forEach((f) => f()); }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
}
export const live = new LiveStore();

/** One period of a channel's wave, -1..1 at phase p (for drawing). */
export function waveAt(c: ChanOut, p: number): number {
  const w = WAVES[c.wave];
  if (w === 'pulse') return p < c.duty ? 1 : -1;
  if (w === 'triangle' || w === 'tri') return 1 - 4 * Math.abs(p - 0.5);
  if (w === 'saw') return 2 * p - 1;
  if (w === 'noise') { const x = Math.sin(p * 9301 + c.f * 0.01) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; }
  return Math.sin(2 * Math.PI * p);
}

function Scope({ ch }: { ch: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = () => {
    const cv = ref.current;
    if (!cv) return;
    const w = (cv.width = Math.max(1, cv.clientWidth * devicePixelRatio)), h = (cv.height = Math.max(1, cv.clientHeight * devicePixelRatio));
    const g = cv.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, h);
    const c = live.ch[ch];
    g.strokeStyle = getComputedStyle(cv).getPropertyValue('--pipip-scope').trim() || '#9fd';
    g.lineWidth = 1.5 * devicePixelRatio;
    g.beginPath();
    const cycles = c ? Math.min(4, Math.max(1, Math.log2(Math.max(2, c.f)) - 5)) : 1;
    for (let x = 0; x <= w; x++) {
      const y = c && c.v > 0 ? waveAt(c, ((x / w) * cycles) % 1) * c.v : 0;
      const py = h / 2 - y * h * 0.4;
      if (x) g.lineTo(x, py); else g.moveTo(x, py);
    }
    g.stroke();
  };
  useEffect(() => { draw(); return live.subscribe(draw); });
  return <canvas ref={ref} className="pipip-scope" aria-hidden="true" />;
}

function Level({ ch, name }: { ch: number; name: string }) {
  const v = useSyncExternalStore(live.subscribe, () => Math.round((live.ch[ch]?.v ?? 0) * 32) / 32);
  return <Meter label={`${name} level`} value={v} orientation="vertical" length={44} />;
}

export function Strip({ ch, name, muted, soloed, onMute, onSolo }: { ch: number; name: string; muted: boolean; soloed: boolean; onMute: () => void; onSolo: () => void }) {
  return (
    <div className="pipip-strip">
      <div className="pipip-strip-buttons">
        <PillButton size="sm" pressed={muted} onClick={onMute} aria-label={`Mute ${name}`}>M</PillButton>
        <PillButton size="sm" pressed={soloed} onClick={onSolo} aria-label={`Solo ${name}`}>S</PillButton>
      </div>
      <Scope ch={ch} />
      <Level ch={ch} name={name} />
    </div>
  );
}
