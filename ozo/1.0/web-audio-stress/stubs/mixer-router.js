// Stub of product ozo modules/bus/router.ts channel chain shape — labs only.
// Product path (read-only reference): input -> mute -> pre -> fader -> pan -> post -> master.
// No product imports; GainNode / OscillatorNode graph only.

const FLOOR_DB = -90;
const RAMP_S = 0.02;

export function dbToGain(db) {
  return db <= FLOOR_DB ? 0 : 10 ** (db / 20);
}

/**
 * One shared AudioContext mixer: N channel strips into master, silent-safe gains.
 * Mirrors Router.channel() mount + fader/pan/mute chain without inserts/devices.
 */
export class MixerRouterStub {
  /**
   * @param {AudioContext} ctx
   * @param {{ channels?: number, connectDestination?: boolean }} [opts]
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.channels = new Map();
    this.master = this.#buildStrip('master', { limiter: true });
    this.master.post.connect(ctx.createGain()); // keep graph live
    this.destinationGain = ctx.createGain();
    this.destinationGain.gain.value = opts.connectDestination === false ? 0 : 0.02; // quiet speakers
    this.master.post.connect(this.destinationGain);
    this.destinationGain.connect(ctx.destination);
    this.voices = [];
    const n = opts.channels ?? 0;
    for (let i = 0; i < n; i++) this.ensureChannel(`ch:${i}`, `Channel ${i}`);
  }

  #buildStrip(id, { limiter = false } = {}) {
    const c = this.ctx;
    const input = c.createGain();
    const mute = c.createGain();
    const pre = c.createGain();
    const fader = c.createGain();
    const pan = c.createStereoPanner();
    const post = c.createGain();
    const meter = c.createAnalyser();
    meter.fftSize = 256;
    fader.gain.value = dbToGain(-12);
    mute.gain.value = 1;
    input.connect(mute).connect(pre).connect(fader).connect(pan);
    if (limiter) {
      const lim = c.createDynamicsCompressor();
      lim.threshold.value = -1;
      lim.knee.value = 0;
      lim.ratio.value = 20;
      lim.attack.value = 0.002;
      lim.release.value = 0.12;
      pan.connect(lim).connect(post);
    } else {
      pan.connect(post);
    }
    post.connect(meter);
    return { id, input, mute, pre, fader, pan, post, meter };
  }

  ensureChannel(id, _name) {
    if (this.channels.has(id)) return this.channels.get(id);
    const strip = this.#buildStrip(id);
    strip.post.connect(this.master.input);
    this.channels.set(id, strip);
    return strip;
  }

  /** Mount a silent-ish oscillator voice on channel i (stress load). */
  mountVoice(channelIndex, freq = 220) {
    const id = `ch:${channelIndex}`;
    const strip = this.ensureChannel(id, `Channel ${channelIndex}`);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    // Very quiet per voice so N=1000 doesn't clip speakers; still exercises the graph.
    g.gain.value = 0.0008;
    osc.type = 'sine';
    osc.frequency.value = freq;
    osc.connect(g).connect(strip.input);
    osc.start();
    const voice = { osc, g, channelIndex, id };
    this.voices.push(voice);
    return voice;
  }

  /** Apply a CC7-like level change with click-free ramp (RAMP_S). */
  setChannelDb(channelIndex, db) {
    const strip = this.channels.get(`ch:${channelIndex}`);
    if (!strip) return;
    const t = this.ctx.currentTime;
    const p = strip.fader.gain;
    const h = p;
    if (typeof h.cancelAndHoldAtTime === 'function') h.cancelAndHoldAtTime(t);
    else {
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
    }
    p.linearRampToValueAtTime(dbToGain(db), t + RAMP_S);
  }

  /** Note-on: brief gain bump on the channel's input path. */
  noteOn(channelIndex, velocity = 100) {
    const strip = this.channels.get(`ch:${channelIndex}`);
    if (!strip) return;
    const t = this.ctx.currentTime;
    const peak = Math.min(1, (velocity / 127) * 0.15);
    const p = strip.mute.gain;
    p.cancelScheduledValues(t);
    p.setValueAtTime(Math.max(p.value, 0.2), t);
    p.linearRampToValueAtTime(peak, t + 0.005);
    p.exponentialRampToValueAtTime(0.001, t + 0.08);
  }

  stopAll() {
    for (const v of this.voices) {
      try {
        v.osc.stop();
        v.osc.disconnect();
        v.g.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.voices = [];
  }

  latencyInfo() {
    const ctx = this.ctx;
    return {
      sampleRate: ctx.sampleRate,
      state: ctx.state,
      baseLatency: typeof ctx.baseLatency === 'number' ? ctx.baseLatency : null,
      outputLatency: typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null,
      currentTime: ctx.currentTime,
      channelCount: this.channels.size,
      voiceCount: this.voices.length,
    };
  }
}
