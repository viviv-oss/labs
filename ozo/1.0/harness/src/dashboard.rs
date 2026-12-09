//! Live terminal dashboard (`--dashboard` / `--watch`). No shader UI.

use crate::metrics::Metrics;
use crate::midi::MidiRing;
use crossterm::event::{self, Event, KeyCode, KeyModifiers};
use crossterm::terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen};
use crossterm::ExecutableCommand;
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Constraint, Direction, Layout};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Gauge, Paragraph};
use ratatui::Terminal;
use std::io::{self, stdout};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub struct DashHandles {
    pub metrics: Arc<Metrics>,
    pub midi: MidiRing,
    pub active_voices: Arc<AtomicU32>,
    pub active_channels: Arc<AtomicU32>,
    pub stop: Arc<AtomicBool>,
    pub label: String,
}

/// Block until `stop` or duration, rendering ~10 Hz.
pub fn run(handles: DashHandles, duration: Duration) -> io::Result<()> {
    enable_raw_mode()?;
    let mut stdout = stdout();
    stdout.execute(EnterAlternateScreen)?;
    let backend = CrosstermBackend::new(stdout);
    let mut terminal = Terminal::new(backend)?;
    let start = Instant::now();

    let result = loop {
        if handles.stop.load(Ordering::Relaxed) || start.elapsed() >= duration {
            break Ok(());
        }
        if event::poll(Duration::from_millis(50))? {
            if let Event::Key(key) = event::read()? {
                if key.code == KeyCode::Char('q')
                    || key.code == KeyCode::Esc
                    || (key.code == KeyCode::Char('c')
                        && key.modifiers.contains(KeyModifiers::CONTROL))
                {
                    handles.stop.store(true, Ordering::SeqCst);
                    break Ok(());
                }
            }
        }

        let wall = start.elapsed();
        let report = handles.metrics.live(wall, handles.midi.dropped());
        let voices = handles.active_voices.load(Ordering::Relaxed);
        let channels = handles.active_channels.load(Ordering::Relaxed);
        let cpu = report.cpu_pct.clamp(0.0, 200.0);
        let cpu_ratio = (cpu / 100.0).clamp(0.0, 1.0) as f64;

        terminal.draw(|f| {
            let chunks = Layout::default()
                .direction(Direction::Vertical)
                .margin(1)
                .constraints([
                    Constraint::Length(3),
                    Constraint::Length(3),
                    Constraint::Length(10),
                    Constraint::Min(3),
                ])
                .split(f.area());

            let title = Paragraph::new(Line::from(vec![
                Span::styled(
                    "ozo-harness watch  ",
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::raw(&handles.label),
            ]))
            .block(Block::default().borders(Borders::ALL).title("live"));
            f.render_widget(title, chunks[0]);

            let gauge = Gauge::default()
                .block(Block::default().borders(Borders::ALL).title("CPU %"))
                .gauge_style(Style::default().fg(if cpu > 80.0 {
                    Color::Red
                } else if cpu > 50.0 {
                    Color::Yellow
                } else {
                    Color::Green
                }))
                .ratio(cpu_ratio)
                .label(format!("{cpu:.1}%"));
            f.render_widget(gauge, chunks[1]);

            let body = Paragraph::new(vec![
                Line::from(format!(
                    "elapsed          {:>8.2} s   /  {:.1} s",
                    wall.as_secs_f64(),
                    duration.as_secs_f64()
                )),
                Line::from(format!(
                    "CPU (callback)   {:>8.2} %    /voice {:>7.4} %",
                    report.cpu_pct, report.cpu_per_voice_pct
                )),
                Line::from(format!(
                    "MIDI latency     {:>8.2} µs mean   max {:>8.2} µs",
                    report.midi_latency_mean_us, report.midi_latency_max_us
                )),
                Line::from(format!(
                    "MIDI consumed    {:>8}      dropped {:>6}",
                    report.midi_consumed, report.midi_dropped
                )),
                Line::from(format!(
                    "callback mean    {:>8.2} µs   max {:>8.2} µs",
                    report.mean_callback_us, report.max_callback_us
                )),
                Line::from(format!(
                    "dropouts         {:>8}      callbacks {:>6}",
                    report.dropouts, report.callbacks
                )),
                Line::from(format!(
                    "active voices    {:>8}      MIDI ch hit {:>4}",
                    voices, channels
                )),
                Line::from(format!(
                    "sources planned  {:>8}",
                    report.voices
                )),
            ])
            .block(Block::default().borders(Borders::ALL).title("metrics"));
            f.render_widget(body, chunks[2]);

            let help = Paragraph::new("q / Esc / Ctrl-C  stop early")
                .block(Block::default().borders(Borders::ALL).title("keys"));
            f.render_widget(help, chunks[3]);
        })?;
    };

    disable_raw_mode()?;
    terminal.backend_mut().execute(LeaveAlternateScreen)?;
    result
}
