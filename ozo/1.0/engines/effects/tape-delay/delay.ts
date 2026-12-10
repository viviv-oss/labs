// Stereo delay: free time in ms or synced to the tempo, the right side offset from the left, ping-pong, feedback up to
// 100% with a low cut, damping (a low-pass), a DC blocker and a soft clipper inside the loop, and tape wobble (slow
// wow plus faster flutter) moving the read point. Time changes glide like tape (two-stage glide on the read point),
// so turning the time knob bends the pitch instead of clicking. Output is fully wet (echoes only).
import { type EffectDef, type EffectDsp, DcBlock, DelayLine, OnePole, type ParamSpec, SYNC_DIVISIONS, SYNC_LABELS, Smoother, flush, smoothers, snapAll } from '../core';
import { Glide, softClip } from './glide';

export const DELAY_SYNC = ['Off', ...SYNC_LABELS] as const;

export const DELAY_PARAMS: readonly ParamSpec[] = [
  { id: 'time', label: 'Time', group: 'Delay', min: 1, max: 2000, step: 0.1, default: 375, unit: 'ms', curve: 'log' },
  { id: 'sync', label: 'Sync', group: 'Delay', min: 0, max: DELAY_SYNC.length - 1, step: 1, default: 0, options: DELAY_SYNC },
  { id: 'offset', label: 'Right offset', group: 'Delay', min: -50, max: 50, step: 0.1, default: 0, unit: '%' },
  { id: 'pingpong', label: 'Ping-pong', group: 'Delay', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'feedback', label: 'Feedback', group: 'Feedback', min: 0, max: 1, step: 0.01, default: 0.4 },
  { id: 'lowcut', label: 'Low cut', group: 'Feedback', min: 20, max: 2000, step: 1, default: 80, unit: 'Hz', curve: 'log' },
  { id: 'damp', label: 'Damping', group: 'Feedback', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'wow', label: 'Wow', group: 'Tape', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'flutter', label: 'Flutter', group: 'Tape', min: 0, max: 1, step: 0.01, default: 0 },
];

/** Longest delay either side can reach (1 bar at 40 BPM is 6 s); times beyond are clamped. */
const MAX_S = 6;
/** Damping 0..1 maps the loop low-pass from 18 kHz down to 1 kHz (log). */
const dampHz = (d: number): number => 18000 * (1000 / 18000) ** d;
/** Wow: about 0.6 Hz and up to 4 ms; flutter: about 7 Hz and up to 0.25 ms (depths at 1). */
const WOW_HZ = 0.63, WOW_MS = 4, FLUT_HZ = 7.3, FLUT_MS = 0.25;
const TAU = 2 * Math.PI;

class DelayDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private bpm = 120;
  private lineL: DelayLine; private lineR: DelayLine;
  private tL: Glide; private tR: Glide;
  private hpL: OnePole; private hpR: OnePole; private lpL: OnePole; private lpR: OnePole;
  private dcL: DcBlock; private dcR: DcBlock;
  private wowPh = 0; private flutPh = 0; private wowPh2 = 0.37;
  private readonly sr: number; private readonly maxSamples: number;

  constructor(sr: number) {
    this.sr = sr;
    this.s = smoothers(sr, DELAY_PARAMS);
    this.s.pingpong!.setTime(sr, 60);
    this.s.lowcut!.setTime(sr, 60); this.s.damp!.setTime(sr, 60);
    this.maxSamples = Math.ceil(MAX_S * sr);
    this.lineL = new DelayLine(this.maxSamples + 64); this.lineR = new DelayLine(this.maxSamples + 64);
    // Tape glide: about 300 ms to settle.
    this.tL = new Glide(sr, 375, 300); this.tR = new Glide(sr, 375, 300);
    this.hpL = new OnePole(sr, 80); this.hpR = new OnePole(sr, 80);
    this.lpL = new OnePole(sr, dampHz(0.3)); this.lpR = new OnePole(sr, dampHz(0.3));
    this.dcL = new DcBlock(sr); this.dcR = new DcBlock(sr);
    this.retime();
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'time' || id === 'sync' || id === 'offset') this.retime();
  }

  setTempo(bpm: number): void { if (bpm > 0 && Number.isFinite(bpm)) { this.bpm = bpm; this.retime(); } }

  /** The left time in ms from time or sync, and the right time from the offset; both glide to their targets. */
  private retime(): void {
    const sync = Math.round(this.s.sync!.goal);
    const left = sync > 0 ? SYNC_DIVISIONS[sync - 1]!.beats * 60000 / this.bpm : this.s.time!.goal;
    const right = left * (1 + this.s.offset!.goal / 100);
    const cap = (MAX_S * 1000);
    this.tL.set(Math.min(cap, left)); this.tR.set(Math.min(cap, right));
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s, sr = this.sr, msToS = sr / 1000;
    const fb = s.feedback!, pp = s.pingpong!, wow = s.wow!, flut = s.flutter!, lc = s.lowcut!, dp = s.damp!;
    // Filter cutoffs follow their smoothers sample by sample while they move, and cost nothing once settled.
    const moving = !lc.settled || !dp.settled;
    const wowInc = WOW_HZ / sr, flutInc = FLUT_HZ / sr;
    const minD = 2, maxD = this.maxSamples;
    for (let i = 0; i < n; i++) {
      const g = fb.next(), p = pp.next(), w = wow.next() * WOW_MS, f = flut.next() * FLUT_MS;
      if (moving) {
        const hz = lc.next(), lpHz = dampHz(dp.next());
        this.hpL.setHz(hz); this.hpR.setHz(hz); this.lpL.setHz(lpHz); this.lpR.setHz(lpHz);
      }
      // Wow (two slow sines for an irregular drift) and flutter; never pushes the read point earlier than "now".
      const wob = w * (0.5 + 0.35 * Math.sin(TAU * this.wowPh) + 0.15 * Math.sin(TAU * this.wowPh2)) + f * (0.5 + 0.5 * Math.sin(TAU * this.flutPh));
      const wobR = w * (0.5 + 0.35 * Math.sin(TAU * (this.wowPh + 0.21)) + 0.15 * Math.sin(TAU * this.wowPh2)) + f * (0.5 + 0.5 * Math.sin(TAU * (this.flutPh + 0.33)));
      const dl = Math.min(maxD, Math.max(minD, (this.tL.next() + wob) * msToS));
      const dr = Math.min(maxD, Math.max(minD, (this.tR.next() + wobR) * msToS));
      const outL = this.lineL.readCubic(dl), outR = this.lineR.readCubic(dr);

      // The loop: low cut, damping, DC blocker; ping-pong crosses the sides (and sends the input in on the left only).
      const loopL = this.dcL.run(this.lpL.lp(this.hpL.hp(outL)));
      const loopR = this.dcR.run(this.lpR.lp(this.hpR.hp(outR)));
      const xl = l[i]!, xr = r[i]!, mono = 0.5 * (xl + xr);
      const inL = xl + (mono - xl) * p, inR = xr * (1 - p);
      const backL = loopL + (loopR - loopL) * p, backR = loopR + (loopL - loopR) * p;
      this.lineL.write(flush(softClip(inL + g * backL)));
      this.lineR.write(flush(softClip(inR + g * backR)));
      l[i] = outL; r[i] = outR;

      this.wowPh += wowInc; if (this.wowPh >= 1) this.wowPh -= 1;
      this.wowPh2 += wowInc * 0.41; if (this.wowPh2 >= 1) this.wowPh2 -= 1;
      this.flutPh += flutInc; if (this.flutPh >= 1) this.flutPh -= 1;
    }
  }

  snap(): void {
    snapAll(this.s); this.retime(); this.tL.snap(); this.tR.snap();
    this.hpL.setHz(this.s.lowcut!.value); this.hpR.setHz(this.s.lowcut!.value);
    this.lpL.setHz(dampHz(this.s.damp!.value)); this.lpR.setHz(dampHz(this.s.damp!.value));
  }

  reset(): void {
    this.lineL.clear(); this.lineR.clear();
    this.hpL.clear(); this.hpR.clear(); this.lpL.clear(); this.lpR.clear(); this.dcL.clear(); this.dcR.clear();
    this.wowPh = 0; this.flutPh = 0; this.wowPh2 = 0.37;
  }
}

export const DELAY: EffectDef = {
  type: 'delay', name: 'Delay', line: 'Stereo delay: ms or synced, ping-pong, filtered feedback to 100%, tape wobble.',
  params: DELAY_PARAMS, tail: 20, create: (sr) => new DelayDsp(sr),
};
