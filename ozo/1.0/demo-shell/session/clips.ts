/**
 * Built-in session clips (Ableton-style slot content).
 * Events fire into a specific source sink (not broadcast by MIDI channel).
 */

import { VOICE_NOTE } from '../temp/midi-pipe/gm';

export interface ClipNote {
  step: number;
  note: number;
  velocity: number;
  length: number;
}

export interface SessionClip {
  id: string;
  name: string;
  /** Steps per loop (16 = one bar of 16ths). */
  steps: number;
  notes: readonly ClipNote[];
  /** Optional pack / browser provenance. */
  origin?: string;
}

const kick = VOICE_NOTE.kick;
const snare = VOICE_NOTE.snare;
const ch = VOICE_NOTE.chh;
const oh = VOICE_NOTE.ohh;

export const BUILTIN_CLIPS: readonly SessionClip[] = [
  {
    id: 'kit-groove',
    name: 'Kit groove',
    steps: 16,
    notes: [
      { step: 0, note: kick, velocity: 110, length: 1 },
      { step: 4, note: snare, velocity: 100, length: 1 },
      { step: 8, note: kick, velocity: 105, length: 1 },
      { step: 10, note: kick, velocity: 80, length: 1 },
      { step: 12, note: snare, velocity: 108, length: 1 },
      { step: 0, note: ch, velocity: 70, length: 1 },
      { step: 2, note: ch, velocity: 55, length: 1 },
      { step: 4, note: ch, velocity: 70, length: 1 },
      { step: 6, note: ch, velocity: 55, length: 1 },
      { step: 8, note: ch, velocity: 70, length: 1 },
      { step: 10, note: ch, velocity: 55, length: 1 },
      { step: 12, note: oh, velocity: 75, length: 1 },
      { step: 14, note: ch, velocity: 55, length: 1 },
    ],
  },
  {
    id: 'kit-four',
    name: 'Four on floor',
    steps: 16,
    notes: [
      { step: 0, note: kick, velocity: 115, length: 1 },
      { step: 4, note: kick, velocity: 110, length: 1 },
      { step: 8, note: kick, velocity: 115, length: 1 },
      { step: 12, note: kick, velocity: 110, length: 1 },
      { step: 4, note: snare, velocity: 100, length: 1 },
      { step: 12, note: snare, velocity: 100, length: 1 },
      { step: 0, note: ch, velocity: 60, length: 1 },
      { step: 2, note: ch, velocity: 45, length: 1 },
      { step: 4, note: ch, velocity: 60, length: 1 },
      { step: 6, note: ch, velocity: 45, length: 1 },
      { step: 8, note: ch, velocity: 60, length: 1 },
      { step: 10, note: ch, velocity: 45, length: 1 },
      { step: 12, note: ch, velocity: 60, length: 1 },
      { step: 14, note: ch, velocity: 45, length: 1 },
    ],
  },
  {
    id: 'bass-acid',
    name: 'Acid line',
    steps: 16,
    notes: [
      { step: 0, note: 36, velocity: 100, length: 1 },
      { step: 3, note: 36, velocity: 70, length: 1 },
      { step: 4, note: 39, velocity: 95, length: 1 },
      { step: 6, note: 36, velocity: 80, length: 1 },
      { step: 8, note: 41, velocity: 100, length: 2 },
      { step: 11, note: 39, velocity: 75, length: 1 },
      { step: 12, note: 36, velocity: 90, length: 1 },
      { step: 14, note: 43, velocity: 85, length: 1 },
    ],
  },
  {
    id: 'bass-pulse',
    name: 'Bass pulse',
    steps: 16,
    notes: [
      { step: 0, note: 36, velocity: 100, length: 2 },
      { step: 4, note: 36, velocity: 90, length: 2 },
      { step: 8, note: 43, velocity: 95, length: 2 },
      { step: 12, note: 41, velocity: 85, length: 2 },
    ],
  },
  {
    id: 'pad-pulse',
    name: 'Pad pulse',
    steps: 16,
    notes: [
      { step: 0, note: 60, velocity: 70, length: 8 },
      { step: 8, note: 67, velocity: 65, length: 8 },
    ],
  },
  {
    id: 'pad-wide',
    name: 'Pad wide',
    steps: 16,
    notes: [
      { step: 0, note: 55, velocity: 55, length: 16 },
      { step: 0, note: 62, velocity: 50, length: 16 },
      { step: 0, note: 67, velocity: 45, length: 16 },
    ],
  },
  {
    id: 'glass-hits',
    name: 'Glass hits',
    steps: 16,
    notes: [
      { step: 2, note: 72, velocity: 80, length: 2 },
      { step: 6, note: 76, velocity: 70, length: 2 },
      { step: 10, note: 79, velocity: 75, length: 2 },
      { step: 14, note: 72, velocity: 65, length: 2 },
    ],
  },
  {
    id: 'choir-swell',
    name: 'Choir swell',
    steps: 16,
    notes: [{ step: 0, note: 57, velocity: 60, length: 16 }],
  },
  {
    id: 'pluck-arp',
    name: 'Pluck arp',
    steps: 16,
    notes: [
      { step: 0, note: 64, velocity: 85, length: 1 },
      { step: 2, note: 67, velocity: 75, length: 1 },
      { step: 4, note: 71, velocity: 80, length: 1 },
      { step: 6, note: 74, velocity: 70, length: 1 },
      { step: 8, note: 71, velocity: 80, length: 1 },
      { step: 10, note: 67, velocity: 75, length: 1 },
      { step: 12, note: 64, velocity: 85, length: 1 },
      { step: 14, note: 60, velocity: 70, length: 1 },
    ],
  },
] as const;

const extra = new Map<string, SessionClip>();

export function registerClip(clip: SessionClip): void {
  extra.set(clip.id, clip);
}

export function clipById(id: string): SessionClip | undefined {
  return extra.get(id) ?? BUILTIN_CLIPS.find((c) => c.id === id);
}

export function allClips(): SessionClip[] {
  return [...BUILTIN_CLIPS, ...extra.values()];
}

export function clipsForEngine(engineId: string): SessionClip[] {
  const all = allClips();
  if (engineId === 'drum-machine') {
    return all.filter((c) => c.id.startsWith('kit-') || c.origin?.includes('Drums'));
  }
  if (engineId === 'bassline') {
    return all.filter((c) => c.id.startsWith('bass-') || (!c.id.startsWith('kit-') && !c.origin?.includes('Drums')));
  }
  return all.filter((c) => !c.id.startsWith('kit-'));
}

export function randomClipId(engineId: string): string {
  const pool = clipsForEngine(engineId);
  const pick = pool[Math.floor(Math.random() * pool.length)] ?? BUILTIN_CLIPS[0]!;
  return pick.id;
}
