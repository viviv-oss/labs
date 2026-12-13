import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { harnessStressApi } from './vite-harness-api';
import { midiPacksApi } from './vite-midi-packs-api';
import { demoPresetsApi } from './vite-presets-api';

const root = path.dirname(fileURLToPath(import.meta.url));
const ozo10 = path.resolve(root, '..');
const engines = path.resolve(ozo10, 'engines');
const harness = path.resolve(ozo10, 'harness');
const presetsDir = path.resolve(root, 'temp/presets');
const midiRoot = path.resolve(ozo10, 'midi');
const midiDrop = path.resolve(root, 'session/midi-packs-drop');

export default defineConfig({
  root,
  // Relative asset URLs for Tauri 2 webview (file:// / asset protocol).
  base: './',
  plugins: [
    react(),
    harnessStressApi(harness),
    demoPresetsApi(presetsDir),
    midiPacksApi({ midiRoot, dropDir: midiDrop }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Engines + midi live outside demo-shell/; keep them reachable.
    commonjsOptions: { include: [/node_modules/] },
  },
  server: {
    port: 5190,
    strictPort: true,
    // Tauri expects a fixed origin during `tauri dev`.
    host: '127.0.0.1',
    headers: {
      // Chromium 116+ gates Web MIDI on this policy. Electron/CEF auto-deny without it.
      'Permissions-Policy': 'midi=(self)',
      'Feature-Policy': "midi 'self'",
    },
    fs: {
      // Allow importing / watching DSP outside demo-shell/
      allow: [ozo10, engines],
    },
    watch: {
      // Pick up engine edits for reload (worklets may still need a full refresh)
      ignored: ['**/node_modules/**', '**/target/**'],
    },
  },
  clearScreen: false,
});
