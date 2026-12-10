// Read a basic 4-channel ProTracker-style .mod into the tracker model, for the person's own modules only: nothing
// is bundled, fetched or shipped. 31 samples, "M.K." (or M!K!, FLT4, 4CHN) at byte 1080, 64-row patterns of 4-byte
// cells, then 8-bit signed sample data. It lands on the Amiga-ish chip with the samples carried in the song.
//
// Mapped: notes (period 428 is C-4, the sample's own pitch at 8363 Hz), instruments, effects that mean the same here
// (0 arpeggio, 1/2 slides, 3 tone portamento, 4 vibrato, A volume slide, C volume, F speed/tempo). Dropped and counted:
// everything else (9 offset, B jump, D break, E extended…). Sample loops are kept as data but play as one-shots.
import type { Cell, Fx, Instrument, SongSample } from './format';
import { SCHEMA, type TrackerSong, hex } from './song';

const KEEP = new Set(['0', '1', '2', '3', '4', 'A', 'C', 'F']);
export const MOD_RATE = 8363;

export interface ModSample { name: string; length: number; finetune: number; volume: number; loopStart: number; loopLength: number; data: Int8Array }
export interface ModImport { song: TrackerSong; samples: ModSample[]; dropped: Record<string, number> }

/** MIDI note for an Amiga period (428 = C-4). */
export const periodToNote = (period: number): number => 60 + Math.round(12 * Math.log2(428 / period));

export function readMod(bytes: Uint8Array, name?: string): ModImport {
  if (bytes.length < 1084) throw new Error('too short to be a .mod');
  const str = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n)).replace(/\0.*$/s, '').trim();
  const tag = str(1080, 4);
  if (!['M.K.', 'M!K!', 'FLT4', '4CHN'].includes(tag)) throw new Error(`not a 4-channel .mod (tag "${tag}")`);
  const u16 = (o: number) => (bytes[o]! << 8) | bytes[o + 1]!;
  const samples: ModSample[] = [];
  for (let i = 0; i < 31; i++) {
    const o = 20 + i * 30;
    const ft = bytes[o + 24]! & 15;
    samples.push({ name: str(o, 22), length: u16(o + 22) * 2, finetune: ft > 7 ? ft - 16 : ft, volume: Math.min(64, bytes[o + 25]!), loopStart: u16(o + 26) * 2, loopLength: u16(o + 28) * 2, data: new Int8Array(0) });
  }
  const songLength = Math.max(1, Math.min(128, bytes[950]!));
  const order = Array.from(bytes.subarray(952, 952 + songLength));
  const patternCount = Math.max(...Array.from(bytes.subarray(952, 1080))) + 1;
  let o = 1084;
  const dropped: Record<string, number> = {};
  const channels = Array.from({ length: 4 }, () => ({ patterns: {} as Record<string, Cell[]> }));
  for (let p = 0; p < patternCount; p++) {
    const cols: Cell[][] = [[], [], [], []];
    for (let r = 0; r < 64; r++) for (let ch = 0; ch < 4; ch++) {
      const b0 = bytes[o]! ?? 0, b1 = bytes[o + 1]! ?? 0, b2 = bytes[o + 2]! ?? 0, b3 = bytes[o + 3]! ?? 0;
      o += 4;
      const smp = (b0 & 0xf0) | (b2 >> 4), period = ((b0 & 15) << 8) | b1, cmd = (b2 & 15).toString(16).toUpperCase(), xy = b3;
      const cell: Cell = { note: period ? Math.max(12, Math.min(119, periodToNote(period))) : null, inst: smp || null, vol: null, fx: [] };
      if (cmd !== '0' || xy) {
        if (cmd === 'C') cell.vol = Math.min(64, xy);
        else if (KEEP.has(cmd)) cell.fx.push({ cmd, x: xy >> 4, y: xy & 15, xy } as Fx);
        else dropped[cmd] = (dropped[cmd] ?? 0) + 1;
      }
      cols[ch]!.push(cell);
    }
    cols.forEach((c, ch) => { channels[ch]!.patterns[hex(p)] = c; });
  }
  for (const s of samples) {
    s.data = new Int8Array(bytes.buffer.slice(bytes.byteOffset + o, bytes.byteOffset + Math.min(bytes.length, o + s.length)));
    o += s.length;
  }
  // Instruments keep the module's numbering (sample n is instrument n), so cells need no renumbering.
  const used = samples.map((s, i) => ({ s, i })).filter(({ s }) => s.length > 2);
  const last = used.length ? used[used.length - 1]!.i + 1 : 0;
  const songSamples: SongSample[] = used.map(({ s, i }) => ({ name: `mod-${hex(i + 1)}`, kind: 'oneshot', rate: MOD_RATE, data: Array.from(s.data, (x) => x / 128) }));
  const instruments: Instrument[] = Array.from({ length: last }, (_, i) => {
    const s = samples[i]!;
    return s.length > 2
      ? { name: s.name || `Sample ${hex(i + 1)}`, wave: 'sample', sample: `mod-${hex(i + 1)}`, volume: s.volume / 64 }
      : { name: s.name || `(empty ${hex(i + 1)})`, wave: 'sample', sample: 'organ', volume: 0 };
  });
  return {
    song: {
      schema: SCHEMA, name: name ?? (str(0, 20) || 'Imported module'), chip: 'amiga', tempo: 125, speed: 6, rows: 64,
      about: 'Imported from a .mod the user owns.', instruments, channels,
      order: order.map((p) => [hex(p), hex(p), hex(p), hex(p)]), loop: 0, samples: songSamples,
    },
    samples, dropped,
  };
}
