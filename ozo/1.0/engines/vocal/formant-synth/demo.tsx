// The bare vovov (code name vox) demo, outside ozo's shell. With ozo's dev server running, open /modules/vox/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { VoxEngine } from './engine';
import { VoxDemo } from './VoxDemo';

const engine = new VoxEngine();
engine.loadStyle('future_bass_bright_chops');
// for checks from the browser console and tests: the engine and its level
(globalThis as { voxEngine?: VoxEngine }).voxEngine = engine;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VoxDemo engine={engine} />
  </StrictMode>,
);
