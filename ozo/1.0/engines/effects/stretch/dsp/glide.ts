// A two-stage parameter glide for anything that moves a delay read point (delay time, chorus depth, reverb size).
// A plain one-pole smoother starts moving at full speed the instant a knob turns, so a read point riding it gets a
// kink (a sudden change of playback speed) that clicks on pure tones. Two one-poles in series start from rest and
// settle smoothly, which makes a time change sound like tape speeding up and slowing down instead of a click.
import { smoothCoef } from '../../core';

export class Glide {
  private a: number; private b: number; private target: number; private coef: number;

  /** `ms` is roughly the time to settle (each stage gets half of it). */
  constructor(sampleRate: number, value: number, ms = 200) {
    this.a = value; this.b = value; this.target = value;
    this.coef = smoothCoef(sampleRate, ms / 2);
  }

  set(v: number): void { this.target = v; }
  setNow(v: number): void { this.target = v; this.a = v; this.b = v; }
  next(): number {
    const c = this.coef;
    this.a += (this.target - this.a) * c;
    this.b += (this.a - this.b) * c;
    if (Math.abs(this.target - this.b) < 1e-9 && Math.abs(this.target - this.a) < 1e-9) { this.a = this.target; this.b = this.target; }
    return this.b;
  }
  snap(): void { this.a = this.target; this.b = this.target; }
  get value(): number { return this.b; }
  get goal(): number { return this.target; }
}

/** Linear below 1, then bends smoothly towards 2: keeps feedback loops bounded without touching normal levels. */
export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= 1) return x;
  const over = a - 1;
  const y = 1 + over / (1 + over);
  return x < 0 ? -y : y;
}
