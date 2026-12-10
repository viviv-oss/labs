// tumut's break builder page, outside ozo's shell. With ozo's dev server running, open /modules/synths/drums/breaks.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BreakBuilder } from './BreakBuilder';
import { BreakPlayer } from './breakPlayer';

const player = new BreakPlayer();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BreakBuilder player={player} />
  </StrictMode>,
);
