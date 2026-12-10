/**
 * DEMO-SHELL ONLY. Vite middleware: durable TEMP preset JSON under demo-shell/temp/presets/saved/.
 * GET  /api/demo-presets[?engineId=]  → list (seeds/ + saved/)
 * POST /api/demo-presets             → write one preset JSON into saved/
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const SCHEMA = 'ozo.demo-shell.preset/1';
const MARK = 'TEMP/exportable';

function safeFileId(id: string): string | null {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(id)) return null;
  return id;
}

function readJsonFiles(dir: string): unknown[] {
  if (!fs.existsSync(dir)) return [];
  const out: unknown[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as unknown;
      out.push(raw);
    } catch {
      /* skip bad file */
    }
  }
  return out;
}

function isPreset(raw: unknown): raw is {
  schema: string;
  mark: string;
  id: string;
  name: string;
  engineId: string;
  createdAt: string;
  source: string;
  params: Record<string, number>;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as Record<string, unknown>;
  return (
    p.schema === SCHEMA &&
    p.mark === MARK &&
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.engineId === 'string' &&
    typeof p.createdAt === 'string' &&
    typeof p.params === 'object' &&
    !!p.params &&
    !Array.isArray(p.params)
  );
}

export function demoPresetsApi(presetsDir: string): Plugin {
  const seedsDir = path.join(presetsDir, 'seeds');
  const savedDir = path.join(presetsDir, 'saved');

  return {
    name: 'ozo-demo-presets-api',
    configureServer(server) {
      server.middlewares.use('/api/demo-presets', (req, res, next) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }

        if (req.method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://local');
          const engineId = url.searchParams.get('engineId') || undefined;
          const all = [...readJsonFiles(seedsDir), ...readJsonFiles(savedDir)];
          const presets = all.filter(isPreset).filter((p) => !engineId || p.engineId === engineId);
          res.statusCode = 200;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ ok: true, presets, dir: presetsDir }));
          return;
        }

        if (req.method !== 'POST') {
          next();
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          } catch {
            res.statusCode = 400;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: 'invalid JSON' }));
            return;
          }
          if (!isPreset(body)) {
            res.statusCode = 400;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: 'not a TEMP/exportable demo-shell preset' }));
            return;
          }
          const id = safeFileId(body.id);
          if (!id) {
            res.statusCode = 400;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: 'unsafe preset id' }));
            return;
          }
          fs.mkdirSync(savedDir, { recursive: true });
          const file = path.join(savedDir, `${id}.json`);
          fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
          const rel = path.relative(presetsDir, file);
          res.statusCode = 200;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ ok: true, path: rel, abs: file }));
        });
      });
    },
  };
}
