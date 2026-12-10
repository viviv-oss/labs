/**
 * Client for Vite midi-packs API + drop-folder path.
 */

import { midiBytesToClip } from './midi-parse';
import { registerClip, type SessionClip } from './clips';

export interface MidiPackFile {
  pack: string;
  rel: string;
  name: string;
  path: string;
}

export interface MidiPacksResponse {
  ok: boolean;
  found: boolean;
  roots: string[];
  dropPath: string;
  packs: { id: string; root: string; files: MidiPackFile[] }[];
  message?: string;
}

export async function fetchMidiPacks(): Promise<MidiPacksResponse> {
  try {
    const res = await fetch('/api/midi-packs');
    if (!res.ok) {
      return {
        ok: false,
        found: false,
        roots: [],
        dropPath: '',
        packs: [],
        message: `HTTP ${res.status}`,
      };
    }
    return (await res.json()) as MidiPacksResponse;
  } catch (e) {
    return {
      ok: false,
      found: false,
      roots: [],
      dropPath: '',
      packs: [],
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Load a pack .mid into the session clip registry. */
export async function loadPackClip(file: MidiPackFile): Promise<SessionClip | null> {
  const url = `/api/midi-packs/file?path=${encodeURIComponent(file.path)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  const id = `pack:${file.pack}/${file.rel}`.replace(/[^a-zA-Z0-9:._/-]/g, '_');
  const clip = midiBytesToClip(buf, {
    id,
    name: file.name.replace(/\.midi?$/i, ''),
    origin: file.path,
  });
  if (clip) registerClip(clip);
  return clip;
}
