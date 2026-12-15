// The drum machine's kits: each is a set of voice values from our own synthesis (no samples, no machine's presets)
// plus a few patterns of our own, a chain, a tempo and a swing. Genre names describe a feel only. The machine models
// recall classic drum machines; model A uses the Roland TR-808's published circuit values (see README.md).
// Pattern text: one character per 16th; see PatternText in sequencer.ts. Probability and ratchet lanes are optional.
import type { PatternText } from './sequencer';

export interface Kit {
  name: string;
  about: string;
  bpm: number;
  /** 0.5 straight .. 0.75. */
  swing: number;
  /** Param values that differ from the defaults (`<voice>.<param>`, `mix.drive`, `mix.crush`). */
  values: Readonly<Record<string, number>>;
  patterns: Readonly<Record<string, PatternText>>;
  chain: readonly string[];
}

export const KITS: readonly Kit[] = [
  {
    name: 'Dusty Boom-Bap',
    about: 'A low, round kick and a dark snare with ghost notes, soft hats leaning late, and a dust swell under every bar. A touch of crush.',
    bpm: 90, swing: 0.6,
    values: {
      'kick.tune': -2, 'kick.decay': 0.6, 'kick.tone': 0.3, 'kick.punch': 0.35, 'kick.click': 0.15, 'kick.drive': 0.25,
      'snare.tune': -3, 'snare.decay': 0.28, 'snare.tone': 0.35, 'snare.snap': 0.25, 'snare.drive': 0.3,
      'chh.decay': 0.05, 'chh.tone': 0.3, 'chh.level': 0.55, 'ohh.decay': 0.35, 'ohh.tone': 0.3, 'ohh.level': 0.5,
      'rim.tone': 0.3, 'rim.level': 0.55,
      'tex.decay': 2.6, 'tex.tone': 0.12, 'tex.level': 0.3,
      'mix.drive': 0.2, 'mix.crush': 0.12,
    },
    patterns: {
      A: { hits: {
        kick:  'X......x..x.....',
        snare: '....X..g....X.g.',
        chh:   'x.o.x.o.x.o.x.oo',
        tex:   'o...............',
      } },
      B: { hits: {
        kick:  'X......x..x..x..',
        snare: '....X..g....X.gX',
        chh:   'x.o.x.o.x.o.x...',
        ohh:   '..............x.',
        rim:   '.........g......',
        tex:   'o...............',
      } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Tight Techno',
    about: 'A short, punchy kick on every beat, a clipped clap, open hats on the offbeat choked by the closed hat after them, and a ride for the lift.',
    bpm: 130, swing: 0.5,
    values: {
      'kick.tune': -4, 'kick.decay': 0.35, 'kick.tone': 0.7, 'kick.punch': 0.6, 'kick.click': 0.5, 'kick.drive': 0.35,
      'clap.tone': 0.6, 'clap.decay': 0.2, 'clap.level': 0.7,
      'chh.decay': 0.035, 'chh.tone': 0.7, 'chh.level': 0.55,
      'ohh.decay': 0.22, 'ohh.tone': 0.65, 'ohh.level': 0.6,
      'ride.level': 0.4, 'ride.tone': 0.6, 'rim.tone': 0.8, 'rim.level': 0.5,
      'mix.drive': 0.15,
    },
    patterns: {
      A: { hits: {
        kick: 'X...x...x...x...',
        clap: '....x.......x...',
        ohh:  '..x...x...x...x.',
        chh:  '...o...o...o...o',
        rim:  '.......g......g.',
      } },
      B: { hits: {
        kick: 'X...x...x...x.x.',
        clap: '....x.......x..x',
        ohh:  '..x...x...x...x.',
        chh:  '...o...o...o...o',
        ride: 'x.x.x.x.x.x.x.x.',
      } },
    },
    chain: ['A', 'A', 'B', 'B'],
  },
  {
    name: 'Footwork 160',
    about: 'Kicks in threes against the bar, claps on the backbeat, a rim every third step and hat rolls; the B side adds tom stabs.',
    bpm: 160, swing: 0.5,
    values: {
      'kick.tune': -5, 'kick.decay': 0.9, 'kick.tone': 0.55, 'kick.punch': 0.55, 'kick.click': 0.35, 'kick.drive': 0.45,
      'clap.decay': 0.25, 'clap.tone': 0.55, 'clap.level': 0.75,
      'rim.tune': 3, 'rim.level': 0.45, 'rim.pan': 0.25,
      'chh.decay': 0.03, 'chh.tone': 0.8, 'chh.level': 0.5,
      'tomH.tune': 5, 'tomH.decay': 0.2, 'tomH.drive': 0.3,
    },
    patterns: {
      A: {
        hits: {
          kick: 'X..x..x....x....X..x..x....x..x.',
          clap: '........X...............X.......',
          rim:  '..o..o..o..o..o..o..o..o..o..o..',
          chh:  'x.x.x.x.x.x.x.x.x.x.x.x.x.x.xgxg',
        },
        ratchet: { chh: '------------3-----------------2-' },
      },
      B: {
        hits: {
          kick: 'X..x..x..x..x...X..x..x..x..x...',
          clap: '........X....o..........X....o..',
          tomH: '..............xx..............xo',
          chh:  'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.',
        },
        ratchet: { chh: '----------------------------4---' },
      },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'UKG 2-Step',
    about: 'A skippy kick that steps around beat three, a crisp snare, shuffled hats with ghosts, and a rim that comes and goes.',
    bpm: 132, swing: 0.66,
    values: {
      'kick.tune': -1, 'kick.decay': 0.45, 'kick.tone': 0.55, 'kick.punch': 0.45, 'kick.click': 0.3, 'kick.drive': 0.15,
      'snare.tune': 2, 'snare.decay': 0.2, 'snare.tone': 0.7, 'snare.snap': 0.6,
      'chh.decay': 0.04, 'chh.tone': 0.6, 'chh.level': 0.55, 'ohh.decay': 0.28, 'ohh.level': 0.45,
      'rim.tune': 2, 'rim.tone': 0.75, 'rim.level': 0.5,
      'cow.level': 0.3, 'cow.tune': 5,
    },
    patterns: {
      A: {
        hits: {
          kick:  'X......x..x.....',
          snare: '....X.......X...',
          chh:   '..xg..x...xg..xg',
          rim:   '.......o.....o..',
        },
        prob: { rim: '-------6-----6--', chh: '---5-------5---5' },
      },
      B: {
        hits: {
          kick:  'X......x.x......',
          snare: '....X.......X..g',
          chh:   '..xg..x...xg....',
          ohh:   '..............x.',
          cow:   '...........g....',
        },
      },
    },
    chain: ['A', 'B'],
  },
  {
    name: 'Deep Halftime',
    about: 'Halftime at 140: a long, driven sub kick, one huge snare on beat three of the bar, sparse hats and a texture riser into the turn.',
    bpm: 140, swing: 0.52,
    values: {
      'kick.tune': -7, 'kick.decay': 1.4, 'kick.tone': 0.4, 'kick.punch': 0.5, 'kick.click': 0.25, 'kick.drive': 0.5,
      'snare.tune': -4, 'snare.decay': 0.45, 'snare.tone': 0.45, 'snare.snap': 0.5, 'snare.drive': 0.35, 'snare.level': 0.9,
      'clap.level': 0.5, 'clap.decay': 0.5,
      'chh.decay': 0.045, 'chh.tone': 0.45, 'chh.level': 0.5,
      'tex.decay': 0.9, 'tex.tone': 0.85, 'tex.level': 0.45,
      'mix.drive': 0.25,
    },
    patterns: {
      A: { hits: {
        kick:  'X..........x.......x..x.........',
        snare: '................X...............',
        clap:  '................o...............',
        chh:   'x...x.g.x...x.g.x...x...x.g.x.g.',
        tex:   '............................o...',
      } },
      B: {
        hits: {
          kick:  'X..x......x........x......xx....',
          snare: '................X............ggo',
          clap:  '................o...............',
          chh:   'x...x.g.x...x.g.x...x...x.g.....',
        },
        ratchet: { snare: '-----------------------------234' },
      },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Synth Breaks',
    about: 'A jungle-ish break built from synth parts at 170: a tight kick, a bright snare with ghost notes, busy hats, and rolls on the B side.',
    bpm: 170, swing: 0.54,
    values: {
      'kick.tune': 0, 'kick.decay': 0.3, 'kick.tone': 0.65, 'kick.punch': 0.5, 'kick.click': 0.45, 'kick.drive': 0.3,
      'snare.tune': 4, 'snare.decay': 0.18, 'snare.tone': 0.75, 'snare.snap': 0.7, 'snare.drive': 0.25,
      'chh.decay': 0.04, 'chh.tone': 0.55, 'chh.level': 0.5,
      'ride.level': 0.35, 'ride.tone': 0.7, 'ride.decay': 1.1,
      'mix.drive': 0.3, 'mix.crush': 0.08,
    },
    patterns: {
      A: { hits: {
        kick:  'X.........x.......x.......xx....',
        snare: '....X..g.g..X..g....X..g.g..X.g.',
        chh:   'xgx.xgx.xgx.xgx.xgx.xgx.xgx.xgx.',
        ride:  'o...............o...............',
      } },
      B: {
        hits: {
          kick:  'X.........x......x........x.....',
          snare: '....X..g.g..X.gg......X..g..X.gg',
          chh:   'xgx.xgx.xgx.xgx.xgx.xgx.xg......',
        },
        ratchet: { snare: '--------------2---------------34' },
      },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'IDM Glitch',
    about: 'Uneven kicks, a rim that wanders, hats that stutter at random, cowbell ghosts and texture bursts. Every pass comes out a little different.',
    bpm: 125, swing: 0.5,
    values: {
      'kick.tune': 3, 'kick.decay': 0.25, 'kick.tone': 0.85, 'kick.punch': 0.8, 'kick.click': 0.6, 'kick.drive': 0.4,
      'snare.tune': 7, 'snare.decay': 0.12, 'snare.tone': 0.9, 'snare.snap': 0.8,
      'rim.tune': -5, 'rim.decay': 0.08, 'rim.drive': 0.5, 'rim.pan': -0.4,
      'chh.decay': 0.02, 'chh.tone': 0.9, 'chh.tune': 7, 'chh.pan': 0.4,
      'cow.tune': -7, 'cow.level': 0.35, 'cow.drive': 0.6,
      'tex.decay': 0.25, 'tex.tone': 0.95, 'tex.level': 0.5, 'tex.pan': 0.5,
      'mix.crush': 0.3,
    },
    patterns: {
      A: {
        hits: {
          kick:  'X....x.......x....x....x.....x..',
          snare: '........x............x.....o....',
          rim:   '...o...o...o...o...o..o...o....o',
          chh:   'x.x.x.x.xgx.x.x.xgx.x.x.xgx.x.x.',
          tex:   '............o...............o...',
          cow:   '......g.......g.................',
        },
        prob: {
          rim: '---5---5---7---3---6--4---5----8',
          chh: '----7-----5---6-----4---7---5-3-',
          tex: '------------6---------------5---',
        },
        ratchet: {
          chh:   '------3---------4-------2-----3-',
          snare: '--------2------------4----------',
        },
      },
    },
    chain: ['A'],
  },
  {
    name: 'Chip Kit',
    about: 'A video-game beat: a blip kick, a noisy snare, tight hats and a square-wave cowbell, all through heavy crush.',
    bpm: 150, swing: 0.5,
    values: {
      'kick.tune': 8, 'kick.decay': 0.15, 'kick.tone': 0.9, 'kick.punch': 0.9, 'kick.click': 0, 'kick.drive': 0.7,
      'snare.decay': 0.14, 'snare.tone': 0.8, 'snare.snap': 0.2, 'snare.drive': 0.6,
      'chh.decay': 0.03, 'chh.tone': 0.2, 'chh.drive': 0.6, 'ohh.decay': 0.15, 'ohh.tone': 0.2, 'ohh.drive': 0.6,
      'cow.tune': 12, 'cow.decay': 0.12, 'cow.level': 0.45,
      'tomL.tune': 12, 'tomM.tune': 12, 'tomH.tune': 12, 'tomL.decay': 0.18, 'tomM.decay': 0.16, 'tomH.decay': 0.14,
      'mix.crush': 0.65, 'mix.drive': 0.2,
    },
    patterns: {
      A: { hits: {
        kick:  'X.....x.X.......',
        snare: '....X.......X...',
        chh:   'x.x.x.x.x.x.x.x.',
        cow:   '..........o.....',
      } },
      B: { hits: {
        kick:  'X.....x.X.....x.',
        snare: '....X.......X...',
        chh:   'x.x.x.x.x.x.....',
        tomH:  '............x...',
        tomM:  '.............xx.',
        tomL:  '...............x',
      } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  // ---- the machine models (mix.model 1..6): each kit plays one model's circuits. Our own values and patterns. ----
  {
    name: 'Model A · Boom',
    about: 'Model A: a long, tuned boom kick that falls slowly in pitch, a snappy two-tone snare, six-square metallic hats and cymbal, a multi-burst clap, round toms, cowbell and rim.',
    bpm: 100, swing: 0.54,
    values: {
      'mix.model': 1,
      'kick.decay': 1.4, 'kick.tone': 0.35, 'kick.punch': 0.55, 'kick.click': 0.05, 'kick.level': 0.85,
      'snare.decay': 0.22, 'snare.tone': 0.45, 'snare.snap': 0.55,
      'clap.decay': 0.35, 'clap.tone': 0.45,
      'chh.decay': 0.06, 'chh.tone': 0.4, 'chh.level': 0.6, 'ohh.decay': 0.45, 'ohh.tone': 0.4, 'ohh.level': 0.55,
      'crash.decay': 2.2, 'crash.level': 0.5, 'tomL.decay': 0.6, 'tomM.decay': 0.5, 'tomH.decay': 0.4,
      'cow.decay': 0.35, 'cow.level': 0.6, 'rim.level': 0.6,
    },
    patterns: {
      A: { hits: {
        kick:  'X.....x...x.....',
        snare: '....X.......X...',
        clap:  '............o...',
        chh:   'x.x.x.x.x.x.x.x.',
        ohh:   '..............x.',
        cow:   '.......o........',
      } },
      B: { hits: {
        kick:  'X.....x...x..x..',
        snare: '....X.......X..g',
        clap:  '....o.......X...',
        chh:   'x.x.x.x.x.x.....',
        tomH:  '............x...',
        tomM:  '.............x..',
        tomL:  '..............xx',
        crash: 'o...............',
      } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Model B · Punch',
    about: 'Model B: a punchy kick with a hard click and a fast sweep, a bright noise snare, a tight clap, and metallic hats and ride from additive square banks.',
    bpm: 128, swing: 0.5,
    values: {
      'mix.model': 2,
      'kick.decay': 0.45, 'kick.tone': 0.55, 'kick.punch': 0.7, 'kick.click': 0.6, 'kick.drive': 0.2,
      'snare.decay': 0.24, 'snare.tone': 0.55, 'snare.snap': 0.5,
      'clap.decay': 0.25, 'clap.tone': 0.55,
      'chh.decay': 0.045, 'chh.tone': 0.6, 'chh.level': 0.55, 'ohh.decay': 0.3, 'ohh.tone': 0.6, 'ohh.level': 0.55,
      'ride.decay': 1.6, 'ride.level': 0.45, 'ride.tone': 0.55, 'crash.level': 0.45,
    },
    patterns: {
      A: { hits: {
        kick:  'X...x...X...x...',
        clap:  '....x.......x...',
        chh:   'x.x.x.x.x.x.x.x.',
        ohh:   '..x...x...x...x.',
      } },
      B: { hits: {
        kick:  'X...x...X...x.x.',
        snare: '....o.......x.gX',
        clap:  '....x.......x...',
        ride:  'x.x.x.x.x.x.x.x.',
        ohh:   '..x...x...x.....',
      }, ratchet: { snare: '---------------2' } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Model C · Tin',
    about: 'Model C: thin and bright. A short, high kick, a noisy snare, and hats high-passed hard; a little machine for acid and electro lines.',
    bpm: 124, swing: 0.52,
    values: {
      'mix.model': 3,
      'kick.decay': 0.28, 'kick.punch': 0.45, 'kick.click': 0.2, 'kick.level': 0.75,
      'snare.decay': 0.16, 'snare.tone': 0.6, 'snare.snap': 0.6, 'snare.level': 0.7,
      'chh.decay': 0.04, 'chh.tone': 0.7, 'chh.level': 0.55, 'ohh.decay': 0.25, 'ohh.tone': 0.7, 'ohh.level': 0.5,
      'crash.decay': 1.2, 'crash.level': 0.4, 'tomL.decay': 0.25, 'tomH.decay': 0.2, 'tomL.tune': 4, 'tomH.tune': 4,
    },
    patterns: {
      A: { hits: {
        kick:  'X.......X.......',
        snare: '....x.......x...',
        chh:   'xxxxxxxxxxxxxxxx',
        ohh:   '......x.......x.',
      } },
      B: { hits: {
        kick:  'X.....x.X.......',
        snare: '....x.......x.x.',
        chh:   'x.xxx.xxx.xxx.xx',
        tomH:  '..........x.....',
        tomL:  '...........x....',
      } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Model D · Byte',
    about: 'Model D: crisp early-digital drums, every hit through an 8-bit, 25 kHz stage. A firm kick, a tight snare, a bright clap and crunchy hats, for 80s pop and electro.',
    bpm: 112, swing: 0.54,
    values: {
      'mix.model': 4,
      'kick.decay': 0.4, 'kick.punch': 0.55, 'kick.click': 0.4,
      'snare.decay': 0.3, 'snare.tone': 0.55, 'snare.snap': 0.5,
      'clap.decay': 0.3, 'clap.tone': 0.6,
      'chh.decay': 0.05, 'chh.tone': 0.6, 'chh.level': 0.5, 'ohh.decay': 0.4, 'ohh.level': 0.5,
      'cow.level': 0.55, 'tomM.decay': 0.35, 'tomL.decay': 0.4,
    },
    patterns: {
      A: { hits: {
        kick:  'X.....x.X.......',
        snare: '....X.......X...',
        clap:  '....x.......x...',
        chh:   'x.x.x.x.x.x.x.x.',
        ohh:   '..............x.',
      } },
      B: { hits: {
        kick:  'X.....x.X...x...',
        snare: '....X.......X...',
        clap:  '....x.......x...',
        chh:   'x.x.x.x.x.x.....',
        tomH:  '............x...',
        tomM:  '.............x..',
        tomL:  '..............x.',
      } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Model E · Parlour',
    about: 'Model E: soft vintage pings, rolled off at the top. A gentle kick, a resonant snare, noise hats and a light rim, for slow, warm rhythm-box grooves.',
    bpm: 96, swing: 0.58,
    values: {
      'mix.model': 5,
      'kick.decay': 0.35, 'kick.tone': 0.2, 'kick.punch': 0.3, 'kick.click': 0.05, 'kick.level': 0.8,
      'snare.decay': 0.2, 'snare.tone': 0.3, 'snare.snap': 0.15, 'snare.level': 0.65,
      'chh.decay': 0.04, 'chh.tone': 0.25, 'chh.level': 0.45, 'ohh.decay': 0.25, 'ohh.tone': 0.25, 'ohh.level': 0.4,
      'rim.level': 0.5, 'rim.tone': 0.6, 'cow.level': 0.45, 'tomM.decay': 0.25,
    },
    patterns: {
      A: { hits: {
        kick:  'X.......x.x.....',
        snare: '....o.......o...',
        rim:   '..g.....g.....g.',
        chh:   'x.ooxooox.ooxooo',
      } },
      B: { hits: {
        kick:  'X.......x.x...x.',
        snare: '....o.......o...',
        rim:   '..g.....g.......',
        chh:   'x.ooxooox.ooxo..',
        ohh:   '..............o.',
        cow:   '...........g....',
      } },
    },
    chain: ['A', 'A', 'A', 'B'],
  },
  {
    name: 'Model F · Rush (DnB)',
    about: 'Model F, the drum-and-bass kit: a deep sub kick, a tight, snappy high snare, crisp short hats, and a 12-bit resampled grit over the kit. Patterns: two-step, a chopped classic-break style, jungle rolls, halftime and rollers.',
    bpm: 174, swing: 0.53,
    values: {
      'mix.model': 6,
      'kick.tune': -2, 'kick.decay': 0.55, 'kick.tone': 0.45, 'kick.punch': 0.55, 'kick.click': 0.35, 'kick.drive': 0.15,
      'snare.tune': 2, 'snare.decay': 0.2, 'snare.tone': 0.6, 'snare.snap': 0.75, 'snare.drive': 0.25, 'snare.level': 0.85,
      'chh.decay': 0.035, 'chh.tone': 0.65, 'chh.level': 0.5, 'ohh.decay': 0.22, 'ohh.tone': 0.6, 'ohh.level': 0.45,
      'ride.level': 0.35, 'ride.tone': 0.6, 'rim.level': 0.5, 'crash.level': 0.4,
      'mix.drive': 0.12,
    },
    patterns: {
      'Two-step': { hits: {
        kick:  'X.........x.....',
        snare: '....X.......X...',
        chh:   'x.x.x.xxx.x.x.xo',
        ohh:   '..............x.',
      } },
      'Break chop': { hits: {
        kick:  'X.x.......xx....X.x.......x.....',
        snare: '....X..g.g..X..g....X..g.g..X.gx',
        chh:   'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.',
        ride:  '................................',
        crash: 'o...............................',
      } },
      'Jungle rolls': { hits: {
        kick:  'X.........x.....',
        snare: '....X..g.g..X.xx',
        chh:   'x.xxx.x.x.xxx.x.',
      }, ratchet: { snare: '-------------234', chh: '--2-------2-----' } },
      Halftime: { hits: {
        kick:  'X.....x...x.....',
        snare: '........X.......',
        chh:   'x.x.x.x.x.x.x.x.',
        rim:   '...g.......g..g.',
      } },
      Rollers: { hits: {
        kick:  'X.........X.....',
        snare: '....X..g....X..g',
        chh:   'xoxoxoxoxoxoxoxo',
        ride:  'o...o...o...o...',
      } },
    },
    chain: ['Two-step', 'Two-step', 'Jungle rolls', 'Two-step', 'Break chop', 'Rollers'],
  },
];
