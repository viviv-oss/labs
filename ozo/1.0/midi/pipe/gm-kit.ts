/**
 * GM percussion note set for pipe routing (harness Tama spirit).
 * Self-contained — does not import drum-machine (engines own voice maps).
 */

/** Common GM kit notes used to decide drum vs pitched routing. */
const GM_KIT_NOTES = new Set<number>([
  35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 59, 69, 70,
]);

export function isGmKitNote(note: number): boolean {
  return GM_KIT_NOTES.has(note & 0x7f);
}
