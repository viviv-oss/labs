import { expect, test } from 'bun:test';
import pkg from '../package.json';
import { OZO_SHELL_TITLE, OZO_VERSION } from './version';

test('tab title and header follow ozo/1.0 package.json', () => {
  expect(OZO_VERSION).toBe(pkg.version);
  expect(OZO_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  expect(OZO_SHELL_TITLE).toBe(`ozo ${pkg.version} · demo shell`);
});
