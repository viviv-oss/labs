// The bare tumut demo (tumut is the drum machine's public name; code name drums), outside ozo's shell. With ozo's dev server running, open /modules/synths/drums/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DrumsDemo } from './DrumsDemo';
import { DrumMachine } from './engine';

const engine = new DrumMachine();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DrumsDemo engine={engine} />
  </StrictMode>,
);
