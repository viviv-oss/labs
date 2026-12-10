import { expect, test } from 'bun:test';
import { BAR_SIXTEENTHS, oneBarQuantizer } from './quantize';

const q = oneBarQuantizer();

test('1 bar is 16 sixteenths', () => {
  expect(BAR_SIXTEENTHS).toBe(16);
});

test('idle clock and the downbeat fire now', () => {
  expect(q.decide({ running: false, step: 0 })).toBe('now');
  expect(q.decide({ running: false, step: 7 })).toBe('now');
  expect(q.decide({ running: true, step: 0 })).toBe('now');
});

test('a running clock mid-bar arms until the downbeat', () => {
  expect(q.decide({ running: true, step: 1 })).toBe('arm');
  expect(q.decide({ running: true, step: 15 })).toBe('arm');
  const from15 = q.advance(15);
  expect(from15).toEqual({ step: 0, boundary: true });
  const from0 = q.advance(0);
  expect(from0).toEqual({ step: 1, boundary: false });
});
