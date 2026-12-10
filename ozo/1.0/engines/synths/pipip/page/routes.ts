// pipip's server half: saved songs and exports into staging. Loopback only (the server binds 127.0.0.1, and every
// write refuses a page from another machine).
//
//   GET  /api/pipip/songs                 saved songs: slug, name, chip, frames, modified
//   GET  /api/pipip/songs/<slug>          one saved song (tracker JSON, schema-versioned)
//   POST /api/pipip/songs                 { song: <tracker JSON text> } saves it under its name's slug
//   POST /api/pipip/export                { song: <tracker JSON text>, loops? } renders the mix, a stem per channel and
//                                         MIDI (one file and one per channel) into an export folder, then stages the
//                                         mix and the stems (stage.py add, stems with the mix as parent) and writes
//                                         a provenance record. Nothing goes into the Pool without the owner's yes.
//
// Songs: $OZO_PIPIP_DIR, else <project>/Staging/ozo/pipip/songs. Exports: …/pipip/exports/<slug>-<time>/.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { body, fail, json, type Ctx } from '../../server/http';
import { SANDBOX, STAGING } from '../library';
import { loopback } from '../mode';
import { CHIPS } from '../synths/chip/chips';
import { midiFile } from '../synths/chip/midi';
import { renderSong, renderStems, wav } from '../synths/chip/render';
import { songBpm } from '../synths/chip/sequencer';
import { load, save, toEngine } from '../synths/chip/song';

const DIR = () => process.env.OZO_PIPIP_DIR ?? join(STAGING, 'ozo', 'pipip');
const SONGS = () => join(DIR(), 'songs');
export const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'untitled';
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;

function sameMachine(req: Request): boolean {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return loopback(new URL(o).hostname); } catch { return false; }
}

function list() {
  if (!existsSync(SONGS())) return [];
  return readdirSync(SONGS()).filter((f) => f.endsWith('.json')).map((f) => {
    const p = join(SONGS(), f);
    try {
      const s = load(readFileSync(p, 'utf8'));
      return { slug: f.slice(0, -5), name: s.name, chip: s.chip, frames: s.order.length, modified: statSync(p).mtimeMs };
    } catch { return null; }
  }).filter((x) => x !== null).sort((a, b) => b.modified - a.modified);
}

/** Run stage.py add; returns the stg id it printed. */
function stage(file: string, args: string[], on = true): string | null {
  if (!on) return null;
  const r = Bun.spawnSync(['python3', join(STAGING, 'stage.py'), 'add', file, ...args], { cwd: SANDBOX, stdout: 'pipe', stderr: 'pipe' });
  const out = r.stdout.toString();
  return /^(stg-\d{4})/m.exec(out)?.[1] ?? null;
}

/** `stage: false` writes the files only (tests: nothing reaches the real staging catalog or provenance). */
export async function exportSong(text: string, loops = 1, opts: { stage?: boolean } = {}) {
  const doStage = opts.stage !== false;
  const song = load(text);
  const eng = toEngine(song);
  const slug = slugOf(song.name);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const dir = join(DIR(), 'exports', `${slug}-${stamp}`);
  mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  const put = (name: string, data: Uint8Array | string) => { writeFileSync(join(dir, name), data); files.push(name); };
  put(`${slug}.pipip.json`, save(song));
  put(`${slug}.wav`, wav(renderSong(eng, { loops })));
  const chans = CHIPS[song.chip].channels;
  const stems = renderStems(eng, { loops });
  stems.forEach((st) => put(`${slug} - ${st.name}.wav`, wav(st.audio)));
  put(`${slug}.mid`, midiFile(eng));
  chans.forEach((c, i) => put(`${slug} - ${c.name}.mid`, midiFile(eng, i)));
  const bpm = String(Math.round(songBpm(song.tempo, song.speed)));
  const rel = relative(SANDBOX, dir);
  const why = `pipip song "${song.name}" (${CHIPS[song.chip].name}), exported from the pipip tracker; MIDI per channel in ${rel}`;
  const common = ['--family', 'chiptune', '--origin', 'made', '--bpm', bpm, '--tags', `chiptune,pipip,${song.chip}`, '--source', `pipip tracker export (ChipCore offline render, no samples): ${rel}`];
  const ids: { file: string; id: string | null }[] = [];
  const mix = stage(join(dir, `${slug}.wav`), ['--type', 'new', '--name', `pipip ${slug}`, '--why', why, ...(song.key ? ['--key', song.key] : []), ...common], doStage);
  ids.push({ file: `${slug}.wav`, id: mix });
  for (const c of chans) {
    const f = `${slug} - ${c.name}.wav`;
    ids.push({ file: f, id: stage(join(dir, f), ['--type', 'new', '--name', `pipip ${slug} ${slugOf(c.name)} stem`, '--why', `Stem of ${song.name}: ${c.name}`, ...(mix ? ['--parent', mix] : []), ...common], doStage) });
  }
  const prov = join(SANDBOX, 'Tools', 'provenance.py');
  if (doStage && existsSync(prov)) Bun.spawnSync(['python3', prov, 'song', dir, '--script', 'Tools/ozo/modules/pipip/routes.ts (pipip tracker export: render.ts, midi.ts)', '--model', 'none: no model; ChipCore offline render', '--note', `pipip export of ${song.name}`], { cwd: SANDBOX, stdout: 'ignore', stderr: 'ignore' });
  return { folder: rel, files, staged: ids, seconds: stems[0]?.audio.seconds ?? 0 };
}

export async function routes({ req, p, m }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/pipip/')) return null;
  if (m !== 'GET' && !sameMachine(req)) return fail('writes only from this machine', 403);
  if (p === '/api/pipip/songs' && m === 'GET') return json({ songs: list() });
  const one = /^\/api\/pipip\/songs\/([^/]+)$/.exec(p);
  if (one && m === 'GET') {
    const slug = one[1]!;
    if (!SLUG.test(slug)) return fail('bad song name');
    const f = join(SONGS(), `${slug}.json`);
    if (!existsSync(f)) return fail('no such song', 404);
    return new Response(readFileSync(f, 'utf8'), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
  if (p === '/api/pipip/songs' && m === 'POST') {
    const b = await body(req);
    if (typeof b.song !== 'string' || b.song.length > 20_000_000) return fail('song: tracker JSON text');
    let song;
    try { song = load(b.song); } catch (e) { return fail(e); }
    const slug = slugOf(song.name);
    mkdirSync(SONGS(), { recursive: true });
    writeFileSync(join(SONGS(), `${slug}.json`), save(song));
    return json({ ok: true, slug });
  }
  if (p === '/api/pipip/export' && m === 'POST') {
    const b = await body(req);
    if (typeof b.song !== 'string' || b.song.length > 20_000_000) return fail('song: tracker JSON text');
    const loops = typeof b.loops === 'number' ? Math.max(1, Math.min(4, Math.round(b.loops))) : 1;
    try { return json({ ok: true, ...(await exportSong(b.song, loops)) }); } catch (e) { return fail(e); }
  }
  return null;
}
