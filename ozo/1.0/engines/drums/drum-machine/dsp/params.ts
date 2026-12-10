// The drum machine's param schema: six controls on every voice (tune, decay, tone, level, pan, drive), a few voice
// extras (the kick's punch and click, the snare's snap) and the kit's mix (drive, crush). Ids are `<voice>.<param>`.
import type { ParamSpec } from '../../../synths/engine/types';
import type { VoiceId, VoiceParams } from './processor.js';

export const VOICE_IDS: readonly VoiceId[] = ['kick', 'snare', 'clap', 'rim', 'chh', 'ohh', 'tomL', 'tomM', 'tomH', 'cow', 'crash', 'ride', 'tex'];

export const VOICE_LABELS: Record<VoiceId, string> = {
  kick: 'Kick', snare: 'Snare', clap: 'Clap', rim: 'Rim', chh: 'Closed hat', ohh: 'Open hat',
  tomL: 'Low tom', tomM: 'Mid tom', tomH: 'High tom', cow: 'Cowbell', crash: 'Crash', ride: 'Ride', tex: 'Texture',
};

/** Short names for pads and lanes. */
export const VOICE_SHORT: Record<VoiceId, string> = {
  kick: 'BD', snare: 'SD', clap: 'CP', rim: 'RM', chh: 'CH', ohh: 'OH', tomL: 'LT', tomM: 'MT', tomH: 'HT', cow: 'CB', crash: 'CY', ride: 'RD', tex: 'TX',
};

/** Each voice's starting decay in seconds (time to -60 dB; for the texture, the whole swell). */
export const DEFAULT_DECAY: Record<VoiceId, number> = {
  kick: 0.5, snare: 0.25, clap: 0.3, rim: 0.05, chh: 0.07, ohh: 0.5, tomL: 0.45, tomM: 0.38, tomH: 0.3, cow: 0.3, crash: 1.6, ride: 1.4, tex: 0.8,
};

const DEFAULT_PAN: Partial<Record<VoiceId, number>> = { chh: 0.15, ohh: 0.15, tomL: -0.3, tomH: 0.3, cow: -0.2, crash: -0.25, ride: 0.25, rim: -0.1 };

function voiceParams(v: VoiceId): ParamSpec[] {
  const group = VOICE_LABELS[v];
  const out: ParamSpec[] = [
    { id: `${v}.tune`, label: 'Tune', group, min: -24, max: 24, step: 0.1, default: 0, unit: 'st' },
    { id: `${v}.decay`, label: 'Decay', group, min: 0.01, max: 4, step: 0.001, default: DEFAULT_DECAY[v], unit: 's', curve: 'log' },
    { id: `${v}.tone`, label: 'Tone', group, min: 0, max: 1, step: 0.01, default: 0.5 },
    { id: `${v}.level`, label: 'Level', group, min: 0, max: 1, step: 0.01, default: 0.8 },
    { id: `${v}.pan`, label: 'Pan', group, min: -1, max: 1, step: 0.01, default: DEFAULT_PAN[v] ?? 0 },
    { id: `${v}.drive`, label: 'Drive', group, min: 0, max: 1, step: 0.01, default: 0 },
  ];
  if (v === 'kick') {
    out.push({ id: 'kick.punch', label: 'Punch', group, min: 0, max: 1, step: 0.01, default: 0.5 });
    out.push({ id: 'kick.click', label: 'Click', group, min: 0, max: 1, step: 0.01, default: 0.3 });
  }
  if (v === 'snare') out.push({ id: 'snare.snap', label: 'Snap', group, min: 0, max: 1, step: 0.01, default: 0.4 });
  return out;
}

export const PARAMS: readonly ParamSpec[] = [
  ...VOICE_IDS.flatMap(voiceParams),
  { id: 'mix.drive', label: 'Drive', group: 'Mix', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'mix.crush', label: 'Crush', group: 'Mix', min: 0, max: 1, step: 0.01, default: 0 },
  // The machine model (processor.js MODELS): 0 tumut's own core, then models A to F. Whole steps.
  { id: 'mix.model', label: 'Model', group: 'Mix', min: 0, max: 6, step: 1, default: 0 },
];

/** The models' names for the UI (our own names; styles are described only in the README). */
export const MODEL_NAMES: readonly string[] = ['tumut core', 'A · Boom', 'B · Punch', 'C · Tin', 'D · Byte', 'E · Parlour', 'F · Rush'];

/** One voice's values for the core, from a flat `<voice>.<param>` map. */
export function voiceValues(values: Readonly<Record<string, number>>, v: VoiceId): VoiceParams {
  const g = (k: string, d: number) => values[`${v}.${k}`] ?? d;
  return {
    tune: g('tune', 0), decay: g('decay', DEFAULT_DECAY[v]), tone: g('tone', 0.5), level: g('level', 0.8), pan: g('pan', 0), drive: g('drive', 0),
    punch: g('punch', 0.5), click: g('click', 0.3), snap: g('snap', 0.4),
  };
}
