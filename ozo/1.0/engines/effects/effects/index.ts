/** Ported kerek effect defs only (delay, rezer family, dilid stretch). Full rack lives in product Ozo. */
import type { EffectDef } from '../core';
import { DELAY } from '../tape-delay/delay';
import { STRETCH } from '../stretch/dsp/stretch';
import { ANALOGFILTER } from '../analog-filter/analogfilter';
import { DISTORT } from '../analog-filter/distort';
import { DRIVE } from '../analog-filter/drive';
import { DRIVEFILTER } from '../analog-filter/drivefilter';
import { FILTER } from '../analog-filter/filter';
import { OTT } from '../ott/ott';

export const EFFECTS: readonly EffectDef[] = [
  FILTER,
  ANALOGFILTER,
  DRIVE,
  DISTORT,
  DRIVEFILTER,
  DELAY,
  STRETCH,
  OTT,
];

const BY_TYPE = new Map(EFFECTS.map((e) => [e.type, e]));
export const effectByType = (type: string): EffectDef | undefined => BY_TYPE.get(type);
