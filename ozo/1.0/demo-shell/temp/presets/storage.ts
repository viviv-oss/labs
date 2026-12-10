/**
 * TEMP — list / save / load demo-shell presets.
 * Prefers durable JSON on disk via Vite `/api/demo-presets` when the demo server is running;
 * falls back to localStorage so the UI still works without the API.
 */
import { seedsFromScenes } from './capture';
import {
  PRESET_MARK,
  PRESET_SCHEMA,
  type DemoShellPreset,
  type PresetIndexEntry,
} from './types';

const LS_KEY = 'ozo.demo-shell.presets.v1';

function isPreset(raw: unknown): raw is DemoShellPreset {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as Record<string, unknown>;
  return (
    p.schema === PRESET_SCHEMA &&
    p.mark === PRESET_MARK &&
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.engineId === 'string' &&
    typeof p.createdAt === 'string' &&
    (p.source === 'live' || p.source === 'scene-seed' || p.source === 'import') &&
    !!p.params &&
    typeof p.params === 'object' &&
    !Array.isArray(p.params)
  );
}

function parsePreset(raw: unknown): DemoShellPreset | null {
  return isPreset(raw) ? raw : null;
}

function loadLocal(): DemoShellPreset[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(parsePreset).filter((p): p is DemoShellPreset => !!p);
  } catch {
    return [];
  }
}

function saveLocal(list: DemoShellPreset[]): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  } catch {
    /* quota / private mode */
  }
}

function toEntry(p: DemoShellPreset, path?: string): PresetIndexEntry {
  return {
    id: p.id,
    name: p.name,
    engineId: p.engineId,
    createdAt: p.createdAt,
    source: p.source,
    sceneId: p.sceneId,
    voice: p.voiceSlice?.voice,
    path,
  };
}

async function apiList(engineId?: string): Promise<DemoShellPreset[] | null> {
  try {
    const q = engineId ? `?engineId=${encodeURIComponent(engineId)}` : '';
    const res = await fetch(`/api/demo-presets${q}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: boolean; presets?: unknown[] };
    if (!body.ok || !Array.isArray(body.presets)) return null;
    return body.presets.map(parsePreset).filter((p): p is DemoShellPreset => !!p);
  } catch {
    return null;
  }
}

async function apiSave(preset: DemoShellPreset): Promise<{ ok: boolean; path?: string; error?: string }> {
  try {
    const res = await fetch('/api/demo-presets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(preset),
    });
    const body = (await res.json()) as { ok?: boolean; path?: string; error?: string };
    return { ok: !!body.ok && res.ok, path: body.path, error: body.error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Merge disk seeds + user saves; seeds win on id collision for scene-seed ids. */
export function mergePresets(disk: DemoShellPreset[], local: DemoShellPreset[]): DemoShellPreset[] {
  const byId = new Map<string, DemoShellPreset>();
  for (const p of seedsFromScenes()) byId.set(p.id, p);
  for (const p of disk) byId.set(p.id, p);
  for (const p of local) {
    if (!byId.has(p.id) || p.source === 'live' || p.source === 'import') byId.set(p.id, p);
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name));
}

export async function listPresets(engineId?: string): Promise<{
  presets: DemoShellPreset[];
  entries: PresetIndexEntry[];
  backend: 'disk' | 'local';
}> {
  const disk = await apiList(engineId);
  const local = loadLocal().filter((p) => !engineId || p.engineId === engineId);
  if (disk) {
    const presets = mergePresets(disk, local).filter((p) => !engineId || p.engineId === engineId);
    return { presets, entries: presets.map((p) => toEntry(p)), backend: 'disk' };
  }
  const presets = mergePresets([], local).filter((p) => !engineId || p.engineId === engineId);
  return { presets, entries: presets.map((p) => toEntry(p)), backend: 'local' };
}

export async function getPreset(id: string, engineId?: string): Promise<DemoShellPreset | null> {
  const { presets } = await listPresets(engineId);
  return presets.find((p) => p.id === id) ?? null;
}

export async function savePreset(preset: DemoShellPreset): Promise<{
  ok: boolean;
  preset: DemoShellPreset;
  path?: string;
  backend: 'disk' | 'local';
  error?: string;
}> {
  if (!isPreset(preset)) {
    return { ok: false, preset, backend: 'local', error: 'invalid preset' };
  }
  const disk = await apiSave(preset);
  const local = loadLocal().filter((p) => p.id !== preset.id);
  local.push(preset);
  saveLocal(local);
  if (disk.ok) return { ok: true, preset, path: disk.path, backend: 'disk' };
  // Still durable in localStorage; download JSON from the UI for a file copy.
  return {
    ok: true,
    preset,
    backend: 'local',
    error: disk.error ? `disk unavailable (${disk.error}); saved to localStorage` : undefined,
  };
}

/** Trigger a browser download of the JSON (extra durable copy). */
export function downloadPresetJson(preset: DemoShellPreset): void {
  const blob = new Blob([JSON.stringify(preset, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${preset.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export { isPreset, parsePreset, LS_KEY };
