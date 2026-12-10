// The order list beside the grid: every frame with the pattern each channel plays, buttons to add, copy, remove and
// move frames and set the loop point, and the current frame's patterns per channel (pick another, rest, a new one,
// or make a shared one unique). Song settings sit under it.
import { PickList, PillButton, Select, Stepper, TextField, TrackerStack } from 'maia-ui';
import { deleteFrame, duplicateFrame, insertFrame, moveFrame, newPattern, setFramePattern, setLoop, uniqueAt } from '../synths/chip/arrange';
import { REST, type TrackerSong, hex } from '../synths/chip/song';
import { songBpm } from '../synths/chip/sequencer';

export function OrderPanel({ song, frame, ch, onFrame, edit, names }: {
  song: TrackerSong; frame: number; ch: number; onFrame: (f: number) => void;
  edit: (f: (s: TrackerSong) => TrackerSong) => void; names: string[];
}) {
  const shared = (id: string, c: number) => id !== REST && song.order.filter((f) => f[c] === id).length > 1;
  return (
    <TrackerStack className="pipip-order">
      <div>
        <h2 className="pipip-h">Order</h2>
        <PickList label="Order list" value={String(frame)} onPick={(id) => onFrame(Number(id))}
          items={song.order.map((f, n) => ({
            id: String(n), text: hex(n),
            label: <span className="pipip-order-row"><span className="pipip-dim">{hex(n)}</span>{f.map((id, c) => <span key={c} className={id === REST ? 'pipip-dim' : undefined}>{id === REST ? '--' : id}</span>)}</span>,
            meta: n === song.loop ? 'loop' : undefined,
          }))} />
      </div>
      <div className="pipip-row pipip-wrap">
        <PillButton size="sm" onClick={() => { edit((s) => insertFrame(s, frame + 1)); onFrame(frame + 1); }}>New frame</PillButton>
        <PillButton size="sm" onClick={() => { edit((s) => duplicateFrame(s, frame)); onFrame(frame + 1); }}>Repeat</PillButton>
        <PillButton size="sm" onClick={() => { edit((s) => moveFrame(s, frame, frame - 1)); onFrame(Math.max(0, frame - 1)); }} disabled={frame === 0}>Up</PillButton>
        <PillButton size="sm" onClick={() => { edit((s) => moveFrame(s, frame, frame + 1)); onFrame(Math.min(song.order.length - 1, frame + 1)); }} disabled={frame >= song.order.length - 1}>Down</PillButton>
        <PillButton size="sm" pressed={song.loop === frame} onClick={() => edit((s) => setLoop(s, frame))}>Loop here</PillButton>
        <PillButton size="sm" danger onClick={() => { edit((s) => deleteFrame(s, frame)); onFrame(Math.max(0, frame - 1)); }} disabled={song.order.length <= 1}>Remove</PillButton>
      </div>
      <div>
        <h2 className="pipip-h">Frame {hex(frame)} patterns</h2>
        {song.channels.map((c, n) => {
          const id = song.order[frame]?.[n] ?? REST;
          const ids = Object.keys(c.patterns).sort();
          return (
            <div key={n} className={`pipip-row pipip-pat${n === ch ? ' is-current' : ''}`} aria-current={n === ch ? 'true' : undefined}>
              <Select label={names[n] ?? `Channel ${n + 1}`} layout="row" value={id === REST ? '__rest' : id}
                options={[{ value: '__rest', label: 'rest' }, ...ids.map((p) => ({ value: p, label: p })), { value: '__new', label: 'new pattern' }]}
                onChange={(v) => edit((s) => {
                  if (v === '__rest') return setFramePattern(s, frame, n, REST);
                  if (v === '__new') { const r = newPattern(s, n); return setFramePattern(r.song, frame, n, r.id); }
                  return setFramePattern(s, frame, n, v);
                })} />
              {shared(id, n) && <PillButton size="sm" onClick={() => edit((s) => uniqueAt(s, frame, n))} title="This pattern plays in other frames too; make this frame's copy its own">Make unique</PillButton>}
            </div>
          );
        })}
      </div>
      <div>
        <h2 className="pipip-h">Song</h2>
        <div className="pipip-row pipip-wrap">
          <TextField label="Name" labelStyle="control" value={song.name} onChange={(name) => edit((s) => ({ ...s, name }))} />
          <Stepper label="Tempo" value={song.tempo} min={32} max={255} onChange={(tempo) => edit((s) => ({ ...s, tempo }))} />
          <Stepper label="Speed" value={song.speed} min={1} max={31} onChange={(speed) => edit((s) => ({ ...s, speed }))} />
          <Stepper label="New pattern rows" value={song.rows} min={1} max={256} onChange={(rows) => edit((s) => ({ ...s, rows }))} />
          <TextField label="Groove (ticks per row)" labelStyle="control" value={(song.groove ?? []).join(' ')} placeholder="e.g. 6 5"
            onChange={(t) => edit((s) => { const g = t.split(/[\s,]+/).map(Number).filter((n) => n >= 1 && n < 32); return { ...s, groove: g.length ? g : undefined }; })} />
        </div>
        <p className="pipip-dim">{Math.round(songBpm(song.tempo, song.speed))} BPM at speed {song.speed}{song.groove?.length ? `, grooved ${song.groove.join('/')}` : ''}.</p>
      </div>
    </TrackerStack>
  );
}
