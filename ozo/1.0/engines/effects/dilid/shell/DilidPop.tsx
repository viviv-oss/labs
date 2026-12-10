// dilid's pop: the time stretcher and pitch shifter (modules/fx/effects/stretch.ts) on whatever is playing, or on a
// captured buffer. Its three modes (WSOLA, Granular, Smear), a speed/pitch pad, Keep transients, presets, mix. Closing
// the pop takes dilid off the master and stops its buffer. Nothing is on until a click. maia-ui controls only.
import { useState, useSyncExternalStore } from 'react';
import { ComfortControls, Dropzone, Help, PillButton, PrimaryButton, Segmented, Select, Slider, TabPanel, Tabs, Toggle, XYPad } from 'maia-ui';
import { STRETCH_MODES, STRETCH_PRESETS } from '../fx/effects/stretch';
import { pad } from './pad';
import { dilid } from './store';
import './dilid.css';


const useDilid = () => useSyncExternalStore(dilid.subscribe, dilid.get, dilid.get);

function words(v: Record<string, number>): string {
  const pitch = v.pitch ?? 0, st = `${pitch > 0 ? '+' : ''}${pitch.toFixed(1)} st`;
  return Math.round(v.mode ?? 0) === 2 ? `${Math.round(v.smear ?? 16)}× longer · ${st}` : `${(v.speed ?? 1).toFixed(2)}× · ${st}`;
}

export function Body() {
  const s = useDilid();
  const v = s.values;
  const mode = String(Math.round(v.mode ?? 0));
  const smear = mode === '2';
  const held = (v.source ?? 0) >= 0.5;
  const [tab, setTab] = useState<'pad' | 'more'>('pad');
  return (
    <div className="dil-pop">
      <div className="dil-row">
        <Segmented label="Works on" value={s.mode} onChange={(m) => dilid.choose(m)}
          options={[{ value: 'live', label: 'What is playing' }, { value: 'buffer', label: 'A capture' }]} />
        <ComfortControls size="sm" />
      </div>
      {s.mode === 'live' ? (
        <div className="dil-row">
          {s.attached
            ? <PillButton onClick={() => dilid.detachLive()}>Take off the master</PillButton>
            : <PrimaryButton onClick={() => dilid.attachLive()}>Put on the master</PrimaryButton>}
          {s.attached && <PillButton pressed={held} onClick={() => dilid.hold(!held)} title="Freeze the last bars and play those, or go back to the live sound">{held ? 'Back to live' : 'Hold the last bars'}</PillButton>}
        </div>
      ) : (
        <div className="dil-row">
          <PrimaryButton disabled={s.busy} onClick={() => void dilid.fromCapture()}>{s.busy ? 'Taking…' : 'Take the capture buffer'}</PrimaryButton>
          {s.attached && <PillButton onClick={() => dilid.stopBuffer()}>Stop</PillButton>}
        </div>
      )}
      <p className="dil-dim">{s.attached ? <>Playing: <b>{s.source}</b></> : 'Off. Nothing changes until you press a button.'}</p>
      {s.problem && <p className="dil-msg" role="status">{s.problem}</p>}
      {s.mode === 'buffer' && <Dropzone label="Or drop an audio file" accept="audio/*" hint="Decoded here, in memory; never uploaded or saved." onFiles={(f) => { if (f[0]) void dilid.fromFile(f[0]); }} />}
      <Tabs id="dil-tabs" label="dilid" value={tab} wide onChange={setTab} tabs={[{ value: 'pad', label: 'Stretch' }, { value: 'more', label: 'More' }]} />
      <TabPanel id="dil-tabs" value={tab}>
        <div className="bin-tab">
          {tab === 'pad' ? (<>
      <Segmented label="Mode" value={mode} onChange={(m) => dilid.setParam('mode', Number(m))} options={STRETCH_MODES.map((m, i) => ({ value: String(i), label: m }))} />
      <XYPad label={smear ? 'Stretch and pitch' : 'Speed and pitch'} display={words(v)}
        x={smear ? pad.smearFrom(v.smear ?? 16) : pad.speedFrom(v.speed ?? 1)} y={pad.pitchFrom(v.pitch ?? 0)}
        xAxis={smear ? ['8×', '1000×'] : ['¼×', '4×']} yAxis={['-12 st', '+12 st']}
        marks={smear ? [] : [{ id: 'half', label: 'Half time', x: pad.speedFrom(0.5), y: 0.5 }, { id: 'one', label: 'As is', x: 0.5, y: 0.5 }, { id: 'double', label: 'Double', x: pad.speedFrom(2), y: 0.5 }]}
        onChange={(x, y) => { dilid.setParam(smear ? 'smear' : 'speed', smear ? pad.smearTo(x) : pad.speedTo(x)); dilid.setParam('pitch', pad.pitchTo(y)); }} />
      <Toggle label="Keep transients" description={mode === '0' ? 'Drum hits play once and sharp instead of smeared.' : 'Only WSOLA keeps transients.'}
        checked={(v.transients ?? 1) >= 0.5} onChange={(on) => dilid.setParam('transients', on ? 1 : 0)} />
          </>) : (<>
      <Slider label={smear ? 'Window' : 'Grain'} value={v.grain ?? 80} min={10} max={smear ? 4000 : 400} step={1} defaultValue={smear ? 600 : 80} display={`${Math.round(v.grain ?? 80)} ms`} onChange={(g) => dilid.setParam('grain', g)} />
      {mode === '1' && <Slider label="Scatter" value={v.scatter ?? 0} min={0} max={1} step={0.01} defaultValue={0} display={`${Math.round((v.scatter ?? 0) * 100)}%`} onChange={(x) => dilid.setParam('scatter', x)} />}
      <Toggle label="Freeze" description="Hold the sound where it is." checked={(v.freeze ?? 0) >= 0.5} onChange={(on) => dilid.setParam('freeze', on ? 1 : 0)} />
      {s.mode === 'live' && <Slider label="Mix" value={s.mix} min={0} max={1} step={0.01} defaultValue={1} display={`${Math.round(s.mix * 100)}% stretched`} onChange={(m) => dilid.setMix(m)} />}
      <Select label="Preset" value="" options={[{ value: '', label: 'Pick a starting point…' }, ...STRETCH_PRESETS.map((p) => ({ value: p.name, label: p.name }))]} onChange={(n) => dilid.preset(n)} />
      <Slider label="Tempo (for held bars)" value={s.bpm} min={40} max={300} step={1} defaultValue={120} display={`${s.bpm} BPM`} onChange={(b) => dilid.setTempo(b)} />
          </>)}
        </div>
      </TabPanel>
      <Help>A held capture plays about 7 dB under its saved level, fades in, and runs through a safety limiter.</Help>
    </div>
  );
}

export function Strip() {
  const s = useDilid();
  return (
    <span className="dil-strip">
      {s.attached ? <PillButton size="sm" onClick={() => dilid.close()}>Off</PillButton> : <PillButton size="sm" onClick={() => dilid.attachLive()}>On the master</PillButton>}
      <span>{s.attached ? words(s.values) : 'dilid off'}</span>
    </span>
  );
}

export const close = () => dilid.close();
