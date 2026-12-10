// The instrument editor: the instrument list (add, copy, remove), the chip's own sound settings for the chosen one,
// and a drawn graph per macro (volume, arpeggio, pitch, width) with loop and release markers. A keyboard under it
// previews notes. Every change is one undoable song edit.
import { BarDraw, MacroGraph, PickList, PillButton, Segmented, Select, Slider, Stepper, TextField, Toggle, TrackerStack } from 'maia-ui';
import { CHIPS } from '../synths/chip/chips';
import { DEFAULT_ENV } from '../synths/chip/sequencer';
import type { Instrument, Macro, Macros, Wave } from '../synths/chip/format';
import { SAMPLE_NAMES } from '../synths/chip/samples';
import { type TrackerSong, hex } from '../synths/chip/song';
import { Piano } from '../keys/Piano';

const KINDS: { id: keyof Macros; label: string; min: number; max: number; bipolar?: boolean; init: number; help: string }[] = [
  { id: 'volume', label: 'Volume', min: 0, max: 15, init: 15, help: '0 to 15 a tick; 15 is full' },
  { id: 'arp', label: 'Arpeggio', min: -12, max: 24, bipolar: true, init: 0, help: 'semitones from the note, a tick each' },
  { id: 'pitch', label: 'Pitch', min: -32, max: 32, bipolar: true, init: 0, help: 'bend in 1/16 semitone a tick, adding up' },
  { id: 'duty', label: 'Width', min: 0, max: 255, init: 128, help: 'pulse width in Pxx units: 32 = 12.5%, 128 = 50%' },
];
const NONE = new Set<number>();

export function InstrumentEditor({ song, inst, onInst, edit, preview, held }: {
  song: TrackerSong; inst: number; onInst: (n: number) => void;
  edit: (f: (s: TrackerSong) => TrackerSong) => void;
  preview: (note: number, on: boolean) => void; held: ReadonlySet<number>;
}) {
  const chip = CHIPS[song.chip];
  const i = song.instruments[inst - 1];
  const waves = [...new Set(chip.channels.flatMap((c) => c.waves))] as Wave[];
  const set = (patch: Partial<Instrument>) => edit((s) => ({ ...s, instruments: s.instruments.map((x, n) => (n === inst - 1 ? { ...x, ...patch } : x)) }));
  const setMacro = (k: keyof Macros, m: Macro | undefined) => {
    if (!i) return;
    const macros = { ...(i.macros ?? {}) };
    if (m) macros[k] = m; else delete macros[k];
    set({ macros: Object.keys(macros).length ? macros : undefined });
  };
  const add = () => edit((s) => ({ ...s, instruments: [...s.instruments, { name: `Instrument ${hex(s.instruments.length + 1)}`, wave: waves[0]! }] }));
  const copy = () => i && edit((s) => ({ ...s, instruments: [...s.instruments, structuredClone({ ...i, name: `${i.name} copy` })] }));
  const remove = () => {
    if (!i || song.instruments.length <= 1) return;
    // Removing renumbers nothing: the slot becomes a quiet copy of the first, so cells keep their numbers.
    if (inst === song.instruments.length) { edit((s) => ({ ...s, instruments: s.instruments.slice(0, -1) })); onInst(inst - 1); }
    else set({ ...song.instruments[0]!, name: '(unused)', volume: 0 });
  };
  const env = i?.env ?? DEFAULT_ENV;
  const samples = [...SAMPLE_NAMES, ...(song.samples ?? []).map((s) => s.name)];

  return (
    <div className="pipip-inst">
      <div className="pipip-inst-list">
        <PickList label="Instruments" value={String(inst)} onPick={(id) => onInst(Number(id))}
          items={song.instruments.map((x, n) => ({ id: String(n + 1), label: `${hex(n + 1)} ${x.name}`, text: x.name, meta: x.wave }))} />
        <div className="pipip-row">
          <PillButton size="sm" onClick={add}>Add</PillButton>
          <PillButton size="sm" onClick={copy} disabled={!i}>Copy</PillButton>
          <PillButton size="sm" danger onClick={remove} disabled={song.instruments.length <= 1}>Remove</PillButton>
        </div>
      </div>
      {i ? (
        <TrackerStack className="pipip-inst-body">
          <div className="pipip-row">
            <TextField label="Name" value={i.name} onChange={(name) => set({ name })} />
            <Select label="Wave" layout="stack" value={i.wave} options={waves.map((w) => ({ value: w, label: w }))} onChange={(w) => set({ wave: w as Wave, ...(w === 'wave' && !i.table ? { table: Array.from({ length: 32 }, (_, k) => (k < 16 ? k : 31 - k)) } : {}), ...(w === 'sample' && !i.sample ? { sample: 'organ' } : {}) })} />
            {i.wave === 'noise' && <Segmented label="Noise" value={i.noise ?? 'long'} onChange={(n) => set({ noise: n as 'long' | 'short' })} options={[{ value: 'long', label: 'Long (hiss)' }, { value: 'short', label: 'Short (metal)' }]} />}
            {i.wave === 'sample' && <Select label="Sample" layout="stack" value={i.sample ?? ''} options={samples.map((s) => ({ value: s, label: s }))} onChange={(sample) => set({ sample })} />}
          </div>
          <div className="pipip-sliders">
            <Slider label="Volume" min={0} max={1} step={0.01} value={i.volume ?? 1} display={`${Math.round((i.volume ?? 1) * 100)}%`} onChange={(volume) => set({ volume })} defaultValue={1} />
            {i.wave === 'pulse' && (chip.dutySteps.length
              ? <Segmented label="Width" value={String(i.duty ?? 0.5)} onChange={(d) => set({ duty: Number(d) })} options={chip.dutySteps.map((d) => ({ value: String(d), label: `${d * 100}%` }))} />
              : <Slider label="Width" min={0.03} max={0.97} step={0.01} value={i.duty ?? 0.5} display={`${Math.round((i.duty ?? 0.5) * 100)}%`} onChange={(duty) => set({ duty })} defaultValue={0.5} />)}
            {i.wave === 'pulse' && <Slider label="PWM rate" min={0} max={8} step={0.1} value={i.pwm?.rate ?? 0} display={`${(i.pwm?.rate ?? 0).toFixed(1)} Hz`} onChange={(rate) => set({ pwm: rate ? { rate, depth: i.pwm?.depth ?? 0.2 } : undefined })} defaultValue={0} />}
            {i.wave === 'pulse' && i.pwm && <Slider label="PWM depth" min={0} max={0.45} step={0.01} value={i.pwm.depth} onChange={(depth) => set({ pwm: { rate: i.pwm!.rate, depth } })} defaultValue={0.2} />}
            <Slider label="Attack" min={0} max={1} step={0.001} value={env.attack} display={`${Math.round(env.attack * 1000)} ms`} onChange={(attack) => set({ env: { ...env, attack } })} defaultValue={DEFAULT_ENV.attack} />
            <Slider label="Decay" min={0} max={2} step={0.01} value={env.decay} display={`${Math.round(env.decay * 1000)} ms`} onChange={(decay) => set({ env: { ...env, decay } })} defaultValue={DEFAULT_ENV.decay} />
            <Slider label="Sustain" min={0} max={1} step={0.01} value={env.sustain} display={`${Math.round(env.sustain * 100)}%`} onChange={(sustain) => set({ env: { ...env, sustain } })} defaultValue={DEFAULT_ENV.sustain} />
            <Slider label="Release" min={0} max={2} step={0.01} value={env.release} display={`${Math.round(env.release * 1000)} ms`} onChange={(release) => set({ env: { ...env, release } })} defaultValue={DEFAULT_ENV.release} />
            <Slider label="Sweep" min={-4} max={4} step={0.1} value={i.sweep ?? 0} display={`${(i.sweep ?? 0).toFixed(1)} st/tick`} onChange={(sweep) => set({ sweep: sweep || undefined })} defaultValue={0} />
            {chip.filter && <Slider label="Filter cutoff" min={60} max={18000} step={10} value={i.filter?.cutoff ?? 18000} display={`${Math.round(i.filter?.cutoff ?? 18000)} Hz`} onChange={(cutoff) => set({ filter: { cutoff, res: i.filter?.res ?? 0 } })} defaultValue={18000} />}
            {chip.filter && i.filter && <Slider label="Resonance" min={0} max={1} step={0.01} value={i.filter.res} onChange={(res) => set({ filter: { cutoff: i.filter!.cutoff, res } })} defaultValue={0} />}
          </div>
          {chip.filter && (
            <div className="pipip-row">
              <Toggle label="Ring" description="Ring-modulate from the previous voice" checked={!!i.ring} onChange={(ring) => set({ ring })} />
              <Toggle label="Sync" description="Hard-sync to the previous voice" checked={!!i.sync} onChange={(sync) => set({ sync })} />
              <Toggle label="Filter" description="The resonant low-pass" checked={!!i.filter} onChange={(on) => set({ filter: on ? { cutoff: 2000, res: 0.3 } : undefined })} />
            </div>
          )}
          {i.wave === 'wave' && (
            <BarDraw label="Wave table" values={(i.table ?? []).map((v) => v / 15)} step={1 / 15} format={(v) => String(Math.round(v * 15))}
              onChange={(vals) => set({ table: vals.map((v) => Math.round(v * 15)) })} height={96} />
          )}
          <div className="pipip-macros">
            {KINDS.map((k) => {
              const m = i.macros?.[k.id];
              return (
                <div key={k.id} className="pipip-macro">
                  <div className="pipip-row">
                    <Toggle label={`${k.label} macro`} description={k.help} checked={!!m} onChange={(on) => setMacro(k.id, on ? { values: Array(8).fill(k.init) } : undefined)} />
                    {m && <Stepper label="Steps" value={m.values.length} min={1} max={64} onChange={(n) => setMacro(k.id, { ...m, values: Array.from({ length: n }, (_, j) => m.values[j] ?? m.values[m.values.length - 1] ?? k.init), loop: m.loop !== undefined && m.loop < n ? m.loop : undefined, release: m.release !== undefined && m.release < n ? m.release : undefined })} />}
                  </div>
                  {m && (
                    <MacroGraph label={`${k.label} macro`} values={m.values} min={k.min} max={k.max} bipolar={k.bipolar}
                      loop={m.loop ?? null} release={m.release ?? null}
                      onCommit={(values) => setMacro(k.id, { ...m, values })}
                      onLoop={(loop) => setMacro(k.id, { ...m, loop: loop ?? undefined })}
                      onRelease={(release) => setMacro(k.id, { ...m, release: release ?? undefined })} height={110} />
                  )}
                </div>
              );
            })}
          </div>
          <section aria-label="Preview keyboard" className="pipip-preview">
            <Piano low={48} high={84} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => preview(n, true)} onUp={(n) => preview(n, false)} />
          </section>
        </TrackerStack>
      ) : null}
    </div>
  );
}
