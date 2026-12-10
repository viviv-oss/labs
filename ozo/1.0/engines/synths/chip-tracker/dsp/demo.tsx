// The bare pipip (chip engine) demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/chip/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ChipDemo } from './ChipDemo';
import { TUNES } from './tunes';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ChipDemo songs={TUNES} />
  </StrictMode>,
);
