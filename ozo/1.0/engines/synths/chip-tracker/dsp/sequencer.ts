// The tracker sequencer: turns a Song into ticks, each tick saying what every channel sounds like (wave, pitch,
// level, width…). Pure TypeScript, no audio: the AudioWorklet (processor.js), the numpy renderer and the tests all
// read the same ticks, so the timing and effect maths live in one place.
import { type Adsr, adsrLevel } from '../../engine/adsr';
import { midiToHz } from '../../engine/types';
import { CHIPS, type Chip, snapDuty, snapVol } from './chips';
import { type Cell, type Instrument, type Macro, type Song, WAVES, parseRow } from './format';
import { SAMPLE_NAMES } from './samples';

/** Seconds per tick at a tracker tempo. */
export const tickSeconds = (tempo: number): number => 2.5 / tempo;
/** Seconds per row. */
export const rowSeconds = (tempo: number, speed: number): number => speed * tickSeconds(tempo);
/** Musical BPM, four rows to the beat. */
export const songBpm = (tempo: number, speed: number): number => (6 * tempo) / speed;
/** Arpeggio: the semitone offset on tick `k` of a row with 0xy. */
export const arpOffset = (x: number, y: number, k: number): number => [0, x, y][k % 3]!;
/** Vibrato offset in semitones: depth in 1/16 semitone, phase in cycles. */
export const vibratoOffset = (depth: number, phase: number): number => (depth / 16) * Math.sin(2 * Math.PI * phase);
/** One tick of a volume slide (Axy): up x when x > 0, else down y; 0..64. */
export const volumeSlide = (vol: number, x: number, y: number): number => Math.min(64, Math.max(0, vol + (x > 0 ? x : -y)));
/** One tick of a slide toward a target (3xx), in semitones, never overshooting. */
export function slideToward(pitch: number, target: number, speed: number): number {
  const step = speed / 16;
  return pitch < target ? Math.min(target, pitch + step) : Math.max(target, pitch - step);
}
/** Z effect: filter cutoff in Hz. */
export const zCutoff = (xx: number): number => 60 * 2 ** (xx / 32);
/** The noise channel's LFSR clock for a note: 16 steps per cycle of the note's pitch. */
export const noiseClock = (semis: number): number => midiToHz(semis) * 16;

/**
 * The step of a macro on tick `n` since note-on. While held, steps run up to the release step (or the end) and loop
 * at `loop`; once released at tick `off`, they continue from the release step to the end. -1 when the macro is over
 * and holds its last value (the caller then uses the last value).
 */
export function macroStep(m: Macro, n: number, off: number | null): number {
  const len = m.values.length;
  if (!len) return -1;
  const rel = m.release !== undefined && m.release >= 0 && m.release < len ? m.release : -1;
  const held = (k: number): number => {
    const end = rel >= 0 ? rel : len; // steps 0..end-1 play while held (with the release step held at the end)
    const loop = m.loop !== undefined && m.loop >= 0 && m.loop < end ? m.loop : -1;
    if (k < end) return k;
    if (loop >= 0) return loop + ((k - end) % (end - loop));
    return rel >= 0 ? Math.max(0, rel - 1) : len - 1;
  };
  if (off === null || rel < 0) return held(n);
  const k = rel + (n - off);
  return k < len ? k : len - 1;
}
/** The value of a macro on tick `n` (see macroStep). */
export const macroValue = (m: Macro, n: number, off: number | null): number => m.values[macroStep(m, n, off)] ?? 0;

export const DEFAULT_ENV: Adsr = { attack: 0.001, decay: 0.1, sustain: 1, release: 0.03 };

export interface ChanOut {
  /** Index into WAVES. */
  wave: number;
  /** Hz (noise: the LFSR clock rate). */
  f: number;
  /** Level 0..1, on the chip's volume steps. */
  v: number;
  duty: number;
  /** Noise mode: 0 long, 1 short. */
  noise: 0 | 1;
  /** A note started or retriggered on this tick (one-shot samples restart). */
  trig: boolean;
  /** 'sample': index into SAMPLES; 'wave': the instrument's index (its table); else -1. */
  sample: number;
  ring: boolean;
  sync: boolean;
  /** The low-pass is on, at cutoff Hz with resonance 0..1. */
  filt: boolean;
  cutoff: number;
  res: number;
}

export interface Tick {
  /** Seconds from the song's start. */
  t: number;
  order: number;
  row: number;
  /** Tick within the row. */
  k: number;
  /** Seconds this tick lasts. */
  dur: number;
  ch: ChanOut[];
}

interface Chan {
  inst: number;
  pitch: number;
  target: number;
  vol: number;
  duty: number;
  on: number | null;
  off: number | null;
  ticksOn: number;
  /** Tick count at key off (for macros' release), or null while held. */
  offTick: number | null;
  /** The pitch macro's running bend, semitones. */
  bend: number;
  cutoff: number | null;
  vibPhase: number;
  mem: Record<string, number>;
  // per-row effects
  arp: [number, number] | null;
  up: number; down: number; porta: number;
  vib: [number, number] | null;
  slide: [number, number] | null;
  sweepW: number;
  retrig: number;
  trig: boolean;
}

const newChan = (): Chan => ({
  inst: 1, pitch: 60, target: 60, vol: 64, duty: 0.5, on: null, off: null, ticksOn: 0, offTick: null, bend: 0, cutoff: null, vibPhase: 0, mem: {},
  arp: null, up: 0, down: 0, porta: 0, vib: null, slide: null, sweepW: 0, retrig: 0, trig: false,
});

export class Sequencer {
  readonly chip: Chip;
  private rows: Record<string, Cell[][]>;
  private chans: Chan[];
  tempo: number;
  speed: number;
  order = 0;
  row = 0;
  k = 0;
  t = 0;
  /** How many times the order list has wrapped to the loop point. */
  loops = 0;
  /** Channels to silence (their state still runs, so unmuting mid-note is seamless). Set live by the player. */
  mute: boolean[] = [];

  /** Groove in use (ticks per row, cycling), or null after an Fxx speed or when the song has none. */
  groove: number[] | null;
  private grooveStep = 0;
  private readonly sampleNames: string[];

  /**
   * `start` begins at an order and row (play from the cursor): the speed, tempo and groove are what they would be
   * there (every Fxx before it is applied), and each channel's instrument is the last one named before it.
   */
  constructor(public song: Song, start?: { order: number; row: number }) {
    this.chip = CHIPS[song.chip];
    if (!this.chip) throw new Error(`unknown chip ${song.chip}`);
    const n = this.chip.channels.length;
    this.rows = Object.fromEntries(Object.entries(song.patterns).map(([id, rows]) => [id, rows.map((r) => parseRow(r, n))]));
    this.chans = Array.from({ length: n }, newChan);
    this.tempo = song.tempo;
    this.speed = song.speed;
    this.groove = song.groove?.length ? [...song.groove] : null;
    this.sampleNames = [...SAMPLE_NAMES, ...(song.samples ?? []).map((x) => x.name)];
    if (start && (start.order > 0 || start.row > 0)) {
      for (let o = 0; o <= start.order && o < song.order.length; o++) {
        const rows = this.rows[song.order[o]!] ?? [];
        const end = o === start.order ? Math.min(start.row, rows.length) : rows.length;
        for (let r = 0; r < end; r++) {
          this.fxSpeed(rows[r]!);
          this.grooveStep++;
          rows[r]!.forEach((cell, i) => { if (cell.inst !== null) this.chans[i]!.inst = cell.inst; });
        }
      }
      this.order = Math.min(start.order, song.order.length - 1);
      this.row = Math.min(start.row, Math.max(0, (this.rows[song.order[this.order]!]?.length ?? 1) - 1));
    }
  }

  /**
   * Swap in an edited song while playing: the position and every channel's state carry on, so an edit is heard from
   * the next row without a restart. A position past the new song's end wraps to its loop point.
   */
  setSong(song: Song): void {
    const n = this.chip.channels.length;
    this.song = song;
    this.rows = Object.fromEntries(Object.entries(song.patterns).map(([id, rows]) => [id, rows.map((r) => parseRow(r, n))]));
    if (this.order >= song.order.length) { this.order = Math.min(song.loop ?? 0, song.order.length - 1); this.row = 0; this.k = 0; }
    const len = this.rows[song.order[this.order]!]?.length ?? 1;
    if (this.row >= len) { this.row = 0; this.k = 0; if (++this.order >= song.order.length) this.order = song.loop ?? 0; }
  }

  private fxSpeed(cells: Cell[]): void {
    for (const cell of cells) for (const f of cell.fx) if (f.cmd === 'F' && f.xy > 0) {
      if (f.xy < 0x20) { this.speed = f.xy; this.groove = null; } else this.tempo = f.xy;
    }
  }

  /** Ticks in the row now starting. */
  private rowTicks(): number {
    return this.groove ? this.groove[this.grooveStep % this.groove.length]! : this.speed;
  }
  private ticksThisRow = 0;

  private inst(c: Chan): Instrument {
    return this.song.instruments[c.inst - 1] ?? this.song.instruments[0]!;
  }

  private pattern(): Cell[][] {
    const p = this.rows[this.song.order[this.order]!];
    if (!p) throw new Error(`no pattern ${this.song.order[this.order]}`);
    return p;
  }

  private startRow(): void {
    const cells = this.pattern()[this.row]!;
    this.fxSpeed(cells);
    this.ticksThisRow = Math.max(1, this.rowTicks());
    this.grooveStep++;
    cells.forEach((cell, i) => this.applyCell(this.chans[i]!, cell));
  }

  private applyCell(c: Chan, cell: Cell): void {
    c.arp = null; c.up = 0; c.down = 0; c.porta = 0; c.vib = null; c.slide = null; c.sweepW = 0; c.retrig = 0; c.trig = false;
    if (cell.inst !== null) c.inst = cell.inst;
    const mem = (cmd: string, v: number): number => { if (v) c.mem[cmd] = v; return c.mem[cmd] ?? 0; };
    const tone = cell.fx.find((f) => f.cmd === '3');
    if (typeof cell.note === 'number') {
      if (tone && c.on !== null && c.off === null) c.target = cell.note;
      else this.trigger(c, cell.note);
    } else if (cell.note === 'off' && c.on !== null && c.off === null) { c.off = this.t; c.offTick = c.ticksOn; }
    if (cell.vol !== null) c.vol = cell.vol;
    for (const f of cell.fx) {
      switch (f.cmd) {
        case '0': if (f.xy) c.arp = [f.x, f.y]; break;
        case '1': c.up = mem('1', f.xy); break;
        case '2': c.down = mem('2', f.xy); break;
        case '3': c.porta = mem('3', f.xy); break;
        case '4': c.vib = [mem('4x', f.x), mem('4y', f.y)]; break;
        case 'A': c.slide = [f.x, f.y]; break;
        case 'C': c.vol = Math.min(64, f.xy); break;
        case 'P': c.duty = f.xy / 256; break;
        case 'W': c.sweepW = (f.x > 0 ? f.x : -f.y) / 256; break;
        case 'Q': c.retrig = f.y; break;
        case 'Z': c.cutoff = zCutoff(f.xy); break;
      }
    }
  }

  private trigger(c: Chan, note: number): void {
    const i = this.inst(c);
    c.pitch = c.target = note;
    c.on = this.t; c.off = null; c.ticksOn = 0; c.offTick = null; c.bend = 0; c.vol = 64; c.trig = true; c.vibPhase = 0;
    c.duty = i.duty ?? 0.5;
  }

  /** The next tick. Loops forever at the song's loop point. */
  next(): Tick {
    if (this.k === 0) this.startRow();
    const k = this.k, t = this.t, dur = tickSeconds(this.tempo), order = this.order, row = this.row;
    const ch = this.chans.map((c, i) => { const o = this.tickChan(c, k, t, dur); if (this.mute[i]) o.v = 0; return o; });
    this.t += dur;
    if (++this.k >= this.ticksThisRow) {
      this.k = 0;
      if (++this.row >= this.pattern().length) {
        this.row = 0;
        if (++this.order >= this.song.order.length) { this.order = this.song.loop ?? 0; this.loops++; }
      }
    }
    return { t, order, row, k, dur, ch };
  }

  private tickChan(c: Chan, k: number, t: number, dur: number): ChanOut {
    const i = this.inst(c);
    const chip = this.chip;
    let trig = k === 0 && c.trig;
    if (k > 0) {
      if (c.up) c.pitch += c.up / 16;
      if (c.down) c.pitch -= c.down / 16;
      if (c.porta) c.pitch = slideToward(c.pitch, c.target, c.porta);
      if (c.slide) c.vol = volumeSlide(c.vol, c.slide[0], c.slide[1]);
      if (c.vib) c.vibPhase += c.vib[0] / 64;
      if (c.sweepW) {
        c.duty += c.sweepW;
        if (c.duty > 0.95 || c.duty < 0.05) { c.sweepW = -c.sweepW; c.duty = Math.min(0.95, Math.max(0.05, c.duty)); }
      }
      if (c.retrig && k % c.retrig === 0 && c.on !== null) { c.on = t; c.off = null; c.ticksOn = 0; c.offTick = null; c.bend = 0; trig = true; }
    }
    const m = i.macros, n = c.ticksOn;
    if (m?.pitch && c.on !== null && n > 0) c.bend += macroValue(m.pitch, n, c.offTick) / 16;
    let semis = c.pitch + c.bend;
    if (m?.arp && c.on !== null) semis += macroValue(m.arp, n, c.offTick);
    if (c.arp) semis += arpOffset(c.arp[0], c.arp[1], k);
    if (c.vib) semis += vibratoOffset(c.vib[1], c.vibPhase);
    if (i.sweep) semis += i.sweep * Math.min(c.ticksOn, i.sweepTicks ?? 4);
    const env = i.env ?? DEFAULT_ENV;
    // The level the envelope reaches by the end of this tick: the core glides there, so a note sounds on its own tick.
    const level = c.on === null ? 0 : adsrLevel(env, t + dur - c.on, c.off === null ? undefined : c.off - c.on);
    const pwm = i.pwm && c.on !== null ? i.pwm.depth * Math.sin(2 * Math.PI * i.pwm.rate * (t - c.on)) : 0;
    const mVol = m?.volume && c.on !== null ? Math.min(15, Math.max(0, macroValue(m.volume, n, c.offTick))) / 15 : 1;
    if (m?.duty && c.on !== null) c.duty = macroValue(m.duty, n, c.offTick) / 256;
    c.ticksOn++;
    const wave = WAVES.indexOf(i.wave);
    return {
      wave,
      f: i.wave === 'noise' ? noiseClock(semis) : midiToHz(semis),
      v: snapVol(chip, level * (c.vol / 64) * (i.volume ?? 1) * mVol),
      duty: snapDuty(chip, c.duty + pwm),
      noise: i.noise === 'short' ? 1 : 0,
      trig,
      sample: i.wave === 'sample' ? this.sampleNames.indexOf(i.sample ?? '') : i.wave === 'wave' ? c.inst - 1 : -1,
      ring: !!i.ring, sync: !!i.sync,
      filt: !!i.filter,
      cutoff: c.cutoff ?? i.filter?.cutoff ?? 20000,
      res: i.filter?.res ?? 0,
    };
  }
}

/** Every tick of one pass through the order list (or `loops` passes), for offline rendering and tests. */
export function plan(song: Song, loops = 1): { ticks: Tick[]; seconds: number } {
  const s = new Sequencer(song), ticks: Tick[] = [];
  const cap = 200000;
  while (s.loops < loops && ticks.length < cap) ticks.push(s.next());
  return { ticks, seconds: s.t };
}

/** Rows in one pass (for a display). */
export const songRows = (song: Song): number => song.order.reduce((n, id) => n + (song.patterns[id]?.length ?? 0), 0);
