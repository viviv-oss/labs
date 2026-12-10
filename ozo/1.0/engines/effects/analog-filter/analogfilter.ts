// ANALOGFILTER (public name rezer): the analog-style filters in one effect, with a model switch and one set of
// controls (cutoff, resonance, drive, mod) that maps onto whichever model is chosen. Owner, 6 Dec 2026: "can we have
// one unified pop for analog filters". It runs the existing DSP, nothing new is modelled here:
//   Ladder, SVF, Comb, Formant - DriveFilterDsp (drivefilter.ts): drive Pre or Inside, 2x oversampled; the ladder has
//                                Sub 37 style slopes (6/12/18/24 dB, the output tapped after stage 1 to 4).
//   ZDF SVF                    - the Filter effect (filter.ts): LP/HP 12 and 24 dB, band-pass, notch, peak, with its
//                                LFO and envelope follower. Its drive tops out at 24 dB, so higher settings are held
//                                there; it gets the output gain and the -0.1 dBFS safety limiter here.
// Mod is the envelope follower's amount in octaves on every model; the LFO (rate, sync, depth, shape) and the
// follower's attack and release are the ZDF SVF's own. Switching between the two engines dips the sound for a few ms
// and starts the incoming one clean. Every setting is sent to both, so either is ready when chosen.
import { type EffectDef, type EffectDsp, type ParamSpec, SYNC_LABELS, Smoother, dbToGain } from '../core';
import { safetyLimit } from './distort';
import { Duck } from './drive';
import { DF_MODELS, DF_PLACEMENTS, DF_SLOPES, DF_TUNING, DRIVEFILTER_PRESETS, DriveFilterDsp } from './drivefilter';
import { FILTER, FILTER_TYPES, LFO_SHAPES } from './filter';

export const AF_MODELS = [...DF_MODELS, 'ZDF SVF'] as const;
/** The ZDF SVF's index in AF_MODELS. */
export const AF_ZDF = AF_MODELS.length - 1;
const ZDF_DRIVE_MAX = 24;

export const ANALOGFILTER_PARAMS: readonly ParamSpec[] = [
  { id: 'model', label: 'Model', group: 'Filter', min: 0, max: AF_MODELS.length - 1, step: 1, default: 0, options: AF_MODELS },
  { id: 'cutoff', label: 'Cutoff', group: 'Filter', min: 20, max: 20000, step: 1, default: 1000, unit: 'Hz', curve: 'log' },
  { id: 'resonance', label: 'Resonance', group: 'Filter', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'drive', label: 'Drive', group: 'Filter', min: 0, max: 36, step: 0.1, default: 6, unit: 'dB' },
  { id: 'mod', label: 'Mod (envelope)', group: 'Mod', min: -4, max: 4, step: 0.01, default: 0, unit: 'oct' },
  // Per model.
  { id: 'slope', label: 'Ladder slope', group: 'Filter', min: 0, max: 3, step: 1, default: 3, options: DF_SLOPES },
  { id: 'type', label: 'ZDF type', group: 'Filter', min: 0, max: FILTER_TYPES.length - 1, step: 1, default: 1, options: FILTER_TYPES },
  { id: 'placement', label: 'Drive at', group: 'Filter', min: 0, max: 1, step: 1, default: 1, options: DF_PLACEMENTS },
  { id: 'tuning', label: 'Tuning', group: 'Filter', min: 0, max: 1, step: 1, default: 0, options: DF_TUNING },
  { id: 'morph', label: 'Morph', group: 'Filter', min: 0, max: 4, step: 0.01, default: 0 },
  // The ZDF SVF's modulation.
  { id: 'lfoRate', label: 'LFO rate', group: 'Mod', min: 0.02, max: 20, step: 0.01, default: 1, unit: 'Hz', curve: 'log' },
  { id: 'lfoSync', label: 'LFO sync', group: 'Mod', min: 0, max: SYNC_LABELS.length, step: 1, default: 0, options: ['Free', ...SYNC_LABELS] },
  { id: 'lfoDepth', label: 'LFO depth', group: 'Mod', min: 0, max: 4, step: 0.01, default: 0, unit: 'oct' },
  { id: 'lfoShape', label: 'LFO shape', group: 'Mod', min: 0, max: LFO_SHAPES.length - 1, step: 1, default: 0, options: LFO_SHAPES },
  { id: 'envAttack', label: 'Env attack', group: 'Mod', min: 0.5, max: 200, step: 0.1, default: 5, unit: 'ms', curve: 'log' },
  { id: 'envRelease', label: 'Env release', group: 'Mod', min: 5, max: 2000, step: 1, default: 150, unit: 'ms', curve: 'log' },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB' },
  { id: 'autoGain', label: 'Auto gain', group: 'Output', min: 0, max: 1, step: 1, default: 1, options: ['Off', 'On'] },
];

/** Which unified params a model uses (the pop shows only these; the rest keep their values). */
export function afUses(model: number): ReadonlySet<string> {
  const core = ['model', 'cutoff', 'resonance', 'drive', 'mod', 'output'];
  if (model === AF_ZDF) return new Set([...core, 'type', 'lfoRate', 'lfoSync', 'lfoDepth', 'lfoShape', 'envAttack', 'envRelease']);
  const df = [...core, 'placement', 'autoGain'];
  if (model === 0) return new Set([...df, 'slope', 'tuning']);
  if (model === 1) return new Set([...df, 'morph']);
  if (model === 2) return new Set([...df, 'tuning']);
  return new Set([...df, 'morph']);
}

/** The drive filter's params for one unified param, or none. */
function toDf(id: string, v: number): [string, number] | null {
  switch (id) {
    case 'model': return v < AF_ZDF ? ['model', v] : null;
    case 'mod': return ['envAmount', v];
    case 'cutoff': case 'resonance': case 'drive': case 'slope': case 'placement': case 'tuning': case 'morph': case 'output': case 'autoGain': return [id, v];
    default: return null;
  }
}
/** The Filter effect's params for one unified param, or none. */
function toZdf(id: string, v: number): [string, number] | null {
  switch (id) {
    case 'mod': return ['envAmount', v];
    case 'drive': return ['drive', Math.min(ZDF_DRIVE_MAX, v)];
    case 'cutoff': case 'resonance': case 'type': case 'lfoRate': case 'lfoSync': case 'lfoDepth': case 'lfoShape': case 'envAttack': case 'envRelease': return [id, v];
    default: return null;
  }
}

export class AnalogFilterDsp implements EffectDsp {
  readonly df: DriveFilterDsp; readonly zdf: EffectDsp;
  private zdfOn = false; private wantZdf = false;
  private readonly duck: Duck; private readonly sOut: Smoother;

  constructor(sr: number) {
    this.df = new DriveFilterDsp(sr); this.zdf = FILTER.create(sr);
    this.duck = new Duck(sr); this.sOut = new Smoother(sr, 1);
  }

  setParam(id: string, v: number): void {
    const a = toDf(id, v), b = toZdf(id, v);
    if (a) this.df.setParam(a[0], a[1]);
    if (b) this.zdf.setParam(b[0], b[1]);
    if (id === 'output') this.sOut.set(dbToGain(v));
    if (id === 'model') {
      const want = Math.round(v) === AF_ZDF;
      if (want !== this.wantZdf) {
        this.wantZdf = want;
        this.duck.request(() => { this.zdfOn = want; (want ? this.zdf : this.df).reset(); });
      }
    }
  }
  setTempo(bpm: number): void { this.zdf.setTempo?.(bpm); }

  process(l: Float32Array, r: Float32Array, n: number): void {
    if (!this.zdfOn) {
      this.df.process(l, r, n);
      for (let i = 0; i < n; i++) { const d = this.duck.next(); l[i]! *= d; r[i]! *= d; }
      return;
    }
    this.zdf.process(l, r, n);
    for (let i = 0; i < n; i++) {
      const g = this.sOut.next() * this.duck.next();
      l[i] = safetyLimit(l[i]! * g); r[i] = safetyLimit(r[i]! * g);
    }
  }
  snap(): void { this.duck.settle(); this.df.snap(); this.zdf.snap?.(); this.sOut.setNow(this.sOut.goal); }
  reset(): void { this.duck.settle(); this.df.reset(); this.zdf.reset(); }
}

/** Starting points: the drive filter's own, plus the ZDF SVF and the ladder slopes. Only values that differ from the
 *  defaults. */
export const ANALOGFILTER_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>>; tags?: readonly string[] }[] = [
  ...DRIVEFILTER_PRESETS.map((p) => ({
    name: p.name, why: p.why,
    values: Object.fromEntries(Object.entries(p.values).map(([k, v]) => [k === 'envAmount' ? 'mod' : k, v])),
  })),
  { name: 'Gentle 12 dB Ladder', why: 'The ladder at 12 dB, like a Sub 37 set to two poles: rounder, more of the top left in.', values: { model: 0, slope: 1, drive: 3, cutoff: 2500, resonance: 0.25 } },
  { name: 'Slow LFO Sweep', why: 'A 24 dB ZDF low-pass that breathes once a bar, in time with the tempo.', values: { model: AF_ZDF, type: 1, cutoff: 800, resonance: 0.45, lfoSync: 12, lfoDepth: 2.5 } },
  { name: 'Notch Phaser', why: 'A notch moved by a slow sine, a one-notch phaser.', values: { model: AF_ZDF, type: 5, cutoff: 1200, resonance: 0.3, lfoRate: 0.3, lfoDepth: 2 } },
  // Bass filters (6 Dec 2026, modules/synths/bass), from the owner's own racks and Sub 37 takes; resonance kept low,
  // as "too resonant" was his most repeated note on the takes.
  { name: 'Reese Walk', tags: ['bass', 'reese'], why: 'From his Reese Fog rack: a 12 dB ladder at 700 Hz walked by a 0.12 Hz LFO, so two detuned saws keep shifting under it.', values: { model: 0, slope: 1, drive: 6, cutoff: 700, resonance: 0.2, lfoRate: 0.12, lfoDepth: 1 } },
  { name: 'Wobble Eighths', tags: ['bass', 'growl'], why: 'A driven 24 dB ladder swept by a synced 1/8 LFO two and a half octaves deep: a wobble on any held bass, resonance at 0.35 so it growls without whistling.', values: { model: 0, slope: 3, drive: 12, cutoff: 260, resonance: 0.35, lfoSync: 6, lfoDepth: 2.5, lfoShape: 0 } },
  { name: 'Ladder Rise', tags: ['bass', 'drop'], why: "From the hardware take 'SYN[' sweep he called a bass drop: a closed 24 dB ladder that each note's envelope opens slowly (200 ms attack, 2 s release), so held bass notes rise from sub to growl.", values: { model: 0, slope: 3, drive: 9, cutoff: 90, resonance: 0.3, mod: 3.5, envAttack: 200, envRelease: 2000 } },
];

export const ANALOGFILTER: EffectDef = {
  type: 'analogfilter', name: 'Analog filters',
  line: 'rezer: ladder (6 to 24 dB), SVF, comb, formant and the ZDF SVF in one filter, with one set of controls.',
  params: ANALOGFILTER_PARAMS, tail: 1.5, create: (sr) => new AnalogFilterDsp(sr),
};
