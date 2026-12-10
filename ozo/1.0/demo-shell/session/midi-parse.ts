/**
 * Minimal Standard MIDI File (SMF) → session clip notes.
 * Enough for pack browser (.mid) → clip slots; not a full sequencer import.
 */

import type { ClipNote, SessionClip } from './clips';

function readU32(view: DataView, o: number): number {
  return view.getUint32(o);
}

function readU16(view: DataView, o: number): number {
  return view.getUint16(o);
}

function readVar(view: DataView, o: number): { value: number; next: number } {
  let value = 0;
  let i = o;
  for (;;) {
    const b = view.getUint8(i++);
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
    if (i - o > 4) break;
  }
  return { value, next: i };
}

/** Parse first track note-ons into a 16-step (or longer) session clip. */
export function midiBytesToClip(
  bytes: ArrayBuffer,
  opts: { id: string; name: string; origin?: string; maxSteps?: number } ,
): SessionClip | null {
  const view = new DataView(bytes);
  if (bytes.byteLength < 14) return null;
  if (String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) !== 'MThd') {
    return null;
  }
  const headerLen = readU32(view, 4);
  const format = readU16(view, 8);
  const nTracks = readU16(view, 10);
  const division = readU16(view, 12);
  if (division & 0x8000) return null; // SMPTE — skip
  const tpq = division || 96;
  void format;
  void nTracks;

  let o = 8 + headerLen;
  const notes: ClipNote[] = [];
  const maxSteps = opts.maxSteps ?? 64;
  const stepsPerBeat = 4; // 16ths
  const ticksPerStep = tpq / stepsPerBeat;

  // Walk tracks; collect note-ons from the first track that has them.
  while (o + 8 <= view.byteLength) {
    const id =
      String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));
    const len = readU32(view, o + 4);
    const start = o + 8;
    const end = Math.min(start + len, view.byteLength);
    o = end;
    if (id !== 'MTrk') continue;

    let tick = 0;
    let i = start;
    let running = 0;
    const trackNotes: ClipNote[] = [];
    const open = new Map<number, { step: number; velocity: number }>();

    while (i < end) {
      const delta = readVar(view, i);
      i = delta.next;
      tick += delta.value;
      if (i >= end) break;
      let status = view.getUint8(i);
      if (status & 0x80) {
        running = status;
        i++;
      } else {
        status = running;
      }
      const hi = status & 0xf0;
      if (hi === 0x90 || hi === 0x80) {
        if (i + 1 >= end) break;
        const note = view.getUint8(i++);
        const vel = view.getUint8(i++);
        const step = Math.min(maxSteps - 1, Math.max(0, Math.round(tick / ticksPerStep)));
        if (hi === 0x90 && vel > 0) {
          open.set(note, { step, velocity: vel });
        } else {
          const on = open.get(note);
          if (on) {
            trackNotes.push({
              step: on.step,
              note,
              velocity: on.velocity,
              length: Math.max(1, step - on.step),
            });
            open.delete(note);
          }
        }
      } else if (hi === 0xc0 || hi === 0xd0) {
        i += 1;
      } else if (hi === 0xb0 || hi === 0xa0 || hi === 0xe0) {
        i += 2;
      } else if (status === 0xff) {
        if (i >= end) break;
        i++; // meta type
        const ml = readVar(view, i);
        i = ml.next + ml.value;
      } else if (status === 0xf0 || status === 0xf7) {
        const sl = readVar(view, i);
        i = sl.next + sl.value;
      } else {
        break;
      }
    }

    for (const [note, on] of open) {
      trackNotes.push({
        step: on.step,
        note,
        velocity: on.velocity,
        length: 1,
      });
    }

    if (trackNotes.length) {
      notes.push(...trackNotes);
      break;
    }
  }

  if (!notes.length) return null;
  const last = notes.reduce((m, n) => Math.max(m, n.step + n.length), 1);
  const steps = Math.min(maxSteps, Math.max(16, Math.ceil(last / 16) * 16));
  return {
    id: opts.id,
    name: opts.name,
    steps,
    notes,
    origin: opts.origin,
  };
}
