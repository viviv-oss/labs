import { describe, expect, test } from 'bun:test';
import { MidiPipe } from '../../../midi/pipe/pipe';
import { MidiRing } from '../../../midi/pipe/ring';

/** Shim smoke — full gate suite is midi/pipe/pipe.test.ts */
describe('TEMP midi-pipe shim → durable midi/pipe', () => {
  test('re-exports work', () => {
    const ring = new MidiRing(2);
    const pipe = new MidiPipe(8);
    expect(ring.capacity).toBe(2);
    expect(pipe.injectNoteOn(0, 60, 100)).toBe(true);
    expect(pipe.pump()).toBe(1);
  });
});
