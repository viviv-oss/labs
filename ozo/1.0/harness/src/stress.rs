//! Synthetic stress load: N MIDI channels + M audio channels per instrument.

use crate::config::Config;
use crate::midi::{MidiEvent, MidiRing};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Background MIDI injector that sprays note/CC events across N channels.
pub struct MidiInjector {
    handle: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
}

impl MidiInjector {
    pub fn start(ring: MidiRing, cfg: &Config, origin: Instant, stop: Arc<AtomicBool>) -> Self {
        let midi_channels = cfg.midi_channels.max(1);
        let rate = cfg.midi_rate.max(1);
        let product = cfg.uses_product_instruments();
        // Melodic channels map 1:1 onto wavetable instances when product instruments are on.
        let melodic_channels = if product {
            cfg.wavetable.max(1)
        } else {
            midi_channels
        };
        let stop_thr = stop.clone();

        // GM drum hits used when Tama is in the graph.
        const DRUM_NOTES: [u8; 8] = [36, 38, 42, 46, 41, 45, 49, 51];

        let handle = thread::spawn(move || {
            let interval = Duration::from_nanos(1_000_000_000 / rate as u64);
            let mut ch: u16 = 0;
            let mut note: u8 = 48;
            let mut on = true;
            let mut cc_phase: u8 = 0;
            let mut drum_i: usize = 0;
            let mut tick: u64 = 0;

            while !stop_thr.load(Ordering::Relaxed) {
                let now = Instant::now();
                if product {
                    // Alternate drum hits (for Tama) and melodic notes (for wavetables).
                    if tick % 2 == 0 {
                        let dn = DRUM_NOTES[drum_i % DRUM_NOTES.len()];
                        drum_i += 1;
                        if on {
                            let _ = ring.try_push(MidiEvent::note_on(9, dn, 110, now, origin));
                        }
                    } else if on {
                        let _ = ring.try_push(MidiEvent::note_on(ch, note, 100, now, origin));
                    } else {
                        let _ = ring.try_push(MidiEvent::note_off(ch, note, now, origin));
                        note = note.wrapping_add(1);
                        if note > 84 {
                            note = 48;
                        }
                    }
                } else if on {
                    let _ = ring.try_push(MidiEvent::note_on(ch, note, 100, now, origin));
                } else {
                    let _ = ring.try_push(MidiEvent::note_off(ch, note, now, origin));
                    note = note.wrapping_add(1);
                    if note > 84 {
                        note = 36;
                    }
                }
                on = !on;
                tick = tick.wrapping_add(1);

                cc_phase = cc_phase.wrapping_add(1);
                if cc_phase % 8 == 0 {
                    let _ = ring.try_push(MidiEvent::cc(ch, 7, 90 + (cc_phase % 20), now, origin));
                }

                ch = (ch + 1) % melodic_channels as u16;
                thread::sleep(interval);
            }
        });

        Self {
            handle: Some(handle),
            stop,
        }
    }

    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for MidiInjector {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// Describe the stress plan for the terminal (voice-friendly).
pub fn plan_summary(cfg: &Config) -> String {
    if cfg.uses_product_instruments() {
        format!(
            "stress: tama={} + {} wavetable; {} MIDI ch @ {} evt/s; \
             sr={} buffer={} duration={:.1}s offline={} dashboard={}",
            cfg.tama,
            cfg.wavetable,
            cfg.midi_channels,
            cfg.midi_rate,
            cfg.sample_rate,
            cfg.buffer_size,
            cfg.duration_secs,
            cfg.offline,
            cfg.dashboard
        )
    } else {
        format!(
            "stress: {} instruments × {} audio ch = {} voices; {} MIDI ch @ {} evt/s; \
             sr={} buffer={} duration={:.1}s offline={}",
            cfg.instruments,
            cfg.audio_channels,
            cfg.voice_count(),
            cfg.midi_channels,
            cfg.midi_rate,
            cfg.sample_rate,
            cfg.buffer_size,
            cfg.duration_secs,
            cfg.offline
        )
    }
}
