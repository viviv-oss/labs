// The bare Wavetable demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/wavetable/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { WavetableSynth } from './engine';
import { TableView } from './TableView';

const engine = new WavetableSynth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="Wavetable" line="One oscillator scanning a generated wavetable (mipmapped, so high notes stay clean), into a resonant low-pass. The filter envelope can sweep the table position too."
      visual={(v) => <TableView table={v['wt.table']!} position={v['wt.position']!} />} />
  </StrictMode>,
);
