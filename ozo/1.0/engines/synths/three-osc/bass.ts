// Bass presets for three-osc (ideas from Live sets; values over neutral init). Waves: 0 sine, 1 triangle, 2 saw, 3 square.
import { bass, chain, type BassPreset } from '../bass/types';

export const BASS_PRESETS: readonly BassPreset[] = [
  bass({
    name: 'Pillar Sub', family: 'sub',
    why: 'His sub pillar: a sine an octave down with a quiet triangle under it for a little warmth, the filter at 300 Hz, a 4 ms attack so it never clicks, and a soft drive after like his Saturator.',
    values: {
      'osc1.wave': 0, 'osc1.oct': -1, 'osc1.level': 0.9, 'osc2.level': 0, 'osc3.wave': 1, 'osc3.oct': -1, 'osc3.level': 0.18,
      'filter.cutoff': 300, 'filter.res': 0, 'filter.env': 0.3, 'amp.attack': 0.004, 'amp.decay': 0.5, 'amp.sustain': 1, 'amp.release': 0.08,
      'filt.attack': 0.001, 'filt.decay': 0.5, 'filt.sustain': 0, 'filt.release': 0.1,
    },
    chain: chain(['drive', { mode: 0, drive: 4, tone: 0 }]),
  }),
  bass({
    name: 'Lofi House Bass', family: 'pluck',
    why: 'The HousePoop bass: a saw with a square two octaves down, a low cutoff that the envelope opens on each note and lets settle halfway, then a half-wet tube drive and a little chorus.',
    values: {
      'osc1.wave': 2, 'osc1.oct': -1, 'osc2.wave': 2, 'osc2.oct': -1, 'osc2.fine': 7, 'osc2.level': 0.3, 'osc3.wave': 3, 'osc3.oct': -2, 'osc3.level': 0.6,
      'filter.cutoff': 240, 'filter.res': 4, 'filter.env': 3, 'amp.attack': 0.002, 'amp.decay': 0.6, 'amp.sustain': 0.6, 'amp.release': 0.15,
      'filt.attack': 0.001, 'filt.decay': 0.6, 'filt.sustain': 0.5, 'filt.release': 0.2,
    },
    chain: chain(['distort', { character: 0, drive: 12, tone: -0.1 }, 0.5], ['chorus', { rate: 0.12, depth: 0.4 }, 0.25]),
  }),
  bass({
    name: 'Syd Square Bass', family: 'pluck',
    why: 'The Syd bass: two squares nine cents apart for the unison and a third an octave down, the filter mostly open with a quick envelope bite, then a medium drive and a wide chorus.',
    values: {
      'osc1.wave': 3, 'osc1.oct': -1, 'osc2.wave': 3, 'osc2.oct': -1, 'osc2.fine': 9, 'osc2.level': 0.7, 'osc3.wave': 3, 'osc3.oct': -2, 'osc3.level': 0.45,
      'filter.cutoff': 1100, 'filter.res': 2, 'filter.env': 1.5, 'amp.attack': 0.002, 'amp.decay': 0.6, 'amp.sustain': 0.75, 'amp.release': 0.12,
      'filt.attack': 0.001, 'filt.decay': 0.65, 'filt.sustain': 0.75, 'filt.release': 0.2,
    },
    chain: chain(['distort', { character: 0, drive: 8, tone: 0 }, 0.48], ['chorus', { rate: 0.58, depth: 0.5 }, 0.4]),
  }),
  bass({
    name: 'Pita Riff Crunch', family: 'growl',
    why: 'The Pita riff: a saw over a sine an octave below, the filter at 300 Hz snapping open and shut in 0.3 s, then two stages of crunch like his Roar chain.',
    values: {
      'osc1.wave': 2, 'osc1.oct': -1, 'osc2.wave': 0, 'osc2.oct': -2, 'osc2.level': 0.6, 'osc3.level': 0,
      'filter.cutoff': 300, 'filter.res': 4, 'filter.env': 2.2, 'amp.attack': 0.002, 'amp.decay': 0.5, 'amp.sustain': 0.85, 'amp.release': 0.1,
      'filt.attack': 0.001, 'filt.decay': 0.3, 'filt.sustain': 0, 'filt.release': 0.1,
    },
    chain: chain(['distort', { character: 1, drive: 14, tone: -0.15 }, 0.8], ['drive', { mode: 1, drive: 6 }, 0.6]),
  }),
];
