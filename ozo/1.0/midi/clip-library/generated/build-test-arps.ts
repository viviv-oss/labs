/**
 * Generate arp shape variants from existing clip-library progressions (test; no drums).
 * From labs/ozo/1.0: `bun midi/clip-library/generated/build-test-arps.ts`
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIP_LIBRARY,
  clipSet,
  entrySeed,
  keyLabel,
} from '../../../../../../theory/src/cliplib.ts';
import { arpeggio, type ArpShape, type ChordSlot } from '../../../../../../theory/src/generate.ts';
import { writeMidi } from '../../../../../../theory/src/midifile.ts';

const here = dirname(fileURLToPath(import.meta.url));
const outRoot = join(here, 'arps');
const shapes: ArpShape[] = ['up', 'down', 'updown', 'skip'];

mkdirSync(outRoot, { recursive: true });

let written = 0;
for (let i = 0; i < Math.min(6, CLIP_LIBRARY.length); i++) {
  const e = CLIP_LIBRARY[i]!;
  const seed = entrySeed(i);
  const set = clipSet({
    key: e.key,
    progression: e.progression,
    sevenths: e.sevenths,
    seed,
  });
  const half = set.plan;
  const slots: ChordSlot[] = half.timeline.map((t) => ({
    pcs: half.chords[t.chord]!.pcs,
    start: t.start,
    beats: t.beats,
  }));

  const keySlug = keyLabel(e.key)
    .toLowerCase()
    .replace(/#/g, '-sharp')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const progSlug = String(e.progression)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const dir = join(outRoot, keySlug, `${String(i + 1).padStart(2, '0')}-${progSlug}`);
  mkdirSync(dir, { recursive: true });

  writeFileSync(join(dir, 'arp.mid'), writeMidi([{ name: 'arp', notes: set.parts.arp }], { bpm: 140 }));
  written++;

  for (const shape of shapes) {
    const notes = arpeggio(slots, { shape, seed: seed ^ (shape.charCodeAt(0) << 3) });
    writeFileSync(
      join(dir, `arp-${shape}.mid`),
      writeMidi([{ name: `arp-${shape}`, notes }], { bpm: 140 }),
    );
    written++;
  }
  console.log(`wrote ${dir}`);
}

console.log(`✓ ${written} midi files in ${outRoot}`);
