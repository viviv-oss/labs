// The drawable spectra: maia-ui's BarDraw for the side being edited, the other side as a faint ghost behind it.
// Bars past the Partials count are dimmed; a partial that would pass Nyquist on the top note is marked in the label.
import { useState } from 'react';
import { BarDraw, PillButton, Segmented } from 'maia-ui';
import type { AdditiveSynth } from './engine';
import { spectrum } from './patch';
import { saw, sine, square, triangle } from './spectra';

const SHAPES = { Sine: sine, Saw: saw, Square: square, Triangle: triangle } as const;

export function SpectrumEditor({ engine, values }: { engine: AdditiveSynth; values: Record<string, number> }) {
  const [side, setSide] = useState<'a' | 'b'>('a');
  const [, setTick] = useState(0);
  // Spectrum params are hidden from the knob panels, so read them from the engine (fresh after a preset load).
  const all: Record<string, number> = {};
  for (const p of engine.params) all[p.id] = engine.getParam(p.id);
  const draw = (v: number[]) => { engine.setSpectrum(side, v); setTick((t) => t + 1); };
  const other = side === 'a' ? 'b' : 'a';
  return (
    <div className="add-spectrum">
      <div className="add-spectrum-bar">
        <Segmented label="Draw spectrum" value={side} onChange={setSide} options={[{ value: 'a', label: 'Spectrum A' }, { value: 'b', label: 'Spectrum B' }]} />
        {Object.entries(SHAPES).map(([name, f]) => <PillButton key={name} size="sm" onClick={() => draw(f())}>{name}</PillButton>)}
        <span className="syn-dim">Morph {Math.round((values['add.morph'] ?? 0) * 100)}% toward B. Draw with the pointer; the dashed bars are the other spectrum.</span>
      </div>
      <BarDraw label={`Spectrum ${side.toUpperCase()}`} values={spectrum(all, side)} ghost={spectrum(all, other)} onChange={draw}
        dimFrom={values['add.count']} barLabel={(i) => `Partial ${i + 1}`} height={150} />
    </div>
  );
}
