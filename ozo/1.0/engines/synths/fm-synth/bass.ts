// Bass presets for fm-synth (ideas from Live / Sub 37 takes; values over neutral init). See ../bass/types.
import { bass, chain, type BassPreset } from '../bass/types';

type Op = Partial<Record<'mode' | 'ratio' | 'fixed' | 'detune' | 'level' | 'vel' | 'ks' | 'attack' | 'decay' | 'sustain' | 'release', number>>;
const patch = (global: Record<string, number>, ops: Op[]): Record<string, number> => {
  const out: Record<string, number> = { ...global };
  ops.forEach((op, i) => { for (const [k, v] of Object.entries(op)) out[`op${i + 1}.${k}`] = v!; });
  return out;
};

export const BASS_PRESETS: readonly BassPreset[] = [
  bass({
    name: 'Operator Growl Bass', family: 'fm grit',
    why: 'The lesson growl: a full stack with feedback on top, op 2 at 1:1 with a fast decay giving each note a bite, and op 3 an octave up a few cents off so the growl rubs as it settles.',
    values: patch({ 'fm.alg': 0, 'fm.fb': 0.35, 'fm.oct': -1, 'fm.rate': 0.2 }, [
      { ratio: 1, level: 1, vel: 0.3, attack: 0.002, decay: 2, sustain: 0.9, release: 0.15 },
      { ratio: 1, level: 0.45, vel: 0.6, ks: 0.3, attack: 0.001, decay: 0.1, sustain: 0.3, release: 0.12 },
      { ratio: 2, detune: 3, level: 0.18, attack: 0.001, decay: 0.3, sustain: 0.15, release: 0.1 },
      { ratio: 1, level: 0.25, attack: 0.001, decay: 0.5, sustain: 0.4, release: 0.1 },
    ]),
    chain: chain(['drive', { mode: 0, drive: 8, tone: -0.1 }, 0.7]),
  }),
  bass({
    name: 'Pita Sine Sub', family: 'sub',
    why: 'The Pita sub: one sine carrier with a trace of its octave (op 2 at ratio 2, very low) so it still reads on small speakers, a soft release, and a light clip after it like his Saturator.',
    values: patch({ 'fm.alg': 0, 'fm.oct': -1, 'fm.rate': 0 }, [
      { ratio: 1, level: 1, vel: 0.2, attack: 0.003, decay: 1, sustain: 1, release: 0.8 },
      { ratio: 2, level: 0.06, vel: 0.3, attack: 0.002, decay: 0.4, sustain: 0.6, release: 0.5 },
      { level: 0 },
      { level: 0 },
    ]),
    chain: chain(['drive', { mode: 0, drive: 4, tone: 0 }, 0.62]),
  }),
  bass({
    name: 'Cartridge Grind', family: 'fm grit',
    target: { centroid: 1004, subMid: -20 },
    why: 'Bright, chippy grind (measured centroid near 1 kHz, the filter moving three octaves): a 1:3 pair and a 7x feedback modulator on a short decay, crushed to 6 bits after, so the low line buzzes like an 8-bit cartridge.',
    values: patch({ 'fm.alg': 1, 'fm.fb': 0.7, 'fm.oct': -1, 'fm.rate': 0.3 }, [
      { ratio: 1, level: 0.95, vel: 0.3, attack: 0.001, decay: 0.8, sustain: 0.7, release: 0.1 },
      { ratio: 1, level: 0.75, vel: 0.6, attack: 0.001, decay: 0.35, sustain: 0.6, release: 0.1 },
      { ratio: 3, level: 0.6, vel: 0.5, attack: 0.001, decay: 0.2, sustain: 0.4, release: 0.08 },
      { ratio: 7, level: 0.5, attack: 0.001, decay: 0.12, sustain: 0.3, release: 0.05 },
    ]),
    chain: chain(['drive', { mode: 3, drive: 6, bits: 6, crushHz: 9000 }, 0.55]),
  }),
  bass({
    name: 'Laser Bass', family: 'fm grit',
    why: 'A zap on every note, then a round bass: an 8x modulator that falls away in 30 ms over a 3x one with a short decay, so the attack fires like a laser and the tail is a plain FM bass.',
    values: patch({ 'fm.alg': 0, 'fm.fb': 0.2, 'fm.oct': -1, 'fm.rate': 0.4 }, [
      { ratio: 1, level: 1, vel: 0.3, attack: 0.001, decay: 1.5, sustain: 0.8, release: 0.12 },
      { ratio: 3, level: 0.55, vel: 0.7, ks: 0.3, attack: 0.001, decay: 0.06, sustain: 0.1, release: 0.06 },
      { ratio: 8, level: 0.5, vel: 0.6, attack: 0.001, decay: 0.03, sustain: 0, release: 0.03 },
      { ratio: 1, level: 0.2, attack: 0.001, decay: 0.2, sustain: 0.2, release: 0.05 },
    ]),
  }),
  bass({
    name: 'Tension Hum', family: 'fm grit',
    why: 'Clean but uneasy (measured almost no top above 2 kHz): two pairs, one at 1:1.41 so its sidebands sit off the harmonics, modulators fading in slowly so a held low note turns from hum to unease.',
    values: patch({ 'fm.alg': 4, 'fm.oct': -1, 'fm.rate': 0.1 }, [
      { ratio: 1, level: 0.9, vel: 0.3, attack: 0.02, decay: 3, sustain: 0.85, release: 1.2 },
      { ratio: 1.41, level: 0.22, vel: 0.4, attack: 1.2, decay: 3, sustain: 0.6, release: 1.2 },
      { ratio: 0.5, detune: 4, level: 0.55, vel: 0.3, attack: 0.05, decay: 3, sustain: 0.8, release: 1.5 },
      { ratio: 1, level: 0.12, attack: 2, decay: 3, sustain: 0.5, release: 1.5 },
    ]),
  }),
];
