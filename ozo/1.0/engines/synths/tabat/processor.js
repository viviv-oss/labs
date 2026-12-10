// The wavetable voice's AudioWorklet: one processor per voice, reading tables shared by every processor in the
// audio thread. Plain JavaScript with no imports, because a worklet module is loaded on its own.
// A table arrives once as { type: 'table', id, frames, levels, size, data } on any node's port and is kept for all.
// Each block the voice picks the mip level whose top harmonic stays under Nyquist (see tables.ts), and crossfades
// the two frames nearest the position, reading each with linear interpolation.

const TABLES = new Map();

class WavetableVoice extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 440, minValue: 1, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'position', defaultValue: 0, minValue: -2, maxValue: 3, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.table = o.table || null;
    this.loader = !!o.loader;
    this.phase = Math.random();
    this.ended = false;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'table') { TABLES.set(m.id, m); this.port.postMessage({ type: 'stored', id: m.id }); }
      else if (m.type === 'use') this.table = m.id;
      else if (m.type === 'end') this.ended = true;
    };
  }

  process(_inputs, outputs, params) {
    if (this.ended) return false;
    if (this.loader) return true;
    const out = outputs[0][0];
    const t = TABLES.get(this.table);
    if (!out || !t) return true;
    const freq = params.frequency[0];
    const size = t.size, levels = t.levels, frames = t.frames;
    let level = levels - 1;
    for (let l = 0; l < levels; l++) if (Math.max(1, (size / 4) >> l) * freq < sampleRate / 2) { level = l; break; }
    const x = Math.min(1, Math.max(0, params.position[0])) * (frames - 1);
    const f0 = Math.floor(x), f1 = Math.min(frames - 1, f0 + 1), fr = x - f0;
    const o0 = (f0 * levels + level) * size, o1 = (f1 * levels + level) * size;
    const d = t.data, inc = freq / sampleRate;
    let ph = this.phase;
    for (let i = 0; i < out.length; i++) {
      const p = ph * size, j = Math.floor(p), k = (j + 1) % size, w = p - j;
      const a = d[o0 + j] + (d[o0 + k] - d[o0 + j]) * w;
      const b = d[o1 + j] + (d[o1 + k] - d[o1 + j]) * w;
      out[i] = a + (b - a) * fr;
      ph += inc;
      if (ph >= 1) ph -= 1;
    }
    this.phase = ph;
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

registerProcessor('wavetable-voice', WavetableVoice);
