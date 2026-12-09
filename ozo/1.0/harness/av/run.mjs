#!/usr/bin/env node
// Headless-capable AV stress runner (Brave/Chromium via puppeteer-core).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.css': 'text/css',
};

function parseArgs(argv) {
  const o = { load: 100, duration: 3, look: 'both', suite: false, width: 1280, height: 720 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suite') o.suite = true;
    else if (a === '--load') o.load = Number(argv[++i]);
    else if (a === '--duration') o.duration = Number(argv[++i]);
    else if (a === '--look') o.look = argv[++i];
    else if (a === '--width') o.width = Number(argv[++i]);
    else if (a === '--height') o.height = Number(argv[++i]);
  }
  return o;
}

function startServer(root) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/page.html';
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('missing'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function findBrowser() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('No Chromium-family browser found (set PUPPETEER_EXECUTABLE_PATH)');
}

async function runOne(page, opts) {
  await page.waitForFunction(() => window.__ozoAvReady === true, { timeout: 15000 });
  const result = await page.evaluate(async (o) => {
    return window.__ozoAv.runAvStress({
      load: o.load,
      durationSec: o.duration,
      look: o.look,
      width: o.width,
      height: o.height,
      midiRate: 1000,
      audioVoices: Math.min(o.load, 64),
    });
  }, opts);
  return result;
}

async function main() {
  const args = parseArgs(process.argv);
  let puppeteer;
  try {
    puppeteer = require('puppeteer-core');
  } catch {
    console.error('Install deps: cd harness/av && npm i');
    process.exit(1);
  }

  const { server, port } = await startServer(__dirname);
  const browserPath = findBrowser();
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: 'new',
    args: [
      '--use-angle=metal',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });

  const looks = args.look === 'both' ? ['sacred-ray', 'voxel-dda'] : [args.look];
  const loads = args.suite ? [100, 500, 1000] : [args.load];
  /** @type {any[]} */
  const results = [];

  try {
    for (const look of looks) {
      for (const load of loads) {
        const page = await browser.newPage();
        // allow audio in headless
        const client = await page.createCDPSession();
        await client.send('Browser.grantPermissions', {
          origin: `http://127.0.0.1:${port}`,
          permissions: ['audioCapture'],
        }).catch(() => {});
        await page.goto(`http://127.0.0.1:${port}/page.html`, { waitUntil: 'networkidle0' });
        console.error(`run look=${look} load=${load} duration=${args.duration}s …`);
        const r = await runOne(page, {
          load,
          duration: args.duration,
          look,
          width: args.width,
          height: args.height,
        });
        results.push(r);
        const midiD = r.uniformDrift?.midiCc;
        const specD = r.uniformDrift?.spectralBand;
        console.log(JSON.stringify({
          look: r.look,
          load: r.load,
          sampleRate: r.sampleRate,
          fps: +r.fps.toFixed(2),
          frameMeanMs: +r.frameMs.mean.toFixed(3),
          frameP95Ms: +r.frameMs.p95.toFixed(3),
          frameMaxMs: +r.frameMs.max.toFixed(3),
          gpuMeanMs: r.gpuMs ? +r.gpuMs.mean.toFixed(3) : null,
          skewMeanMs: +r.sampleAccuracy.skewMs.mean.toFixed(3),
          midiDriftMs: midiD ? {
            min: +midiD.ms.min.toFixed(3),
            max: +midiD.ms.max.toFixed(3),
            mean: +midiD.ms.mean.toFixed(3),
            n: midiD.ms.n,
          } : null,
          midiDriftSamples: midiD ? {
            min: +midiD.samples.min.toFixed(1),
            max: +midiD.samples.max.toFixed(1),
            mean: +midiD.samples.mean.toFixed(1),
          } : null,
          spectralDriftMs: specD ? {
            min: +specD.ms.min.toFixed(3),
            max: +specD.ms.max.toFixed(3),
            mean: +specD.ms.mean.toFixed(3),
            n: specD.ms.n,
          } : null,
          spectralDriftSamples: specD ? {
            min: +specD.samples.min.toFixed(1),
            max: +specD.samples.max.toFixed(1),
            mean: +specD.samples.mean.toFixed(1),
          } : null,
          withinBufferPct: +r.sampleAccuracy.withinOneBufferPct.toFixed(2),
          lateBeyondBuffer: r.sampleAccuracy.lateBeyondBuffer,
        }));
        await page.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  const outDir = path.join(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(outDir, `av-stress-${stamp}.json`);
  const payload = {
    host: {
      hostname: require('node:os').hostname(),
      platform: process.platform,
      browser: browserPath,
      when: new Date().toISOString(),
    },
    args,
    results,
  };
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
  console.error(`wrote ${outPath}`);
  // also latest
  fs.writeFileSync(path.join(outDir, 'latest.json'), JSON.stringify(payload, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
