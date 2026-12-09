//! Rust audio callbacks (cpal) + hybrid source/bus/return/master graph.

mod engine;
mod graph;

pub use engine::{run_offline, run_with_cpal, EngineHandle};
pub use graph::{Graph, GraphPlan};
