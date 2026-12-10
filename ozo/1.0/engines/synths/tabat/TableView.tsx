// The current wavetable frame, drawn into maia-ui's ScopeFrame: the frame at the Position knob, with the
// neighbouring frames faint behind it so the table's shape across positions shows.
import { useEffect, useRef } from 'react';
import { ScopeFrame } from 'maia-ui';
import { frameAt, getTable } from './tables';

export function TableView({ table, position }: { table: number; position: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = (c.width = c.clientWidth * devicePixelRatio), h = (c.height = c.clientHeight * devicePixelRatio);
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, h);
    const t = getTable(table);
    const ink = getComputedStyle(c).getPropertyValue('--ink').trim() || '#eee';
    const draw = (pos: number, alpha: number, width: number) => {
      const f = frameAt(t, pos);
      g.globalAlpha = alpha; g.lineWidth = width * devicePixelRatio; g.strokeStyle = ink;
      g.beginPath();
      for (let x = 0; x < w; x++) { const y = h / 2 - f[Math.floor((x / w) * f.length)]! * h * 0.42; if (x) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    };
    for (let i = 0; i <= 8; i++) draw(i / 8, 0.08, 1);
    draw(position, 0.95, 1.6);
    g.globalAlpha = 1;
  }, [table, position]);
  return <ScopeFrame canvasRef={ref} height={130} label={`${getTable(table).label} · frame ${Math.round(position * 63) + 1} of 64`} />;
}
