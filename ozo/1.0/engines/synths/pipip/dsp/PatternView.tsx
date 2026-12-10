// The tracker view: the playing pattern's rows around the current one, one column per channel. Display only (the
// controls on the page are maia-ui's).
import type { Song } from './format';

export function PatternView({ song, pattern, row, channels }: { song: Song; pattern: string; row: number; channels: readonly string[] }) {
  const rows = song.patterns[pattern] ?? [];
  const from = Math.max(0, Math.min(rows.length - 17, row - 8));
  return (
    <div className="chip-pattern" role="table" aria-label={`Pattern ${pattern}, row ${row + 1} of ${rows.length}`}>
      <div className="chip-row chip-head" role="row">
        <span className="chip-num" role="columnheader">{pattern}</span>
        {channels.map((c) => <span key={c} role="columnheader">{c}</span>)}
      </div>
      {rows.slice(from, from + 17).map((r, i) => {
        const n = from + i;
        return (
          <div key={n} role="row" className={`chip-row${n === row ? ' is-now' : ''}${n % 16 === 0 ? ' is-bar' : ''}`}>
            <span className="chip-num">{n.toString(16).toUpperCase().padStart(2, '0')}</span>
            {r.split('|').map((c, j) => <span key={j} role="cell">{c.trim()}</span>)}
          </div>
        );
      })}
    </div>
  );
}
