import { describe, expect, it } from 'bun:test';
import { encodeMidi, readMidi } from '../../../capture/core/midi';
import { BREAKS, CELLS, STYLES, applyGrit, arrange, arrangedHits, breakMidiEvents, cellVoices, identityCells, initialBreak, loopSeconds, randomiseInStyle, rechop, renderBreak, renderSource, sourceHits } from './breaks';
import { KITS } from './kits';
import { MODELS } from './processor.js';

const SR = 48000;
function stats(x: Float32Array) {
  let peak = 0, sum = 0, nan = 0, sq = 0;
  for (const v of x) { if (!Number.isFinite(v)) nan++; peak = Math.max(peak, Math.abs(v)); sum += v; sq += v * v; }
  return { peak, dc: sum / x.length, nan, rms: Math.sqrt(sq / x.length) };
}
const maxStep = (x: Float32Array) => { let m = 0; for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!)); return m; };

describe('break builder', () => {
  it('has a bank of two-bar breaks and every style names a real kit', () => {
    expect(BREAKS.length).toBeGreaterThanOrEqual(8);
    for (const s of STYLES) expect(KITS.some((k) => k.name === s.kit)).toBe(true);
    for (const b of BREAKS) expect(sourceHits({ source: b.name, bpm: 174, swing: b.swing, ghost: 1 }).length).toBeGreaterThan(20);
  }, 60_000);

  it('times the loop exactly at 174 BPM (two bars) and places hits on the grid', () => {
    expect(loopSeconds(174)).toBeCloseTo((60 / 174) * 8, 9);
    const hits = sourceHits({ source: 'Hinge', bpm: 174, swing: 0.5, ghost: 1 });
    const step = 60 / 174 / 4;
    for (const h of hits) expect(Math.abs(h.time / step - Math.round(h.time / step))).toBeLessThan(1e-9);
    const a = renderSource({ source: 'Hinge', bpm: 174, swing: 0.5, ghost: 1, kit: 'Model F · Rush (DnB)' }, SR);
    expect(a.left.length).toBe(Math.round(loopSeconds(174) * SR));
  }, 60_000);

  it('renders every style bounded, finite, without DC, and deterministically', () => {
    for (const st of STYLES) {
      const s = initialBreak(st.id);
      const a = renderBreak({ ...s, cells: rechop(s, 3) }, SR);
      for (const ch of [a.left, a.right]) {
        const m = stats(ch);
        expect(m.nan).toBe(0);
        expect(m.peak).toBeLessThan(1);
        expect(m.peak).toBeGreaterThan(0.05);
        expect(Math.abs(m.dc)).toBeLessThan(0.005);
      }
      const b = renderBreak({ ...s, cells: rechop(s, 3) }, SR);
      expect(b.left).toEqual(a.left);
    }
  }, 60_000);

  it('an unedited arrangement plays the source bit for bit; edits are click-free at the joins', () => {
    const s = initialBreak('dnb');
    const src = renderSource(s, SR);
    expect(arrange(src, identityCells()).left).toEqual(src.left);
    const cells = identityCells().map((c, i) => ({ ...c, src: (i * 5) % CELLS, reverse: i % 3 === 0, pitch: (i % 5) - 2, stutter: 1 + (i % 4) }));
    const out = arrange(src, cells);
    // no join is a bigger jump than the source's own sharpest edge
    expect(maxStep(out.left)).toBeLessThanOrEqual(maxStep(src.left) * 1.5 + 0.02);
  }, 60_000);

  it('rechop is deterministic per seed, keeps 16 cells, and differs between seeds', () => {
    const s = initialBreak('jungle');
    expect(rechop(s, 5)).toEqual(rechop(s, 5));
    expect(rechop(s, 5)).toHaveLength(CELLS);
    expect(JSON.stringify(rechop(s, 5))).not.toBe(JSON.stringify(rechop(s, 6)));
    const dnb = rechop(initialBreak('dnb'), 2), v = cellVoices(initialBreak('dnb'));
    for (const i of [2, 6, 10, 14]) expect(v[dnb[i]!.src]!.has('snare')).toBe(true);
  }, 60_000);

  it('randomise within style keeps tempo inside the style and is deterministic', () => {
    for (const st of STYLES) for (let seed = 1; seed < 6; seed++) {
      const r = randomiseInStyle(initialBreak(st.id), seed);
      expect(r.bpm).toBeGreaterThanOrEqual(st.bpm[0]);
      expect(r.bpm).toBeLessThanOrEqual(st.bpm[1]);
      expect(randomiseInStyle(initialBreak(st.id), seed)).toEqual(r);
    }
  }, 60_000);

  it('grit stays bounded and adds no DC, even fully on', () => {
    const s = initialBreak('hiphop');
    const a = applyGrit(renderSource(s, SR), { bits: 6, rate: 6000, sat: 1, vinyl: 1 });
    const m = stats(a.left);
    expect(m.nan).toBe(0);
    expect(m.peak).toBeLessThan(1);
    expect(Math.abs(m.dc)).toBeLessThan(0.005);
  }, 60_000);

  it('exports the arranged break as MIDI that reads back on the grid at 174', () => {
    const s = { ...initialBreak('dnb'), swing: 0.5 };
    const hits = arrangedHits({ ...s, cells: identityCells() });
    const f = encodeMidi(breakMidiEvents(hits), { bpm: 174 });
    const back = readMidi(f);
    expect(back.bpm).toBeCloseTo(174, 0);
    const ons = back.events.filter((e) => (e.data[0]! & 0xf0) === 0x90);
    expect(ons.length).toBe(hits.length);
    expect(ons[0]!.data[1]).toBe(36);
  }, 60_000);

  it('renders a break fast enough to re-render on an edit (CPU)', () => {
    const s = initialBreak('dnb'), t0 = performance.now();
    const a = renderBreak({ ...s, bpm: 85 }, SR);
    const ms = performance.now() - t0, secs = a.left.length / SR;
    console.log(`  break at 85 BPM: ${secs.toFixed(2)} s loop rendered (one pass and tail, chop, grit) in ${ms.toFixed(0)} ms`);
    // a generous bound: this machine is shared with many agents, so wall time is noisy
    expect(ms).toBeLessThan(secs * 3000);
  }, 60_000);

  it('every machine model renders its kit bounded and finite', () => {
    expect(MODELS).toHaveLength(7);
    for (const k of KITS.filter((k) => k.values['mix.model'])) {
      const a = renderSource({ source: 'Hinge', bpm: 120, swing: 0.5, ghost: 1, kit: k.name }, SR);
      const m = stats(a.left);
      expect(m.nan).toBe(0);
      expect(m.peak).toBeLessThan(1);
      expect(m.rms).toBeGreaterThan(0.01);
    }
  }, 60_000);
});

describe('pattern MIDI export', () => {
  it('exports a kit chain with every hit, at the kit tempo', async () => {
    const { chainHits, chainMidi } = await import('./patternMidi');
    const { parsePattern } = await import('./sequencer');
    const k = KITS.find((x) => x.name.startsWith('Model F'))!;
    const pats = Object.fromEntries(Object.entries(k.patterns).map(([n, t]) => [n, parsePattern(n, t)]));
    const settings = { bpm: k.bpm, swing: 0.5, accent: 0.25 };
    const hits = chainHits(pats, k.chain, settings);
    const back = readMidi(chainMidi(pats, k.chain, settings));
    expect(back.bpm).toBeCloseTo(174, 0);
    expect(back.events.filter((e) => (e.data[0]! & 0xf0) === 0x90).length).toBe(hits.length);
    expect(chainMidi(pats, k.chain, settings)).toEqual(chainMidi(pats, k.chain, settings));
  });
});
