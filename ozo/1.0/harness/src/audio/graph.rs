//! Hybrid Ableton/Logic-style graph: source → bus* → master, with returns.

use crate::fx::{Gain, Passthrough, WetDry};
use crate::instruments::{SourceInstrument, Tama, WavetableVoice};
use crate::midi::{MidiEvent, MidiKind, MidiRing};
use crate::metrics::Metrics;
use crate::track::{Track, TrackType};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

/// Legacy per-voice sine (used when no product instruments requested).
struct SineVoice {
    phase: f64,
    freq: f64,
    amp: f32,
    target_amp: f32,
    midi_channel: u16,
}

impl SineVoice {
    fn new(midi_channel: u16, base_hz: f64) -> Self {
        Self {
            phase: 0.0,
            freq: base_hz,
            amp: 0.0,
            target_amp: 0.0,
            midi_channel,
        }
    }
}

/// How sources are built for a stress / idle graph.
#[derive(Clone, Debug)]
pub struct GraphPlan {
    pub tama: bool,
    pub wavetable_count: u32,
    /// Fallback sine-stress: instruments × audio_channels.
    pub instruments: u32,
    pub audio_channels: u32,
    pub midi_channels: u32,
}

impl GraphPlan {
    pub fn source_count(&self) -> u32 {
        if self.tama || self.wavetable_count > 0 {
            (if self.tama { 1 } else { 0 }) + self.wavetable_count
        } else {
            self.instruments.max(1) * self.audio_channels.max(1)
        }
    }

    pub fn uses_product_instruments(&self) -> bool {
        self.tama || self.wavetable_count > 0
    }
}

pub struct Graph {
    pub tracks: Vec<Track>,
    /// Product / MVP instruments on source tracks (parallel to source order).
    sources: Vec<SourceInstrument>,
    /// Legacy sine voices when not using product instruments.
    sine_voices: Vec<SineVoice>,
    /// MIDI channel each source listens on (same length as sources or sine_voices).
    source_midi_ch: Vec<u16>,
    sample_rate: f64,
    channels: usize,
    scratch: Vec<Vec<f32>>,
    /// Track indices in the order they are mixed.
    route_order: Vec<usize>,
    master_id: u32,
    bus_id: u32,
    midi: MidiRing,
    metrics: Arc<Metrics>,
    origin: Instant,
    pub running: Arc<AtomicBool>,
    /// Live activity counters for the dashboard.
    pub active_voices: Arc<AtomicU32>,
    pub active_channels: Arc<AtomicU32>,
    plan: GraphPlan,
}

impl Graph {
    pub fn build(
        sample_rate: u32,
        out_channels: usize,
        plan: GraphPlan,
        midi: MidiRing,
        metrics: Arc<Metrics>,
        origin: Instant,
    ) -> Self {
        let mut tracks = Vec::new();
        let mut next_id = 0u32;

        let master_id = next_id;
        tracks.push(Track::master(master_id));
        next_id += 1;

        let bus_id = next_id;
        let mut bus = Track::bus(bus_id, "mix-bus", true);
        bus.push_insert(Box::new(Gain::new(0.9)));
        bus.push_insert(Box::new(Passthrough));
        bus.sends.push((master_id, 1.0));
        tracks.push(bus);
        next_id += 1;

        let return_id = next_id;
        let mut ret = Track::return_track(return_id, "room");
        ret.push_insert(Box::new(WetDry::new(0.35)));
        ret.sends.push((master_id, 0.4));
        tracks.push(ret);
        next_id += 1;

        let mut sources = Vec::new();
        let mut sine_voices = Vec::new();
        let mut source_midi_ch = Vec::new();
        let midi_ch_count = plan.midi_channels.max(1);

        if plan.uses_product_instruments() {
            if plan.tama {
                let id = next_id;
                next_id += 1;
                let mut src = Track::source(id, "tama");
                src.gain = 0.85;
                src.sends.push((bus_id, 1.0));
                src.sends.push((return_id, 0.15));
                tracks.push(src);
                // Channel 9 (0-based) = GM drums; also accepts any drum notes on any ch via GM map.
                source_midi_ch.push(9);
                sources.push(SourceInstrument::Tama(Tama::new(sample_rate as f32)));
            }
            for i in 0..plan.wavetable_count {
                let id = next_id;
                next_id += 1;
                let name = format!("wavetable-{i}");
                let mut src = Track::source(id, name);
                let n = plan.wavetable_count.max(1) as f32;
                src.gain = 0.55 / n.sqrt();
                src.sends.push((bus_id, 1.0));
                src.sends.push((return_id, 0.2));
                tracks.push(src);
                let ch = (i % midi_ch_count) as u16;
                source_midi_ch.push(ch);
                sources.push(SourceInstrument::Wavetable(WavetableVoice::new(
                    sample_rate as f32,
                    i,
                )));
            }
        } else {
            for inst in 0..plan.instruments.max(1) {
                for ch in 0..plan.audio_channels.max(1) {
                    let id = next_id;
                    next_id += 1;
                    let name = format!("src-i{inst}-c{ch}");
                    let mut src = Track::source(id, name);
                    src.gain = 0.15 / ((plan.audio_channels as f32).sqrt().max(1.0));
                    src.sends.push((bus_id, 1.0));
                    src.sends.push((return_id, 0.2));
                    tracks.push(src);

                    let midi_ch = ((inst * plan.audio_channels + ch) % midi_ch_count) as u16;
                    let base =
                        110.0 * (1.0 + (ch % 12) as f64 / 12.0) * (1.0 + inst as f64 * 0.01);
                    source_midi_ch.push(midi_ch);
                    sine_voices.push(SineVoice::new(midi_ch, base));
                }
            }
        }

        let n_tracks = tracks.len();
        let mut graph = Self {
            tracks,
            sources,
            sine_voices,
            source_midi_ch,
            sample_rate: sample_rate as f64,
            channels: out_channels.max(1),
            scratch: (0..n_tracks).map(|_| Vec::new()).collect(),
            route_order: Vec::new(),
            master_id,
            bus_id,
            midi,
            metrics,
            origin,
            running: Arc::new(AtomicBool::new(true)),
            active_voices: Arc::new(AtomicU32::new(0)),
            active_channels: Arc::new(AtomicU32::new(0)),
            plan,
        };
        graph.rebuild_route_order();
        graph
    }

    /// Backward-compatible stress builder (sine voices).
    pub fn build_stress(
        sample_rate: u32,
        out_channels: usize,
        instruments: u32,
        audio_channels: u32,
        midi_channels: u32,
        midi: MidiRing,
        metrics: Arc<Metrics>,
        origin: Instant,
    ) -> Self {
        Self::build(
            sample_rate,
            out_channels,
            GraphPlan {
                tama: false,
                wavetable_count: 0,
                instruments,
                audio_channels,
                midi_channels,
            },
            midi,
            metrics,
            origin,
        )
    }

    pub fn set_channels(&mut self, channels: usize) {
        self.channels = channels.max(1);
    }

    pub fn channels(&self) -> usize {
        self.channels
    }

    pub fn plan(&self) -> &GraphPlan {
        &self.plan
    }

    pub fn summary(&self) -> String {
        let mut lines = Vec::new();
        let voice_n = if self.plan.uses_product_instruments() {
            self.sources.len()
        } else {
            self.sine_voices.len()
        };
        lines.push(format!(
            "graph: {} tracks, {} sources, sr={:.0}, ch={}  (tama={} wt={})",
            self.tracks.len(),
            voice_n,
            self.sample_rate,
            self.channels,
            self.plan.tama,
            self.plan.wavetable_count
        ));
        let show = if self.tracks.len() > 12 {
            let mut idxs: Vec<usize> = self
                .tracks
                .iter()
                .enumerate()
                .filter(|(_, t)| t.kind != TrackType::Source)
                .map(|(i, _)| i)
                .collect();
            idxs.extend(
                self.tracks
                    .iter()
                    .enumerate()
                    .filter(|(_, t)| t.kind == TrackType::Source)
                    .map(|(i, _)| i)
                    .take(4),
            );
            idxs
        } else {
            (0..self.tracks.len()).collect()
        };
        for i in show {
            let t = &self.tracks[i];
            let lock = if t.kind == TrackType::Bus {
                format!(" lock={}", t.lock)
            } else {
                String::new()
            };
            let fx: Vec<_> = t.inserts.iter().map(|e| e.name()).collect();
            lines.push(format!(
                "  [{:>3}] {:<8} {}{} inserts={:?} sends={:?}",
                t.id, t.kind, t.name, lock, fx, t.sends
            ));
        }
        if self.tracks.len() > 12 {
            let n_src = self
                .tracks
                .iter()
                .filter(|t| t.kind == TrackType::Source)
                .count();
            lines.push(format!(
                "  … +{} more source tracks",
                n_src.saturating_sub(4)
            ));
        }
        lines.join("\n")
    }

    fn apply_midi(&mut self, now_ns: u64) -> u64 {
        let mut n = 0u64;
        let mut touched = [false; 64];
        while let Some(ev) = self.midi.try_pop() {
            n += 1;
            let latency = now_ns.saturating_sub(ev.enqueued_at_ns);
            self.metrics.record_midi_latency_ns(latency);
            if (ev.channel as usize) < touched.len() {
                touched[ev.channel as usize] = true;
            }
            self.handle_midi(ev);
        }
        let active_ch = touched.iter().filter(|&&t| t).count() as u32;
        // sticky-ish: keep last non-zero for dashboard smoothness
        if active_ch > 0 {
            self.active_channels.store(active_ch, Ordering::Relaxed);
        }
        n
    }

    fn handle_midi(&mut self, ev: MidiEvent) {
        if self.plan.uses_product_instruments() {
            for (i, src) in self.sources.iter_mut().enumerate() {
                let listen = self.source_midi_ch.get(i).copied().unwrap_or(0);
                let is_tama = matches!(src, SourceInstrument::Tama(_));
                if is_tama {
                    // Tama accepts GM drum notes on any channel (non-GM = no-op).
                    src.handle_midi(&ev);
                    continue;
                }
                if ev.channel != listen {
                    continue;
                }
                // Skip drum-map hits so wavetables aren't all kicked by note 36.
                if let MidiKind::NoteOn { note, .. } | MidiKind::NoteOff { note, .. } = ev.kind {
                    if crate::instruments::gm_voice(note).is_some() && note < 60 {
                        continue;
                    }
                }
                src.handle_midi(&ev);
            }
            if let MidiKind::Cc { controller, value } = ev.kind {
                if controller == 7 {
                    let g = value as f32 / 127.0;
                    if let Some(bus) = self.tracks.iter_mut().find(|t| t.id == self.bus_id) {
                        bus.gain = g;
                    }
                }
            }
            return;
        }

        match ev.kind {
            MidiKind::NoteOn { note, velocity } => {
                let freq = 440.0 * 2f64.powf((note as f64 - 69.0) / 12.0);
                let vel = velocity as f32 / 127.0;
                for v in self
                    .sine_voices
                    .iter_mut()
                    .filter(|v| v.midi_channel == ev.channel)
                {
                    v.freq = freq;
                    v.target_amp = vel * 0.3;
                }
            }
            MidiKind::NoteOff { .. } => {
                for v in self
                    .sine_voices
                    .iter_mut()
                    .filter(|v| v.midi_channel == ev.channel)
                {
                    v.target_amp = 0.0;
                }
            }
            MidiKind::Cc { controller, value } => {
                if controller == 7 {
                    let g = value as f32 / 127.0;
                    if let Some(bus) = self.tracks.iter_mut().find(|t| t.id == self.bus_id) {
                        bus.gain = g;
                    }
                }
            }
            _ => {}
        }
    }

    pub fn process_block(&mut self, out: &mut [f32]) {
        let now_ns = self.origin.elapsed().as_nanos() as u64;
        self.metrics.on_callback_begin(now_ns);
        let t0 = Instant::now();

        let ch = self.channels.max(1);
        let frames = out.len() / ch;
        let midi_n = self.apply_midi(now_ns);

        for buf in &mut self.scratch {
            buf.resize(out.len(), 0.0);
            buf.fill(0.0);
        }
        out.fill(0.0);

        let source_indices: Vec<usize> = self
            .tracks
            .iter()
            .enumerate()
            .filter(|(_, t)| t.kind == TrackType::Source)
            .map(|(i, _)| i)
            .collect();

        let mut active = 0u32;
        if self.plan.uses_product_instruments() {
            for (si, &ti) in source_indices.iter().enumerate() {
                if si >= self.sources.len() {
                    break;
                }
                let gain = self.tracks[ti].gain;
                let buf = &mut self.scratch[ti];
                self.sources[si].process(buf, ch);
                for s in buf.iter_mut() {
                    *s *= gain;
                }
                active += self.sources[si].active_voices();
            }
        } else {
            let sr = self.sample_rate;
            for (vi, &ti) in source_indices.iter().enumerate() {
                if vi >= self.sine_voices.len() {
                    break;
                }
                let gain = self.tracks[ti].gain;
                let v = &mut self.sine_voices[vi];
                let buf = &mut self.scratch[ti];
                let mut phase = v.phase;
                let incr = std::f64::consts::TAU * v.freq / sr;
                for f in 0..frames {
                    v.amp += (v.target_amp - v.amp) * 0.002;
                    let s = (phase.sin() as f32) * v.amp * gain;
                    phase += incr;
                    if phase > std::f64::consts::TAU {
                        phase -= std::f64::consts::TAU;
                    }
                    for c in 0..ch {
                        buf[f * ch + c] += s;
                    }
                }
                v.phase = phase;
                if v.amp > 1e-4 || v.target_amp > 0.0 {
                    active += 1;
                }
            }
        }
        self.active_voices.store(active, Ordering::Relaxed);

        self.route_and_mix(out, frames);

        let work_ns = t0.elapsed().as_nanos() as u64;
        self.metrics
            .on_callback_end(work_ns, frames as u64, midi_n);
    }

    /// Order buses and returns so each runs after everything that feeds it.
    /// Call after changing tracks or sends. Tracks in a send loop are left out, so a loop is silent.
    pub fn rebuild_route_order(&mut self) {
        let n = self.tracks.len();
        let index_of = |id: u32| self.tracks.iter().position(|t| t.id == id);
        let mut waiting = vec![0usize; n];
        for t in &self.tracks {
            for (dest, _) in &t.sends {
                if let Some(di) = index_of(*dest) {
                    waiting[di] += 1;
                }
            }
        }
        let mut order: Vec<usize> = (0..n).filter(|&i| waiting[i] == 0).collect();
        let mut next = 0;
        while next < order.len() {
            for (dest, _) in &self.tracks[order[next]].sends {
                if let Some(di) = index_of(*dest) {
                    waiting[di] -= 1;
                    if waiting[di] == 0 {
                        order.push(di);
                    }
                }
            }
            next += 1;
        }
        self.route_order = order;
    }

    fn route_and_mix(&mut self, out: &mut [f32], frames: usize) {
        let ch = self.channels;
        let n_samples = frames * ch;

        for oi in 0..self.route_order.len() {
            let i = self.route_order[oi];
            if self.tracks[i].kind == TrackType::Master {
                continue;
            }
            let mut buf = std::mem::take(&mut self.scratch[i]);
            for fx in self.tracks[i].inserts.iter_mut() {
                fx.process(&mut buf[..n_samples], ch);
            }
            // Source gain is already applied where the source renders.
            if matches!(self.tracks[i].kind, TrackType::Bus | TrackType::Return) {
                let g = self.tracks[i].gain;
                for s in buf.iter_mut().take(n_samples) {
                    *s *= g;
                }
            }
            for (dest, lvl) in &self.tracks[i].sends {
                if let Some(di) = self.tracks.iter().position(|t| t.id == *dest) {
                    mix_into(&buf, &mut self.scratch[di], *lvl, n_samples);
                }
            }
            self.scratch[i] = buf;
        }

        if let Some(mi) = self.tracks.iter().position(|t| t.id == self.master_id) {
            let mut buf = std::mem::take(&mut self.scratch[mi]);
            for fx in self.tracks[mi].inserts.iter_mut() {
                fx.process(&mut buf[..n_samples], ch);
            }
            let g = self.tracks[mi].gain;
            for (o, s) in out.iter_mut().zip(buf.iter().take(n_samples)) {
                *o = (*s * g).clamp(-1.0, 1.0);
            }
            self.scratch[mi] = buf;
        }
    }
}

fn mix_into(src: &[f32], dst: &mut [f32], level: f32, n: usize) {
    let n = n.min(src.len()).min(dst.len());
    for i in 0..n {
        dst[i] += src[i] * level;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRAMES: usize = 256;

    fn graph() -> Graph {
        let midi = MidiRing::new(64);
        let mut g = Graph::build_stress(
            48_000,
            2,
            1,
            1,
            1,
            midi,
            Metrics::new(48_000, FRAMES as u32, 1),
            Instant::now(),
        );
        g.sine_voices[0].target_amp = 0.3;
        g
    }

    fn return_id(g: &Graph) -> u32 {
        g.tracks.iter().find(|t| t.kind == TrackType::Return).unwrap().id
    }

    fn energy(g: &mut Graph) -> f32 {
        let mut out = vec![0.0f32; FRAMES * 2];
        let mut sum = 0.0;
        for _ in 0..8 {
            g.process_block(&mut out);
            sum += out.iter().map(|s| s * s).sum::<f32>();
        }
        sum
    }

    fn set_gain(g: &mut Graph, id: u32, gain: f32) {
        g.tracks.iter_mut().find(|t| t.id == id).unwrap().gain = gain;
    }

    #[test]
    fn default_graph_makes_sound() {
        assert!(energy(&mut graph()) > 0.0);
    }

    #[test]
    fn bus_and_return_gain_zero_is_silent() {
        let mut g = graph();
        let (bus, ret) = (g.bus_id, return_id(&g));
        set_gain(&mut g, bus, 0.0);
        set_gain(&mut g, ret, 0.0);
        assert_eq!(energy(&mut g), 0.0);
    }

    #[test]
    fn bus_and_return_each_carry_signal() {
        let full = energy(&mut graph());
        let mut no_bus = graph();
        let bus = no_bus.bus_id;
        set_gain(&mut no_bus, bus, 0.0);
        let only_return = energy(&mut no_bus);
        let mut no_return = graph();
        let ret = return_id(&no_return);
        set_gain(&mut no_return, ret, 0.0);
        let only_bus = energy(&mut no_return);
        assert!(only_return > 0.0 && only_return < full);
        assert!(only_bus > 0.0 && only_bus < full);
    }

    #[test]
    fn bus_inserts_process_the_signal() {
        let mut g = graph();
        let (bus, ret) = (g.bus_id, return_id(&g));
        set_gain(&mut g, ret, 0.0);
        g.tracks
            .iter_mut()
            .find(|t| t.id == bus)
            .unwrap()
            .push_insert(Box::new(Gain::new(0.0)));
        assert_eq!(energy(&mut g), 0.0);
    }

    #[test]
    fn bus_to_bus_order_does_not_depend_on_track_index() {
        // A later bus feeding an earlier one must still be heard, and be silenced by the earlier one.
        let mut g = graph();
        let (bus, ret) = (g.bus_id, return_id(&g));
        set_gain(&mut g, ret, 0.0);
        let id = g.tracks.len() as u32;
        let mut late = Track::bus(id, "late", false);
        late.sends.push((bus, 1.0));
        g.tracks.push(late);
        g.scratch.push(Vec::new());
        g.rebuild_route_order();
        for t in g.tracks.iter_mut().filter(|t| t.kind == TrackType::Source) {
            t.sends = vec![(id, 1.0)];
        }
        assert!(energy(&mut g) > 0.0);
        set_gain(&mut g, bus, 0.0);
        assert_eq!(energy(&mut g), 0.0);
    }
}
