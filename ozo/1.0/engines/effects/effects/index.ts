/** Ported kerek effect defs only (delay, rezer family, dilid stretch). Full rack lives in product Ozo. */
import type { EffectDef } from '../core';
import { DELAY } from '../delay/delay';
import { STRETCH } from '../dilid/dsp/stretch';
import { ANALOGFILTER } from '../rezer/analogfilter';
import { DISTORT } from '../rezer/distort';
import { DRIVE } from '../rezer/drive';
import { DRIVEFILTER } from '../rezer/drivefilter';
import { FILTER } from '../rezer/filter';

export const EFFECTS: readonly EffectDef[] = [
  FILTER,
  ANALOGFILTER,
  DRIVE,
  DISTORT,
  DRIVEFILTER,
  DELAY,
  STRETCH,
];

const BY_TYPE = new Map(EFFECTS.map((e) => [e.type, e]));
export const effectByType = (type: string): EffectDef | undefined => BY_TYPE.get(type);
