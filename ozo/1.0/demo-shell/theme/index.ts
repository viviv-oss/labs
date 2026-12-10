/**
 * Demo-shell theme system: graphite B&W shell + extensible category accent maps.
 *
 * Extend later:
 *   registerCategoryTheme('dusk', { drums: '#…', bass: '#…', … })
 *   setActiveCategoryTheme('dusk')
 * UI reads categoryColor(cat) / CSS --cat-* — no hardcoded hues in components.
 */
import { OZO_MARK, OZO_MARK_PATHS } from './brand';
import {
  CATEGORY_DEFAULT_NAMES,
  CATEGORY_LABELS,
  GRAPHITE_CATEGORY_COLORS,
  TRACK_CATEGORIES,
  autoTrackLabel,
  categoryCssVars,
  categoryForEngine,
  categorySortKey,
  defaultNameForEngine,
  groupByCategory,
  type CategoryThemeMap,
  type TrackCategory,
} from './categories';
import { GRAPHITE_SHELL, graphiteCssVars } from './graphite';

export {
  CATEGORY_DEFAULT_NAMES,
  CATEGORY_LABELS,
  GRAPHITE_CATEGORY_COLORS,
  GRAPHITE_SHELL,
  OZO_MARK,
  OZO_MARK_PATHS,
  TRACK_CATEGORIES,
  autoTrackLabel,
  categoryForEngine,
  categorySortKey,
  defaultNameForEngine,
  groupByCategory,
  graphiteCssVars,
};
export type { CategoryThemeMap, TrackCategory };

export interface ShellTheme {
  id: string;
  name: string;
  /** Shell chrome tokens (graphite by default). */
  shell: typeof GRAPHITE_SHELL;
  /** Category → accent hex. */
  categories: CategoryThemeMap;
}

const categoryThemes = new Map<string, CategoryThemeMap>([
  ['graphite', { ...GRAPHITE_CATEGORY_COLORS }],
]);

let activeCategoryThemeKey = 'graphite';

/** Register or replace a named category color map (future auto color themes). */
export function registerCategoryTheme(id: string, colors: CategoryThemeMap): void {
  for (const cat of TRACK_CATEGORIES) {
    if (!colors[cat]) throw new Error(`category theme "${id}" missing color for ${cat}`);
  }
  categoryThemes.set(id, { ...colors });
}

export function listCategoryThemes(): string[] {
  return [...categoryThemes.keys()];
}

export function setActiveCategoryTheme(id: string): void {
  if (!categoryThemes.has(id)) throw new Error(`unknown category theme: ${id}`);
  activeCategoryThemeKey = id;
}

export function activeCategoryThemeId(): string {
  return activeCategoryThemeKey;
}

export function activeCategoryTheme(): CategoryThemeMap {
  return categoryThemes.get(activeCategoryThemeKey)!;
}

export function categoryColor(cat: TrackCategory): string {
  return activeCategoryTheme()[cat];
}

export function colorForEngine(engineId: string): string {
  return categoryColor(categoryForEngine(engineId));
}

export function defaultShellTheme(): ShellTheme {
  return {
    id: 'ozo-graphite',
    name: 'ozo graphite',
    shell: GRAPHITE_SHELL,
    categories: activeCategoryTheme(),
  };
}

/** All CSS vars for shell + categories (spread onto :root or a scope). */
export function themeCssVars(theme: ShellTheme = defaultShellTheme()): Record<string, string> {
  return {
    ...graphiteCssVars(theme.shell),
    ...categoryCssVars(theme.categories),
  };
}

/** Apply theme vars onto an element (defaults to documentElement). */
export function applyShellTheme(
  el: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null,
  theme: ShellTheme = defaultShellTheme(),
): () => void {
  if (!el) return () => {};
  const vars = themeCssVars(theme);
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, el.style.getPropertyValue(k)]));
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.dataset.shellTheme = theme.id;
  el.dataset.categoryTheme = activeCategoryThemeKey;
  return () => {
    for (const [k, v] of Object.entries(before)) {
      if (v) el.style.setProperty(k, v);
      else el.style.removeProperty(k);
    }
    delete el.dataset.shellTheme;
    delete el.dataset.categoryTheme;
  };
}
