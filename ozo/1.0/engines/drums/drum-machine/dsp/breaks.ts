// tumut's break builder, pure (no Web Audio): a bank of funk-break-style two-bar patterns written for tumut, played
// by tumut's own synthesized kits (never a sampled break), rendered offline through DrumCore, then cut into sixteen
// eighth-note slices and rearranged like a sampler would: per-slice source, reverse, pitch (resampled, so pitch and
// speed move together), stutter and rolls, gain and mute. Then a resampled-grit stage (rate and bit crush, saturation,
// vinyl-style tone with hiss and crackle). The same state exports as audio (WAV), MIDI and slice points for lupul.
import { KITS } from './kits';
import { PARAMS, VOICE_IDS, voiceValues } from './params';
import { DrumCore, ceiling } from './processor.js';
import type { VoiceId } from './processor.js';
import { VOICE_NOTE } from './gm';
import { type Hit, type PatternText, parsePattern, seeded, stepHits, stepSeconds } from './sequencer';
import { defaults, fit } from '../../../synths/engine/types';

/** Two bars of 16ths. */
export const BREAK_STEPS = 32;
/** Sixteen slices, one per eighth note. */
export const CELLS = 16;
export const STEPS_PER_CELL = BREAK_STEPS / CELLS;
export const MIN_BPM = 85;
export const MAX_BPM = 180;

export interface BreakSource {
  name: string;
  about: string;
  /** Swing it was written with (0.5 straight .. 0.75). */
  swing: number;
  hits: PatternText;
}

// The bank. Every pattern is our own, in the manner of the drum breaks of late-60s and 70s funk and soul records:
// ghost-note snares, open hats on the "and", kicks that push across the bar line. None is a transcription.
export const BREAKS: readonly BreakSource[] = [
  { name: 'Hinge', about: 'A loose, open funk break: kick pushes into beat three, ghost snares lean on the snare, open hat on the last "and".', swing: 0.56,
    hits: { hits: {
      kick:  'X.x.......x.....X.x.......xx....',
      snare: '....X..g.g..X..g....X..g.g..X..g',
      chh:   'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.o.',
      ohh:   '..............x...............x.',
    } } },
  { name: 'Ladder', about: 'A busy break that climbs: two kicks into the snare, a ghost run before bar two, the hats in sixteenths.', swing: 0.54,
    hits: { hits: {
      kick:  'X.x.......xx..x.X.x.......x..x..',
      snare: '....X.g..g..X.g.....X.g..g..Xggg',
      chh:   'xoxoxoxoxoxoxoxoxoxoxoxoxoxoxoxo',
    } } },
  { name: 'Long Hall', about: 'A spacious, heavy break: one kick a bar plus a pickup, a fat snare, a ride for air. Good slowed down.', swing: 0.58,
    hits: { hits: {
      kick:  'X.........x.....X.......x.x.....',
      snare: '....X.......X.......X.......X...',
      ride:  'x...x...x.x.x...x...x...x.x.x...',
      chh:   '..x...x.......x...x...x.......x.',
    } } },
  { name: 'Clockwork', about: 'A tight, even break: kick and snare trade eighths in bar two, hats closed, one crash to open.', swing: 0.52,
    hits: { hits: {
      kick:  'X..x..x...x.....X..x......x.x...',
      snare: '....X.......X..g....X..g.X..X...',
      chh:   'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.',
      crash: 'o...............................',
    } } },
  { name: 'Stomp', about: 'A stomping half-time feel: one snare a bar on three, kicks rolling around it, lots of ghost notes.', swing: 0.57,
    hits: { hits: {
      kick:  'X.....x.x.....x.X.....x...x.x...',
      snare: '..g.....X..g..g...g.....X..g.g.g',
      chh:   'x.xxx.x.x.xxx.x.x.xxx.x.x.xxx.x.',
    } } },
  { name: 'Six Point', about: 'A syncopated break: the snare lands a sixteenth early in bar two, the open hat answers.', swing: 0.55,
    hits: { hits: {
      kick:  'X.x...x...x.....X.x.....x.x.....',
      snare: '....X..g....X.......X..g...X..g.',
      chh:   'x.x.x.x.x.x...x.x.x.x.x.x.x...x.',
      ohh:   '............x...............x...',
      rim:   '.......g...............g........',
    } } },
  { name: 'Ghost Train', about: 'A rolling, shuffled break made of ghost notes, built for chopping into rolls.', swing: 0.6,
    hits: { hits: {
      kick:  'X.......x.x.....X.......x...x...',
      snare: '.gg.X.ggg.g.X.gg.gg.X.ggg.g.X.gx',
      chh:   'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.',
    } } },
  { name: 'Brass Step', about: 'A straight, punchy break: four kicks across two bars, a hard snare, hats and an open hat pull.', swing: 0.53,
    hits: { hits: {
      kick:  'X.....x...x.....X.....x.x.......',
      snare: '....X.......X.......X.......X.xg',
      chh:   'x.x.x.x.x.x.x.o.x.x.x.x.x.x.x.o.',
      ohh:   '.............x...............x..',
    } } },
];

export type BreakStyle = 'hiphop' | 'breaks' | 'jungle' | 'dnb';
export const STYLES: readonly { id: BreakStyle; label: string; bpm: [number, number]; kit: string }[] = [
  { id: 'hiphop', label: 'Hip-hop', bpm: [85, 98], kit: 'Model A · Boom' },
  { id: 'breaks', label: 'Breaks', bpm: [118, 138], kit: 'Model B · Punch' },
  { id: 'jungle', label: 'Jungle', bpm: [160, 170], kit: 'Model F · Rush (DnB)' },
  { id: 'dnb', label: 'Drum and bass', bpm: [170, 176], kit: 'Model F · Rush (DnB)' },
];

export interface Cell {
  /** Which source slice plays here (0..15). */
  src: number;
  reverse: boolean;
  /** Semitones, -12..12: resampled, so up is shorter and down is longer (cut at the slice end). */
  pitch: number;
  /** 1 plays the slice; 2..4 repeats its first half, third or quarter (a roll). */
  stutter: number;
  /** 0..1.5 */
  gain: number;
  mute: boolean;
}

export interface Grit {
  /** 16 is clean; down to 6. */
  bits: number;
  /** Sample-and-hold rate in Hz; 48000 is clean; down to 6000. */
  rate: number;
  /** tanh saturation 0..1. */
  sat: number;
  /** Vinyl-style tone 0..1: a low-pass closing in, hiss and crackle. */
  vinyl: number;
}

export interface BreakState {
  source: string;
  kit: string;
  style: BreakStyle;
  bpm: number;
  swing: number;
  /** Ghost-note level 0..1 (0 drops them, 1 plays them as written). */
  ghost: number;
  cells: Cell[];
  grit: Grit;
  seed: number;
}

export const CLEAN: Grit = Object.freeze({ bits: 16, rate: 48000, sat: 0, vinyl: 0 });
export const identityCells = (): Cell[] => Array.from({ length: CELLS }, (_, i) => ({ src: i, reverse: false, pitch: 0, stutter: 1, gain: 1, mute: false }));

export function initialBreak(style: BreakStyle = 'dnb', source = BREAKS[0]!.name): BreakState {
  const st = STYLES.find((s) => s.id === style)!;
  return { source, kit: st.kit, style, bpm: st.id === 'dnb' ? 174 : Math.round((st.bpm[0] + st.bpm[1]) / 2), swing: BREAKS.find((b) => b.name === source)?.swing ?? 0.55, ghost: 0.8, cells: identityCells(), grit: { ...STYLE_GRIT[style] }, seed: 1 };
}

const STYLE_GRIT: Record<BreakStyle, Grit> = {
  hiphop: { bits: 12, rate: 26000, sat: 0.25, vinyl: 0.35 },
  breaks: { bits: 14, rate: 36000, sat: 0.2, vinyl: 0.1 },
  jungle: { bits: 12, rate: 30000, sat: 0.3, vinyl: 0.15 },
  dnb: { bits: 14, rate: 40000, sat: 0.2, vinyl: 0.05 },
};

const clampN = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const loopSeconds = (bpm: number): number => stepSeconds(bpm) * BREAK_STEPS;

/** The source break's hits over one loop (two bars), straight time from 0, with swing and the ghost level. */
export function sourceHits(s: Pick<BreakState, 'source' | 'bpm' | 'swing' | 'ghost'>): Hit[] {
  const src = BREAKS.find((b) => b.name === s.source) ?? BREAKS[0]!;
  const p = parsePattern(src.name, src.hits);
  const dur = stepSeconds(s.bpm), out: Hit[] = [];
  const settings = { bpm: s.bpm, swing: s.swing, accent: 0.25 };
  for (let i = 0; i < BREAK_STEPS; i++) {
    for (const h of stepHits(p, i, i * dur, settings, seeded(i + 1))) {
      const ghost = h.vel <= 0.35;
      if (ghost && s.ghost <= 0.01) continue;
      out.push(ghost ? { ...h, vel: h.vel * (0.4 + 0.6 * s.ghost) / 1 } : h);
    }
  }
  return out;
}

export interface Stereo { left: Float32Array; right: Float32Array; sampleRate: number }

/** Render the source break with a kit, seamless as a loop: one pass plus a tail (up to 2.5 s), and the tail is folded
 *  back under the start, so hits ringing over the loop end carry into its top as they would in a loop. Deterministic. */
export function renderSource(s: Pick<BreakState, 'source' | 'bpm' | 'swing' | 'ghost' | 'kit'>, sr = 48000): Stereo {
  const kit = KITS.find((k) => k.name === s.kit) ?? KITS[0]!;
  const values = { ...defaults(PARAMS), ...kit.values };
  for (const spec of PARAMS) values[spec.id] = fit(spec, values[spec.id]!);
  const core = new DrumCore(sr, 0x5eed1234);
  VOICE_IDS.forEach((v, i) => core.setParams(i, voiceValues(values, v)));
  core.setMix({ drive: values['mix.drive'], crush: values['mix.crush'], model: values['mix.model'] });
  const loop = Math.round(loopSeconds(s.bpm) * sr);
  const hits = sourceHits(s);
  for (const h of hits) core.push(Math.round(h.time * sr), VOICE_IDS.indexOf(h.voice), h.vel);
  const tail = Math.min(loop, Math.round(2.5 * sr)), B = 128;
  const L = new Float32Array(Math.ceil((loop + tail) / B) * B), R = new Float32Array(L.length);
  for (let i = 0; i < L.length; i += B) {
    core.process(L.subarray(i, i + B), R.subarray(i, i + B));
    if (i > loop && core.activeCount() === 0) break;
  }
  const outL = L.slice(0, loop), outR = R.slice(0, loop);
  for (let i = 0; i < tail; i++) { outL[i]! += L[loop + i]!; outR[i]! += R[loop + i]!; }
  return { left: outL, right: outR, sampleRate: sr };
}

const FADE_S = 0.0015;
const continuous = (a: Cell | undefined, b: Cell) =>
  !!a && !a.reverse && !b.reverse && a.pitch === 0 && b.pitch === 0 && a.stutter === 1 && b.stutter === 1 && !a.mute && !b.mute && a.gain === b.gain && b.src === (a.src + 1) % CELLS;

/** Rearrange a rendered loop by its cells. Pieces get 1.5 ms edges wherever the audio jumps; an unedited run of cells
 *  plays the source bit for bit. */
export function arrange(src: Stereo, cells: readonly Cell[]): Stereo {
  const n = src.left.length, cellLen = Math.floor(n / CELLS), sr = src.sampleRate;
  const L = new Float32Array(n), R = new Float32Array(n);
  const fade = Math.max(1, Math.round(FADE_S * sr));
  const read = (ch: Float32Array, pos: number) => {
    const p = ((pos % n) + n) % n, i = Math.floor(p), f = p - i;
    return ch[i]! * (1 - f) + ch[(i + 1) % n]! * f;
  };
  cells.forEach((c, i) => {
    const start = i * cellLen, len = i === CELLS - 1 ? n - start : cellLen;
    if (c.mute) return;
    const rate = 2 ** (clampN(c.pitch, -12, 12) / 12);
    const reps = clampN(Math.round(c.stutter), 1, 4), piece = Math.floor(len / reps);
    const base = clampN(Math.round(c.src), 0, CELLS - 1) * cellLen;
    // the loop wraps: the last cell runs into the first
    const prev = cells[(i + CELLS - 1) % CELLS], next = cells[(i + 1) % CELLS];
    const joinIn = continuous(prev, c), joinOut = continuous(c, next!);
    for (let k = 0; k < len; k++) {
      const r = Math.min(reps - 1, Math.floor(k / piece)), kk = k - r * piece, plen = r === reps - 1 ? len - r * piece : piece;
      // reverse plays the slice from its end back to its start (at the pitched rate)
      const off = c.reverse ? (cellLen - 1) - kk * rate : kk * rate;
      if (c.reverse && off < 0) continue;
      let g = c.gain * (r > 0 ? 1 - 0.08 * r : 1);
      if (!(joinIn && r === 0) && kk < fade) g *= kk / fade;
      if (!(joinOut && r === reps - 1) && plen - kk <= fade) g *= (plen - kk) / fade;
      L[start + k] = read(src.left, base + off) * g;
      R[start + k] = read(src.right, base + off) * g;
    }
  });
  return { left: L, right: R, sampleRate: sr };
}

/** The resampled-grit stage, in place-free form: hold at `rate`, quantise to `bits`, saturate, then the vinyl tone
 *  (a one-pole low-pass from 18 kHz down to about 4 kHz, hiss and seeded crackle). A DC blocker and tumut's soft
 *  ceiling end it, so no sample reaches 1. */
export function applyGrit(a: Stereo, g: Grit, seed = 7): Stereo {
  const sr = a.sampleRate, n = a.left.length;
  const outL = new Float32Array(n), outR = new Float32Array(n);
  const bits = clampN(g.bits, 4, 16), q = 2 ** (bits - 1), clean = bits >= 16;
  const step = clampN(g.rate, 1000, sr) / sr;
  const sat = clampN(g.sat, 0, 1), sg = 1 + sat * 5, sn = Math.tanh(sg);
  const vin = clampN(g.vinyl, 0, 1);
  const lpA = 1 - Math.exp((-2 * Math.PI * (18000 * (1 - vin) + 4200 * vin)) / sr);
  const rand = seeded(seed);
  const r = 1 - (2 * Math.PI * 8) / sr;
  const st = [0, 0], held = [0, 0], lp = [0, 0], x1 = [0, 0], y1 = [0, 0];
  let ph = 1, crackle = 0;
  const outs = [outL, outR], ins = [a.left, a.right];
  for (let j = 0; j < n; j++) {
    ph += step;
    const take = ph >= 1;
    if (take) ph -= Math.floor(ph);
    if (vin > 0 && rand() < (vin * 18) / sr) crackle = (rand() * 2 - 1) * 0.12 * vin;
    const hiss = vin > 0 ? (rand() * 2 - 1) * 0.004 * vin : 0;
    for (let c = 0; c < 2; c++) {
      let x = ins[c]![j]!;
      if (take) held[c] = clean ? x : Math.round(x * q) / q;
      x = held[c]!;
      if (sat > 0) x = Math.tanh(x * sg) / sn;
      if (vin > 0) { lp[c] = lp[c]! + lpA * (x + hiss + crackle - lp[c]!); x = lp[c]!; }
      const y = x - x1[c]! + r * y1[c]!;
      x1[c] = x; y1[c] = y; st[c] = y;
      outs[c]![j] = ceiling(y);
    }
    crackle *= 0.6;
  }
  return { left: outL, right: outR, sampleRate: sr };
}

/** Which voices sound in each source cell (velocity ≥ 0.5 counts as a main hit). */
export function cellVoices(s: Pick<BreakState, 'source' | 'bpm' | 'swing' | 'ghost'>): Set<VoiceId>[] {
  const dur = stepSeconds(s.bpm) * STEPS_PER_CELL;
  const out = Array.from({ length: CELLS }, () => new Set<VoiceId>());
  for (const h of sourceHits(s)) if (h.vel >= 0.5) out[clampN(Math.floor((h.time + 1e-6) / dur), 0, CELLS - 1)]!.add(h.voice);
  return out;
}

const pick = <T,>(xs: readonly T[], rand: () => number): T => xs[Math.floor(rand() * xs.length)]!;
const plain = (src: number): Cell => ({ src, reverse: false, pitch: 0, stutter: 1, gain: 1, mute: false });

/** A new chop of the current source in the state's style (deterministic for a seed). */
export function rechop(s: BreakState, seed = s.seed): Cell[] {
  const rand = seeded(seed * 7919 + 13);
  const v = cellVoices(s);
  const idx = [...Array(CELLS).keys()];
  const kicks = idx.filter((i) => v[i]!.has('kick') && !v[i]!.has('snare'));
  const snares = idx.filter((i) => v[i]!.has('snare'));
  const others = idx.filter((i) => !v[i]!.has('kick') && !v[i]!.has('snare'));
  const K = kicks.length ? kicks : [0], S = snares.length ? snares : [2], O = others.length ? others : idx;
  const cells = identityCells();
  switch (s.style) {
    case 'hiphop': {
      // mostly as played: swap a bar-one eighth for its bar-two twin, a pitched-down snare, a last-eighth stutter
      for (let n = 0; n < 2; n++) { const i = Math.floor(rand() * 8); cells[i] = plain(i + 8); }
      const sn = pick(S, rand); cells[14] = { ...plain(sn), pitch: -2 };
      if (rand() < 0.6) cells[15] = { ...plain(15), stutter: 2 };
      break;
    }
    case 'breaks': {
      for (let n = 0; n < 4; n++) { const a = Math.floor(rand() * CELLS), b = Math.floor(rand() * CELLS); [cells[a], cells[b]] = [cells[b]!, cells[a]!]; }
      const r = pick(O, rand); cells[pick([3, 7, 11], rand)] = { ...plain(r), reverse: true };
      cells[15] = { ...plain(pick(S, rand)), stutter: 2 };
      break;
    }
    case 'jungle': {
      // kicks pinned to the downbeats, snares scattered, a pitched roll into the turn and a reversed snare pickup
      cells[0] = plain(pick(K, rand)); cells[8] = plain(pick(K, rand));
      for (const i of [2, 6, 10]) cells[i] = plain(pick(S, rand));
      for (const i of [1, 3, 4, 5, 7, 9, 11]) cells[i] = plain(rand() < 0.35 ? pick(S, rand) : pick(O, rand));
      cells[5] = { ...cells[5]!, stutter: rand() < 0.5 ? 2 : 1 };
      cells[12] = plain(pick(K, rand));
      cells[13] = { ...plain(pick(S, rand)), stutter: 2, pitch: 0 };
      cells[14] = { ...plain(pick(S, rand)), stutter: 3, pitch: 2 };
      cells[15] = { ...plain(pick(S, rand)), stutter: 4, pitch: 4, gain: 0.85 };
      if (rand() < 0.5) cells[7] = { ...plain(pick(S, rand)), reverse: true, gain: 0.8 };
      break;
    }
    case 'dnb': {
      // two-step: kick on 1, snare on 2 and 4, a second kick on the "and" of 3; hats and ghosts between
      for (let i = 0; i < CELLS; i++) cells[i] = plain(pick(O, rand));
      for (const i of [0, 8]) cells[i] = plain(pick(K, rand));
      for (const i of [5, 13]) cells[i] = plain(pick(K, rand));
      for (const i of [2, 6, 10, 14]) cells[i] = plain(pick(S, rand));
      if (rand() < 0.7) cells[15] = { ...plain(pick(S, rand)), stutter: rand() < 0.5 ? 2 : 4, gain: 0.8 };
      if (rand() < 0.4) cells[11] = { ...plain(pick(O, rand)), reverse: true };
      break;
    }
  }
  return cells;
}

/** Randomise within the style: another break from the bank, a tempo in the style's range, a fresh chop and a nudge of
 *  the grit. Deterministic for a seed. */
export function randomiseInStyle(s: BreakState, seed: number): BreakState {
  const rand = seeded(seed * 104729 + 3);
  const st = STYLES.find((x) => x.id === s.style)!;
  const src = pick(BREAKS, rand);
  const bpm = Math.round(st.bpm[0] + rand() * (st.bpm[1] - st.bpm[0]));
  const base = STYLE_GRIT[s.style];
  const next: BreakState = {
    ...s, source: src.name, bpm, swing: clampN(src.swing + (rand() - 0.5) * 0.04, 0.5, 0.75), seed,
    ghost: clampN(0.6 + rand() * 0.4, 0, 1),
    grit: { bits: clampN(Math.round(base.bits + (rand() - 0.5) * 2), 6, 16), rate: Math.round(base.rate * (0.85 + rand() * 0.3)), sat: clampN(base.sat + (rand() - 0.5) * 0.15, 0, 1), vinyl: clampN(base.vinyl + (rand() - 0.5) * 0.1, 0, 1) },
  };
  return { ...next, cells: rechop(next, seed) };
}

/** The style's own settings without changing the chop: its kit, a tempo inside its range, its grit. */
export function applyStyle(s: BreakState, style: BreakStyle): BreakState {
  const st = STYLES.find((x) => x.id === style)!;
  return { ...s, style, kit: st.kit, bpm: clampN(s.bpm, st.bpm[0], st.bpm[1]), grit: { ...STYLE_GRIT[style] } };
}

/** The arranged break as timed hits (for MIDI): each cell takes its source cell's hits; reverse mirrors them in the
 *  cell, pitch scales their times, stutter repeats the first part. Times in seconds from the loop start. */
export function arrangedHits(s: BreakState): Hit[] {
  const cellDur = loopSeconds(s.bpm) / CELLS;
  const src = sourceHits(s), out: Hit[] = [];
  s.cells.forEach((c, i) => {
    if (c.mute) return;
    const rate = 2 ** (clampN(c.pitch, -12, 12) / 12), reps = clampN(Math.round(c.stutter), 1, 4), piece = cellDur / reps;
    const mine = src.filter((h) => h.time >= c.src * cellDur - 1e-9 && h.time < (c.src + 1) * cellDur - 1e-9).map((h) => ({ ...h, off: h.time - c.src * cellDur }));
    for (let r = 0; r < reps; r++) for (const h of mine) {
      let t = h.off / rate;
      if (c.reverse) t = cellDur - h.off / rate - 0.01 * cellDur;
      if (t < 0 || t >= piece) continue;
      out.push({ voice: h.voice, time: i * cellDur + r * piece + t, vel: clampN(h.vel * c.gain * (1 - 0.08 * r), 0.05, 1) });
    }
  });
  return out.sort((a, b) => a.time - b.time);
}

/** MIDI events (GM drum notes on channel 10, 30 ms notes) for `capture/core/midi.ts`'s encodeMidi. */
export function breakMidiEvents(hits: readonly Hit[], loops = 1, loopLen = 0): { t: number; data: Uint8Array }[] {
  const ev: { t: number; data: Uint8Array }[] = [];
  for (let l = 0; l < loops; l++) for (const h of hits) {
    const t = h.time + l * loopLen, note = VOICE_NOTE[h.voice], vel = Math.max(1, Math.round(h.vel * 127));
    ev.push({ t, data: Uint8Array.of(0x99, note, vel) }, { t: t + 0.03, data: Uint8Array.of(0x89, note, 0) });
  }
  return ev;
}

/** Slice points (frames) for lupul: one per cell. */
export const slicePoints = (frames: number): number[] => Array.from({ length: CELLS }, (_, i) => i * Math.floor(frames / CELLS));

/** The whole chain: source, arrangement, grit. */
export function renderBreak(s: BreakState, sr = 48000, source?: Stereo): Stereo {
  return applyGrit(arrange(source ?? renderSource(s, sr), s.cells), s.grit, s.seed);
}
