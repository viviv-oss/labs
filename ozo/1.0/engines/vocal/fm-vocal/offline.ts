/** RBJ biquad used by vovov-offline bus filters (extracted from ozo-fm offline.ts; no song renderer). */

export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(type: 'lowpass' | 'highpass' | 'highshelf', f: number, sr: number, q = 0.707, gainDb = 0) {
    const w = (2 * Math.PI * f) / sr,
      cw = Math.cos(w),
      sw = Math.sin(w),
      A = 10 ** (gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'highshelf') {
      const al = (sw / 2) * Math.sqrt(2),
        sa = 2 * Math.sqrt(A) * al;
      b0 = A * (A + 1 + (A - 1) * cw + sa);
      b1 = -2 * A * (A - 1 + (A + 1) * cw);
      b2 = A * (A + 1 + (A - 1) * cw - sa);
      a0 = A + 1 - (A - 1) * cw + sa;
      a1 = 2 * (A - 1 - (A + 1) * cw);
      a2 = A + 1 - (A - 1) * cw - sa;
    } else {
      const al = sw / (2 * q);
      if (type === 'lowpass') {
        b0 = (1 - cw) / 2;
        b1 = 1 - cw;
        b2 = (1 - cw) / 2;
      } else {
        b0 = (1 + cw) / 2;
        b1 = -(1 + cw);
        b2 = (1 + cw) / 2;
      }
      a0 = 1 + al;
      a1 = -2 * cw;
      a2 = 1 - al;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}
