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
        let stop_thr = stop.clone();

        let handle = thread::spawn(move || {
            let interval = Duration::from_nanos(1_000_000_000 / rate as u64);
            let mut ch: u16 = 0;
            let mut note: u8 = 36;
            let mut on = true;
            let mut cc_phase: u8 = 0;

            while !stop_thr.load(Ordering::Relaxed) {
                let now = Instant::now();
                if on {
                    let _ = ring.try_push(MidiEvent::note_on(ch, note, 100, now, origin));
                } else {
                    let _ = ring.try_push(MidiEvent::note_off(ch, note, now, origin));
                    note = note.wrapping_add(1);
                    if note > 84 {
                        note = 36;
                    }
                }
                on = !on;

                // Occasional CC7 on mix bus
                cc_phase = cc_phase.wrapping_add(1);
                if cc_phase % 8 == 0 {
                    let _ = ring.try_push(MidiEvent::cc(ch, 7, 90 + (cc_phase % 20), now, origin));
                }

                ch = (ch + 1) % midi_channels as u16;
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
