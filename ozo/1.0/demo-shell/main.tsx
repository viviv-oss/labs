import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { applyShellTheme } from './theme';
import { OZO_SHELL_TITLE } from './version';
import './styles.css';

document.title = OZO_SHELL_TITLE;
applyShellTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
