import { describe, expect, it } from 'bun:test';
import { DrumMachine } from '../synths/drums/engine';
import { KITS } from '../synths/drums/kits';
import { type Step, formatPattern, parsePattern } from '../synths/drums/sequencer';
import { renderHit } from './hitShape';
import { GLYPHS, cellChars, chanceDigit, levelOf, patternToText, stepWeights, stepWords, swingShare, textToPattern, velLevel, withChance, withLevel, withRatchet } from './model';
import { TumutStore, VIEWS, fromUnit, toUnit } from './store';

const off: Step = { vel: 0, accent: false, prob: 1, ratchet: 1 };
const store = () => { const t = new TumutStore(new DrumMachine()); t.engine.trigger = () => undefined; return t; }; // nothing sounds in a test

describe('levels', () => {
  it('has five levels that survive a round trip', () => {
    for (let l = 0; l < 5; l++) expect(levelOf(withLevel(off, l))).toBe(l as 0);
    expect(GLYPHS.join('')).toBe('.goxX');
  });
  it('keeps chance and ratchet when the level changes', () => {
    const s = withRatchet(withChance(withLevel(off, 3), 6), 3);
    const t = withLevel(s, 4);
    expect([t.prob, t.ratchet, t.accent]).toEqual([0.6, 3, true]);
    expect(withLevel(t, 0).prob).toBe(0.6);
  });
  it('writes chance as one digit, 0 for always', () => {
    expect(chanceDigit(off)).toBe(0);
    expect(chanceDigit(withChance(off, 7))).toBe(7);
    expect(chanceDigit({ ...off, prob: 0.04 })).toBe(1);
    expect(chanceDigit(withChance(off, 0))).toBe(0);
  });
  it('clamps ratchets to 1..4', () => {
    expect(withRatchet(off, 9).ratchet).toBe(4);
    expect(withRatchet(off, 0).ratchet).toBe(1);
  });
  it('buckets a played velocity into the four lit levels', () => {
    expect([0.1, 0.5, 0.7, 0.95].map(velLevel)).toEqual([1, 2, 3, 4]);
  });
  it('reads a cell as three characters and a step in words', () => {
    expect(cellChars(withRatchet(withChance(withLevel(off, 4), 6), 2))).toEqual(['X', '6', '2']);
    expect(stepWords('kick', 4, withRatchet(withChance(withLevel(off, 4), 6), 2))).toBe('Kick, step 5, accent, chance 60 %, ratchet 2');
    expect(stepWords('chh', 0, off)).toBe('Closed hat, step 1, off, chance always, ratchet 1');
  });
});

describe('pattern text round trip', () => {
  it('writes and reads every kit pattern back the same', () => {
    for (const kit of KITS) {
      for (const [name, t] of Object.entries(kit.patterns)) {
        const p = parsePattern(name, t);
        const back = textToPattern(name, patternToText(p));
        expect(formatPattern(back)).toEqual(formatPattern(p));
        expect(back.length).toBe(p.length);
      }
    }
  });
  it('carries chance and ratchets', () => {
    const p = parsePattern('A', { hits: { kick: 'X...x...', chh: 'xoxoxoxo' }, prob: { chh: '--5-----' }, ratchet: { chh: '------3-' } });
    const text = patternToText(p);
    expect(text).toContain('chh?');
    expect(text).toContain('chh*');
    const back = textToPattern('A', text);
    expect(back.lanes.chh[2]!.prob).toBe(0.5);
    expect(back.lanes.chh[6]!.ratchet).toBe(3);
    expect(back.lanes.kick[0]!.accent).toBe(true);
  });
  it('reads hand-typed text with notes and blank lines', () => {
    const p = textToPattern('B', '# my beat\n\nkick   X...x...\nsnare  ....g...\n');
    expect(p.length).toBe(8);
    expect(levelOf(p.lanes.snare[4]!)).toBe(1);
  });
  it('says which line is wrong', () => {
    expect(() => textToPattern('A', 'kick X...\nbanjo x...')).toThrow('line 2: no voice "banjo"');
    expect(() => textToPattern('A', 'kick X.q.')).toThrow('line 1: "q" is not a level');
    expect(() => textToPattern('A', 'kick X...\nkick? 12')).toThrow('has 2 steps');
    expect(() => textToPattern('A', 'kick X...\nkick? ---0')).toThrow('"0" is not a chance');
    expect(() => textToPattern('A', 'snare? 5---')).toThrow('has no steps line');
    expect(() => textToPattern('A', 'kick X...\nsnare x.')).toThrow('every lane must have 4 steps');
    expect(() => textToPattern('A', 'kick X...\nkick x...')).toThrow('written twice');
    expect(() => textToPattern('A', 'kick')).toThrow('line 1');
  });
});

describe('the shared model', () => {
  it('edits the engine pattern, so every view reads the same steps', () => {
    const t = store();
    t.setLevel('kick', 3, 4);
    t.setChance('kick', 3, 5);
    t.setRatchet('kick', 3, 2);
    const s = t.engine.pattern(t.edit).lanes.kick[3]!;
    expect([levelOf(s), s.prob, s.ratchet]).toEqual([4, 0.5, 2]);
    expect(t.said).toBe('kick step 4: accent, chance 50 %, ratchet 2');
  });
  it('cycles a step through the five levels and back to off', () => {
    const t = store();
    t.setLevel('rim', 1, 0);
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) { t.cycleLevel('rim', 1); seen.push(levelOf(t.pattern.lanes.rim[1]!)); }
    expect(seen).toEqual([1, 2, 3, 4, 0]);
  });
  it('sets a pattern from text and writes it back out', () => {
    const t = store();
    expect(t.applyText('kick  X...X...X...X...\nsnare ....x.......x...\n')).toBeNull();
    expect(t.text()).toContain('kick    X...X...X...X...');
    expect(levelOf(t.pattern.lanes.snare[4]!)).toBe(3);
    const err = t.applyText('kick  X..q');
    expect(err).toContain('not a level');
    expect(t.text()).toContain('kick    X...X...X...X...'); // a bad text changes nothing
  });
  it('picks a voice with the cursor and the other way round', () => {
    const t = store();
    t.select('ohh');
    expect(t.cursor.col).toBe(5);
    t.setCursor({ row: 2, col: 1, field: 0 });
    expect(t.selected).toBe('snare');
  });
  it('plays a voice and follows it; a note on the GM map picks the voice', () => {
    const t = store();
    expect(t.note(38, 0.9)).toBe('snare');
    expect(t.selected).toBe('snare');
    t.setFollow(false);
    t.note(36, 0.9);
    expect(t.selected).toBe('snare');
    expect(t.note(1, 1)).toBeNull();
  });
  it('step-records a played note at the cursor in Pattern Text, then moves down', () => {
    const t = store();
    t.setView('text');
    t.setArmed(true);
    t.applyText('kick ................\n');
    t.setCursor({ row: 5, col: 0, field: 0 });
    t.hit('kick', 0.95);
    expect(levelOf(t.pattern.lanes.kick[5]!)).toBe(4);
    expect(t.cursor.row).toBe(6);
    t.hit('kick', 0.5);
    expect(levelOf(t.pattern.lanes.kick[6]!)).toBe(2);
  });
  it('lists the four views, Lane Bench first', () => {
    expect(VIEWS.map((v) => v.label)).toEqual(['Lane Bench', 'Stage', 'Hit Anatomy', 'Pattern Text']);
  });
  it('turns a log param into a unit position and back', () => {
    const spec = { min: 0.01, max: 4, step: 0.001, curve: 'log' };
    expect(toUnit(spec, 0.01)).toBeCloseTo(0, 6);
    expect(toUnit(spec, 4)).toBeCloseTo(1, 6);
    expect(fromUnit(spec, toUnit(spec, 0.5))).toBeCloseTo(0.5, 2);
    expect(fromUnit({ min: -1, max: 1, step: 0.01 }, 0.5)).toBeCloseTo(0, 2);
  });
  it('nudges a param inside its range', () => {
    const t = store();
    t.setParam('kick.pan', 0.98);
    t.nudge('kick.pan', 1);
    expect(t.param('kick.pan')).toBe(1);
    t.nudge('kick.decay', -1);
    expect(t.param('kick.decay')).toBeLessThan(0.5);
  });
});

describe('the numbers the views draw', () => {
  it('weighs each step by level, voice level and chance', () => {
    const p = parsePattern('A', { hits: { kick: 'X.x.', snare: 'X...' }, prob: { snare: '5---' }, ratchet: { kick: '--3-' } });
    const w = stepWeights(p, () => 1);
    expect(w[0]!.weight).toBeCloseTo(1.5, 5);
    expect(w[1]!.weight).toBe(0);
    expect(w[2]!.weight).toBeCloseTo(0.75, 5);
    expect(w[2]!.ratchet).toBe(3);
  });
  it('pushes every second step late by the swing', () => {
    expect([0, 1, 2, 3].map((i) => swingShare(i, 0.5))).toEqual([0, 0, 0, 0]);
    expect(swingShare(1, 0.75)).toBe(0.5);
    expect(swingShare(2, 0.75)).toBe(0);
    expect(swingShare(1, 0.6)).toBeCloseTo(0.2, 6);
  });
  it('renders a hit offline from the real core: it decays, and a longer decay lasts longer', () => {
    const base = Object.fromEntries(new DrumMachine().params.map((p) => [p.id, p.default]));
    const a = renderHit('kick', { ...base, 'kick.decay': 0.2 });
    const b = renderHit('kick', { ...base, 'kick.decay': 0.8 });
    expect(Math.max(...a.peaks)).toBeGreaterThan(0.05);
    const tail = (h: typeof a) => h.peaks.slice(Math.floor(h.peaks.length * 0.6)).reduce((x, y) => Math.max(x, y), 0);
    expect(tail(a)).toBeLessThan(Math.max(...a.peaks) * 0.2);
    expect(b.seconds).toBeGreaterThan(a.seconds);
    expect(a.peaks.every(Number.isFinite)).toBe(true);
  });
  it('is silent for a voice turned to level 0', () => {
    const base = Object.fromEntries(new DrumMachine().params.map((p) => [p.id, p.default]));
    expect(Math.max(...renderHit('snare', { ...base, 'snare.level': 0 }).peaks)).toBe(0);
  });
});
