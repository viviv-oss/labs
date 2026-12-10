// pipip, the chiptune tracker (#/pipip). Three views share one state: the classic pattern grid (the main view, with
// the song map as a strip above it), the map and lens, and the arrangement. FT2-style keys, MIDI note entry,
// instruments with macro graphs, order and song editing, save and load, export of stems and MIDI into staging, and
// an optional follow of Live through ozo Link. Every control is maia-ui's.
import '../../src/sharedFlag';
import { CaptureMount } from '../capture/Mount';
import { type CSSProperties, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  trackVar,
  ClipLanes, Help, Keycap, PillButton, PlayButton, Select, SongMap, Stepper, Tabs, Toggle, ToastStack, TrackerBar,
  TrackerGrid, TrackerStack, useReducedMotion, useToasts, type GridSel,
} from 'maia-ui';
import { type ClipRun, duplicateClip, deleteClip, frameAtRow, frameStarts, moveClip, resizeClip } from '../synths/chip/arrange';
import { CHIPS, CHIP_IDS } from '../synths/chip/chips';
import type { ChipId, Song } from '../synths/chip/format';
import { ChipPlayer } from '../synths/chip/player';
import { songBpm } from '../synths/chip/sequencer';
import { type TrackerSong, cellAt, frameRows, fromEngine, hex, load, newSong, save, toEngine } from '../synths/chip/song';
import { type PlayMode, muteMask, playRequest, previewRequest, toggleSolo } from '../synths/chip/transport';
import { TUNES } from '../synths/chip/tunes';
import { useMidiInput } from '../keys/useMidiInput';
import { MidiChip } from '../keys/MidiChip';
import { liveLink } from '../livelink/client';
import { type PlayMap, arrangeClips, gridCell, heat, playMap, ruler, songPos } from './derive';
import { InstrumentEditor } from './InstrumentEditor';
import { type Transport, KEY_HELP, keyCommands } from './keys';
import { OrderPanel } from './OrderPanel';
import { FIELDS, type TrackerState, type View, channelNames, initial, reduce } from './state';
import { Strip, live } from './Strip';
import './pipip.css';
import { declarePipipKey } from '../gigig/pipipKey';
import { EngineTheme } from '../../src/theme/ThemeControls';

const LOCAL = 'pipip.song';
const GRID_FIELDS = [
  { id: 'note', label: 'Note', width: 3 }, { id: 'inst', label: 'In', width: 2 }, { id: 'vol', label: 'Vo', width: 2 },
  { id: 'fx1', label: 'Fx', width: 3 }, { id: 'fx2', label: 'Fx', width: 3 },
] as const;
const VIEWS: { value: View; label: string }[] = [{ value: 'grid', label: 'Grid' }, { value: 'map', label: 'Map' }, { value: 'arrange', label: 'Arrangement' }];

function startSong(): TrackerSong {
  try { const t = localStorage.getItem(LOCAL); if (t) return load(t); } catch { /* fall back to a tune */ }
  return fromEngine(TUNES[0]!);
}

interface Pos { frame: number; row: number; songRow: number }
interface SavedItem { slug: string; name: string; chip: string; frames: number }

/** A text input, select or the like has the keys: pipip leaves them alone. */
const typing = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el?.closest) return false;
  return !!el.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="radiogroup"], [role="slider"]');
};

export default function TrackerPage() {
  const [st, dispatch] = useReducer(reduce, undefined, () => initial(startSong()));
  const song = st.hist.present;
  const names = useMemo(() => channelNames(song), [song.chip]); // eslint-disable-line react-hooks/exhaustive-deps
  const player = useRef(new ChipPlayer()).current;
  const previewer = useRef(new ChipPlayer()).current;
  const reduced = useReducedMotion();
  const { toasts, push, dismiss } = useToasts();

  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState<Pos | null>(null);
  const [mute, setMuteState] = useState<boolean[]>([]);
  const [solo, setSolo] = useState<boolean[]>([]);
  const [side, setSide] = useState<'order' | 'inst' | 'options'>('order');
  const [loopRegion, setLoopRegion] = useState<{ from: number; to: number } | null>(null);
  const [clipSel, setClipSel] = useState<string | null>(null);
  const [followLive, setFollowLive] = useState(false);
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const [saved, setSaved] = useState<SavedItem[]>([]);
  const [newChip, setNewChip] = useState<ChipId>('nes');
  const [busy, setBusy] = useState<string | null>(null);

  const mode = useRef<PlayMode>({ kind: 'song' });
  const pmap = useRef<PlayMap>({ frames: [0], rowOffset: 0 });
  const stRef = useRef<TrackerState>(st); stRef.current = st;
  const playingRef = useRef(false); playingRef.current = playing;
  const followLiveRef = useRef(false); followLiveRef.current = followLive;

  const mask = useMemo(() => muteMask(mute, solo, names.length), [mute, solo, names.length]);
  useEffect(() => { player.setMute(mask); }, [player, mask]);

  // Autosave on this machine (the server copy is the Save button).
  useEffect(() => { const t = setTimeout(() => { try { localStorage.setItem(LOCAL, save(song)); } catch { /* full */ } }, 500); return () => clearTimeout(t); }, [song]);

  // The song's key for gigig, the chord watch pop ("pipip: A minor"), taken back when the page closes.
  useEffect(() => { const t = setTimeout(() => declarePipipKey(song, names), 600); return () => clearTimeout(t); }, [song, names]);
  useEffect(() => () => declarePipipKey(null), []);

  // Edits while playing are heard from the next tick: the player takes the new song for the same mode.
  useEffect(() => {
    if (!playingRef.current) return;
    try { player.update(playRequest(song, mode.current).song); } catch { /* a frame that went away: next play fixes it */ }
  }, [song, player]);

  const refreshSaved = useCallback(() => {
    if (__OZO_SHARED__) return; // the shared studio keeps songs on this device only (autosave)
    fetch('/api/pipip/songs').then((r) => r.json()).then((j: { songs?: SavedItem[] }) => setSaved(j.songs ?? [])).catch(() => setSaved([]));
  }, []);
  useEffect(refreshSaved, [refreshSaved]);

  // ---- transport ----
  const play = useCallback(async (m: PlayMode) => {
    const s = stRef.current.hist.present;
    const req = playRequest(s, m);
    mode.current = m;
    pmap.current = playMap(s, m.kind === 'selection' ? { kind: 'selection', frame: m.block.frame, row0: Math.min(m.block.row0, m.block.row1) } : m);
    await player.play(req.song, req.start ? { start: req.start } : {});
    setPlaying(true);
  }, [player]);

  const stop = useCallback(() => { player.stop(); setPlaying(false); setPos(null); live.clear(); }, [player]);
  useEffect(() => () => { player.stop(); previewer.stop(); }, [player, previewer]);

  const transport = useCallback((t: Transport) => {
    const s = stRef.current;
    if (t === 'stop') return stop();
    if (t === 'song') return void play(loopRegion && s.view === 'arrange' ? { kind: 'frames', from: loopRegion.from, to: loopRegion.to } : { kind: 'song' });
    if (t === 'pattern') return void play({ kind: 'pattern', frame: s.cursor.frame });
    if (t === 'cursor') return void play({ kind: 'cursor', frame: s.cursor.frame, row: s.cursor.row });
    if (t === 'selection' && s.sel) return void play({ kind: 'selection', block: s.sel });
  }, [play, stop, loopRegion]);

  // ---- the sounding position, meters and scopes, once a frame ----
  useEffect(() => {
    let raf = 0, lastRow = -1, lastOrder = -1;
    const tick = () => {
      const now = player.now();
      if (now) {
        live.set(now.ch, now.order * 1000 + now.row, reduced);
        if (now.row !== lastRow || now.order !== lastOrder) {
          lastRow = now.row; lastOrder = now.order;
          setPos(songPos(stRef.current.hist.present, pmap.current, now.order, now.row));
        }
      }
      // Follow Live through ozo Link: start, stop and tempo from Live's transport.
      if (followLiveRef.current) {
        const f = liveLink.read();
        const s = stRef.current.hist.present;
        if (f.linked && f.playing && !playingRef.current) {
          const total = frameStarts(s).total;
          const at = frameAtRow(s, Math.floor(f.beat * 4) % Math.max(1, total));
          const tempo = Math.max(32, Math.min(255, Math.round((f.tempo * s.speed) / 6)));
          playingRef.current = true;
          mode.current = { kind: 'cursor', frame: at.frame, row: at.row };
          pmap.current = playMap(s, { kind: 'song' });
          void player.play({ ...toEngine(s), tempo }, { start: { order: at.frame, row: at.row } }).then(() => setPlaying(true));
        } else if (f.linked && !f.playing && playingRef.current) stop();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, reduced, stop]);

  // ---- preview and note entry ----
  const preview = useCallback((note: number, on: boolean) => {
    setHeld((h) => { const n = new Set(h); if (on) n.add(note); else n.delete(note); return n; });
    if (!on) return;
    const s = stRef.current;
    try { const r = previewRequest(s.hist.present, s.inst, note, 6); void previewer.play(r.song, { once: true }); } catch { /* no channel for that instrument */ }
  }, [previewer]);

  const midi = useMidiInput((ev) => {
    const s = stRef.current;
    if (ev.kind === 'on') {
      if (s.edit && FIELDS[s.cursor.field] === 'note') dispatch({ t: 'note', note: ev.note, ...(s.velocity ? { vol: (ev.velocity / 127) * 64 } : {}) });
      preview(ev.note, true);
    } else if (ev.kind === 'off') setHeld((h) => { const n = new Set(h); n.delete(ev.note); return n; });
  }, undefined, { scope: 'pipip' });

  // ---- keys ----
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target) || (e.repeat && !/^Arrow|Page/.test(e.key))) return;
      // Return and Space belong to a focused button, tab, clip or option (they press it), not to the transport.
      if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement | null)?.closest?.('button, [role="button"], [role="tab"], [role="option"], a')) return;
      const s = stRef.current;
      const inGrid = !!(e.target as HTMLElement | null)?.closest?.('.pipip-gridzone') || e.target === document.body;
      const cmds = keyCommands(e, { field: FIELDS[s.cursor.field]!, edit: s.edit, playing: playingRef.current, octave: s.octave, hasSel: !!s.sel });
      const allowed = cmds.filter((c) => inGrid || c.kind === 'transport' || (c.kind === 'act' && ['undo', 'redo', 'view', 'edit', 'octave', 'step'].includes(c.action.t)));
      if (!allowed.length) return;
      e.preventDefault();
      for (const c of allowed) {
        if (c.kind === 'act') dispatch(c.action);
        else if (c.kind === 'transport') transport(c.mode);
        else preview(c.note, true);
      }
    };
    const up = (e: KeyboardEvent) => { if (!typing(e.target)) setHeld((h) => (h.size ? new Set() : h)); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [transport, preview]);

  // ---- files ----
  const edit = useCallback((f: (s: TrackerSong) => TrackerSong) => dispatch({ t: 'song', edit: f }), []);
  const loadSong = (s: TrackerSong) => { stop(); dispatch({ t: 'load', song: s }); setLoopRegion(null); setClipSel(null); setMuteState([]); setSolo([]); };
  const saveServer = async () => {
    setBusy('Saving…');
    try {
      const r = await fetch('/api/pipip/songs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song: save(song) }) });
      const j = await r.json() as { slug?: string; error?: string };
      push({ text: r.ok ? `Saved “${song.name}” (${j.slug}).` : `Not saved: ${j.error}`, tone: r.ok ? 'live' : 'error' });
      refreshSaved();
    } catch (e) { push({ text: `Not saved: ${String(e)}`, tone: 'error' }); } finally { setBusy(null); }
  };
  const openSaved = async (slug: string) => {
    try { const r = await fetch(`/api/pipip/songs/${slug}`); loadSong(load(await r.text())); } catch (e) { push({ text: `Could not open it: ${String(e)}`, tone: 'error' }); }
  };
  const exportStaging = async () => {
    setBusy('Rendering the mix, a stem per channel and MIDI…');
    try {
      const r = await fetch('/api/pipip/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song: save(song) }) });
      const j = await r.json() as { folder?: string; staged?: { file: string; id: string | null }[]; error?: string };
      if (!r.ok) throw new Error(j.error);
      const ids = (j.staged ?? []).map((x) => x.id).filter(Boolean);
      push({ text: `Exported to ${j.folder}: ${ids.length} staged (${ids.join(', ')}), MIDI per channel beside them. Waiting for your yes.`, tone: 'live' });
    } catch (e) { push({ text: `Export failed: ${String(e)}`, tone: 'error' }); } finally { setBusy(null); }
  };

  // ---- what the views show ----
  const shownFrame = st.follow && playing && pos ? pos.frame : st.cursor.frame;
  const focusRow = st.follow && playing && pos && pos.frame === shownFrame ? pos.row : st.cursor.row;
  const playRow = pos && pos.frame === shownFrame ? pos.row : null;
  const rows = frameRows(song, shownFrame);
  const cell = useMemo(() => gridCell(song, shownFrame), [song, shownFrame]);
  const map = useMemo(() => heat(song), [song]);
  const starts = useMemo(() => frameStarts(song), [song]);
  const clips = useMemo(() => arrangeClips(song), [song]);
  const lens = { start: starts.starts[shownFrame] ?? 0, end: (starts.starts[shownFrame] ?? 0) + rows };
  const sel: GridSel | null = st.sel && st.sel.frame === shownFrame ? { row0: st.sel.row0, row1: st.sel.row1, col0: st.sel.ch0, col1: st.sel.ch1 } : null;
  const header = (c: number) => (
    <Strip ch={c} name={names[c]!} muted={!!mute[c]} soloed={!!solo[c]}
      onMute={() => setMuteState((m) => { const n = names.map((_, i) => !!m[i]); n[c] = !n[c]; return n; })}
      onSolo={() => setSolo((s) => toggleSolo(names.map((_, i) => !!s[i]), c))} />
  );
  const columns = names.map((n, i) => ({ id: String(i), label: n, sub: CHIPS[song.chip].channels[i]!.waves.join('/'), muted: mask[i], color: trackVar(i) }));
  const seekSongRow = (u: number) => {
    const at = frameAtRow(song, u);
    dispatch({ t: 'goto', frame: at.frame, row: at.row });
    if (playing) { mode.current = { kind: 'song' }; pmap.current = playMap(song, { kind: 'song' }); player.seek(toEngine(song), { order: at.frame, row: at.row }); }
  };

  const grid = (height: number | string, centred = true, strips = true) => (
    <div className="pipip-gridzone">
      <TrackerGrid label={`Frame ${hex(shownFrame)}`} columns={columns} fields={GRID_FIELDS} rows={rows} cell={cell}
        cursor={{ row: st.cursor.frame === shownFrame ? st.cursor.row : focusRow, col: st.cursor.ch, field: st.cursor.field }}
        selection={sel} playRow={playRow} focusRow={focusRow} centred={centred} editing={st.edit} height={height} header={strips ? header : undefined}
        onCursor={(p) => dispatch({ t: 'goto', frame: shownFrame, row: p.row, ch: p.col, field: p.field })}
        onSelect={(s) => dispatch({ t: 'select', sel: s ? { frame: shownFrame, ch0: s.col0, ch1: s.col1, row0: s.row0, row1: s.row1 } : null })} />
    </div>
  );

  const songMap = (height: number) => (
    <SongMap label="Song map" height={height} playhead={pos?.songRow ?? null} lens={lens} marks={starts.starts}
      lanes={map.map((values, i) => ({ label: names[i]!, values, muted: mask[i] }))} onSeek={seekSongRow} />
  );

  // arrangement: units are song rows; clips snap to frame starts
  const runOf = (id: string): ClipRun | undefined => clips.find((c) => c.id === id)?.run;
  const unitToFrame = (u: number) => {
    if (u >= starts.total) return song.order.length + Math.floor((u - starts.total) / song.rows);
    return frameAtRow(song, u).frame;
  };
  const snapTo = (u: number) => {
    if (u >= starts.total) return starts.total + Math.round((u - starts.total) / song.rows) * song.rows;
    let best = 0;
    for (const s of [...starts.starts, starts.total]) if (Math.abs(s - u) < Math.abs(best - u)) best = s;
    return best;
  };
  const lengthToFrames = (run: ClipRun, length: number) => {
    let n = 0, acc = 0;
    while (acc < length - 0.5) { const f = run.frame + n; acc += f < song.order.length ? frameRows(song, f) : song.rows; n++; }
    return Math.max(1, n);
  };
  const total = Math.max(starts.total + song.rows * 4, 64);

  const options = (
    <div className="pipip-options">
      <Toggle label="Follow the playhead" description="The grid shows the playing frame and keeps the playing row centred" checked={st.follow} onChange={(on) => dispatch({ t: 'follow', on })} />
      <Toggle label="MIDI velocity" description="Writes key velocity into the volume column" checked={st.velocity} onChange={(on) => dispatch({ t: 'velocity', on })} />
      {!__OZO_SHARED__ && <Toggle label="Follow Live" description="Start, stop and tempo from Live through ozo Link (the ozo Link device on a track)" checked={followLive} onChange={setFollowLive} />}
    </div>
  );

  const help = (
    <Help>
      {KEY_HELP.map(([k, v]) => <span key={k} className="pipip-help"><Keycap>{k}</Keycap> {v}</span>)}
    </Help>
  );

  return (
    <EngineTheme engine="pipip" label="pipip">
    <div className="pipip" style={{ '--pipip-ch': names.length } as CSSProperties}>
      <header className="pipip-top">
        <div>
          <h1>pipip</h1>
          <MidiChip scope="pipip" scopeName="pipip" />
          <p className="pipip-dim">{song.name} · {CHIPS[song.chip].name} · {Math.round(songBpm(song.tempo, song.speed))} BPM · {song.order.length} frames</p>
        </div>
        <div className="pipip-row pipip-wrap pipip-files" role="group" aria-label="Song files">
          <Select label="Open" layout="stack" value="" onChange={(v) => {
            if (v.startsWith('tune:')) loadSong(fromEngine(TUNES[Number(v.slice(5))]!));
            else if (v.startsWith('saved:')) void openSaved(v.slice(6));
          }} options={[{ value: '', label: 'Open a song…' }, ...saved.map((s) => ({ value: `saved:${s.slug}`, label: `${s.name} (saved)` })), ...TUNES.map((t, i) => ({ value: `tune:${i}`, label: `${t.name} (keygen tune)` }))]} />
          <Select label="New song for" layout="stack" value={newChip} onChange={(c) => setNewChip(c as ChipId)} options={CHIP_IDS.map((c) => ({ value: c, label: CHIPS[c].name }))} />
          <PillButton size="sm" onClick={() => loadSong(newSong(newChip, 'Untitled'))}>New</PillButton>
          {!__OZO_SHARED__ && <PillButton size="sm" onClick={() => void saveServer()}>Save</PillButton>}
          {!__OZO_SHARED__ && <PillButton size="sm" onClick={() => void exportStaging()}>Export stems and MIDI to staging</PillButton>}
        </div>
        <Tabs label="View" value={st.view} tabs={VIEWS} onChange={(v) => dispatch({ t: 'view', view: v })} />
      </header>

      <TrackerStack>
        <TrackerBar label="Transport">
          <PlayButton playing={playing} stopKind="stop" onClick={() => (playing ? stop() : transport('song'))} label={{ play: loopRegion && st.view === 'arrange' ? 'Play the loop' : 'Play song', stop: 'Stop' }} />
          <div className="pipip-row pipip-wrap">
            <PillButton size="sm" onClick={() => transport('pattern')}>Play pattern</PillButton>
            <PillButton size="sm" onClick={() => transport('cursor')}>From cursor</PillButton>
            <PillButton size="sm" onClick={() => transport('selection')} disabled={!st.sel}>Loop selection</PillButton>
            <PillButton size="sm" pressed={st.edit} onClick={() => dispatch({ t: 'edit' })}>{st.edit ? 'Editing' : 'Edit'}</PillButton>
            <Stepper label="Octave" value={st.octave} min={0} max={8} onChange={(o) => dispatch({ t: 'octave', to: o })} />
            <Stepper label="Step" value={st.step} min={0} max={16} onChange={(n) => dispatch({ t: 'step', to: n })} />
            <Select label="Instrument" layout="stack" value={String(st.inst)} options={song.instruments.map((x, i) => ({ value: String(i + 1), label: `${hex(i + 1)} ${x.name}` }))} onChange={(v) => dispatch({ t: 'inst', to: Number(v) })} />
            <PillButton size="sm" onClick={() => dispatch({ t: 'undo' })} disabled={!st.hist.past.length}>Undo</PillButton>
            <PillButton size="sm" onClick={() => dispatch({ t: 'redo' })} disabled={!st.hist.future.length}>Redo</PillButton>
          </div>
        </TrackerBar>

        {busy && <p className="pipip-dim" role="status">{busy}</p>}

        {st.view === 'grid' && (
          <>
            {songMap(72)}
            <div className="pipip-main">
              {grid('min(64vh, 720px)')}
              <aside className="pipip-side">
                <Tabs label="Side panel" value={side} onChange={setSide} wide tabs={[{ value: 'order', label: 'Order' }, { value: 'inst', label: 'Instruments' }, { value: 'options', label: 'Options' }]} />
                {side === 'order' && <OrderPanel song={song} frame={st.cursor.frame} ch={st.cursor.ch} names={names} edit={edit} onFrame={(f) => dispatch({ t: 'goto', frame: f })} />}
                {side === 'inst' && <InstrumentEditor song={song} inst={st.inst} onInst={(n) => dispatch({ t: 'inst', to: n })} edit={edit} preview={preview} held={held} />}
                {side === 'options' && options}
              </aside>
            </div>
          </>
        )}

        {st.view === 'map' && (
          <>
            {songMap(180)}
            <div className="pipip-cards">
              {names.map((n, i) => {
                const r = playRow ?? st.cursor.row;
                let inst = '', note = '';
                for (let k = r; k >= 0 && (!inst || !note); k--) {
                  const c = cellAt(song, shownFrame, i, k);
                  if (!note && typeof c.note === 'number') note = gridCell(song, shownFrame)(k, i)[0]!;
                  if (!inst && c.inst !== null) inst = song.instruments[c.inst - 1]?.name ?? '';
                }
                return (
                  <section key={n} className="pipip-card" aria-label={n}>
                    <h3>{n}</h3>
                    <p className="pipip-dim">{inst || '—'} · {note || '—'}</p>
                    {header(i)}
                  </section>
                );
              })}
            </div>
            {grid(360, true, false)}
          </>
        )}

        {st.view === 'arrange' && (
          <>
            <ClipLanes label="Arrangement" lanes={names.map((n, i) => ({ id: String(i), label: n, muted: mask[i] }))} length={total} unitWidth={4}
              ruler={ruler(song)} playhead={pos?.songRow ?? null}
              loop={loopRegion ? { start: starts.starts[loopRegion.from] ?? 0, end: loopRegion.to + 1 < song.order.length ? starts.starts[loopRegion.to + 1]! : starts.total } : null}
              snapTo={snapTo}
              clips={clips.map((c) => ({ id: c.id, lane: c.lane, start: c.start, length: c.length, label: c.label, repeatEvery: c.repeatEvery, notes: c.notes, selected: c.id === clipSel }))}
              onSelect={(id) => { setClipSel(id); const r = id ? runOf(id) : undefined; if (r) dispatch({ t: 'goto', frame: r.frame, ch: r.ch }); }}
              onOpen={(id) => { const r = runOf(id); if (r) { dispatch({ t: 'goto', frame: r.frame, ch: r.ch, row: 0 }); dispatch({ t: 'view', view: 'grid' }); } }}
              onMove={(id, lane, start) => { const r = runOf(id); if (r) { const to = unitToFrame(start); edit((s) => moveClip(s, r, lane, to)); setClipSel(`${lane}:${to}`); } }}
              onResize={(id, length) => { const r = runOf(id); if (r) edit((s) => resizeClip(s, r, lengthToFrames(r, length))); }}
              onDuplicate={(id) => { const r = runOf(id); if (r) { edit((s) => duplicateClip(s, r)); setClipSel(`${r.ch}:${r.frame + r.frames}`); } }}
              onDelete={(id) => { const r = runOf(id); if (r) { edit((s) => deleteClip(s, r)); setClipSel(null); } }}
              onSeek={seekSongRow}
              onLoop={(l) => setLoopRegion(l ? { from: unitToFrame(l.start), to: Math.max(unitToFrame(l.start), unitToFrame(Math.max(l.start, l.end - 1))) } : null)} />
<Help>Drag a clip to move it (to another lane too), drag its right edge to repeat it, Cmd+D to duplicate it right after itself, Delete to clear it, double-click or Return to open it in the grid. Drag on the ruler to set a loop; Play then plays the loop.</Help>
          </>
        )}
        {help}
      </TrackerStack>
      <ToastStack toasts={toasts} onDismiss={dismiss} />
      <CaptureMount tool="pipip" name="pipip" nodes={() => player.analyser} describe={() => ({ source: { id: 'chip', name: 'pipip' }, preset: song.name, key: song.key ?? null, tempo: songBpm(song.tempo, song.speed) })} />
    </div>
    </EngineTheme>
  );
}

export type { Song };
