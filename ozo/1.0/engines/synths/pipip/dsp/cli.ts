// The chip engine from a shell, for renderers and agents. One command, JSON out, no questions.
//   bun cli.ts plan <song.json> [loops]    every tick of the song, plus its samples and wave tables
//   bun cli.ts check <song.json ...>       validate songs against their chips; exits 1 on a problem
//   bun cli.ts render <song.json> <out.wav> [--stems <dir>] [--loops N]   WAV of the mix (and one per channel)
//   bun cli.ts midi <song.json> <out.mid> [--per-channel <dir>]           MIDI, a track per channel (or a file each)
//   bun cli.ts tracker <song.json> <out.json>                             save as a tracker song (schema-versioned)
//   bun cli.ts import-mod <file.mod> <out.json>                           a 4-channel .mod you own, as a tracker song
// plan takes --solo N or --mute N,M (1-based channels) so the numpy renderer can make stems too.
// A song file may be an engine song (chip/tunes) or a tracker song (has "schema"); either plays.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHIPS, validate } from './chips';
import type { Song } from './format';
import { midiFile } from './midi';
import { readMod } from './mod';
import { renderSong, renderStems, wav } from './render';
import { SAMPLES, SAMPLE_NAMES, tableFrom } from './samples';
import { plan, songBpm } from './sequencer';
import { load as loadTracker, save, toEngine } from './song';

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const soloF = flag('--solo'), muteF = flag('--mute'), stemsF = flag('--stems'), loopsF = flag('--loops'), perF = flag('--per-channel');
const [cmd, ...args] = argv;
const load = (p: string): Song => {
  const text = readFileSync(p, 'utf8');
  return 'schema' in JSON.parse(text) ? toEngine(loadTracker(text)) : (JSON.parse(text) as Song);
};
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const names = (song: Song) => [...SAMPLE_NAMES, ...(song.samples ?? []).map((s) => s.name)];

if (cmd === 'plan' && args[0]) {
  const song = load(args[0]);
  const problems = validate(song, names(song));
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  const n = CHIPS[song.chip].channels.length;
  const listed = (v?: string) => (v ?? '').split(',').filter(Boolean).map((x) => Number(x) - 1);
  const mute = soloF ? Array.from({ length: n }, (_, i) => !listed(soloF).includes(i)) : Array.from({ length: n }, (_, i) => listed(muteF).includes(i));
  const { ticks: all, seconds } = plan(song, Number(args[1] ?? 1));
  const ticks = all.map((t) => ({ ...t, ch: t.ch.map((c, i) => (mute[i] ? { ...c, v: 0 } : c)) }));
  const chip = CHIPS[song.chip];
  process.stdout.write(JSON.stringify({
    name: song.name, chip: chip.id, bpm: songBpm(song.tempo, song.speed), seconds,
    channels: chip.channels.map((c) => ({ name: c.name, pan: c.pan })), bits: chip.bits, rate: chip.rate,
    fields: ['wave', 'f', 'v', 'duty', 'noise', 'trig', 'sample', 'ring', 'sync', 'filt', 'cutoff', 'res'],
    ticks: ticks.map((t) => [t.t, t.dur, t.ch.map((c) => [c.wave, +c.f.toFixed(4), c.v, c.duty, c.noise, +c.trig, c.sample, +c.ring, +c.sync, +c.filt, +c.cutoff.toFixed(2), c.res])]),
    samples: [...SAMPLES.map((s) => ({ name: s.name, kind: s.kind, rate: s.rate, data: Array.from(s.data) })), ...(song.samples ?? [])],
    tables: Object.fromEntries(song.instruments.flatMap((i, id) => (i.table ? [[id, Array.from(tableFrom(i.table))]] : []))),
  }));
} else if (cmd === 'render' && args[0] && args[1]) {
  const song = load(args[0]);
  const loops = Number(loopsF ?? 1);
  console.error(`▸ rendering ${song.name} (${CHIPS[song.chip].name}), ${loops} pass(es)`);
  const mix = renderSong(song, { loops });
  writeFileSync(args[1], wav(mix));
  console.error(`✓ ${args[1]} (${mix.seconds.toFixed(2)} s)`);
  if (stemsF) {
    mkdirSync(stemsF, { recursive: true });
    for (const { name, audio } of renderStems(song, { loops })) {
      const p = join(stemsF, `${slug(song.name)}-${slug(name)}.wav`);
      writeFileSync(p, wav(audio));
      console.error(`✓ stem ${p}`);
    }
  }
} else if (cmd === 'midi' && args[0] && (args[1] || perF)) {
  const song = load(args[0]);
  if (args[1]) { writeFileSync(args[1], midiFile(song)); console.error(`✓ ${args[1]}`); }
  if (perF) {
    mkdirSync(perF, { recursive: true });
    CHIPS[song.chip].channels.forEach((c, i) => { const p = join(perF, `${slug(song.name)}-${slug(c.name)}.mid`); writeFileSync(p, midiFile(song, i)); console.error(`✓ ${p}`); });
  }
} else if (cmd === 'tracker' && args[0] && args[1]) {
  const text = readFileSync(args[0], 'utf8');
  writeFileSync(args[1], save(loadTracker(text)));
  console.error(`✓ ${args[1]}`);
} else if (cmd === 'import-mod' && args[0] && args[1]) {
  const { song, dropped } = readMod(new Uint8Array(readFileSync(args[0])));
  writeFileSync(args[1], save(song));
  const d = Object.entries(dropped).map(([k, v]) => `${k}×${v}`).join(' ');
  console.error(`✓ ${args[1]}: ${song.order.length} frames, ${song.samples?.length ?? 0} samples${d ? `; effects left out: ${d}` : ''}`);
} else if (cmd === 'check' && args.length) {
  let bad = 0;
  for (const p of args) {
    const song = load(p);
    const problems = validate(song, names(song));
    console.log(problems.length ? `✗ ${p}\n  ${problems.join('\n  ')}` : `✓ ${p}`);
    bad += problems.length;
  }
  process.exit(bad ? 1 : 0);
} else {
  console.log('usage: bun cli.ts plan <song.json> [loops] [--solo N | --mute N,M] | check <song.json ...> | render <song.json> <out.wav> [--stems dir] [--loops N] | midi <song.json> <out.mid> [--per-channel dir] | tracker <song.json> <out.json> | import-mod <file.mod> <out.json>');
  process.exit(2);
}
