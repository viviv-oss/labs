// tabat's bass presets, from the owner's own Live sets and Sub 37 takes (6 Dec 2026). Each takes the idea of a sound,
// never preset data; values are set over tabat's neutral init. Tables: 0 basic morph, 1 vowel formants, 2 digital PWM.
import { bass, chain, type BassPreset } from '../bass/types';

export const BASS_PRESETS: readonly BassPreset[] = [
  bass({
    name: 'Granite Face', family: 'growl',
    why: 'The lesson bass: an octave down near the start of the morph table, the second envelope slowly moving both the position and the filter, so a held note grinds brighter over a few seconds; a drive after stands in for the filter drive.',
    values: {
      'wt.table': 0, 'wt.position': 0.22, 'wt.posEnv': 0.5, 'wt.oct': -1, 'filter.cutoff': 700, 'filter.res': 5, 'filter.env': 1.6,
      'amp.attack': 0.001, 'amp.decay': 0.6, 'amp.sustain': 0.7, 'amp.release': 0.16, 'filt.attack': 3, 'filt.decay': 2, 'filt.sustain': 0.7, 'filt.release': 0.6,
    },
    chain: chain(['drive', { mode: 0, drive: 12, tone: -0.1 }, 0.8]),
  }),
  bass({
    name: 'Static Pulse Sweep', family: 'acid',
    target: { centroid: 890, subMid: -1.4 },
    why: 'The bright, moving one (measured bright, centroid near 1.6 kHz, moving near 2 Hz): the digital PWM table an octave down with the envelope sweeping position and filter together on each note, resonance kept modest.',
    values: {
      'wt.table': 2, 'wt.position': 0.25, 'wt.posEnv': 0.6, 'wt.oct': -1, 'filter.cutoff': 500, 'filter.res': 6, 'filter.env': 3,
      'amp.attack': 0.002, 'amp.decay': 0.5, 'amp.sustain': 0.8, 'amp.release': 0.1, 'filt.attack': 0.12, 'filt.decay': 0.5, 'filt.sustain': 0.25, 'filt.release': 0.2,
    },
    chain: chain(['drive', { mode: 3, drive: 4, bits: 8, crushHz: 14000 }, 0.35]),
  }),
];
