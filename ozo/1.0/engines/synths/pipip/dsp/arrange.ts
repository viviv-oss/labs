// Song and order edits, and the arrangement view's clips. Pure functions over TrackerSong, like edit.ts.
//
// The order list is a list of frames; each frame names one pattern per channel (REST, '', for silence). In the
// arrangement a channel's lane shows "clips": runs of consecutive frames playing the same pattern. Moving a clip
// moves its run to other frames (and lanes), resizing it repeats the pattern into more frames (or rests the
// tail), duplicating places the same pattern again right after it.
import { CHIPS } from './chips';
import { nextPatternId } from './edit';
import { REST, type TrackerSong, emptyPattern, frameRows } from './song';

export interface ClipRun { ch: number; frame: number; frames: number; pattern: string }

/** Every non-rest run in every channel. */
export function clipRuns(s: TrackerSong): ClipRun[] {
  const out: ClipRun[] = [];
  for (let ch = 0; ch < s.channels.length; ch++) {
    let f = 0;
    while (f < s.order.length) {
      const id = s.order[f]![ch] ?? REST;
      let g = f + 1;
      while (g < s.order.length && s.order[g]![ch] === id) g++;
      if (id !== REST) out.push({ ch, frame: f, frames: g - f, pattern: id });
      f = g;
    }
  }
  return out;
}

/** Row at which each frame starts, plus the total (the arrangement's time axis). */
export function frameStarts(s: TrackerSong): { starts: number[]; total: number } {
  const starts: number[] = [];
  let at = 0;
  s.order.forEach((_, f) => { starts.push(at); at += frameRows(s, f); });
  return { starts, total: at };
}

/** The frame holding a row of the whole song (clamped). */
export function frameAtRow(s: TrackerSong, row: number): { frame: number; row: number } {
  const { starts } = frameStarts(s);
  let f = 0;
  while (f + 1 < starts.length && starts[f + 1]! <= row) f++;
  return { frame: f, row: Math.max(0, Math.min(frameRows(s, f) - 1, row - (starts[f] ?? 0))) };
}

const blankFrame = (s: TrackerSong): string[] => s.channels.map(() => REST);

function withOrder(s: TrackerSong, order: string[][]): TrackerSong {
  const loop = Math.max(0, Math.min(s.loop, order.length - 1));
  return { ...s, order, loop };
}

/** Set which pattern a channel plays in a frame (REST for none). The order grows with rest frames if needed. */
export function setFramePattern(s: TrackerSong, frame: number, ch: number, id: string): TrackerSong {
  if (frame < 0 || ch < 0 || ch >= s.channels.length) return s;
  if (id !== REST && !s.channels[ch]!.patterns[id]) return s;
  const order = s.order.map((f) => f.slice());
  while (order.length <= frame) order.push(blankFrame(s));
  if (order[frame]![ch] === id) return s;
  order[frame]![ch] = id;
  return withOrder(s, order);
}

/** A new empty pattern in a channel; returns the song and the id. */
export function newPattern(s: TrackerSong, ch: number, rows = s.rows): { song: TrackerSong; id: string } {
  const id = nextPatternId(s, ch);
  const channels = s.channels.slice();
  channels[ch] = { patterns: { ...s.channels[ch]!.patterns, [id]: emptyPattern(rows) } };
  return { song: { ...s, channels }, id };
}

/** Copy a pattern to a new id in the same channel (make a shared pattern unique). */
export function clonePattern(s: TrackerSong, ch: number, id: string): { song: TrackerSong; id: string } {
  const src = s.channels[ch]?.patterns[id];
  if (!src) return { song: s, id };
  const nid = nextPatternId(s, ch);
  const channels = s.channels.slice();
  channels[ch] = { patterns: { ...s.channels[ch]!.patterns, [nid]: structuredClone(src) } };
  return { song: { ...s, channels }, id: nid };
}

/** Make the pattern at (frame, ch) unique to that frame: a fresh copy, so editing it changes nothing else. */
export function uniqueAt(s: TrackerSong, frame: number, ch: number): TrackerSong {
  const id = s.order[frame]?.[ch];
  if (id === undefined || id === REST) return s;
  const { song, id: nid } = clonePattern(s, ch, id);
  return setFramePattern(song, frame, ch, nid);
}

// ---- order list (whole frames) ----

/** Insert a frame at `at`: empty patterns of the song's length in every channel (new ids), or rests with `rests`. */
export function insertFrame(s: TrackerSong, at: number, rests = false): TrackerSong {
  let song = s;
  const frame: string[] = [];
  for (let ch = 0; ch < s.channels.length; ch++) {
    if (rests) { frame.push(REST); continue; }
    const r = newPattern(song, ch);
    song = r.song; frame.push(r.id);
  }
  const order = song.order.slice();
  order.splice(Math.max(0, Math.min(at, order.length)), 0, frame);
  return { ...withOrder(song, order), loop: s.loop >= at && s.order.length ? s.loop + 1 : s.loop };
}

/** Put a copy of frame `f` after it, naming the same patterns (FT2's "clone" in the order list). */
export function duplicateFrame(s: TrackerSong, f: number): TrackerSong {
  if (!s.order[f]) return s;
  const order = s.order.slice();
  order.splice(f + 1, 0, s.order[f]!.slice());
  return withOrder(s, order);
}

/** Delete a frame (never the last one). Patterns stay in the song for reuse. */
export function deleteFrame(s: TrackerSong, f: number): TrackerSong {
  if (s.order.length <= 1 || !s.order[f]) return s;
  const order = s.order.slice();
  order.splice(f, 1);
  return { ...withOrder(s, order), loop: s.loop > f ? s.loop - 1 : Math.min(s.loop, order.length - 1) };
}

/** Move a frame from one position to another. */
export function moveFrame(s: TrackerSong, from: number, to: number): TrackerSong {
  if (!s.order[from] || from === to) return s;
  const order = s.order.slice();
  const [fr] = order.splice(from, 1);
  order.splice(Math.max(0, Math.min(to, order.length)), 0, fr!);
  return withOrder(s, order);
}

export const setLoop = (s: TrackerSong, f: number): TrackerSong => ({ ...s, loop: Math.max(0, Math.min(f, s.order.length - 1)) });

/** Drop trailing frames where every channel rests (never the first). */
export function trimRests(s: TrackerSong): TrackerSong {
  let n = s.order.length;
  while (n > 1 && s.order[n - 1]!.every((id) => id === REST)) n--;
  return n === s.order.length ? s : withOrder(s, s.order.slice(0, n));
}

// ---- arrangement clips ----

/** Move a run (frames f0..f0+n-1 of channel ch) to start at frame `to` in channel `toCh`. Vacated frames rest. */
export function moveClip(s: TrackerSong, run: ClipRun, toCh: number, to: number): TrackerSong {
  if (to < 0 || toCh < 0 || toCh >= s.channels.length) return s;
  if (toCh === run.ch && to === run.frame) return s;
  const order = s.order.map((f) => f.slice());
  // a pattern moving to another channel is copied into that channel (patterns belong to a channel)
  let song = s, id = run.pattern;
  if (toCh !== run.ch) {
    const src = s.channels[run.ch]!.patterns[run.pattern]!;
    if (!CHIPS[s.chip]) return s;
    id = nextPatternId(s, toCh);
    const channels = s.channels.slice();
    channels[toCh] = { patterns: { ...s.channels[toCh]!.patterns, [id]: structuredClone(src) } };
    song = { ...s, channels };
  }
  for (let f = run.frame; f < run.frame + run.frames; f++) order[f]![run.ch] = REST;
  while (order.length < to + run.frames) order.push(blankFrame(s));
  for (let f = to; f < to + run.frames; f++) order[f]![toCh] = id;
  return trimRests(withOrder(song, order));
}

/** Resize a run to `frames` frames: longer repeats its pattern into the next frames, shorter rests the tail. */
export function resizeClip(s: TrackerSong, run: ClipRun, frames: number): TrackerSong {
  const n = Math.max(1, Math.round(frames));
  if (n === run.frames) return s;
  const order = s.order.map((f) => f.slice());
  while (order.length < run.frame + n) order.push(blankFrame(s));
  for (let f = run.frame; f < run.frame + Math.max(n, run.frames); f++) order[f]![run.ch] = f < run.frame + n ? run.pattern : REST;
  return trimRests(withOrder(s, order));
}

/** Place the same run again right after itself (overwriting what was there in that lane). */
export function duplicateClip(s: TrackerSong, run: ClipRun): TrackerSong {
  const order = s.order.map((f) => f.slice());
  const at = run.frame + run.frames;
  while (order.length < at + run.frames) order.push(blankFrame(s));
  for (let f = at; f < at + run.frames; f++) order[f]![run.ch] = run.pattern;
  return withOrder(s, order);
}

/** Clear a run (its frames rest in that lane). */
export function deleteClip(s: TrackerSong, run: ClipRun): TrackerSong {
  const order = s.order.map((f) => f.slice());
  for (let f = run.frame; f < run.frame + run.frames; f++) order[f]![run.ch] = REST;
  return trimRests(withOrder(s, order));
}
