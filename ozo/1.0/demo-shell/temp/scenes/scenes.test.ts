import { describe, expect, test } from 'bun:test';
import { ENGINES, INSERTS } from '../../registry';
import { SCENES } from './defs';

const engineIds = new Set(ENGINES.map((e) => e.id));
const insertIds = new Set(INSERTS.map((i) => i.id));

describe('TEMP demo scenes', () => {
  test('every scene names a registry engine', () => {
    for (const s of SCENES) {
      expect(engineIds.has(s.engine), s.id).toBe(true);
    }
  });

  test('inserts (when set) are INSERTS ids', () => {
    for (const s of SCENES) {
      if (s.insert) expect(insertIds.has(s.insert), s.id).toBe(true);
    }
  });

  test('scene ids are unique', () => {
    const ids = SCENES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
