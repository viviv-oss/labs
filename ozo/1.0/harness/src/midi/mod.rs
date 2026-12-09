//! MIDI as a live timestamped event pipe (not a file model).

mod ring;

pub use ring::{MidiRing, RING_CAPACITY};

use std::time::Instant;

/// Event kinds carried on the live MIDI pipe.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum MidiKind {
    NoteOn { note: u8, velocity: u8 },
    NoteOff { note: u8, velocity: u8 },
    Cc { controller: u8, value: u8 },
    PitchBend { value: u16 },
    Aftertouch { value: u8 },
    ClipTrigger { clip: u16, on: bool },
    Param { id: u16, value: f32 },
}

/// One timestamped MIDI event on the live pipe.
#[derive(Clone, Copy, Debug)]
pub struct MidiEvent {
    /// Monotonic nanoseconds since harness start (producer clock).
    pub timestamp_ns: u64,
    pub channel: u16,
    pub kind: MidiKind,
    /// Producer-side Instant (as nanos since epoch of harness Instant::now at spawn).
    /// Used to measure end-to-end pipe latency in the audio callback.
    pub enqueued_at_ns: u64,
}

impl MidiEvent {
    pub fn note_on(channel: u16, note: u8, velocity: u8, now: Instant, origin: Instant) -> Self {
        let ns = now.duration_since(origin).as_nanos() as u64;
        Self {
            timestamp_ns: ns,
            channel,
            kind: MidiKind::NoteOn { note, velocity },
            enqueued_at_ns: ns,
        }
    }

    pub fn note_off(channel: u16, note: u8, now: Instant, origin: Instant) -> Self {
        let ns = now.duration_since(origin).as_nanos() as u64;
        Self {
            timestamp_ns: ns,
            channel,
            kind: MidiKind::NoteOff { note, velocity: 0 },
            enqueued_at_ns: ns,
        }
    }

    pub fn cc(channel: u16, controller: u8, value: u8, now: Instant, origin: Instant) -> Self {
        let ns = now.duration_since(origin).as_nanos() as u64;
        Self {
            timestamp_ns: ns,
            channel,
            kind: MidiKind::Cc { controller, value },
            enqueued_at_ns: ns,
        }
    }
}
