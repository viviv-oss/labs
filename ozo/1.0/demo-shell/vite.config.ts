import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { harnessStressApi } from './vite-harness-api';
import { demoPresetsApi } from './vite-presets-api';

const root = path.dirname(fileURLToPath(import.meta.url));
const ozo10 = path.resolve(root, '..');
const engines = path.resolve(ozo10, 'engines');
const harness = path.resolve(ozo10, 'harness');
const presetsDir = path.resolve(root, 'temp/presets');

export default defineConfig({
  root,
  plugins: [react(), harnessStressApi(harness), demoPresetsApi(presetsDir)],
  server: {
    port: 5190,
    strictPort: false,
    fs: {
      // Allow importing / watching DSP outside demo-shell/
      allow: [ozo10, engines],
    },
    watch: {
      // Pick up engine edits for reload (worklets may still need a full refresh)
      ignored: ['**/node_modules/**', '**/target/**'],
    },
  },
});
