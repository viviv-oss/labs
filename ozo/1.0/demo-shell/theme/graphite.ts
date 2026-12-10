/**
 * Ozo default shell: black & white graphite, semi-translucent panels.
 * No yellow / gold accent — chrome uses ink on field.
 * Aligns with maia-ui / ozo product field·ink·glass tokens (viviv dark ground).
 */

export const GRAPHITE_SHELL = {
  /** Near-black field (maia / ozo `--field`). */
  bg: '#040405',
  bgAlt: '#0c0c0f',
  overlay: '#141418',
  /** Primary ink. */
  fg: '#f6f6f3',
  /** Dim / faint text (graphite midtones). */
  muted: '#9a9a96',
  faint: '#6e6e6a',
  /** Hairline borders — white ink at low alpha. */
  line: 'rgba(246, 246, 243, 0.14)',
  lineStrong: 'rgba(246, 246, 243, 0.22)',
  /** Accent = ink (no hue). */
  accent: '#f6f6f3',
  accentDim: 'rgba(246, 246, 243, 0.55)',
  /** Semi-translucent panels (not too translucent). */
  panel: 'rgba(12, 12, 15, 0.80)',
  panelStrong: 'rgba(12, 12, 15, 0.90)',
  panelSolid: '#0c0c0f',
  /** Comfort defaults matching maia-ui. */
  panelOpacity: '0.80',
  panelOpacityStrong: '0.90',
  blur: '12px',
  /** Session view graphite (Ableton skeleton chrome). */
  svBg: '#0a0a0c',
  svPanel: 'rgba(20, 20, 24, 0.85)',
  svLine: 'rgba(246, 246, 243, 0.14)',
  svMuted: '#9a9a96',
  svTop: 'rgba(8, 8, 10, 0.92)',
  svBrowser: 'rgba(14, 14, 16, 0.88)',
  /** Selection / focus — bright ink, not orange/yellow. */
  focus: '#f6f6f3',
  danger: '#c87878',
  ok: '#8a9a8e',
} as const;

export type GraphiteShell = typeof GRAPHITE_SHELL;

/** CSS custom properties for the graphite shell. */
export function graphiteCssVars(shell: GraphiteShell = GRAPHITE_SHELL): Record<string, string> {
  return {
    '--bg': shell.bg,
    '--bg-alt': shell.bgAlt,
    '--overlay': shell.overlay,
    '--fg': shell.fg,
    '--muted': shell.muted,
    '--faint': shell.faint,
    '--line': shell.line,
    '--line-strong': shell.lineStrong,
    '--accent': shell.accent,
    '--accent-dim': shell.accentDim,
    '--panel': shell.panel,
    '--panel-strong': shell.panelStrong,
    '--panel-solid': shell.panelSolid,
    '--panel-opacity': shell.panelOpacity,
    '--panel-opacity-strong': shell.panelOpacityStrong,
    '--glass': shell.panel,
    '--glass-strong': shell.panelStrong,
    '--blur-glass': `blur(${shell.blur})`,
    '--sv-bg': shell.svBg,
    '--sv-panel': shell.svPanel,
    '--sv-line': shell.svLine,
    '--sv-muted': shell.svMuted,
    '--sv-top': shell.svTop,
    '--sv-browser': shell.svBrowser,
    '--focus': shell.focus,
    '--danger': shell.danger,
    '--ok': shell.ok,
  };
}
