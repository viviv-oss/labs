/**
 * TEMP — capture live UI / engine state into a DemoShellPreset.
 */
import type { SynthEngine } from '../../../engines/synths/engine/types';
import { SCENES } from '../scenes/defs';
import { PRESET_MARK, PRESET_SCHEMA, type DemoShellPreset } from './types';

export function slugifyPresetName(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'preset';
}

export function uniquePresetId(name: string, engineId: string, at = new Date()): string {
  const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'z').slice(0, 15);
  return `${slugifyPresetName(name)}__${slugifyPresetName(engineId)}__${stamp}`;
}

/** Read kit name when the live engine is a DrumMachine-like host. */
export function kitNameOf(engine: SynthEngine): string | undefined {
  const kit = (engine as { kit?: { name?: string } }).kit;
  return typeof kit?.name === 'string' ? kit.name : undefined;
}

/** Pull every current engine param into a plain map. */
export function captureAllParams(engine: SynthEngine): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of engine.params) {
    try {
      out[p.id] = engine.getParam(p.id);
    } catch {
      /* skip missing */
    }
  }
  return out;
}

/**
 * Voice slice: all `<voice>.*` params, plus mix.model / mix.drive when present
 * (they colour Kick and other voices on drum-machine).
 */
export function captureVoiceSlice(
  params: Readonly<Record<string, number>>,
  voice: string,
): Record<string, number> {
  const prefix = `${voice}.`;
  const out: Record<string, number> = {};
  for (const [id, v] of Object.entries(params)) {
    if (id.startsWith(prefix) || id === 'mix.model' || id === 'mix.drive' || id === 'mix.crush') {
      out[id] = v;
    }
  }
  return out;
}

export type CaptureScope = 'all' | 'kick';

export function captureLivePreset(opts: {
  engine: SynthEngine;
  engineId: string;
  name: string;
  scope?: CaptureScope;
  insert?: string;
  basePreset?: string;
  notes?: string;
  at?: Date;
}): DemoShellPreset {
  const at = opts.at ?? new Date();
  const all = captureAllParams(opts.engine);
  const scope = opts.scope ?? 'all';
  const voice = scope === 'kick' ? 'kick' : undefined;
  const params = voice ? captureVoiceSlice(all, voice) : all;
  const voiceSlice = voice
    ? { voice, params: captureVoiceSlice(all, voice) }
    : undefined;

  return {
    schema: PRESET_SCHEMA,
    mark: PRESET_MARK,
    id: uniquePresetId(opts.name, opts.engineId, at),
    name: opts.name.trim() || 'Untitled',
    engineId: opts.engineId,
    createdAt: at.toISOString(),
    source: 'live',
    params,
    basePreset: opts.basePreset,
    insert: opts.insert || undefined,
    kitName: kitNameOf(opts.engine),
    voiceSlice,
    notes: opts.notes,
  };
}

/** Apply a saved preset onto a live SynthEngine (params only; insert is caller's job). */
export function applyPresetParams(engine: SynthEngine, preset: DemoShellPreset): void {
  if (preset.basePreset) {
    try {
      engine.loadPreset(preset.basePreset);
    } catch {
      /* unknown built-in — continue with params */
    }
  }
  for (const [id, v] of Object.entries(preset.params)) {
    try {
      engine.setParam(id, v);
    } catch {
      /* param may not exist on this engine revision */
    }
  }
}

/** Build exportable seeds from TEMP scene defs (Kick-focused kit-punch + full scene params). */
export function seedsFromScenes(at = new Date('2026-12-09T22:00:00.000-05:00')): DemoShellPreset[] {
  const out: DemoShellPreset[] = [];
  for (const scene of SCENES) {
    if (!scene.params && !scene.preset) continue;
    const params = { ...(scene.params ?? {}) };
    const base: DemoShellPreset = {
      schema: PRESET_SCHEMA,
      mark: PRESET_MARK,
      id: `seed-${scene.id}`,
      name: `${scene.name} (TEMP scene)`,
      engineId: scene.engine,
      createdAt: at.toISOString(),
      source: 'scene-seed',
      sceneId: scene.id,
      params,
      basePreset: scene.preset,
      insert: scene.insert,
      notes: `Seeded from TEMP scene ${scene.id}. ${scene.line}`,
    };
    out.push(base);

    if (scene.engine === 'drum-machine' && scene.params) {
      const kickParams = captureVoiceSlice(scene.params, 'kick');
      if (Object.keys(kickParams).some((k) => k.startsWith('kick.'))) {
        out.push({
          schema: PRESET_SCHEMA,
          mark: PRESET_MARK,
          id: `seed-${scene.id}-kick`,
          name: `${scene.name} · Kick`,
          engineId: scene.engine,
          createdAt: at.toISOString(),
          source: 'scene-seed',
          sceneId: scene.id,
          params: kickParams,
          voiceSlice: { voice: 'kick', params: kickParams },
          notes:
            'Kick-scoped slice from TEMP Kit punch (mix.model B · Punch + kick.*). Exportable into drum-machine main engine kits later.',
        });
      }
    }
  }
  return out;
}
