// Pitch bend for engines built on PolyEngine: the current bend in semitones, and the sounding voices that follow it.
// A voice registers a callback when it starts and drops it when it stops; a wheel move updates every one of them.
// Kept beside PolyEngine (not inside it) so an engine opts in with two lines.
import { clamp } from './types';

export type BendFollower = (semitones: number, t: number) => void;

export class BendGroup {
  /** The wheel, in semitones (-24..24). New voices start at it. */
  semis = 0;
  private followers = new Set<BendFollower>();

  /** Follow the wheel until the returned function is called. */
  follow(fn: BendFollower): () => void {
    this.followers.add(fn);
    return () => { this.followers.delete(fn); };
  }

  set(semitones: number, t: number): void {
    this.semis = clamp(semitones, -24, 24);
    for (const fn of this.followers) fn(this.semis, t);
  }

  /** How many voices follow now (tests). */
  get size(): number { return this.followers.size; }
}
