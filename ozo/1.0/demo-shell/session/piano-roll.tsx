/**
 * Minimal Ableton-style piano roll + velocity lane for a selected session clip.
 */
import { clipById, type SessionClip } from './clips';

const ROW_H = 10;
const STEP_W = 18;
const NOTE_LO = 36;
const NOTE_HI = 84;

function noteName(n: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[n % 12]}${Math.floor(n / 12) - 1}`;
}

export function PianoRoll({
  clipId,
  color = '#5ec8d8',
}: {
  clipId: string | null;
  color?: string;
}) {
  const clip: SessionClip | undefined = clipId ? clipById(clipId) : undefined;
  if (!clip) {
    return (
      <div className="sv-piano empty">
        <p>No clip selected</p>
      </div>
    );
  }

  const notes = [...clip.notes];
  let lo = NOTE_LO;
  let hi = NOTE_HI;
  if (notes.length) {
    lo = Math.max(0, Math.min(...notes.map((n) => n.note)) - 2);
    hi = Math.min(127, Math.max(...notes.map((n) => n.note)) + 2);
  }
  const rows = [];
  for (let n = hi; n >= lo; n--) rows.push(n);

  const width = clip.steps * STEP_W;
  const height = rows.length * ROW_H;

  return (
    <div className="sv-piano">
      <div className="sv-piano-head">
        <strong>{clip.name}</strong>
        <span className="hint">
          {clip.steps} steps · {notes.length} notes
        </span>
      </div>
      <div className="sv-piano-body">
        <div className="sv-piano-keys" style={{ height }}>
          {rows.map((n) => (
            <div
              key={n}
              className={`sv-pkey ${n % 12 === 0 ? 'c' : ''} ${[1, 3, 6, 8, 10].includes(n % 12) ? 'black' : 'white'}`}
              style={{ height: ROW_H }}
              title={noteName(n)}
            >
              {n % 12 === 0 ? noteName(n) : ''}
            </div>
          ))}
        </div>
        <div className="sv-piano-grid-wrap">
          <div className="sv-piano-grid" style={{ width, height }}>
            {rows.map((n, ri) => (
              <div key={n} className="sv-prow" style={{ top: ri * ROW_H, height: ROW_H }}>
                {Array.from({ length: clip.steps }, (_, s) => (
                  <div
                    key={s}
                    className={`sv-pcell ${s % 4 === 0 ? 'beat' : ''}`}
                    style={{ left: s * STEP_W, width: STEP_W }}
                  />
                ))}
              </div>
            ))}
            {notes.map((note, i) => {
              const row = hi - note.note;
              if (row < 0 || row >= rows.length) return null;
              return (
                <div
                  key={i}
                  className="sv-pnote"
                  title={`${noteName(note.note)} v${note.velocity}`}
                  style={{
                    left: note.step * STEP_W + 1,
                    top: row * ROW_H + 1,
                    width: Math.max(STEP_W - 2, note.length * STEP_W - 2),
                    height: ROW_H - 2,
                    background: color,
                    opacity: 0.45 + (note.velocity / 127) * 0.55,
                  }}
                />
              );
            })}
          </div>
          <div className="sv-vel" style={{ width }}>
            {notes.map((note, i) => (
              <div
                key={i}
                className="sv-vel-bar"
                style={{
                  left: note.step * STEP_W + STEP_W / 2 - 2,
                  height: `${Math.round((note.velocity / 127) * 100)}%`,
                  background: color,
                }}
                title={`v${note.velocity}`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
