// Tests for the tracker groundwork: song model and save/load, macros and groove in the sequencer, edit operations
// and undo, transport requests, WAV and stem rendering, MIDI export and .mod import. Every song here is made in the test.
import { describe, expect, it } from 'bun:test';
import { CHIPS, validate } from './chips';
import { type Song, parseCell } from './format';
import { apply, clearBlock, copyBlock, deleteRow, history, insertRow, interpolate, pasteBlock, push, redo, setEffect, setInstrument, setNote, setVolume, transposeBlock, undo } from './edit';
import { midiFile, songNotes } from './midi';
import { MOD_RATE, periodToNote, readMod } from './mod';
import { peak, renderSong, renderStems, wav } from './render';
import { SAMPLE_NAMES } from './samples';
import { Sequencer, macroStep, macroValue, plan } from './sequencer';
import { SCHEMA, cellAt, cellText, check, fromEngine, fx, load, newSong, save, toEngine } from './song';
import { TUNES } from './tunes';
import { muteMask, playRequest, previewRequest, timingAt, toggleSolo } from './transport';

const semis = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

/** A small NES tracker song: two frames; pulse 1 changes pattern in frame 2, the triangle repeats its pattern. */
function small() {
  let s = newSong('nes', 'Test', 8);
  s = setNote(s, { frame: 0, ch: 0, row: 0 }, 60, 1);
  s = setNote(s, { frame: 0, ch: 0, row: 4 }, 64, 1);
  s = setNote(s, { frame: 0, ch: 2, row: 0 }, 36, 2);
  s = { ...s, channels: s.channels.map((c, ch) => ({ patterns: { ...c.patterns, '01': ch === 0 ? c.patterns['00']!.map((x, r) => (r === 0 ? { ...x, note: 67, inst: 1 } : x)) : c.patterns['00']! } })), order: [['00', '00', '00', '00'], ['01', '01', '00', '01']] };
  return s;
}

describe('song model', () => {
  it('writes cells as tracker text and reads them back', () => {
    for (const t of ['C#4 1 30 037', '--- . .. ...', '=== . .. ...', 'A-2 A 40 P80 401']) expect(cellText(parseCell(t))).toBe(t);
  });

  it('a new song has a pattern per channel and one frame', () => {
    const s = newSong('gb', 'x', 32);
    expect(s.schema).toBe(SCHEMA);
    expect(s.channels).toHaveLength(4);
    expect(s.order).toEqual([['00', '00', '00', '00']]);
    expect(check(s)).toEqual([]);
    expect(validate(toEngine(s), SAMPLE_NAMES)).toEqual([]);
  });

  it('per-channel patterns: a frame can reuse one channel’s pattern under another’s new one', () => {
    const s = small();
    expect(cellAt(s, 1, 0, 0).note).toBe(67);
    expect(cellAt(s, 1, 2, 0).note).toBe(36);
    const eng = toEngine(s);
    expect(eng.order).toEqual(['F00', 'F01']);
    expect(eng.patterns.F01![0]).toBe('G-4 1 .. ...|--- . .. ...|C-2 2 .. ...|--- . .. ...');
  });

  it('every bundled tune lifts into the model and flattens back to the same sound', () => {
    for (const tune of TUNES) {
      const back = toEngine(fromEngine(tune));
      const a = plan(tune).ticks, b = plan(back).ticks;
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i += 97) expect(b[i]!.ch).toEqual(a[i]!.ch);
    }
  });

  it('saves with a schema version and loads it back; old engine songs load too; newer schemas are refused', () => {
    const s = { ...small(), groove: [6, 5], loop: 1 };
    const text = save(s);
    expect(JSON.parse(text).schema).toBe(SCHEMA);
    expect(JSON.parse(text).channels[0].patterns['00'][0]).toBe('C-4 1 .. ...');
    expect(load(text)).toEqual(s);
    expect(load(JSON.stringify(TUNES[0])).order.length).toBe(TUNES[0]!.order.length);
    expect(() => load(JSON.stringify({ ...JSON.parse(text), schema: SCHEMA + 1 }))).toThrow(/newer/);
    expect(() => load(JSON.stringify({ ...JSON.parse(text), loop: 9 }))).toThrow(/loop/);
  });
});

describe('macros, groove and start position', () => {
  it('macro steps loop while held and run past the release once let go', () => {
    const m = { values: [10, 20, 30, 40, 50], loop: 1, release: 3 };
    expect([0, 1, 2, 3, 4, 5].map((n) => macroStep(m, n, null))).toEqual([0, 1, 2, 1, 2, 1]);
    expect([6, 7, 8, 9].map((n) => macroStep(m, n, 6))).toEqual([3, 4, 4, 4]);
    expect(macroValue({ values: [1, 2] }, 9, null)).toBe(2);
    expect(macroStep({ values: [] }, 0, null)).toBe(-1);
  });

  const withInst = (macros: object): Song => ({
    name: 'm', chip: 'nes', tempo: 125, speed: 6,
    instruments: [{ name: 'p', wave: 'pulse', duty: 0.5, macros } as Song['instruments'][0]],
    patterns: { A: ['A-4 1 .. ...|---|---|---', '--- . .. ...|---|---|---'] }, order: ['A'],
  });

  it('a volume macro shapes the level on the chip’s steps', () => {
    const t = plan(withInst({ volume: { values: [15, 10, 5, 0] } })).ticks;
    expect(t.slice(0, 5).map((x) => Math.round(x.ch[0]!.v * 15))).toEqual([15, 10, 5, 0, 0]);
  });

  it('arp, pitch and duty macros move the note and the width per tick', () => {
    const arp = plan(withInst({ arp: { values: [0, 4, 7], loop: 0 } })).ticks;
    expect(arp.slice(0, 6).map((x) => Math.round(semis(x.ch[0]!.f)))).toEqual([69, 73, 76, 69, 73, 76]);
    const bend = plan(withInst({ pitch: { values: [16] } })).ticks;
    expect(semis(bend[3]!.ch[0]!.f)).toBeCloseTo(72, 6);
    const duty = plan(withInst({ duty: { values: [32, 64, 128, 192] } })).ticks;
    expect(duty.slice(0, 4).map((x) => x.ch[0]!.duty)).toEqual([0.125, 0.25, 0.5, 0.75]);
  });

  it('groove alternates ticks per row until an Fxx speed ends it', () => {
    const song: Song = { name: 'g', chip: 'nes', tempo: 125, speed: 6, groove: [6, 3], instruments: [{ name: 'p', wave: 'pulse' }],
      patterns: { A: ['C-4 1 .. ...|---|---|---', '---|---|---|---', '---|---|---|---', '--- . .. F04|---|---|---', '---|---|---|---'] }, order: ['A'] };
    const rows = plan(song).ticks.filter((t) => t.k === 0).length;
    expect(rows).toBe(5);
    expect(plan(song).ticks).toHaveLength(6 + 3 + 6 + 4 + 4);
  });

  it('starts from an order and row with the speed and instruments in force there', () => {
    const song: Song = { name: 's', chip: 'nes', tempo: 125, speed: 6, instruments: [{ name: 'a', wave: 'pulse' }, { name: 'b', wave: 'pulse', duty: 0.125 }],
      patterns: { A: ['C-4 2 .. F03|---|---|---', '---|---|---|---'], B: ['D-4 . .. ...|---|---|---', '---|---|---|---'] }, order: ['A', 'B'] };
    const s = new Sequencer(song, { order: 1, row: 0 });
    const t = s.next();
    expect(t.order).toBe(1);
    expect(s.speed).toBe(3);
    expect(t.ch[0]!.duty).toBe(0.125);
  });

  it('muted channels are silent but keep running', () => {
    const s = new Sequencer(toEngine(small()));
    s.mute = [true];
    expect(s.next().ch[0]!.v).toBe(0);
    s.mute = [];
    expect(s.next().ch[0]!.v).toBeGreaterThan(0);
  });
});

describe('edit operations', () => {
  const at = { frame: 0, ch: 0, row: 2 };

  it('set note, instrument, volume and effect, leaving other patterns shared', () => {
    const s0 = small();
    let s = setNote(s0, at, 62, 3);
    expect(cellAt(s, 0, 0, 2)).toMatchObject({ note: 62, inst: 3 });
    expect(s.channels[1]).toBe(s0.channels[1]!);
    expect(cellAt(s0, 0, 0, 2).note).toBeNull();
    s = setInstrument(setVolume(s, at, 99), at, 2);
    expect(cellAt(s, 0, 0, 2)).toMatchObject({ inst: 2, vol: 64 });
    s = setEffect(s, at, 0, fx('0', 0x37));
    s = setEffect(s, at, 1, fx('4', 0x46));
    expect(cellText(cellAt(s, 0, 0, 2))).toBe('D-4 2 40 037 446');
    s = setEffect(s, at, 0, null);
    expect(cellText(cellAt(s, 0, 0, 2))).toBe('D-4 2 40 446');
    expect(cellAt(setNote(s, at, 'off'), 0, 0, 2).note).toBe('off');
    expect(cellAt(setNote(s, at, null), 0, 0, 2)).toMatchObject({ note: null, inst: null });
  });

  it('insert and delete rows keep the pattern length', () => {
    const s = small();
    const ins = insertRow(s, { frame: 0, ch: 0, row: 0 });
    expect(cellAt(ins, 0, 0, 1).note).toBe(60);
    expect(cellAt(ins, 0, 0, 5).note).toBe(64);
    expect(ins.channels[0]!.patterns['00']).toHaveLength(8);
    const del = deleteRow(s, { frame: 0, ch: 0, row: 0 });
    expect(cellAt(del, 0, 0, 3).note).toBe(64);
    expect(del.channels[0]!.patterns['00']).toHaveLength(8);
  });

  it('transposes a block, copies, cuts and pastes (replace and mix)', () => {
    const s = small();
    const block = { frame: 0, ch0: 2, ch1: 0, row0: 4, row1: 0 }; // backwards: normalised
    const up = transposeBlock(s, block, 12);
    expect([cellAt(up, 0, 0, 0).note, cellAt(up, 0, 0, 4).note, cellAt(up, 0, 2, 0).note]).toEqual([72, 76, 48]);
    expect(cellAt(transposeBlock(s, block, 200), 0, 0, 0).note).toBe(119);
    const clip = copyBlock(s, { frame: 0, ch0: 0, ch1: 0, row0: 0, row1: 1 });
    expect(clip).toHaveLength(1);
    const pasted = pasteBlock(s, { frame: 0, ch: 1, row: 6 }, clip);
    expect(cellAt(pasted, 0, 1, 6).note).toBe(60);
    expect(pasted.channels[1]!.patterns['00']).toHaveLength(8);
    const cut = clearBlock(s, { frame: 0, ch0: 0, ch1: 0, row0: 0, row1: 0 });
    expect(cellAt(cut, 0, 0, 0).note).toBeNull();
    const mixed = pasteBlock(setVolume(s, { frame: 0, ch: 0, row: 0 }, 10), { frame: 0, ch: 0, row: 0 }, [[{ note: 50, inst: 9, vol: 40, fx: [fx('P', 0x40)] }]], 'mix');
    expect(cellText(cellAt(mixed, 0, 0, 0))).toBe('C-4 1 0A P40');
  });

  it('interpolates volume and an effect parameter between a block’s ends', () => {
    let s = setVolume(setVolume(small(), { frame: 0, ch: 0, row: 0 }, 0), { frame: 0, ch: 0, row: 4 }, 0x40);
    s = interpolate(s, { frame: 0, ch0: 0, ch1: 0, row0: 0, row1: 4 }, 'vol');
    expect([0, 1, 2, 3, 4].map((r) => cellAt(s, 0, 0, r).vol)).toEqual([0, 16, 32, 48, 64]);
    s = setEffect(setEffect(s, { frame: 0, ch: 1, row: 0 }, 0, fx('P', 0x20)), { frame: 0, ch: 1, row: 3 }, 0, fx('P', 0x80));
    s = interpolate(s, { frame: 0, ch0: 1, ch1: 1, row0: 0, row1: 3 }, 'P');
    expect([1, 2].map((r) => cellAt(s, 0, 1, r).fx[0]!.xy)).toEqual([0x40, 0x60]);
  });

  it('undo and redo walk the history; no-op edits are not recorded', () => {
    let h = history(small());
    h = apply(h, (s) => setNote(s, { frame: 0, ch: 0, row: 1 }, 70, 1));
    h = apply(h, (s) => transposeBlock(s, { frame: 0, ch0: 0, ch1: 0, row0: 0, row1: 7 }, 1));
    expect(cellAt(h.present, 0, 0, 1).note).toBe(71);
    h = undo(h);
    expect(cellAt(h.present, 0, 0, 1).note).toBe(70);
    h = undo(undo(h));
    expect(cellAt(h.present, 0, 0, 1).note).toBeNull();
    expect(undo(h)).toBe(h);
    h = redo(h);
    expect(cellAt(h.present, 0, 0, 1).note).toBe(70);
    expect(push(h, h.present)).toBe(h);
    expect(apply(h, (s) => s).past).toHaveLength(h.past.length);
    expect(push(history(1), 2, 1).past).toEqual([1]);
  });
});

describe('transport', () => {
  it('plays the song, a pattern on a loop, from the cursor, or a looped selection', () => {
    const s = { ...small(), channels: small().channels.map((c, ch) => (ch === 3 ? { patterns: { ...c.patterns, '00': c.patterns['00']!.map((x, r) => (r === 1 ? { ...x, fx: [fx('F', 3)] } : x)) } } : c)) };
    expect(playRequest(s, { kind: 'song' }).song.order).toEqual(['F00', 'F01']);
    const pat = playRequest(s, { kind: 'pattern', frame: 1 });
    expect(pat.song.order).toEqual(['F01']);
    expect(pat.song.speed).toBe(3);
    expect(playRequest(s, { kind: 'cursor', frame: 1, row: 2 }).start).toEqual({ order: 1, row: 2 });
    const sel = playRequest(s, { kind: 'selection', block: { frame: 0, ch0: 0, ch1: 3, row0: 4, row1: 6 } });
    expect(sel.song.order).toEqual(['SEL']);
    expect(sel.song.patterns.SEL).toHaveLength(3);
    expect(sel.song.patterns.SEL![0]!.startsWith('E-4')).toBe(true);
    expect(timingAt(s, 0, 1).speed).toBe(6);
    expect(timingAt(s, 0, 2).speed).toBe(3);
  });

  it('mute and solo fold into one mask', () => {
    expect(muteMask([true, false, false, false], [false, false, false, false], 4)).toEqual([true, false, false, false]);
    expect(muteMask([true], [false, false, true, false], 4)).toEqual([true, true, false, true]);
    expect(toggleSolo([false, true, false], 0)).toEqual([true, true, false]);
    expect(toggleSolo([false, true, false], 0, true)).toEqual([true, false, false]);
    expect(toggleSolo([true, false, false], 0, true)).toEqual([false, false, false]);
  });

  it('previews a note on the first channel that can play the instrument, then releases', () => {
    const s = newSong('nes');
    const tri = s.instruments.findIndex((i) => i.wave === 'triangle') + 1;
    const p = previewRequest(s, tri, 48, 4);
    expect(p.channel).toBe(2);
    const ticks = plan(p.song).ticks;
    expect(Math.round(semis(ticks[0]!.ch[2]!.f))).toBe(48);
    expect(ticks[ticks.length - 1]!.ch[2]!.v).toBe(0);
    expect(() => previewRequest(s, 99, 60)).toThrow();
  });
});

describe('rendering and export', () => {
  const song = toEngine(small());

  it('renders a WAV whose length matches the song plus the tail', () => {
    const a = renderSong(song, { sampleRate: 22050, tail: 0.25 });
    expect(a.seconds).toBeCloseTo(plan(song).seconds + 0.25, 2);
    expect(peak(a)).toBeGreaterThan(0.05);
    expect(peak(a)).toBeLessThanOrEqual(1);
    const w = wav(a);
    expect(String.fromCharCode(...w.subarray(0, 4))).toBe('RIFF');
    expect(new DataView(w.buffer).getUint32(24, true)).toBe(22050);
    expect(w.length).toBe(44 + a.left.length * 4);
  });

  it('stems are one per channel and sum back to the mix', () => {
    const mix = renderSong(song, { sampleRate: 22050 });
    const stems = renderStems(song, { sampleRate: 22050 });
    expect(stems.map((s) => s.name)).toEqual(CHIPS.nes.channels.map((c) => c.name));
    let err = 0;
    for (let i = 0; i < mix.left.length; i += 7) err = Math.max(err, Math.abs(stems.reduce((n, s) => n + s.audio.left[i]!, 0) - mix.left[i]!));
    expect(err).toBeLessThan(1e-4);
    expect(peak(stems[1]!.audio)).toBe(0); // pulse 2 is empty in this song
  });

  it('exports MIDI: a tempo track and a track per channel, notes on rows, tempo from speed', () => {
    const { notes, tempos, rows } = songNotes(song);
    expect(rows).toBe(16);
    expect(notes.filter((n) => n.ch === 0).map((n) => [n.at, n.end, n.note])).toEqual([[0, 96, 60], [96, 192, 64], [192, 288, 67], [288, 384, 64]]);
    expect(notes.filter((n) => n.ch === 2).map((n) => [n.at, n.end, n.note])).toEqual([[0, 192, 36], [192, 384, 36]]); // the bass pattern plays in both frames
    expect(tempos).toEqual([{ at: 0, usPerQuarter: 400000 }]); // tempo 150, speed 6: 150 BPM
    const f = midiFile(song);
    expect(String.fromCharCode(...f.subarray(0, 4))).toBe('MThd');
    expect((f[10]! << 8) | f[11]!).toBe(5);
    expect((f[12]! << 8) | f[13]!).toBe(96);
    const one = midiFile(song, 2);
    expect((one[10]! << 8) | one[11]!).toBe(2);
    expect(Array.from(one).join(',')).toContain([0x90 | 2, 36].join(','));
  });

  it('every bundled tune exports MIDI and renders', () => {
    for (const tune of TUNES) {
      expect(midiFile(tune).length).toBeGreaterThan(100);
      expect(songNotes(tune).notes.length).toBeGreaterThan(10);
    }
    expect(peak(renderSong(TUNES[0]!, { sampleRate: 8000 }))).toBeGreaterThan(0.05);
  });
});

/** A tiny 4-channel module written here (two samples, one pattern), byte by byte. */
function makeMod(): Uint8Array {
  const sampleLen = [32, 16];
  const head = new Uint8Array(1084);
  const put = (o: number, s: string) => { for (let i = 0; i < s.length; i++) head[o + i] = s.charCodeAt(i); };
  put(0, 'test tune');
  sampleLen.forEach((len, i) => {
    const o = 20 + i * 30;
    put(o, `smp${i + 1}`);
    head[o + 22] = 0; head[o + 23] = len / 2; head[o + 25] = i ? 32 : 64; head[o + 29] = 1;
  });
  head[950] = 2; head[952] = 0; head[953] = 0;
  put(1080, 'M.K.');
  const pat = new Uint8Array(64 * 4 * 4);
  const cell = (row: number, ch: number, smp: number, period: number, cmd: number, xy: number) => {
    const o = (row * 4 + ch) * 4;
    pat[o] = (smp & 0xf0) | (period >> 8); pat[o + 1] = period & 255; pat[o + 2] = ((smp & 15) << 4) | cmd; pat[o + 3] = xy;
  };
  cell(0, 0, 1, 428, 0x0, 0x37);
  cell(0, 1, 2, 214, 0xc, 0x20);
  cell(1, 0, 0, 0, 0xf, 0x03);
  cell(2, 2, 1, 856, 0xd, 0x00);
  const data = new Uint8Array(48).map((_, i) => (i < 32 ? (i % 2 ? 0x40 : 0xc0) : 0x10));
  return Uint8Array.from([...head, ...pat, ...data]);
}

describe('.mod import', () => {
  it('maps periods to notes (428 is C-4)', () => {
    expect(periodToNote(428)).toBe(60);
    expect(periodToNote(214)).toBe(72);
    expect(periodToNote(856)).toBe(48);
  });

  it('reads patterns, order, samples and the effects that mean the same, counting the rest', () => {
    const { song, samples, dropped } = readMod(makeMod());
    expect(song.name).toBe('test tune');
    expect(song.chip).toBe('amiga');
    expect(song.order).toEqual([['00', '00', '00', '00'], ['00', '00', '00', '00']]);
    expect(cellText(cellAt(song, 0, 0, 0))).toBe('C-4 1 .. 037');
    expect(cellText(cellAt(song, 0, 1, 0))).toBe('C-5 2 20 ...');
    expect(cellText(cellAt(song, 0, 0, 1))).toBe('--- . .. F03');
    expect(dropped).toEqual({ D: 1 });
    expect(samples[0]!.data.length).toBe(32);
    expect(samples[0]!.data[0]).toBe(-64);
    expect(song.samples!.map((s) => [s.name, s.rate, s.data.length])).toEqual([['mod-01', MOD_RATE, 32], ['mod-02', MOD_RATE, 16]]);
    expect(song.instruments[1]!.volume).toBe(0.5);
    expect(check(song)).toEqual([]);
    const eng = toEngine(song);
    expect(validate(eng, [...SAMPLE_NAMES, ...eng.samples!.map((s) => s.name)])).toEqual([]);
    expect(load(save(song))).toEqual(song);
    expect(peak(renderSong(eng, { sampleRate: 8000 }))).toBeGreaterThan(0);
  });

  it('refuses files that are not 4-channel modules', () => {
    expect(() => readMod(new Uint8Array(100))).toThrow(/short/);
    expect(() => readMod(new Uint8Array(2000))).toThrow(/4-channel/);
  });
});
