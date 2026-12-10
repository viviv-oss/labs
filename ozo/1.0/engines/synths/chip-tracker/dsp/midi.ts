// MIDI export: a Standard MIDI File (type 1) with a tempo track and one track per chip channel, from one pass of the
// song as the sequencer plays it (so order, loop point and Fxx speed and tempo changes are honoured). Four rows make
// a beat (96 ticks per quarter, 24 per row); a row whose length changes writes a tempo event so the file stays in time.
// Notes run until the channel's next note or key off; volume becomes velocity. Arpeggios, slides and macros are
// sound, not notes, and are left out. A noise channel goes to MIDI channel 10 (drums).
import { CHIPS } from './chips';
import { type Song, parseRow } from './format';
import { Sequencer } from './sequencer';

export const PPQ = 96;
const ROW = PPQ / 4;

interface NoteEv { ch: number; at: number; end: number; note: number; vel: number }

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}

function track(events: { at: number; data: number[] }[]): number[] {
  events.sort((a, b) => a.at - b.at || (a.data[0]! & 0xf0) - (b.data[0]! & 0xf0)); // note-offs (0x80) before note-ons (0x90) at a time
  const body: number[] = [];
  let last = 0;
  for (const e of events) { body.push(...vlq(e.at - last), ...e.data); last = e.at; }
  body.push(0, 0xff, 0x2f, 0);
  return [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255, ...body];
}

const text = (type: number, s: string): number[] => { const b = [...new TextEncoder().encode(s)]; return [0xff, type, ...vlq(b.length), ...b]; };

/** The notes of one pass, per channel, in MIDI ticks. */
export function songNotes(song: Song): { notes: NoteEv[]; tempos: { at: number; usPerQuarter: number }[]; rows: number } {
  const chip = CHIPS[song.chip], n = chip.channels.length;
  const parsed = Object.fromEntries(Object.entries(song.patterns).map(([id, rows]) => [id, rows.map((r) => parseRow(r, n))]));
  const seq = new Sequencer(song);
  const notes: NoteEv[] = [], tempos: { at: number; usPerQuarter: number }[] = [];
  const open: (NoteEv | null)[] = Array(n).fill(null);
  const vol: number[] = Array(n).fill(64);
  let row = -1, rowStart = 0, lastUs = 0;
  const closeRow = () => {
    if (row < 0) return;
    const us = Math.round(rowStart * 4 * 1e6); // seconds per row × 4 rows a beat, in µs
    if (us !== lastUs) { tempos.push({ at: row * ROW, usPerQuarter: us }); lastUs = us; }
  };
  let guard = 0;
  while (seq.loops < 1 && guard++ < 400000) {
    const tick = seq.next();
    if (tick.k === 0) {
      closeRow();
      row++; rowStart = 0;
      const cells = parsed[song.order[tick.order]!]![tick.row]!;
      cells.forEach((c, ch) => {
        if (c.vol !== null) vol[ch] = c.vol;
        const at = row * ROW;
        const isPorta = c.fx.some((f) => f.cmd === '3');
        if ((typeof c.note === 'number' && !(isPorta && open[ch])) || c.note === 'off') {
          if (open[ch]) { open[ch]!.end = at; open[ch] = null; }
        }
        if (typeof c.note === 'number' && !(isPorta && open[ch])) {
          if (c.vol === null) vol[ch] = 64;
          const cv = c.fx.find((f) => f.cmd === 'C');
          const v = cv ? Math.min(64, cv.xy) : vol[ch]!;
          const ev: NoteEv = { ch, at, end: -1, note: c.note, vel: Math.max(1, Math.min(127, Math.round((v / 64) * 127))) };
          notes.push(ev); open[ch] = ev;
        }
      });
    }
    rowStart += tick.dur;
  }
  closeRow();
  const end = (row + 1) * ROW;
  for (const o of open) if (o) o.end = end;
  return { notes, tempos, rows: row + 1 };
}

/**
 * The song as a type 1 MIDI file. `channel` writes only that chip channel (one file per channel, for Live's tracks);
 * otherwise every channel is its own track.
 */
export function midiFile(song: Song, channel?: number): Uint8Array {
  const chip = CHIPS[song.chip];
  const { notes, tempos } = songNotes(song);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1];
  const chans = channel === undefined ? chip.channels.map((_, i) => i) : [channel];
  const tempoTrack = track([
    { at: 0, data: text(0x03, song.name) },
    { at: 0, data: [0xff, 0x58, 4, 4, 2, 24, 8] },
    ...tempos.map((t) => ({ at: t.at, data: [0xff, 0x51, 3, (t.usPerQuarter >> 16) & 255, (t.usPerQuarter >> 8) & 255, t.usPerQuarter & 255] })),
  ]);
  const tracks = chans.map((ch) => {
    const name = chip.channels[ch]!.name;
    const noise = chip.channels[ch]!.waves.length === 1 && chip.channels[ch]!.waves[0] === 'noise';
    const mc = noise ? 9 : ch % 16 === 9 ? 10 : ch % 16;
    const evs: { at: number; data: number[] }[] = [{ at: 0, data: text(0x03, name) }];
    for (const nt of notes) if (nt.ch === ch && nt.end > nt.at) {
      evs.push({ at: nt.at, data: [0x90 | mc, nt.note & 127, nt.vel] }, { at: nt.end, data: [0x80 | mc, nt.note & 127, 0] });
    }
    return track(evs);
  });
  const count = tracks.length + 1;
  return Uint8Array.from([...head, (count >> 8) & 255, count & 255, (PPQ >> 8) & 255, PPQ & 255, ...tempoTrack, ...tracks.flat()]);
}
