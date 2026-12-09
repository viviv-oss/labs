//! ozo-harness — headless terminal harness for Ozo 1.0 (labs only).

use anyhow::Result;
use clap::Parser;
use ozo_harness::audio::{run_offline, run_with_cpal, Graph};
use ozo_harness::config::{Cli, Config};
use ozo_harness::metrics::Metrics;
use ozo_harness::midi::{MidiRing, RING_CAPACITY};
use ozo_harness::stress::{self, MidiInjector};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn main() -> Result<()> {
    let cli = Cli::parse();
    let cfg = Config::from_cli(cli)?;

    println!("ozo-harness 0.1 — Ozo 1.0 greenfield (labs)");
    if cfg.stress {
        println!("{}", stress::plan_summary(&cfg));
    } else {
        println!(
            "idle graph: sr={} buffer={} duration={:.1}s offline={}",
            cfg.sample_rate, cfg.buffer_size, cfg.duration_secs, cfg.offline
        );
    }

    let origin = Instant::now();
    let midi = MidiRing::new(RING_CAPACITY);
    let voices = cfg.voice_count();
    let metrics = Metrics::new(cfg.sample_rate, cfg.buffer_size, voices);

    let instruments = if cfg.stress { cfg.instruments.max(1) } else { 1 };
    let audio_ch = if cfg.stress {
        cfg.audio_channels.max(1)
    } else {
        2
    };
    let midi_ch = if cfg.stress {
        cfg.midi_channels.max(1)
    } else {
        16
    };

    let graph = Graph::build_stress(
        cfg.sample_rate,
        2,
        instruments,
        audio_ch,
        midi_ch,
        midi.clone(),
        metrics.clone(),
        origin,
    );

    println!("{}", graph.summary());

    if cfg.dry_run {
        println!("dry-run: exiting before audio");
        return Ok(());
    }

    let stop_flag = Arc::new(AtomicBool::new(false));
    let _injector = if cfg.stress {
        Some(MidiInjector::start(
            midi.clone(),
            &cfg,
            origin,
            stop_flag.clone(),
        ))
    } else {
        None
    };

    let graph = Arc::new(Mutex::new(graph));
    let duration = Duration::from_secs_f64(cfg.duration_secs.max(0.1));
    let wall_start = Instant::now();

    let use_offline = cfg.offline || try_cpal_then_fallback(
        graph.clone(),
        &cfg,
        duration,
    )?;

    if use_offline {
        println!("driver: offline (synthetic callback clock)");
        run_offline(graph, cfg.sample_rate, cfg.buffer_size, 2, duration)?;
    }

    stop_flag.store(true, Ordering::SeqCst);
    // Drop injector via scope end after metrics.
    drop(_injector);

    let wall = wall_start.elapsed();
    let report = metrics.snapshot(wall, midi.dropped());
    report.print();

    Ok(())
}

/// Returns Ok(true) if caller should run offline; Ok(false) if cpal already ran.
fn try_cpal_then_fallback(
    graph: Arc<Mutex<Graph>>,
    cfg: &Config,
    duration: Duration,
) -> Result<bool> {
    if cfg.offline {
        return Ok(true);
    }
    match run_with_cpal(graph, cfg.sample_rate, cfg.buffer_size, duration) {
        Ok(_) => {
            println!("driver: cpal");
            Ok(false)
        }
        Err(e) => {
            eprintln!("cpal unavailable ({e}); falling back to --offline");
            Ok(true)
        }
    }
}
