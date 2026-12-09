//! Minimal-viable instrument DSP ported from product ozo (read-only reference).
//!
//! - **Tama** ← product `tumut` / `modules/synths/drums` (+ breaks kits)
//! - **Wavetable** ← product `tabat` / `modules/synths/wavetable` (table scan + mips)
//!
//! Product three-osc (`wawaw`) is Web-Audio-node based and not required for the
//! N-instance wavetable stress; wavetable carries the concurrent load.

mod tama;
mod wavetable;

pub use tama::{gm_voice, Tama, VoiceId as TamaVoice};
pub use wavetable::WavetableVoice;

use crate::midi::MidiEvent;

/// What a source instrument renders into interleaved float buffers.
pub trait Instrument: Send {
    fn name(&self) -> &str;
    fn note_on(&mut self, note: u8, velocity: u8);
    fn note_off(&mut self, note: u8);
    fn process(&mut self, out: &mut [f32], channels: usize);
    fn active_voices(&self) -> u32;
    fn handle_midi(&mut self, ev: &MidiEvent) {
        match ev.kind {
            crate::midi::MidiKind::NoteOn { note, velocity } => {
                if velocity > 0 {
                    self.note_on(note, velocity);
                } else {
                    self.note_off(note);
                }
            }
            crate::midi::MidiKind::NoteOff { note, .. } => self.note_off(note),
            _ => {}
        }
    }
}

/// Source DSP attached to a graph source track.
pub enum SourceInstrument {
    Tama(Tama),
    Wavetable(WavetableVoice),
}

impl SourceInstrument {
    pub fn name(&self) -> &str {
        match self {
            Self::Tama(t) => t.name(),
            Self::Wavetable(w) => w.name(),
        }
    }

    pub fn active_voices(&self) -> u32 {
        match self {
            Self::Tama(t) => t.active_voices(),
            Self::Wavetable(w) => w.active_voices(),
        }
    }

    pub fn handle_midi(&mut self, ev: &MidiEvent) {
        match self {
            Self::Tama(t) => t.handle_midi(ev),
            Self::Wavetable(w) => w.handle_midi(ev),
        }
    }

    pub fn process(&mut self, out: &mut [f32], channels: usize) {
        match self {
            Self::Tama(t) => t.process(out, channels),
            Self::Wavetable(w) => w.process(out, channels),
        }
    }

    pub fn kind_tag(&self) -> &'static str {
        match self {
            Self::Tama(_) => "tama",
            Self::Wavetable(_) => "wavetable",
        }
    }
}
