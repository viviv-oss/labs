// The chip presets: how many channels, which waves each channel may play, volume and pulse-width resolution, pan.
// These are characters inspired by the classic sound chips, not emulations of any one chip's registers.
import type { ChipId, Song, Wave } from './format';

export interface ChipChannel { name: string; waves: readonly Wave[]; pan: number }

export interface Chip {
  id: ChipId;
  name: string;
  line: string;
  channels: readonly ChipChannel[];
  /** Volume levels the channel can hold (16 is a 4-bit volume). */
  volSteps: number;
  /** Pulse widths the chip can make; empty means any width. */
  dutySteps: readonly number[];
  /** Whether instruments may use the low-pass filter, ring and sync. */
  filter: boolean;
  /** The chip's own output character: bit depth and sample rate it reduces to (0 = off). */
  bits: number;
  rate: number;
}

const DUTY4 = [0.125, 0.25, 0.5, 0.75] as const;

export const CHIPS: Record<ChipId, Chip> = {
  nes: {
    id: 'nes', name: 'NES-like', line: 'Two pulses (four widths), a stepped triangle for bass, and noise in long and short modes.',
    channels: [
      { name: 'Pulse 1', waves: ['pulse'], pan: -0.15 },
      { name: 'Pulse 2', waves: ['pulse'], pan: 0.15 },
      { name: 'Triangle', waves: ['triangle'], pan: 0 },
      { name: 'Noise', waves: ['noise'], pan: 0 },
    ],
    volSteps: 16, dutySteps: DUTY4, filter: false, bits: 0, rate: 0,
  },
  gb: {
    id: 'gb', name: 'Game Boy-like', line: 'Two pulses, a 32-step 4-bit wave channel, and noise; a little lo-fi on the way out.',
    channels: [
      { name: 'Pulse 1', waves: ['pulse'], pan: -0.3 },
      { name: 'Pulse 2', waves: ['pulse'], pan: 0.3 },
      { name: 'Wave', waves: ['wave'], pan: 0 },
      { name: 'Noise', waves: ['noise'], pan: 0 },
    ],
    volSteps: 16, dutySteps: DUTY4, filter: false, bits: 8, rate: 0,
  },
  c64: {
    id: 'c64', name: 'C64-like', line: 'Three voices, each pulse, triangle, saw or noise, with free pulse width, ring and sync, and a resonant low-pass.',
    channels: [
      { name: 'Voice 1', waves: ['pulse', 'tri', 'saw', 'noise'], pan: -0.2 },
      { name: 'Voice 2', waves: ['pulse', 'tri', 'saw', 'noise'], pan: 0 },
      { name: 'Voice 3', waves: ['pulse', 'tri', 'saw', 'noise'], pan: 0.2 },
    ],
    volSteps: 256, dutySteps: [], filter: true, bits: 0, rate: 0,
  },
  amiga: {
    id: 'amiga', name: 'Amiga-ish 4-channel', line: 'Four 8-bit sample channels, hard-panned left, right, right, left, playing short self-made samples.',
    channels: [
      { name: 'Ch 1', waves: ['sample'], pan: -0.6 },
      { name: 'Ch 2', waves: ['sample'], pan: 0.6 },
      { name: 'Ch 3', waves: ['sample'], pan: 0.6 },
      { name: 'Ch 4', waves: ['sample'], pan: -0.6 },
    ],
    volSteps: 64, dutySteps: [], filter: false, bits: 0, rate: 22050,
  },
};

export const CHIP_IDS = Object.keys(CHIPS) as ChipId[];

/** Snap a width to the nearest the chip can make, kept away from 0 and 1 (which would be silence). */
export function snapDuty(chip: Chip, d: number): number {
  if (!chip.dutySteps.length) return Math.min(0.97, Math.max(0.03, d));
  let best = chip.dutySteps[0]!;
  for (const s of chip.dutySteps) if (Math.abs(s - d) < Math.abs(best - d)) best = s;
  return best;
}

/** Snap a level 0..1 to the chip's volume steps. */
export const snapVol = (chip: Chip, v: number): number => Math.round(Math.min(1, Math.max(0, v)) * (chip.volSteps - 1)) / (chip.volSteps - 1);

/** Problems with a song for its chip: unknown chip, waves a channel can't play, missing patterns or samples. Empty when fine. */
export function validate(song: Song, sampleNames: readonly string[] = []): string[] {
  const chip = CHIPS[song.chip];
  if (!chip) return [`unknown chip "${song.chip}"`];
  const out: string[] = [];
  for (const id of song.order) if (!song.patterns[id]) out.push(`order names missing pattern "${id}"`);
  for (const [id, rows] of Object.entries(song.patterns)) {
    rows.forEach((row, r) => {
      const cells = row.split('|');
      if (cells.length !== chip.channels.length) out.push(`pattern ${id} row ${r}: ${cells.length} cells, ${chip.name} has ${chip.channels.length} channels`);
      cells.forEach((c, ch) => {
        const inst = c.trim().split(/\s+/)[1];
        if (!inst || /^\.+$/.test(inst)) return;
        const i = song.instruments[parseInt(inst, 16) - 1];
        if (!i) { out.push(`pattern ${id} row ${r}: no instrument ${inst}`); return; }
        const chan = chip.channels[ch];
        if (chan && !chan.waves.includes(i.wave)) out.push(`pattern ${id} row ${r}: ${chan.name} can't play ${i.wave} (${i.name})`);
      });
    });
  }
  for (const i of song.instruments) {
    if (i.wave === 'sample' && sampleNames.length && !sampleNames.includes(i.sample ?? '')) out.push(`${i.name}: no sample "${i.sample}"`);
    if (i.wave === 'wave' && (i.table?.length !== 32 || i.table.some((v) => v < 0 || v > 15 || !Number.isInteger(v)))) out.push(`${i.name}: a wave table is 32 steps of 0..15`);
    if (!chip.filter && (i.ring || i.sync || i.filter)) out.push(`${i.name}: ${chip.name} has no ring, sync or filter`);
  }
  return out;
}
