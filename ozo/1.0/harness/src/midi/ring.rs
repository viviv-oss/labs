//! Lock-free SPSC-style MIDI ring via crossbeam ArrayQueue.
//!
//! Producers (MIDI injectors / stress generators) push; the audio callback pops.
//! Full-queue pushes count as MIDI drops (reported in metrics).

use super::MidiEvent;
use crossbeam_queue::ArrayQueue;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// Default capacity — power-of-two friendly size for bursty MIDI under stress.
pub const RING_CAPACITY: usize = 8192;

#[derive(Clone)]
pub struct MidiRing {
    q: Arc<ArrayQueue<MidiEvent>>,
    pushed: Arc<AtomicU64>,
    popped: Arc<AtomicU64>,
    dropped: Arc<AtomicU64>,
}

impl MidiRing {
    pub fn new(capacity: usize) -> Self {
        Self {
            q: Arc::new(ArrayQueue::new(capacity.max(16))),
            pushed: Arc::new(AtomicU64::new(0)),
            popped: Arc::new(AtomicU64::new(0)),
            dropped: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Non-blocking push. Returns false if the ring was full (event dropped).
    pub fn try_push(&self, ev: MidiEvent) -> bool {
        match self.q.push(ev) {
            Ok(()) => {
                self.pushed.fetch_add(1, Ordering::Relaxed);
                true
            }
            Err(_) => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
                false
            }
        }
    }

    /// Non-blocking pop for the audio callback.
    pub fn try_pop(&self) -> Option<MidiEvent> {
        let ev = self.q.pop()?;
        self.popped.fetch_add(1, Ordering::Relaxed);
        Some(ev)
    }

    pub fn len(&self) -> usize {
        self.q.len()
    }

    pub fn pushed(&self) -> u64 {
        self.pushed.load(Ordering::Relaxed)
    }

    pub fn popped(&self) -> u64 {
        self.popped.load(Ordering::Relaxed)
    }

    pub fn dropped(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }
}
