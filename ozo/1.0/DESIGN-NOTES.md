# Ozo 1.0 · design-implementation brief

Branch: `cursor/ozo-design-implementation-f11c` (off `dev`).  
Approved layout from the 0.4 cockpit / DualUp review stays **untouched** in positioning — this pass is theme, brand, and track categorization only.

## Viviv feedback (locked)

1. **Default look** = black & white **graphite**, **semi-translucent** panels (not too translucent).
2. **No yellow / gold accent** — replace neon yellow and the earlier `#c4a35a` gold with graphite ink.
3. **Official Ozo logos** (F, Tucked reels) everywhere the shell brands itself.
4. **Category auto-theming** on top of graphite: bass / drums / melody / pad / vocal / FX each get a muted accent.
5. **Auto label, name, and group** tracks by category (browser grouping + strip labels); session column order stays as seeded.

## Graphite shell tokens

| Token | Value |
|---|---|
| `--bg` / field | `#040405` |
| `--bg-alt` | `#0c0c0f` |
| `--overlay` | `#141418` |
| `--fg` / accent (ink) | `#f6f6f3` |
| `--muted` | `#9a9a96` |
| `--faint` | `#6e6e6a` |
| `--line` | `rgba(246, 246, 243, 0.14)` |
| `--panel` / `--glass` | `rgba(12, 12, 15, 0.80)` |
| `--panel-strong` / `--glass-strong` | `rgba(12, 12, 15, 0.90)` |
| `--panel-opacity` | `0.80` |
| `--blur-glass` | `blur(12px)` |

Old chrome accent `#c4a35a` (and session oranges `#ffb060` / `#ff8c00`) → graphite ink / hairlines.

## Category → color map (muted on graphite)

| Category | Token | Hex |
|---|---|---|
| drums | `--cat-drums` | `#9e8f84` |
| bass | `--cat-bass` | `#7d8fa3` |
| melody | `--cat-melody` | `#8f8aa3` |
| pad | `--cat-pad` | `#7f9588` |
| vocal | `--cat-vocal` | `#a39488` |
| fx | `--cat-fx` | `#888894` |
| other | `--cat-other` | `#8a8a8a` |

Engine → category lives in `demo-shell/theme/categories.ts` (`ENGINE_CATEGORY`).

## Logos

Copied from product `ozo/src/brand/` (official F / Tucked reels):

- `demo-shell/theme/brand/mark-small.svg`
- `demo-shell/theme/brand/mark-display.svg`
- `demo-shell/theme/brand/favicon.svg`

Wired via `OZO_MARK` in `demo-shell/theme/brand.ts` (header + favicon).

## Theme extension point

```ts
import {
  registerCategoryTheme,
  setActiveCategoryTheme,
  categoryColor,
  applyShellTheme,
} from './demo-shell/theme';

registerCategoryTheme('dusk', {
  drums: '#…', bass: '#…', melody: '#…', pad: '#…',
  vocal: '#…', fx: '#…', other: '#…',
});
setActiveCategoryTheme('dusk');
applyShellTheme(); // refreshes --cat-* on :root
```

UI must read `categoryColor(cat)` / `colorForEngine(id)` / CSS `--cat-*` — never hardcode category hues in components.

## Key files

| Concern | Path |
|---|---|
| Shell + category theme API | `demo-shell/theme/index.ts` |
| Graphite tokens | `demo-shell/theme/graphite.ts` |
| Category map / naming / grouping | `demo-shell/theme/categories.ts` |
| Logos | `demo-shell/theme/brand.ts` + `theme/brand/*.svg` |
| CSS vars + glass | `demo-shell/styles.css` |
| Track auto color/label/category | `demo-shell/session/tracks.ts` |
| Browser grouping + strip labels | `demo-shell/session/session-panel.tsx` |
| Apply theme + logos | `demo-shell/main.tsx`, `demo-shell/app.tsx` |

## Design assets (still on `cursor/ozo-ui-design-8872`, not yet on `dev`)

Implement against (when merged/cherry-picked):

- `architecture/ui-0.4-cockpit.md`
- `architecture/mockups/0.4-cockpit/*`

Do **not** rearrange the approved DualUp / grounded-stack layout; only recolor chrome to graphite + category accents.
