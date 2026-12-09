class BlockMeterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._frames = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    let ss = 0, peak = 0;
    for (let i = 0; i < input.length; i++) {
      const v = input[i];
      ss += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    this._frames++;
    if (this._frames % 4 === 0) {
      this.port.postMessage({
        rms: Math.sqrt(ss / input.length),
        peak,
      });
    }
    return true;
  }
}
registerProcessor("block-meter", BlockMeterProcessor);
