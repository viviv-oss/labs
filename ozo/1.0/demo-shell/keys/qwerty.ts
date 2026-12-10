/** Computer-keyboard → MIDI note map (labs-native; not a product copy). */
const ROW = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK'];

/** White/black-ish row starting at MIDI `base` (default C3 = 48). */
export function qwertyNote(code: string, base = 48): number | null {
  const i = ROW.indexOf(code);
  return i < 0 ? null : base + i;
}
