//! Connect the runner stream to Rodlog and render it with RodTUI.
use std::{
    collections::VecDeque,
    io::{self, BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};
use crossterm::event::{self, Event, KeyCode, KeyModifiers, MouseEventKind};
use ratatui::{style::{Color, Style}, text::Line, widgets::{Block, Borders, Paragraph, Wrap}};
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
    // Authenticate before entering raw terminal mode; never hide a sudo prompt.
    let status = Command::new("sudo").arg("-v").status()?;
    if !status.success() {
        return Err(io::Error::other("sudo authentication failed"));
    }
    let runner = Command::new("sudo")
        .args(["-n", "/opt/orb/bin/orb-runner"])
        .args(["watch", target, "--format", "pretty"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    pipeline.0.push(runner);
    // take() transfers ownership of the pipe into Rodlog's stdin.
    let input = pipeline.0[0].stdout.take().ok_or_else(|| io::Error::other("missing runner pipe"))?;
    let mut rodlog = Command::new("rodlog")
        .args(["--mode=transform", "--tool=auto", "--color=never"])
        .stdin(Stdio::from(input))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let output = rodlog.stdout.take().ok_or_else(|| io::Error::other("missing Rodlog pipe"))?;
    pipeline.0.push(rodlog);
    // A bounded channel applies backpressure instead of growing memory forever.
    let (sender, receiver) = mpsc::sync_channel(256);
    // Each pipe has its own reader so stderr cannot block the pipeline.
    for (index, child) in pipeline.0.iter_mut().enumerate() {
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| io::Error::other("missing stderr"))?;
        let tx = sender.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines() {
                let line = line.map(|line| {
                    format!("[{}] {line}", if index == 0 { "runner" } else { "rodlog" })
                });
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    thread::spawn(move || {
        for line in BufReader::new(output).lines() {
            if sender.send(line).is_err() {
                break;
            }
        }
    });
    let mut session = TerminalSession::new(true, 0, "orb watch requires a terminal")?;
    let mut lines = VecDeque::new();
    let mut failed = false;
    let mut exited = [false; 2];
    // None follows the live tail; Some stores a stable visual row offset.
    let mut position: Option<usize> = None;
    let mut top = 0usize;
    let mut bottom = 0usize;
    let mut page = 1usize;
    loop {
        let mut finished = false;
        for (index, child) in pipeline.0.iter_mut().enumerate() {
            if !exited[index] {
                if let Some(status) = child.try_wait()? {
                    exited[index] = true;
                    if !status.success() || (index == 0 && target == "all") {
                        failed = true;
                        lines.push_back(format!(
                            "{} stopped: {status}",
                            if index == 0 { "runner" } else { "rodlog" }
                        ));
                    }
                }
            }
        }
        for _ in 0..256 {
            match receiver.try_recv() {
                Ok(line) => {
                    lines.push_back(readable(&line?));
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
            page = area.height.saturating_sub(2).max(1) as usize;
            let body = lines.iter().map(|line| {
                let color = if line.contains("failed") || line.contains("error") { Color::Red } else if line.contains("succeeded") { Color::Green } else { Color::Reset };
                Line::styled(line.as_str(), Style::default().fg(color))
            }).collect::<Vec<_>>();
            let body = if body.is_empty() { vec![Line::from("Waiting for job logs...")] } else { body };
            let mode = if position.is_some() { "paused" } else { "live" };
            let state = if failed {
                "failed"
            } else if finished {
                "finished"
            } else {
                mode
            };
            let block = Block::default()
                .borders(Borders::ALL)
                .title(format!(" Orb | {target} | {state} "))
                .title_bottom(" ↑↓ scroll | End live | q quit ");
            let paragraph = Paragraph::new(body).wrap(Wrap { trim: false });
            // Ratatui measures wrapped rows, including wide Unicode characters.
            bottom = paragraph
                .line_count(area.width.saturating_sub(2).max(1))
                .saturating_sub(page);
            top = position.unwrap_or(bottom).min(bottom);
            frame.render_widget(
                paragraph
                    .scroll((top.min(u16::MAX as usize) as u16, 0))
                    .block(block),
                area,
            );
        })?;
        if event::poll(Duration::from_millis(100))? {
            match event::read()? {
                Event::Key(key) => match key.code {
                    KeyCode::Char('q') => {
                        return if failed {
                            Err(io::Error::other("watch pipeline failed"))
                        } else {
                            Ok(())
                        }
                    }
                    KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                        return Ok(())
                    }
                    KeyCode::Up => position = Some(top.saturating_sub(1)),
                    KeyCode::Down => position = Some(top.saturating_add(1).min(bottom)),
                    KeyCode::PageUp => position = Some(top.saturating_sub(page)),
                    KeyCode::PageDown => position = Some(top.saturating_add(page).min(bottom)),
                    KeyCode::Home => position = Some(0),
                    KeyCode::End => position = None,
                    _ => {}
                },
                Event::Mouse(mouse) => match mouse.kind {
                    MouseEventKind::ScrollUp => position = Some(top.saturating_sub(3)),
                    MouseEventKind::ScrollDown => {
                        position = Some(top.saturating_add(3).min(bottom))
                    }
                    _ => {}
                },
                _ => {}
            }
        }
    }
}

/// Decode only Orb's structured records; keep ordinary Rodlog output intact.
fn readable(line: &str) -> String {
    let Some((prefix, json)) = line.split_once("[orb-runner] ") else {
        return line.to_owned();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return line.to_owned();
    };
    let stage = value
        .get("stage")
        .and_then(|v| v.as_str())
        .unwrap_or("event");
    let mut parts = vec![format!("{}{}", prefix, stage.replace('_', " "))];
    if let Some(fields) = value.as_object() {
        for (key, field) in fields {
            if key == "stage" {
                continue;
            }
            let rendered = field
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| field.to_string());
            parts.push(format!("{key}: {rendered}"));
        }
    }
    parts.join(" · ")
}
