/**
 * Demo-shell Vite middleware: durable MIDI clip library under ozo/1.0/midi/
 * plus optional drop folder. Prefer clip-library; fall back to legacy flat tree.
 *
 * GET /api/midi-packs → listing
 * GET /api/midi-packs/file?path= → raw .mid (must be under allowed roots)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Plugin } from 'vite';

function existsDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function collectMidi(
  root: string,
  maxFiles = 300,
): { rel: string; name: string; path: string }[] {
  const out: { rel: string; name: string; path: string }[] = [];
  const walk = (dir: string, relBase: string, depth: number) => {
    if (out.length >= maxFiles || depth > 8) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= maxFiles) break;
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      const rel = relBase ? `${relBase}/${e.name}` : e.name;
      if (e.isDirectory()) walk(full, rel, depth + 1);
      else if (/\.midi?$/i.test(e.name)) out.push({ rel, name: e.name, path: full });
    }
  };
  walk(root, '', 0);
  return out;
}

function isUnder(file: string, root: string): boolean {
  const resolved = path.resolve(file);
  const base = path.resolve(root);
  return resolved === base || resolved.startsWith(base + path.sep);
}

function packFromDir(
  id: string,
  root: string,
  max = 120,
): { id: string; root: string; files: { pack: string; rel: string; name: string; path: string }[] } | null {
  if (!existsDir(root)) return null;
  const files = collectMidi(root, max).map((f) => ({ pack: id, ...f }));
  if (!files.length) return null;
  return { id, root, files };
}

export function midiPacksApi(opts: {
  /** ozo/1.0/midi (durable clip library root) */
  midiRoot: string;
  dropDir: string;
}): Plugin {
  const { midiRoot, dropDir } = opts;
  const clipLibrary = path.join(midiRoot, 'clip-library');
  const generated = path.join(clipLibrary, 'generated');

  return {
    name: 'ozo-demo-midi-packs-api',
    configureServer(server) {
      const allowedRoots = () => {
        const roots = [midiRoot, dropDir];
        if (existsDir(clipLibrary)) roots.push(clipLibrary);
        if (existsDir(generated)) roots.push(generated);
        // Legacy flat MIDI tree (same inode on case-insensitive FS until reorganized)
        roots.push(midiRoot);
        return roots;
      };

      server.middlewares.use('/api/midi-packs/file', (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end('method');
          return;
        }
        const url = new URL(req.url ?? '/', 'http://local');
        const filePath = url.searchParams.get('path') || '';
        if (!filePath || !/\.midi?$/i.test(filePath)) {
          res.statusCode = 400;
          res.end('bad path');
          return;
        }
        const ok = allowedRoots().some((r) => existsDir(r) && isUnder(filePath, r));
        if (!ok) {
          res.statusCode = 403;
          res.end('forbidden');
          return;
        }
        try {
          const buf = fs.readFileSync(filePath);
          res.statusCode = 200;
          res.setHeader('content-type', 'audio/midi');
          res.end(buf);
        } catch {
          res.statusCode = 404;
          res.end('missing');
        }
      });

      server.middlewares.use('/api/midi-packs', (req, res, next) => {
        if (req.url && req.url !== '/' && !req.url.startsWith('?')) {
          next();
          return;
        }
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end('method');
          return;
        }

        if (!fs.existsSync(dropDir)) {
          try {
            fs.mkdirSync(dropDir, { recursive: true });
          } catch {
            /* */
          }
        }

        const packs: {
          id: string;
          root: string;
          files: { pack: string; rel: string; name: string; path: string }[];
        }[] = [];

        // Prefer by-key clip library
        const keysDir = path.join(clipLibrary, 'keys');
        if (existsDir(keysDir)) {
          for (const key of fs.readdirSync(keysDir)) {
            const keyRoot = path.join(keysDir, key);
            if (!existsDir(keyRoot)) continue;
            const pack = packFromDir(`keys/${key}`, keyRoot, 200);
            if (pack) packs.push(pack);
          }
        }

        // Generated test arps
        const gen = packFromDir('generated/arps', path.join(clipLibrary, 'generated', 'arps'), 200);
        if (gen) packs.push(gen);

        // Legacy flat folders still under midi/ (pre-reorg)
        if (existsDir(midiRoot)) {
          for (const name of fs.readdirSync(midiRoot)) {
            if (name === 'clip-library' || name === 'README.md' || name === 'library.json') continue;
            if (name.startsWith('.')) continue;
            const full = path.join(midiRoot, name);
            if (!existsDir(full)) continue;
            const pack = packFromDir(name, full, 80);
            if (pack) packs.push(pack);
          }
        }

        const drop = packFromDir('midi-packs-drop', dropDir, 80);
        if (drop) packs.push(drop);

        // Home Music/MIDI as secondary (optional)
        const homeMidi = path.join(os.homedir(), 'Music', 'MIDI');
        const home = packFromDir('Music/MIDI', homeMidi, 60);
        if (home) packs.push(home);

        const found = packs.some((p) => p.files.length > 0);
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            ok: true,
            found,
            roots: allowedRoots(),
            dropPath: dropDir,
            packs,
            message: found
              ? undefined
              : `No .mid found. Library: ${midiRoot} — or drop into ${dropDir}`,
          }),
        );
      });
    },
  };
}
