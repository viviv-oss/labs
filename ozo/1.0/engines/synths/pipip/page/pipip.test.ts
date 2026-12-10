// Tests for the pipip tracker page's logic: arrangement and order edits, the state reducer (keys, digits, selection,
// clipboard, undo), the key map, what the views derive, and the export into staging (in a temporary folder).
import { describe, expect, it } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clipRuns, deleteClip, deleteFrame, duplicateClip, duplicateFrame, frameAtRow, frameStarts, insertFrame, moveClip, moveFrame, resizeClip, setFramePattern, uniqueAt } from '../synths/chip/arrange';
import { setNote } from '../synths/chip/edit';
import { REST, cellAt, cellText, check, newSong, save, toEngine, load } from '../synths/chip/song';
import { plan } from '../synths/chip/sequencer';
import { playRequest } from '../synths/chip/transport';
import { arrangeClips, cellFields, heat, patternNotes, playMap, songPos } from './derive';
import { type KeyLike, keyCommands, noteForCode } from './keys';
import { type Action, type TrackerState, initial, reduce, typeDigit } from './state';

const run = (s: TrackerState, ...a: Action[]) => a.reduce(reduce, s);
const key = (code: string, key = '', mods: Partial<KeyLike> = {}): KeyLike => ({ code, key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...mods });

/** Three frames on NES: pulse 1 plays 00 then 00 again then 02; pulse 2 rests; triangle 00 throughout. */
function song3() {
  let s = newSong('nes', 'T', 16);
  s = setNote(s, { frame: 0, ch: 0, row: 0 }, 60, 1);
  s = insertFrame(s, 1); s = insertFrame(s, 2);
  s = setFramePattern(s, 1, 0, '00');
  s = setFramePattern(s, 1, 2, '00'); s = setFramePattern(s, 2, 2, '00');
  s = setFramePattern(s, 0, 1, REST); s = setFramePattern(s, 1, 1, REST); s = setFramePattern(s, 2, 1, REST);
  return s;
}

describe('arrangement and order', () => {
  it('finds runs of a pattern per lane, skipping rests', () => {
    const s = song3();
    const runs = clipRuns(s);
    expect(runs.filter((r) => r.ch === 0).map((r) => [r.frame, r.frames, r.pattern])).toEqual([[0, 2, '00'], [2, 1, '02']]);
    expect(runs.some((r) => r.ch === 1)).toBe(false);
    expect(check(s)).toEqual([]);
    expect(plan(toEngine(s)).ticks.length).toBeGreaterThan(0);
  });

  it('a rest is silent; writing into it makes a new pattern there', () => {
    let st = run(initial(song3()), { t: 'edit', on: true }, { t: 'goto', frame: 1, ch: 1 });
    st = run(st, { t: 'note', note: 64 });
    const sg = st.hist.present;
    expect(sg.order[1]![1]).not.toBe(REST);
    expect(cellAt(sg, 1, 1, 0).note).toBe(64);
    expect(sg.order[0]![1]).toBe(REST);
  });

  it('moves, resizes, duplicates and deletes clips', () => {
    const s = song3();
    const [a] = clipRuns(s).filter((r) => r.ch === 0);
    const moved = moveClip(s, a!, 0, 3);
    expect(moved.order.map((f) => f[0])).toEqual([REST, REST, '02', '00', '00']);
    const other = moveClip(s, a!, 1, 0);
    expect(other.order[0]![1]).not.toBe(REST);
    expect(other.order[0]![0]).toBe(REST);
    expect(cellAt(other, 0, 1, 0).note).toBe(60);
    expect(resizeClip(s, a!, 1).order.map((f) => f[0])).toEqual(['00', REST, '02']);
    expect(resizeClip(s, a!, 4).order.map((f) => f[0])).toEqual(['00', '00', '00', '00']);
    expect(duplicateClip(s, a!).order.map((f) => f[0])).toEqual(['00', '00', '00', '00']);
    expect(deleteClip(s, a!).order.map((f) => f[0])).toEqual([REST, REST, '02']);
  });

  it('edits the order list: insert, repeat, move, delete, unique', () => {
    const s = song3();
    expect(duplicateFrame(s, 2).order).toHaveLength(4);
    expect(moveFrame(s, 2, 0).order[0]![0]).toBe('02');
    expect(deleteFrame(s, 0).order).toHaveLength(2);
    expect(deleteFrame(newSong('nes'), 0).order).toHaveLength(1);
    const u = uniqueAt(s, 1, 0);
    expect(u.order[1]![0]).not.toBe('00');
    expect(cellAt(u, 1, 0, 0).note).toBe(60);
  });

  it('maps song rows to frames and back', () => {
    const s = song3();
    expect(frameStarts(s)).toEqual({ starts: [0, 16, 32], total: 48 });
    expect(frameAtRow(s, 20)).toEqual({ frame: 1, row: 4 });
    expect(frameAtRow(s, 999)).toEqual({ frame: 2, row: 15 });
  });
});

describe('the state reducer', () => {
  it('enters notes with the instrument and moves down by the step only in edit mode', () => {
    let st = initial(newSong('nes', 'x', 16));
    expect(run(st, { t: 'note', note: 62 })).toBe(st);
    st = run(st, { t: 'edit' }, { t: 'step', to: 2 }, { t: 'inst', to: 2 }, { t: 'note', note: 62 });
    expect(cellText(cellAt(st.hist.present, 0, 0, 0))).toBe('D-4 2 .. ...');
    expect(st.cursor.row).toBe(2);
    st = run(st, { t: 'note', note: 'off' });
    expect(cellAt(st.hist.present, 0, 0, 2).note).toBe('off');
  });

  it('types hex digits into instrument, volume and effects, nibble by nibble', () => {
    expect(typeDigit({ note: null, inst: null, vol: null, fx: [] }, 'inst', 1, '3').inst).toBe(3);
    expect(typeDigit({ note: null, inst: 3, vol: null, fx: [] }, 'inst', 0, '1').inst).toBe(0x13);
    expect(typeDigit({ note: null, inst: null, vol: null, fx: [] }, 'vol', 0, '7').vol).toBe(64);
    expect(typeDigit({ note: null, inst: null, vol: null, fx: [] }, 'fx2', 0, '4')).toEqual({ note: null, inst: null, vol: null, fx: [] });
    let st = run(initial(newSong('nes', 'x', 16)), { t: 'edit' }, { t: 'goto', field: 3 });
    st = run(st, { t: 'digit', d: '0' }, { t: 'digit', d: '3' }, { t: 'digit', d: '7' });
    expect(cellText(cellAt(st.hist.present, 0, 0, 0))).toBe('--- . .. 037');
    expect(st.cursor.row).toBe(1);
    expect(run(st, { t: 'digit', d: 'X' })).toBe(st);
  });

  it('selects, copies, pastes, transposes, interpolates, clears and undoes', () => {
    let st = run(initial(newSong('nes', 'x', 16)), { t: 'edit' }, { t: 'step', to: 1 }, { t: 'note', note: 60 }, { t: 'note', note: 62 });
    st = run(st, { t: 'goto', row: 0 }, { t: 'move', rows: 1, select: true });
    expect(st.sel).toEqual({ frame: 0, ch0: 0, ch1: 0, row0: 0, row1: 1 });
    st = run(st, { t: 'copy' }, { t: 'goto', row: 8 }, { t: 'paste' });
    expect([8, 9].map((r) => cellAt(st.hist.present, 0, 0, r).note)).toEqual([60, 62]);
    st = run(st, { t: 'goto', row: 8 }, { t: 'move', rows: 1, select: true }, { t: 'transpose', semis: 12 });
    expect(cellAt(st.hist.present, 0, 0, 9).note).toBe(74);
    st = run(st, { t: 'undo' });
    expect(cellAt(st.hist.present, 0, 0, 9).note).toBe(62);
    st = run(st, { t: 'redo' });
    expect(cellAt(st.hist.present, 0, 0, 9).note).toBe(74);
    st = run(st, { t: 'selectAll' });
    expect(st.sel).toMatchObject({ ch0: 0, ch1: 0, row0: 0, row1: 15 });
    st = run(st, { t: 'selectAll' });
    expect(st.sel).toMatchObject({ ch0: 0, ch1: 3 });
    st = run(st, { t: 'clear' });
    expect(cellAt(st.hist.present, 0, 0, 0).note).toBeNull();
  });

  it('inserts and deletes rows, moves across channels and frames, and loads fresh', () => {
    let st = run(initial(song3()), { t: 'edit' }, { t: 'insertRow' });
    expect(cellAt(st.hist.present, 0, 0, 1).note).toBe(60);
    st = run(st, { t: 'deleteRow' });
    expect(cellAt(st.hist.present, 0, 0, 0).note).toBe(60);
    st = run(st, { t: 'move', fields: 5 });
    expect(st.cursor).toMatchObject({ ch: 1, field: 0 });
    st = run(st, { t: 'move', frames: 1 });
    expect(st.cursor.frame).toBe(1);
    st = run(st, { t: 'move', rows: -1 });
    expect(st.cursor.row).toBe(15);
    const fresh = run(st, { t: 'load', song: newSong('gb') });
    expect(fresh.hist.past).toHaveLength(0);
    expect(fresh.edit).toBe(false);
  });
});

describe('keys', () => {
  const ctx = { field: 'note' as const, edit: true, playing: false, octave: 4, hasSel: false };
  it('plays FT2 note keys by position, an octave up on the top rows', () => {
    expect(noteForCode('KeyZ', 4)).toBe(60);
    expect(noteForCode('KeyQ', 4)).toBe(72);
    expect(noteForCode('Digit2', 4)).toBe(73);
    expect(noteForCode('Comma', 4)).toBe(72);
    expect(noteForCode('KeyF', 4)).toBeNull();
    expect(keyCommands(key('KeyZ', 'z'), ctx)).toEqual([{ kind: 'act', action: { t: 'note', note: 60 } }, { kind: 'preview', note: 60 }]);
    expect(keyCommands(key('KeyZ', 'z'), { ...ctx, edit: false })).toEqual([{ kind: 'preview', note: 60 }]);
    expect(keyCommands(key('KeyA', 'a'), ctx)).toEqual([{ kind: 'act', action: { t: 'note', note: 'off' } }]);
  });

  it('maps transport, modes, octave, step and editing', () => {
    expect(keyCommands(key('Enter', 'Enter'), ctx)).toEqual([{ kind: 'transport', mode: 'song' }]);
    expect(keyCommands(key('Enter', 'Enter', { shiftKey: true }), ctx)[0]).toEqual({ kind: 'transport', mode: 'pattern' });
    expect(keyCommands(key('Enter', 'Enter', { altKey: true }), ctx)[0]).toEqual({ kind: 'transport', mode: 'cursor' });
    expect(keyCommands(key('Space', ' '), ctx)[0]).toEqual({ kind: 'act', action: { t: 'edit' } });
    expect(keyCommands(key('Space', ' '), { ...ctx, playing: true })[0]).toEqual({ kind: 'transport', mode: 'stop' });
    expect(keyCommands(key('BracketRight', ']'), ctx)[0]).toEqual({ kind: 'act', action: { t: 'octave', by: 1 } });
    expect(keyCommands(key('BracketLeft', '[', { altKey: true }), ctx)[0]).toEqual({ kind: 'act', action: { t: 'step', by: -1 } });
    expect(keyCommands(key('F3', 'F3'), ctx)[0]).toEqual({ kind: 'act', action: { t: 'octave', to: 3 } });
    expect(keyCommands(key('KeyZ', 'z', { metaKey: true }), ctx)[0]).toEqual({ kind: 'act', action: { t: 'undo' } });
    expect(keyCommands(key('KeyV', 'v', { metaKey: true, altKey: true }), ctx)[0]).toEqual({ kind: 'act', action: { t: 'paste', mix: true } });
    expect(keyCommands(key('ArrowUp', 'ArrowUp', { metaKey: true, shiftKey: true }), ctx)[0]).toEqual({ kind: 'act', action: { t: 'transpose', semis: 12 } });
    expect(keyCommands(key('Backspace', 'Backspace'), ctx)[0]).toEqual({ kind: 'act', action: { t: 'clear' } });
    expect(keyCommands(key('Backspace', 'Backspace', { metaKey: true }), ctx)[0]).toEqual({ kind: 'act', action: { t: 'deleteRow' } });
    expect(keyCommands(key('KeyC', 'c'), { ...ctx, field: 'fx1' })).toEqual([{ kind: 'act', action: { t: 'digit', d: 'c' } }]);
    expect(keyCommands(key('Digit3', '3', { metaKey: true, altKey: true }), ctx)[0]).toEqual({ kind: 'act', action: { t: 'view', view: 'arrange' } });
  });
});

describe('what the views draw', () => {
  it('grid fields, heat, clips with notes, and the playhead in the song', () => {
    expect(cellFields({ note: 61, inst: 3, vol: 32, fx: [{ cmd: '0', x: 3, y: 7, xy: 0x37 }] })).toEqual(['C#4', '03', '20', '037', '...']);
    const s = song3();
    const h = heat(s);
    expect(h).toHaveLength(4);
    expect(h[0]).toHaveLength(48);
    expect(h[0]![0]).toBe(1);
    expect(h[1]!.every((v) => v === 0)).toBe(true);
    const clips = arrangeClips(s);
    const first = clips.find((c) => c.lane === 0 && c.start === 0)!;
    expect(first).toMatchObject({ length: 32, label: '00', repeatEvery: 16 });
    expect(first.notes.map((n) => n.t)).toEqual([0, 16]);
    expect(patternNotes(s, 0, '00')).toEqual([{ t: 0, len: 16, pitch: 60 }]);
    const m = playMap(s, { kind: 'selection', frame: 2, row0: 4 });
    expect(songPos(s, m, 0, 1)).toEqual({ frame: 2, row: 5, songRow: 37 });
    expect(playRequest(s, { kind: 'frames', from: 1, to: 2 }).song.order).toEqual(['F01', 'F02']);
  });
});

describe('export into staging', () => {
  it('renders the mix, stems and MIDI into an export folder and stages them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pipip-'));
    process.env.OZO_PIPIP_DIR = dir;
    const { exportSong } = await import('./routes');
    const s = { ...newSong('nes', 'Export Test', 8) };
    const out = await exportSong(save(setNote(s, { frame: 0, ch: 0, row: 0 }, 60, 1)), 1, { stage: false });
    const folder = readdirSync(join(dir, 'exports'))[0]!;
    const files = readdirSync(join(dir, 'exports', folder));
    expect(files).toContain('export-test.wav');
    expect(files).toContain('export-test - Pulse 1.wav');
    expect(files).toContain('export-test - Noise.mid');
    expect(files).toContain('export-test.mid');
    expect(load(readFileSync(join(dir, 'exports', folder, 'export-test.pipip.json'), 'utf8')).name).toBe('Export Test');
    expect(out.files).toHaveLength(1 + 1 + 4 + 1 + 4);
    expect(out.staged).toHaveLength(5);
    rmSync(dir, { recursive: true, force: true });
    delete process.env.OZO_PIPIP_DIR;
  });
});
