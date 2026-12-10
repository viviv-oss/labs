// vovov (the vox formant voice, modules/vox) as an ozo fm layer: vocal chops, "aah" / "ooh" leads, choir pads and
// alien vowel morphs, chosen per genre and weighted by the blend on the genre matrix. Two halves:
//   - writeVox(phrase, seed): pure, seeded with its own draws (mix(seed, index, salt)), so every other part of the
//     phrase stays note for note what it was. It follows the phrase's key, mode, chords and section.
//   - VoxLayer: plays a VoxPart on Generate's timed vovov worklet (generate/voices/voxTimed.processor.ts). Nothing of
//     vovov loads (styles, worklet) until a phrase with a part is prepared, so a genre without vovov never fetches it.
//
// Words: vovov only sings from SYLLABLES below, a small set of open vowels and neutral consonant-vowel sounds. No
// real words, no lyrics, nothing from a song. No s, sh, z, ts, ch or t/k onsets either (sibilance and clicks are
// the harsh band's worst offenders); the bus adds a de-ess shelf on top.
import { MODES, ROWS, rng, type ModeId, type Phrase } from './compose';

export type VoxRole = 'chops' | 'lead' | 'choir' | 'morph';
/** Where chop hits land in a bar (sixteenths). */
export type ChopFeel = 'straight' | 'garage' | 'footwork' | 'hyper';

export interface VoxNote { row: number; note: number; len: number; vel: number }
export interface VoxPart {
  role: VoxRole;
  /** A vovov style id (modules/vox styles: its voice, choir and room). */
  style: string;
  syl: string[];
  mode: 'poly' | 'mono';
  /** Copies per note at most (choir voices), the CPU cap. */
  stack: number;
  /** The layer's level, 0..1 (the blend's vovov weight shapes it). */
  level: number;
  notes: VoxNote[];
}

/** The syllables vovov may sing in fm: open vowels, vowel morphs and neutral, non-lexical sounds. */
export const VOWELS = ['ah', 'aa', 'oh', 'ooh', 'oo', 'ee', 'eh', 'uh'] as const;
export const SOFT_CV = ['la', 'na', 'da', 'di', 'ya', 'wo', 'ba', 'mo', 'le', 'ne'] as const;
export const MORPHS = [':a>i>u:', ':o>ɛ:', ':u>a:', ':ɑ>o>u:', ':i>e>a:'] as const;
export const SYLLABLES: readonly string[] = [...VOWELS, ...SOFT_CV, ...MORPHS];

interface Use { role: VoxRole; style: string; feel?: ChopFeel; syl: readonly string[] }
interface Fit { w: number; main: Use; soft: Use }

const chop = (style: string, feel: ChopFeel, syl: readonly string[]): Use => ({ role: 'chops', style, feel, syl });
const leadU = (style: string, syl: readonly string[] = ['ah', 'aa', 'oh']): Use => ({ role: 'lead', style, syl });
const choir = (style: string, syl: readonly string[] = ['ooh', 'oh', 'ooh', 'ah']): Use => ({ role: 'choir', style, syl });
const morph = (style: string, syl: readonly string[] = [':a>i>u:', ':o>ɛ:', ':u>a:']): Use => ({ role: 'morph', style, syl });

/**
 * Where vovov fits on the genre matrix: its weight per genre (0..1) and what it does there in the louder sections
 * (main) and in intros and breaks (soft). Genres not listed get no vovov. The blend's weights mix these.
 */
export const VOX_FIT: Record<string, Fit> = {
  'future-bass': { w: 0.9, main: chop('future_bass_bright_chops', 'straight', ['ah', 'oh', 'ee', 'ya']), soft: choir('future_bass_wide_ooh_pad', ['ooh', 'oh']) },
  'melodic-dubstep': { w: 0.85, main: leadU('melodic_dubstep_aah_lead'), soft: choir('melodic_dubstep_reverse_swell', ['oh', 'ah', 'ooh']) },
  hyperpop: { w: 0.9, main: chop('hyperpop_high_snap', 'hyper', ['ee', 'ya', 'oh', 'di']), soft: leadU('hyperpop_glitch_stutter', ['oh', 'eh', 'ah', 'ee']) },
  'future-garage': { w: 0.85, main: chop('ukg_pitched_shuffle_chops', 'garage', ['oh', 'ya', 'ooh', 'ah']), soft: choir('choir_pad_dark_ooh') },
  'uk-garage-2-step': { w: 0.8, main: chop('ukg_skippy_yeah_stabs', 'garage', ['ya', 'oh', 'eh', 'la']), soft: chop('ukg_pitched_shuffle_chops', 'garage', ['oh', 'ooh']) },
  'speed-garage': { w: 0.45, main: chop('ukg_skippy_yeah_stabs', 'straight', ['ya', 'oh', 'eh']), soft: choir('gospel_warm_ooh_pad') },
  trance: { w: 0.65, main: leadU('trance_angel_ah'), soft: choir('choir_pad_aah', ['ah', 'aa', 'ah']) },
  psytrance: { w: 0.65, main: morph('psy_alien_vowel_morph'), soft: morph('psy_alien_vowel_morph', [':u>a:', ':o>ɛ:']) },
  'ambient-drone': { w: 0.75, main: choir('choir_pad_dark_ooh'), soft: choir('ambient_slow_vowel_bloom', [':ɑ>o>u:', ':i>e>a:']) },
  'ambient-bass': { w: 0.5, main: choir('ambient_breath_drift', ['ah', 'ooh', 'oh', 'ee']), soft: choir('ambient_breath_drift', ['ooh', 'oh']) },
  'ambient-glitch': { w: 0.5, main: chop('hyperpop_glitch_stutter', 'hyper', ['oh', 'eh', 'ah']), soft: choir('ambient_breath_drift', ['ooh', 'ah']) },
  vaporwave: { w: 0.4, main: choir('gospel_warm_ooh_pad'), soft: choir('gospel_warm_ooh_pad', ['ooh', 'oh']) },
  wave: { w: 0.55, main: choir('future_bass_wide_ooh_pad', ['ooh', 'oh']), soft: choir('choir_pad_dark_ooh') },
  'witch-house': { w: 0.45, main: choir('choir_pad_dark_ooh'), soft: choir('choir_pad_dark_ooh', ['ooh', 'uh']) },
  footwork: { w: 0.8, main: chop('jungle_rapid_stutter', 'footwork', ['ya', 'oh', 'wo', 'da']), soft: chop('hyperpop_glitch_stutter', 'footwork', ['oh', 'ah']) },
  juke: { w: 0.65, main: chop('jungle_rapid_stutter', 'footwork', ['ya', 'wo', 'oh']), soft: chop('jungle_rapid_stutter', 'footwork', ['oh', 'ah']) },
  'liquid-dnb': { w: 0.55, main: leadU('liquid_dnb_airy_ooh', ['ooh', 'oh', 'ah']), soft: choir('liquid_dnb_airy_ooh', ['ooh', 'oh']) },
  'house-deep-house': { w: 0.35, main: chop('house_deep_vowel_loop', 'straight', ['oh', 'uh', 'ah']), soft: choir('gospel_warm_ooh_pad') },
  'glitch-experimental-bass': { w: 0.35, main: chop('hyperpop_glitch_stutter', 'hyper', ['oh', 'eh', 'di']), soft: morph('psy_alien_vowel_morph') },
  // The voice-led genres (genres.gen.json "voice": true), one per vovov style set in the genre map's voice rows.
  'gospel-voices': { w: 1, main: choir('gospel_warm_ooh_pad', ['ooh', 'oh', 'ah']), soft: leadU('gospel_hum_and_call', ['oh', 'ah', 'mo']) },
  'k-pop-vocals': { w: 1, main: chop('kpop_bright_hey_chops', 'straight', ['ya', 'oh', 'ee', 'la']), soft: choir('kpop_stacked_ooh_hook', ['ooh', 'oh']) },
  'west-african-voices': { w: 1, main: chop('west_african_bright_syllables', 'straight', ['ya', 'wo', 'la', 'ba']), soft: leadU('west_african_call_response', ['oh', 'ya', 'ah']) },
  'balkan-voices': { w: 1, main: chop('balkan_odd_meter_chops', 'straight', ['ya', 'da', 'na', 'oh']), soft: choir('balkan_open_vowel_drone', ['ah', 'oh']) },
  'maqam-voices': { w: 1, main: leadU('maqam_hijaz_ornament', ['ah', 'aa', 'oh']), soft: leadU('maqam_rast_melisma', ['ah', 'oh']) },
  'filmi-voices': { w: 1, main: leadU('filmi_meend_glide_line', ['aa', 'ah', 'oh', 'na']), soft: leadU('filmi_gamaka_bend', ['ah', 'oh']) },
  'gamelan-voices': { w: 1, main: choir('pelog_bell_vowels', ['oh', 'ooh', 'ah']), soft: choir('pelog_bell_vowels', ['ooh', 'oh']) },
};

/** The blend's vovov weight: each genre's fit times its weight in the blend. */
export function voxWeight(blend: Phrase['blend']): number {
  return blend.reduce((a, b) => a + (VOX_FIT[b.id]?.w ?? 0) * b.w, 0);
}

/** Options a station can set (a test station turns vovov up). Part of the composition: keep it in a moment. */
export interface VoxOptions { boost?: number }

/** How likely vovov is per section (scaled by the blend's weight), and which of the genre's two uses it takes. */
const SECTION: Partial<Record<Phrase['section'], { p: number; soft: boolean }>> & Record<string, { p: number; soft: boolean }> = {
  intro: { p: 0.35, soft: true }, groove: { p: 0.7, soft: false }, full: { p: 1, soft: false }, break: { p: 0.9, soft: true }, build: { p: 0.55, soft: false }, atmos: { p: 0.8, soft: true },
};

/** Stack caps (copies per note) by role: the station runs all day, so choirs stay thin. */
const STACK: Record<VoxRole, number> = { chops: 2, lead: 2, choir: 2, morph: 1 };
const LEVEL: Record<VoxRole, number> = { chops: 0.75, lead: 0.7, choir: 0.6, morph: 0.6 };

/** Seeded draws for phrase `n` of `seed`, salted, independent of the composer's own. */
export const mix = (seed: number, n: number, salt: number): number => (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(n + 1, 0xc2b2ae35) ^ Math.imul(salt, 0x27d4eb2f)) >>> 0;

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MODE_OF: Record<string, ModeId> = { minor: 'minor', Dorian: 'dorian', Phrygian: 'phrygian', 'harmonic minor': 'harmonic', 'melodic minor': 'melodic', Lydian: 'lydian', Mixolydian: 'mixolydian', major: 'major' };

/** "B harmonic minor" → tonic pitch class and mode. */
export function parseKey(key: string): { tonic: number; mode: ModeId } {
  const sp = key.indexOf(' ');
  const tonic = NOTE.indexOf(key.slice(0, sp));
  const mode = MODE_OF[key.slice(sp + 1)] ?? 'minor';
  return { tonic: tonic < 0 ? 0 : tonic, mode };
}

/** The scale degree a chord's root name sits on in the key (0 when it is not in the scale). */
function degreeOf(chord: string, tonic: number, mode: ModeId): number {
  const pc = NOTE.indexOf(chord.replace(/[^A-G#]/g, ''));
  const i = MODES[mode].indexOf((((pc - tonic) % 12) + 12) % 12 as never);
  return i < 0 ? 0 : i;
}

/** The bars' chord-tone pitches (MIDI), fitted into [lo, hi]. */
function chordTones(p: Phrase, lo: number, hi: number): number[][] {
  const { tonic, mode } = parseKey(p.key);
  const sc = MODES[mode];
  const pitch = (deg: number) => { const o = Math.floor(deg / 7), d = ((deg % 7) + 7) % 7; return tonic + o * 12 + sc[d]!; };
  const fit = (n: number) => { while (n < lo) n += 12; while (n > hi) n -= 12; return n; };
  return [0, 1].map((k) => {
    const root = degreeOf(p.chords[k] ?? p.chords[0] ?? 'C', tonic, mode);
    return [0, 2, 4].map((d) => fit(48 + pitch(root + d)));
  });
}

const GRID: Record<ChopFeel, number[][]> = {
  straight: [[0, 3, 6, 8, 11, 14], [0, 2, 6, 10, 12], [0, 3, 6, 10, 12, 14]],
  garage: [[0, 3, 7, 10, 14], [2, 6, 10, 13], [0, 3, 6, 11, 14]],
  footwork: [[0, 3, 6, 10, 13], [0, 3, 6, 8, 11, 13, 14], [0, 2, 3, 6, 10, 13]],
  hyper: [[0, 1, 2, 6, 8, 9, 12, 14], [0, 2, 4, 6, 8, 10, 11, 12], [0, 3, 4, 8, 12, 13, 14, 15]],
};

/** vovov's part for a phrase, or null when the blend or the section has none. Pure and seeded. */
export function writeVox(p: Phrase, seed: number, o: VoxOptions = {}): VoxPart | null {
  const w = voxWeight(p.blend);
  if (w <= 0) return null;
  const r = rng(mix(seed, p.index, 0x766f78));
  const sec = SECTION[p.section] ?? { p: 0.6, soft: true };
  const boost = Math.max(0, o.boost ?? 1);
  if (r() >= Math.min(1, w * sec.p * boost)) return null;
  // The genre whose use is heard: drawn from the blend by vovov weight, so the strongest vovov genre leads.
  const cands = p.blend.filter((b) => VOX_FIT[b.id]);
  const tot = cands.reduce((a, b) => a + VOX_FIT[b.id]!.w * b.w, 0);
  let pick = r() * tot, fit = VOX_FIT[cands[0]!.id]!;
  for (const b of cands) { pick -= VOX_FIT[b.id]!.w * b.w; if (pick <= 0) { fit = VOX_FIT[b.id]!; break; } }
  const use = sec.soft ? fit.soft : fit.main;
  const level = LEVEL[use.role] * (0.65 + 0.35 * Math.min(1, w));
  const notes: VoxNote[] = [];
  const at = (row: number, note: number, len: number, vel: number) => { if (row < ROWS) notes.push({ row, note, len: Math.max(1, Math.min(ROWS - row, len)), vel }); };

  switch (use.role) {
    case 'chops': {
      // A one-bar chop rhythm, repeated on the second bar's chord (memorable, not random), C4 to D5.
      const tones = chordTones(p, 60, 74);
      const grids = GRID[use.feel ?? 'straight'];
      const grid = grids[Math.floor(r() * grids.length)]!;
      const keep = grid.map(() => r() < 0.8);
      const shape = grid.map(() => Math.floor(r() * 3));
      const lens = grid.map((s, i) => Math.min(2, (grid[i + 1] ?? 16) - s));
      for (let k = 0; k < 2; k++) {
        if (p.section === 'build' && k === 1) { for (let s = 0; s < 16; s += 2) at(16 + s, tones[1]![0]!, 1, 0.45 + s * 0.02); continue; }
        grid.forEach((s, i) => { if (keep[i]) at(k * 16 + s, tones[k]![shape[i]!]!, lens[i]!, s % 4 === 0 ? 0.85 : 0.65); });
      }
      break;
    }
    case 'lead': {
      // Long "aah" notes on chord tones, A3 to C5, gliding (mono): three or four a phrase.
      const tones = chordTones(p, 57, 72);
      const starts = [[0, 8, 16, 24], [0, 6, 16], [0, 12, 16, 28]][Math.floor(r() * 3)]!;
      starts.forEach((s, i) => { const k = s < 16 ? 0 : 1; at(s, tones[k]![Math.floor(r() * 3)]!, (starts[i + 1] ?? ROWS) - s, 0.75); });
      break;
    }
    case 'choir': {
      // A held chord a bar, E3 to G4, three notes.
      const tones = chordTones(p, 52, 67);
      for (let k = 0; k < 2; k++) for (const n of [...tones[k]!].sort((a, b) => a - b)) at(k * 16, n, 16, 0.55);
      break;
    }
    case 'morph': {
      // One low vowel-morphing note a bar (root, then fifth on the second bar sometimes), C3 to C4.
      const tones = chordTones(p, 48, 60);
      at(0, tones[0]![0]!, 16, 0.7);
      at(16, tones[1]![r() < 0.3 ? 2 : 0]!, 16, 0.7);
      break;
    }
  }
  if (!notes.length) return null;
  const syl = [...use.syl];
  for (let i = syl.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [syl[i], syl[j]] = [syl[j]!, syl[i]!]; }
  return { role: use.role, style: use.style, syl, mode: use.role === 'lead' || use.role === 'morph' ? 'mono' : 'poly', stack: STACK[use.role], level, notes };
}

/** vovov's public switch (vox-gate.ts): dev server only until the owner approves the sound. */
export { VOX_PUBLIC, voxLive } from './vox-gate';

/** The vox bus's top: a de-ess shelf and a low-pass, in the engine's bus() order (also used by the offline check). */
export const VOX_BUS = { gain: 0.42, deessHz: 6500, deessDb: -8, lowpassHz: 8500 } as const;

/** Voice settings vovov always takes in fm, on top of the style: air and breath held down (the harsh band). */
export const VOX_TAME = { air_db: -30, breath_max: 0.25, reverb_max: 0.3 } as const;

/** The timed vovov worklet's host, loaded on first use (styles and DSP stay out of the first Play). */
type Host = Awaited<ReturnType<typeof loadHost>>;
async function loadHost(ctx: BaseAudioContext, dest: AudioNode) {
  const [{ STYLES }, { default: url }] = await Promise.all([import('../formant-synth/data.gen'), import('../../generate/voices/voxTimed.processor.ts?worker&url')]);
  await ctx.audioWorklet.addModule(url);
  const node = new AudioWorkletNode(ctx, 'vox-timed', { numberOfInputs: 0, outputChannelCount: [2] });
  node.connect(dest);
  let report = { rms: 0, peak: 0, voices: 0, busyMs: 0, blocks: 0, frames: 128 };
  node.port.onmessage = (e: MessageEvent) => { const m = e.data as typeof report & { type: string; message?: string }; if (m.type === 'level') report = m; else if (m.type === 'error') console.error('vovov:', m.message); };
  const post = (m: unknown) => node.port.postMessage(m);
  return {
    report: () => report,
    style(id: string, stack: number, tempo: number, role: VoxRole) {
      const st = STYLES.find((s) => s.id === id) ?? STYLES[0]!;
      const choirSt = (st as { choir?: { voices?: number } }).choir;
      // fm's chords carry the harmony, so the style's own harmony stack goes; its choir is cut to the cap.
      const style = { ...st, harmony: [0], ...(choirSt ? { choir: { ...choirSt, voices: Math.min(choirSt.voices ?? 1, stack) } } : {}) };
      post({ type: 'style', style });
      const v = st.voice as { breath?: number };
      post({ type: 'params', values: { air_db: VOX_TAME.air_db, breath: Math.min(v.breath ?? 0, VOX_TAME.breath_max) } });
      const reverb = Math.min(VOX_TAME.reverb_max, (st as { mix?: { reverb?: { mix?: number } } }).mix?.reverb?.mix ?? 0.2);
      post({ type: 'controls', values: { mode: role === 'lead' || role === 'morph' ? 'mono' : 'poly', layers: true, stutter: role === 'chops', gate: false, bpm: Math.round(Math.min(220, Math.max(40, tempo))), reverb } });
    },
    syllables(list: string[]) { post({ type: 'syllables', list, own: true }); },
    tempo(bpm: number) { post({ type: 'controls', values: { bpm: Math.round(Math.min(220, Math.max(40, bpm))) } }); },
    on(key: number, vel: number, at: number) { post({ type: 'on', key, vel, at }); },
    off(key: number, at: number) { post({ type: 'off', key, at }); },
    allOff() { post({ type: 'alloff' }); },
  };
}

/** vovov in fm's context: plays each phrase's VoxPart on the engine's row clock. */
export class VoxLayer {
  private host: Host | null = null;
  private loading: Promise<void> | null = null;
  private g: GainNode;
  private styleKey = '';
  private sylKey = '';
  private tempoNow = 0;
  constructor(private ctx: BaseAudioContext, dest: AudioNode) { this.g = ctx.createGain(); this.g.gain.value = 0; this.g.connect(dest); }

  /** Whether vovov has been fetched (the embed loads it only for a genre that needs it). */
  get loaded(): boolean { return this.host !== null; }
  /** The worklet's last report: level, voices sounding, render time (for the CPU read-out). */
  report() { return this.host?.report() ?? null; }

  /** Warm vovov up when a coming phrase has a part (call it a phrase ahead). Nothing loads for null. */
  prepare(v: VoxPart | null): void {
    if (!v || this.loading) return;
    this.loading = loadHost(this.ctx, this.g).then((h) => { this.host = h; }, (err: unknown) => { console.error('vovov: could not load', err); this.loading = null; });
  }

  /** Row `r` of a phrase starts at `t`: the part's notes there, and at row 0 its style, syllables and level. */
  row(v: VoxPart | null, r: number, t: number, tempo: number): void {
    if (r === 0) {
      if (!v) { this.g.gain.setTargetAtTime(0, t, 0.25); return; }
      this.prepare(v);
      if (!this.host) return;
      const sk = `${v.style}|${v.stack}|${v.role}`;
      if (sk !== this.styleKey) { this.host.style(v.style, v.stack, tempo, v.role); this.styleKey = sk; this.tempoNow = tempo; this.sylKey = ''; }
      if (tempo !== this.tempoNow) { this.host.tempo(tempo); this.tempoNow = tempo; }
      const syk = v.syl.join(' ');
      if (syk !== this.sylKey) { this.host.syllables(v.syl); this.sylKey = syk; }
      this.g.gain.setTargetAtTime(v.level, t, 0.08);
    }
    if (!v || !this.host) return;
    const rowSec = 15 / tempo;
    for (const n of v.notes) {
      if (n.row !== r) continue;
      this.host.on(n.note, n.vel, t);
      this.host.off(n.note, t + n.len * rowSec * (v.role === 'chops' ? 0.85 : 0.98));
    }
  }

  stop(): void { this.host?.allOff(); this.styleKey = ''; this.sylKey = ''; }
}
