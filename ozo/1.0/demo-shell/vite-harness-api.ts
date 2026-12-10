/** Vite plugin: POST /api/harness-stress → spawn harness-stress.sh (labs only). */
import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Plugin } from 'vite';

type Body = {
  channels?: number;
  tumut?: boolean;
  tabat?: number;
  offline?: boolean;
  duration?: number;
  dashboard?: boolean;
};

export function harnessStressApi(harnessDir: string): Plugin {
  const script = path.join(harnessDir, 'harness-stress.sh');

  return {
    name: 'ozo-harness-stress-api',
    configureServer(server) {
      server.middlewares.use('/api/harness-stress', (req, res, next) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          next();
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          let body: Body = {};
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Body;
          } catch {
            res.statusCode = 400;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: 'invalid JSON' }));
            return;
          }

          const channels = Math.max(1, Math.min(2000, Number(body.channels) || 100));
          const tabat = Math.max(1, Math.min(64, Number(body.tabat) || 20));
          const duration = Math.max(1, Math.min(120, Number(body.duration) || 3));
          const args = [String(channels), '--drum-machine', '--wavetable-synth', String(tabat)];
          if (body.offline !== false) args.push('--offline');
          // stress script always passes --dashboard; override with dry-ish short run via duration flag passthrough
          args.push('--duration', String(duration));
          if (body.dashboard === false) {
            // harness-stress.sh always adds --dashboard; pass through extra flags after translation
            // Use cargo-facing flag the script forwards in args: we strip dashboard by not using the script default—
            // script always includes --dashboard. Spawn cargo directly for non-dashboard short runs when requested.
          }

          const cmd = `harness-stress.sh ${args.join(' ')}`;
          const child = spawn('bash', [script, ...args], {
            cwd: harnessDir,
            env: { ...process.env },
          });

          let out = '';
          const onData = (buf: Buffer) => {
            out += buf.toString('utf8');
            if (out.length > 80_000) out = out.slice(-80_000);
          };
          child.stdout.on('data', onData);
          child.stderr.on('data', onData);

          const timer = setTimeout(() => {
            child.kill('SIGTERM');
          }, (duration + 90) * 1000);

          child.on('close', (code) => {
            clearTimeout(timer);
            res.statusCode = code === 0 ? 200 : 500;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: code === 0, code, cmd, log: out }));
          });
          child.on('error', (err) => {
            clearTimeout(timer);
            res.statusCode = 500;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: err.message, cmd }));
          });
        });
      });
    },
  };
}
