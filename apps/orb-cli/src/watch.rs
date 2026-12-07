//! Connect the runner stream to Rodlog and render it with RodTUI.
use std::{
    collections::VecDeque,
    io::{self, BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};
use crossterm::event::{self, Event, KeyCode, KeyModifiers};
use ratatui::widgets::{Block, Borders, Paragraph};
use rodtui::terminal_session::TerminalSession;

/// Own both children so leaving the viewer also stops its local readers.
/// Killing the watcher does not cancel the remote job.
struct Pipeline(Vec<Child>);

impl Drop for Pipeline {
    fn drop(&mut self) {
        for child in self.0.iter_mut().rev() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub fn run(job_id: Option<&str>) -> io::Result<()> {
    let target = job_id.unwrap_or("all");
    let mut pipeline = Pipeline(Vec::new());
    // Pass arguments directly, not through a shell.
    let runner = Command::new("/opt/orb/bin/orb-runner")
        .args(["watch", target, "--format", "pretty"])
        .stdout(Stdio::piped())
        .spawn()?;
    pipeline.0.push(runner);
    // take() transfers ownership of the pipe into Rodlog's stdin.
    let input = pipeline.0[0].stdout.take().ok_or_else(|| io::Error::other("missing runner pipe"))?;
    let mut rodlog = Command::new("rodlog")
        .args(["--mode=transform", "--tool=auto", "--color=never"])
        .stdin(Stdio::from(input))
        .stdout(Stdio::piped())
        .spawn()?;
    let output = rodlog.stdout.take().ok_or_else(|| io::Error::other("missing Rodlog pipe"))?;
    pipeline.0.push(rodlog);
    // A bounded channel applies backpressure instead of growing memory forever.
    let (sender, receiver) = mpsc::sync_channel(256);
    thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            if sender.send(line).is_err() {
                break;
            }
        }
    });
    let mut session = TerminalSession::new(true, 0, "orb watch requires a terminal")?;
    let mut lines = VecDeque::new();
    loop {
        let mut finished = false;
        for _ in 0..256 {
            match receiver.try_recv() {
                Ok(line) => {
                    lines.push_back(line?);
                    if lines.len() > 2000 {
                        lines.pop_front();
                    }
                }
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => {
                    finished = true;
                    break;
                }
            }
        }
        session.terminal.draw(|frame| {
            let area = frame.area();
            let height = area.height.saturating_sub(2) as usize;
            let body = lines.iter().skip(lines.len().saturating_sub(height))
                .map(String::as_str).collect::<Vec<_>>().join("\n");
            let title = format!(" Orb | {target} | {} | q: quit ", if finished { "finished" } else { "watching" });
            frame.render_widget(Paragraph::new(body).block(Block::default().borders(Borders::ALL).title(title)), area);
        })?;
        if event::poll(Duration::from_millis(100))? {
            if let Event::Key(key) = event::read()? {
                if key.code == KeyCode::Char('q') || (key.code == KeyCode::Char('c') && key.modifiers.contains(KeyModifiers::CONTROL)) {
                    return Ok(());
                }
            }
        }
    }
}
