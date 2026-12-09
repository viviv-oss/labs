#!/usr/bin/env node
/**
 * Headless Brave driver for web-audio-stress.
 * Samples browser process CPU via `ps` while the page runs 100/500/1000 loads.
 * Atlas labs only — does not touch product ozo.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 47821);
const BRAVE =
  process.env.BRAVE_PATH ||
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const RESULTS = path.join(__dirname, 'results');
const DURATION = 3;
const MIDI_RATE = 1000;

function parseArgs(argv) {
  const out = { suite: false, midi: 100, audio: 100, duration: DURATION };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suite') out.suite = true;
    else if (a === '--midi') out.midi = Number(argv[++i]);
    else if (a === '--audio') out.audio = Number(argv[++i]);
    else if (a === '--duration') out.duration = Number(argv[++i]);
  }
  return out;
}

function serveStatic() {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json',
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(__dirname, rel));
    if (!file.startsWith(__dirname)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

function hostInfo() {
  const run = (cmd, args) => {
    try {
      return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
    } catch {
      return null;
    }
  };
  return {
    hostname: run('hostname', []) || 'unknown',
    cpu: run('sysctl', ['-n', 'machdep.cpu.brand_string']),
    memBytes: Number(run('sysctl', ['-n', 'hw.memsize']) || 0),
    swVers: run('sw_vers', ['-productVersion']),
    build: run('sw_vers', ['-buildVersion']),
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Sample %CPU for a pid (+ descendants) over `seconds` via `ps`. */
async function sampleCpu(pid, seconds = DURATION) {
  const samples = [];
  const deadline = Date.now() + seconds * 1000;
  const root = String(pid);
  while (Date.now() < deadline) {
    try {
      const out = execFileSync('ps', ['-o', 'pid=,ppid=,%cpu=', '-ax'], { encoding: 'utf8' });
      const rows = [];
      for (const line of out.split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)$/);
        if (m) rows.push({ pid: m[1], ppid: m[2], cpu: Number(m[3]) });
      }
      const tree = new Set([root]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const r of rows) {
          if (tree.has(r.ppid) && !tree.has(r.pid)) {
            tree.add(r.pid);
            grew = true;
          }
        }
      }
      let sum = 0;
      for (const r of rows) if (tree.has(r.pid)) sum += r.cpu;
      samples.push(sum);
    } catch {
      /* ignore */
    }
    await sleep(200);
  }
  const mean = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
  const max = samples.length ? Math.max(...samples) : 0;
  return { samples: samples.length, cpuMeanPct: mean, cpuMaxPct: max };
}

async function runOne(browser, load) {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle0', timeout: 30_000 });

  // Start CPU sampler on the browser process in parallel with the in-page stress
  const browserProc = browser.process();
  const pid = browserProc?.pid;
  const cpuPromise = pid
    ? (async () => {
        await sleep(200);
        return sampleCpu(pid, load.durationSec + 0.3);
      })()
    : Promise.resolve({ samples: 0, cpuMeanPct: null, cpuMaxPct: null });

  const report = await page.evaluate(async (opts) => {
    return await window.runStress(opts);
  }, {
    midiChannels: load.midi,
    audioChannels: load.audio,
    durationSec: load.durationSec,
    midiRate: load.midiRate,
    connectDestination: true,
  });

  const cpu = await cpuPromise;
  await page.close();

  return {
    ...report,
    cpu: {
      method: 'ps %cpu aggregate of Brave pid tree during run',
      pid,
      ...cpu,
    },
  };
}

async function main() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(RESULTS, { recursive: true });

  if (!fs.existsSync(BRAVE)) {
    console.error('Brave not found at', BRAVE);
    process.exit(1);
  }

  const server = await serveStatic();
  const host = hostInfo();
  console.log('host', host.hostname, host.cpu);
  console.log('serving', `http://127.0.0.1:${PORT}/`);

  const userDataDir = fs.mkdtempSync(path.join('/tmp', 'ozo-wa-stress-'));
  const browser = await puppeteer.launch({
    executablePath: BRAVE,
    headless: true,
    userDataDir,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--disable-features=AudioServiceOutOfProcess',
      '--use-fake-ui-for-media-stream',
      '--no-first-run',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });

  const loads = args.suite
    ? [
        { midi: 100, audio: 100 },
        { midi: 500, audio: 500 },
        { midi: 1000, audio: 1000 },
      ]
    : [{ midi: args.midi, audio: args.audio }];

  const runs = [];
  for (const L of loads) {
    const load = {
      midi: L.midi,
      audio: L.audio,
      durationSec: args.duration || DURATION,
      midiRate: MIDI_RATE,
    };
    console.log(`\n=== ${load.midi}×${load.audio} (${load.durationSec}s @ ${load.midiRate} evt/s) ===`);
    const report = await runOne(browser, load);
    const summary = {
      load: `${load.midi}×${load.audio}`,
      cpuMeanPct: report.cpu?.cpuMeanPct,
      midiDropped: report.midi?.dropped,
      midiConsumed: report.midi?.consumed,
      midiLatMeanUs: report.midi?.latencyMeanUs,
      midiLatMaxUs: report.midi?.latencyMaxUs,
      dropouts: report.callback?.dropouts,
      processMeanMs: report.callback?.processMeanMs,
      baseLatencyMs: report.audio?.baseLatencyMs,
      outputLatencyMs: report.audio?.outputLatencyMs,
    };
    console.log(JSON.stringify(summary, null, 2));
    runs.push(report);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(RESULTS, `${load.midi}x${load.audio}-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify({ host, report }, null, 2));
    console.log('wrote', file);
  }

  const suitePath = path.join(RESULTS, 'suite-latest.json');
  fs.writeFileSync(
    suitePath,
    JSON.stringify(
      {
        host,
        machine: 'Atlas',
        runTimeAmericaNewYork: new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }),
        path: __dirname,
        productOzo: 'FROZEN read-only ~/viviv/ozo',
        runs,
      },
      null,
      2,
    ),
  );
  console.log('\nsuite →', suitePath);

  await browser.close();
  server.close();
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    /* */
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
