import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mixToBus, wetDry, blockMeter } from "./mix.js";

describe("mixToBus", () => {
  it("sums planar channels with gains", () => {
    const frames = 4;
    const channels = 2;
    const inputs = new Float32Array([
      1, 1, 1, 1,
      1, 1, 1, 1,
    ]);
    const gains = new Float32Array([0.5, 0.5]);
    const out = mixToBus(inputs, gains, frames, channels);
    assert.deepEqual([...out], [1, 1, 1, 1]);
  });
});

describe("wetDry", () => {
  it("is dry at mix 0 and wet at mix 1", () => {
    const dry = new Float32Array([1, 1]);
    const wet = new Float32Array([0, 0]);
    assert.deepEqual([...wetDry(dry, wet, 0)], [1, 1]);
    assert.deepEqual([...wetDry(dry, wet, 1)], [0, 0]);
  });
});

describe("blockMeter", () => {
  it("reports zero for silence", () => {
    const m = blockMeter(new Float32Array(64));
    assert.equal(m.rms, 0);
    assert.equal(m.peak, 0);
  });
});
