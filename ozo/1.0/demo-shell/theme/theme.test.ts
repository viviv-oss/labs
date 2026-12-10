import { describe, expect, test } from 'bun:test';
import {
  GRAPHITE_CATEGORY_COLORS,
  GRAPHITE_SHELL,
  TRACK_CATEGORIES,
  autoTrackLabel,
  categoryColor,
  categoryForEngine,
  colorForEngine,
  defaultNameForEngine,
  groupByCategory,
  listCategoryThemes,
  registerCategoryTheme,
  setActiveCategoryTheme,
  themeCssVars,
} from './index';

describe('graphite shell', () => {
  test('has no yellow/gold accent', () => {
    expect(GRAPHITE_SHELL.accent.toLowerCase()).not.toMatch(/c4a35a|ffb060|ff8c00|ffd|ffe|yellow/);
    expect(GRAPHITE_SHELL.accent).toBe('#f6f6f3');
    expect(GRAPHITE_SHELL.panel).toMatch(/^rgba\(12, 12, 15, 0\.80\)$/);
  });

  test('themeCssVars exposes glass + category tokens', () => {
    const vars = themeCssVars();
    expect(vars['--glass']).toBe(GRAPHITE_SHELL.panel);
    expect(vars['--cat-bass']).toBe(GRAPHITE_CATEGORY_COLORS.bass);
    expect(vars['--accent']).toBe('#f6f6f3');
  });
});

describe('category theming', () => {
  test('engine → category map', () => {
    expect(categoryForEngine('bassline')).toBe('bass');
    expect(categoryForEngine('drum-machine')).toBe('drums');
    expect(categoryForEngine('wavetable-synth')).toBe('pad');
    expect(categoryForEngine('formant-synth')).toBe('vocal');
    expect(categoryForEngine('tape-delay')).toBe('fx');
    expect(categoryForEngine('unknown-widget')).toBe('other');
  });

  test('category colors are stable muted hexes (no neon yellow)', () => {
    for (const cat of TRACK_CATEGORIES) {
      const c = GRAPHITE_CATEGORY_COLORS[cat];
      expect(c).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(c.toLowerCase()).not.toBe('#c4a35a');
      expect(c.toLowerCase()).not.toMatch(/^#ff/);
    }
    expect(colorForEngine('bassline')).toBe(GRAPHITE_CATEGORY_COLORS.bass);
  });

  test('auto naming / labeling', () => {
    expect(defaultNameForEngine('bassline')).toBe('Bass');
    expect(defaultNameForEngine('drum-machine')).toBe('Drums');
    expect(autoTrackLabel(1, 'bassline')).toBe('1 Bass');
    expect(autoTrackLabel(3, 'wavetable-synth', 'Wave')).toBe('3 Wave');
  });

  test('groupByCategory preserves category order', () => {
    const groups = groupByCategory([
      { engineId: 'formant-synth' },
      { engineId: 'bassline' },
      { engineId: 'drum-machine' },
      { engineId: 'bassline' },
    ]);
    expect(groups.map((g) => g.category)).toEqual(['drums', 'bass', 'vocal']);
    expect(groups.find((g) => g.category === 'bass')!.items.length).toBe(2);
  });

  test('registerCategoryTheme extends the theme system', () => {
    registerCategoryTheme('test-dusk', {
      drums: '#aaa090',
      bass: '#708090',
      melody: '#808090',
      pad: '#709080',
      vocal: '#908070',
      fx: '#787888',
      other: '#808080',
    });
    expect(listCategoryThemes()).toContain('test-dusk');
    setActiveCategoryTheme('test-dusk');
    expect(categoryColor('bass')).toBe('#708090');
    setActiveCategoryTheme('graphite');
    expect(categoryColor('bass')).toBe(GRAPHITE_CATEGORY_COLORS.bass);
  });
});
