import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  captureVoiceSlice,
  seedsFromScenes,
  slugifyPresetName,
  uniquePresetId,
} from './capture';
import { isPreset, mergePresets } from './storage';
import { PRESET_MARK, PRESET_SCHEMA } from './types';

const here = import.meta.dir;

describe('TEMP demo-shell presets', () => {
  test('Kick seed JSON is TEMP/exportable and Kick-scoped', () => {
    const raw = JSON.parse(readFileSync(join(here, 'seeds/kit-punch-kick.json'), 'utf8')) as unknown;
    expect(isPreset(raw)).toBe(true);
    const p = raw as ReturnType<typeof seedsFromScenes>[number];
    expect(p.schema).toBe(PRESET_SCHEMA);
    expect(p.mark).toBe(PRESET_MARK);
    expect(p.engineId).toBe('drum-machine');
    expect(p.sceneId).toBe('kit-punch');
    expect(p.voiceSlice?.voice).toBe('kick');
    expect(p.params['kick.punch']).toBe(0.9);
    expect(p.params['mix.model']).toBe(2);
  });

  test('kit-punch seed JSON matches scene Kick values', () => {
    const raw = JSON.parse(readFileSync(join(here, 'seeds/kit-punch.json'), 'utf8')) as unknown;
    expect(isPreset(raw)).toBe(true);
    const p = raw as { params: Record<string, number> };
    expect(p.params['kick.decay']).toBe(0.42);
    expect(p.params['snare.snap']).toBe(0.75);
  });

  test('seedsFromScenes includes Kick slice for kit-punch', () => {
    const seeds = seedsFromScenes();
    const kick = seeds.find((s) => s.id === 'seed-kit-punch-kick');
    expect(kick).toBeTruthy();
    expect(kick!.voiceSlice?.voice).toBe('kick');
    expect(Object.keys(kick!.params).some((k) => k.startsWith('kick.'))).toBe(true);
  });

  test('captureVoiceSlice keeps kick.* and mix', () => {
    const slice = captureVoiceSlice(
      {
        'kick.punch': 0.9,
        'kick.click': 0.5,
        'snare.snap': 0.7,
        'mix.model': 2,
        'mix.drive': 0.2,
      },
      'kick',
    );
    expect(slice['kick.punch']).toBe(0.9);
    expect(slice['mix.model']).toBe(2);
    expect(slice['snare.snap']).toBeUndefined();
  });

  test('slug + unique id are filesystem-safe', () => {
    expect(slugifyPresetName('Punchy Kick!!')).toBe('punchy-kick');
    const id = uniquePresetId('Punchy Kick', 'drum-machine', new Date('2026-12-09T22:00:00.000Z'));
    expect(id).toMatch(/^punchy-kick__drum-machine__/);
  });

  test('mergePresets prefers disk/live over duplicate seed ids when live', () => {
    const seed = seedsFromScenes().find((s) => s.id === 'seed-kit-punch-kick')!;
    const live = {
      ...seed,
      source: 'live' as const,
      name: 'My Kick',
      params: { 'kick.punch': 1 },
    };
    const merged = mergePresets([], [live]);
    expect(merged.find((p) => p.id === seed.id)?.name).toBe('My Kick');
  });
});
