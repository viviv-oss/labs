//! Ozo 1.0 track taxonomy: source | bus(+lock) | return | master.

use crate::fx::Effect;
use std::fmt;

/// Schema track type ids — keep these exact for tools / JSON.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrackType {
    Source,
    Bus,
    Return,
    Master,
}

impl TrackType {
    pub fn as_str(self) -> &'static str {
        match self {
            TrackType::Source => "source",
            TrackType::Bus => "bus",
            TrackType::Return => "return",
            TrackType::Master => "master",
        }
    }
}

impl fmt::Display for TrackType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// First-class track object used by the harness graph.
pub struct Track {
    pub id: u32,
    pub name: String,
    pub kind: TrackType,
    /// Only meaningful when `kind == Bus`. Locked buses strip free input path
    /// and behave as fixed processing / stem nodes.
    pub lock: bool,
    pub gain: f32,
    pub inserts: Vec<Box<dyn Effect>>,
    /// Indices of tracks this track sends to (returns / buses / master).
    pub sends: Vec<(u32, f32)>,
}

impl Track {
    pub fn source(id: u32, name: impl Into<String>) -> Self {
        Self {
            id,
            name: name.into(),
            kind: TrackType::Source,
            lock: false,
            gain: 1.0,
            inserts: Vec::new(),
            sends: Vec::new(),
        }
    }

    pub fn bus(id: u32, name: impl Into<String>, lock: bool) -> Self {
        Self {
            id,
            name: name.into(),
            kind: TrackType::Bus,
            lock,
            gain: 1.0,
            inserts: Vec::new(),
            sends: Vec::new(),
        }
    }

    pub fn return_track(id: u32, name: impl Into<String>) -> Self {
        Self {
            id,
            name: name.into(),
            kind: TrackType::Return,
            lock: false,
            gain: 1.0,
            inserts: Vec::new(),
            sends: Vec::new(),
        }
    }

    pub fn master(id: u32) -> Self {
        Self {
            id,
            name: "master".into(),
            kind: TrackType::Master,
            lock: false,
            gain: 1.0,
            inserts: Vec::new(),
            sends: Vec::new(),
        }
    }

    pub fn push_insert(&mut self, fx: Box<dyn Effect>) {
        self.inserts.push(fx);
    }

    /// Gate 3: locked buses strip free input/monitor path; returns are send-only.
    /// Stem feeds (source main out → locked bus) are separate from this check.
    pub fn accepts_input_path(&self) -> bool {
        match self.kind {
            TrackType::Return => false,
            TrackType::Bus => !self.lock,
            TrackType::Source | TrackType::Master => true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_strips_bus_input_path() {
        let locked = Track::bus(1, "drums", true);
        let open = Track::bus(2, "music", false);
        assert!(!locked.accepts_input_path());
        assert!(open.accepts_input_path());
        assert!(!Track::return_track(3, "room").accepts_input_path());
        assert!(Track::source(4, "a").accepts_input_path());
        assert!(Track::master(0).accepts_input_path());
    }
}
