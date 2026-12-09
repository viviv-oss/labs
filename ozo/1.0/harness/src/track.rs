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
}
