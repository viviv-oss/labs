// The bare Additive demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/additive/demo.html.
// The 64 spectrum values are drawn on the spectrum editor, so the knob panels show only the other params.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import type { SynthEngine } from '../engine/types';
import { AdditiveSynth } from './engine';
import { isSpectrumParam } from './params';
import { SpectrumEditor } from './SpectrumEditor';
import './additive.css';

const engine = new AdditiveSynth();
engine.loadPreset('Init');

// The same engine with the spectrum params left out of `params` (methods stay bound to the real engine).
const shown = engine.params.filter((p) => !isSpectrumParam(p.id));
const panel = new Proxy(engine, {
  get(target, key) {
    if (key === 'params') return shown;
    const v = Reflect.get(target, key, target);
    return typeof v === 'function' ? v.bind(target) : v;
  },
}) as SynthEngine;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={panel} title="humuh" line="Additive synth: up to 32 sine partials from two drawn spectra, morphed by an envelope (all together, or each partial on its own curve), with odd/even balance, brightness tilt and inharmonic stretch. Nothing plays above Nyquist."
      visual={(v) => <SpectrumEditor engine={engine} values={v} />} />
  </StrictMode>,
);
