/**
 * Track category → muted accent tokens on the graphite shell.
 * Categories drive auto color, default names/labels, and grouping helpers.
 * Extend via `registerCategoryTheme` in theme/index.ts — do not hardcode hues in UI.
 */

export const TRACK_CATEGORIES = [
  'drums',
  'bass',
  'melody',
  'pad',
  'vocal',
  'fx',
  'other',
] as const;

export type TrackCategory = (typeof TRACK_CATEGORIES)[number];

/** Human label for a category (UI chips / group headers). */
export const CATEGORY_LABELS: Record<TrackCategory, string> = {
  drums: 'Drums',
  bass: 'Bass',
  melody: 'Melody',
  pad: 'Pad',
  vocal: 'Vocal',
  fx: 'FX',
  other: 'Other',
};

/**
 * Default track name stem per category (auto naming).
 * Index is appended by `autoTrackLabel`.
 */
export const CATEGORY_DEFAULT_NAMES: Record<TrackCategory, string> = {
  drums: 'Drums',
  bass: 'Bass',
  melody: 'Melody',
  pad: 'Pad',
  vocal: 'Vox',
  fx: 'FX',
  other: 'Track',
};

/**
 * Muted category accents — readable on graphite, not neon, not yellow/gold.
 * Tuned as mid graphite-adjacent hues (clay / steel / dust / sage / sand / slate).
 */
export const GRAPHITE_CATEGORY_COLORS: Record<TrackCategory, string> = {
  drums: '#9e8f84',
  bass: '#7d8fa3',
  melody: '#8f8aa3',
  pad: '#7f9588',
  vocal: '#a39488',
  fx: '#888894',
  other: '#8a8a8a',
};

/** Engine id (registry / createSynth) → category. Unknown engines → other. */
export const ENGINE_CATEGORY: Readonly<Record<string, TrackCategory>> = {
  'drum-machine': 'drums',
  bassline: 'bass',
  'lead-synth': 'melody',
  'three-osc': 'melody',
  'fm-synth': 'melody',
  'physical-synth': 'melody',
  'chip-tracker': 'melody',
  'pad-synth': 'pad',
  'wavetable-synth': 'pad',
  'additive-synth': 'pad',
  'formant-synth': 'vocal',
  'fm-vocal': 'vocal',
  'tape-delay': 'fx',
  'analog-filter': 'fx',
  stretch: 'fx',
  filter: 'fx',
  drive: 'fx',
  distort: 'fx',
  'drive-filter': 'fx',
};

export type CategoryThemeMap = Record<TrackCategory, string>;

export function categoryForEngine(engineId: string): TrackCategory {
  return ENGINE_CATEGORY[engineId] ?? 'other';
}

/** Default display name for a new track of this engine/category. */
export function defaultNameForEngine(engineId: string): string {
  const cat = categoryForEngine(engineId);
  if (cat === 'other') {
    return engineId.replace(/-synth$/, '').replace(/-/g, ' ');
  }
  return CATEGORY_DEFAULT_NAMES[cat];
}

/**
 * Auto label: `{n} {name}` — Ableton-ish strip title.
 * Prefer category default name; fall back to engine short name.
 */
export function autoTrackLabel(index: number, engineId: string, name?: string): string {
  const stem = name?.trim() || defaultNameForEngine(engineId);
  return `${index} ${stem}`;
}

/** Stable sort key so groups stay drums → bass → melody → pad → vocal → fx → other. */
export function categorySortKey(cat: TrackCategory): number {
  return TRACK_CATEGORIES.indexOf(cat);
}

/** Group items that expose `category` (or derive from engineId). Layout callers decide whether to reorder. */
export function groupByCategory<T extends { category?: TrackCategory; engineId?: string }>(
  items: readonly T[],
): { category: TrackCategory; label: string; items: T[] }[] {
  const buckets = new Map<TrackCategory, T[]>();
  for (const cat of TRACK_CATEGORIES) buckets.set(cat, []);
  for (const item of items) {
    const cat = item.category ?? categoryForEngine(item.engineId ?? '');
    buckets.get(cat)!.push(item);
  }
  return TRACK_CATEGORIES.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    items: buckets.get(category)!,
  })).filter((g) => g.items.length > 0);
}

/** CSS vars `--cat-drums` … `--cat-other` from a theme map. */
export function categoryCssVars(map: CategoryThemeMap = GRAPHITE_CATEGORY_COLORS): Record<string, string> {
  const out: Record<string, string> = {};
  for (const cat of TRACK_CATEGORIES) {
    out[`--cat-${cat}`] = map[cat];
  }
  return out;
}
