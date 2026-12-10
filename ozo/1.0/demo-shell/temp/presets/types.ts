/**
 * TEMP / exportable — demo-shell only. Not product Ozo preset format.
 * Capture engine params (and optional Kick/voice slice) so finds can move into main engines later.
 */

export const PRESET_SCHEMA = 'ozo.demo-shell.preset/1' as const;
export const PRESET_MARK = 'TEMP/exportable' as const;

/** Saved snapshot from the demo shell. Durable JSON under temp/presets/. */
export interface DemoShellPreset {
  schema: typeof PRESET_SCHEMA;
  /** Always TEMP/exportable — labs finds, not product Ozo. */
  mark: typeof PRESET_MARK;
  id: string;
  name: string;
  /** Registry engine id (e.g. drum-machine, bassline). */
  engineId: string;
  createdAt: string;
  /** How this snapshot was made. */
  source: 'live' | 'scene-seed' | 'import';
  /** TEMP scene id when seeded from scenes. */
  sceneId?: string;
  /** Full (or sparse) param map: engine param ids → numbers. */
  params: Readonly<Record<string, number>>;
  /** Built-in engine preset name if one was applied first. */
  basePreset?: string;
  /** Synth insert choice id (INSERTS), if any. */
  insert?: string;
  /** Drum kit name when captured from drum-machine. */
  kitName?: string;
  /**
   * Optional voice-scoped slice (esp. Kick after TEMP scenes).
   * Keys are the same `<voice>.<param>` ids; values mirror `params` for that voice.
   */
  voiceSlice?: {
    voice: string;
    params: Readonly<Record<string, number>>;
  };
  notes?: string;
}

export interface PresetIndexEntry {
  id: string;
  name: string;
  engineId: string;
  createdAt: string;
  source: DemoShellPreset['source'];
  sceneId?: string;
  voice?: string;
  /** Absolute or shell-relative path when stored on disk. */
  path?: string;
}
