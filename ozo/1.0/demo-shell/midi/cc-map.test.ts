import { describe, expect, test } from 'bun:test';
import { bindCc, ccForParam, sequentialParamId, unbindParam } from './cc-map';

describe('generic CC map', () => {
  test('bind replaces prior CC for the same param', () => {
    let map = bindCc({}, 14, 'filter.cutoff');
    map = bindCc(map, 15, 'filter.cutoff');
    expect(map['14']).toBeUndefined();
    expect(map['15']).toBe('filter.cutoff');
    expect(ccForParam(map, 'filter.cutoff')).toBe(15);
  });

  test('unbind drops a param', () => {
    const map = unbindParam(bindCc({}, 20, 'amp.attack'), 'amp.attack');
    expect(Object.keys(map)).toHaveLength(0);
  });

  test('sequential skips CC7 and wraps params', () => {
    const ids = ['a', 'b', 'c'];
    expect(sequentialParamId(ids, 7)).toBeNull();
    expect(sequentialParamId(ids, 1)).toBe('a'); // idx 0
    expect(sequentialParamId(ids, 2)).toBe('b'); // idx 1
    expect(sequentialParamId(ids, 8)).toBe('a'); // idx 6 → 0
    expect(sequentialParamId(ids, 9)).toBe('b'); // idx 7 → 1
  });
});
