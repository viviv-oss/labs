//! ozo-harness — headless terminal harness for Ozo 1.0 (labs only).

use anyhow::Result;
use clap::Parser;
use ozo_harness::audio::{run_offline, run_with_cpal, Graph, GraphPlan};
use ozo_harness::config::{Cli, Config};
use ozo_harness::dashboard::{self, DashHandles};
use ozo_harness::metrics::Metrics;
use ozo_harness::midi::{MidiRing, RING_CAPACITY};
use ozo_harness::stress::{self, MidiInjector};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

fn main() -> Result<()> {
    let cli = Cli::parse();
    let cfg = Config::from_cli(cli)?;

    if !cfg.dashboard {
        println!("ozo-harness 0.1 — Ozo 1.0 greenfield (labs)");
        if cfg.stress {
            println!("{}", stress::plan_summary(&cfg));
        } else {
            println!(
                "idle graph: sr={} buffer={} duration={:.1}s offline={}",
                cfg.sample_rate, cfg.buffer_size, cfg.duration_secs, cfg.offline
            );
        }
    }

    let origin = Instant::now();
    let midi = MidiRing::new(RING_CAPACITY);
    let voices = cfg.voice_count();
    let metrics = Metrics::new(cfg.sample_rate, cfg.buffer_size, voices);

    let plan = if cfg.uses_product_instruments() {
        GraphPlan {
            tama: cfg.tama,
            wavetable_count: cfg.wavetable,
            instruments: 1,
            audio_channels: 1,
            midi_channels: if cfg.stress {
                cfg.midi_channels.max(1)
            } else {
                cfg.midi_channels.max(16)
            },
        }
    } else {
        GraphPlan {
            tama: false,
            wavetable_count: 0,
            instruments: if cfg.stress { cfg.instruments.max(1) } else { 1 },
            audio_channels: if cfg.stress {
                cfg.audio_channels.max(1)
            } else {
                2
            },
            midi_channels: if cfg.stress {
                cfg.midi_channels.max(1)
            } else {
                16
            },
        }
    };

    let graph = Graph::build(
        cfg.sample_rate,
        2,
        plan,
        midi.clone(),
        metrics.clone(),
        origin,
    );

    if !cfg.dashboard {
        println!("{}", graph.summary());
    }

    if cfg.dry_run {
        println!("dry-run: exiting before audio");
        return Ok(());
    }

    let stop_flag = Arc::new(AtomicBool::new(false));
    let active_voices = graph.active_voices.clone();
    let active_channels = graph.active_channels.clone();
    let running = graph.running.clone();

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

    let dash_label = if cfg.uses_product_instruments() {
        format!(
            "tama={} wt={}  sr={} buf={}  {}",
            cfg.tama,
            cfg.wavetable,
            cfg.sample_rate,
            cfg.buffer_size,
            if cfg.offline { "offline" } else { "cpal" }
        )
    } else {
        format!(
            "sine voices={}  sr={} buf={}",
            voices, cfg.sample_rate, cfg.buffer_size
        )
    };

    if cfg.dashboard {
        // Audio on a worker thread; dashboard owns the terminal.
        let g = graph.clone();
        let offline = cfg.offline;
        let sr = cfg.sample_rate;
        let bs = cfg.buffer_size;
        let dur = duration;
        let stop_audio = stop_flag.clone();
        let run_flag = running.clone();
        // EngineHandle holds a cpal Stream that is !Send — drop it inside this thread.
        let audio_thr = thread::spawn(move || {
            if offline {
                let _ = run_offline(g, sr, bs, 2, dur);
            } else {
                match run_with_cpal(g.clone(), sr, bs, dur) {
                    Ok(_h) => {}
                    Err(e) => {
                        eprintln!("cpal unavailable ({e}); falling back to --offline");
                        let _ = run_offline(g, sr, bs, 2, dur);
                    }
                }
            }
            stop_audio.store(true, Ordering::SeqCst);
            run_flag.store(false, Ordering::SeqCst);
        });

        let _ = dashboard::run(
            DashHandles {
                metrics: metrics.clone(),
                midi: midi.clone(),
                active_voices,
                active_channels,
                stop: stop_flag.clone(),
                label: dash_label,
            },
            duration,
        );

        stop_flag.store(true, Ordering::SeqCst);
        running.store(false, Ordering::SeqCst);
        let _ = audio_thr.join();
    } else {
        let use_offline = cfg.offline
            || try_cpal_then_fallback(graph.clone(), &cfg, duration)?;

        if use_offline {
            println!("driver: offline (synthetic callback clock)");
            run_offline(graph, cfg.sample_rate, cfg.buffer_size, 2, duration)?;
        }
    }

    stop_flag.store(true, Ordering::SeqCst);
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
