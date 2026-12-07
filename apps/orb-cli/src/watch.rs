//! Connect the runner stream to Rodlog and render it with RodTUI.
use std::{
    collections::{BTreeMap, VecDeque},
    io::{self, BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};
use crossterm::event::{self, Event, KeyCode, KeyModifiers, MouseEventKind};
use ratatui::{style::{Color, Style}, text::Line, widgets::{Block, Borders, Paragraph, Wrap}};
use rodtui::{terminal_session::TerminalSession, style::ColorSupport};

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

#[derive(Default)]
pub struct Filters {
    pub repo: Option<String>,
    pub task: Option<String>,
    pub state: Option<String>,
}

impl Filters {
    fn matches(&self, state: &str, info: Option<&serde_json::Value>) -> bool {
        let repo = info.and_then(|v| v["repository"].as_str().or_else(|| v["project"].as_str()));
        let task = info.and_then(|v| v["task"].as_str());
        self.repo.as_deref().is_none_or(|wanted| repo.is_some_and(|name| name == wanted || name.rsplit('/').next() == Some(wanted)))
            && self.task.as_deref().is_none_or(|wanted| task == Some(wanted))
            && self.state.as_deref().is_none_or(|wanted| state == wanted)
    }
    fn active(&self) -> bool { self.repo.is_some() || self.task.is_some() || self.state.is_some() }
}

/// Cycle through observed values, returning to the unfiltered view.
fn cycle_filter(current: &mut Option<String>, values: impl Iterator<Item = String>) {
    let values: std::collections::BTreeSet<_> = values.collect();
    *current = match current.as_ref() {
        Some(value) => values.range((std::ops::Bound::Excluded(value.clone()), std::ops::Bound::Unbounded)).next().cloned(),
        None => values.first().cloned(),
    };
}

fn filter_choices(
    kind: usize,
    query: &str,
    metadata: &BTreeMap<String, serde_json::Value>,
    jobs: &BTreeMap<String, String>,
) -> Vec<Option<String>> {
    let values: std::collections::BTreeSet<String> = match kind {
        0 => metadata
            .values()
            .filter_map(|v| {
                v["repository"]
                    .as_str()
                    .or_else(|| v["project"].as_str())
                    .map(str::to_owned)
            })
            .collect(),
        1 => metadata
            .values()
            .filter_map(|v| v["task"].as_str().map(str::to_owned))
            .collect(),
        _ => jobs.values().cloned().collect(),
    };
    let mut choices = Vec::new();
    if query.is_empty() {
        choices.push(None);
    }
    choices.extend(
        values
            .into_iter()
            .filter(|v| rodtui::log_view::fuzzy_matches(v, query))
            .map(Some),
    );
    choices
}

pub fn run(job_id: Option<&str>, mut filters: Filters) -> io::Result<()> {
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
        .args(["watch", target, "--format", "json"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    pipeline.0.push(runner);
    // take() transfers ownership of the pipe into Rodlog's stdin.
    let input = pipeline.0[0].stdout.take().ok_or_else(|| io::Error::other("missing runner pipe"))?;
    let mut rodlog = Command::new("rodlog")
        .args(["orb", "--output", "jsonl"])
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
    let mut summary_motion = BTreeMap::<String, std::time::Instant>::new();
    let mut jobs = BTreeMap::<String, String>::new();
    let mut selected: Option<String> = None;
    let mut metadata = BTreeMap::<String, serde_json::Value>::new();
    let (status_tx, status_rx) = mpsc::sync_channel::<Vec<(String, serde_json::Value)>>(1);
    let mut last_poll = std::time::Instant::now() - Duration::from_secs(10);
    let mut polling = false;
    let mut expanded = false;
    let mut query = String::new();
    let mut searching = false;
    let mut filter_menu: Option<std::time::Instant> = None;
    let mut filter_kind = 0usize;
    let mut filter_query = String::new();
    let mut filter_index = 0usize;
    let animation_start = std::time::Instant::now();
    let mut job_lines = VecDeque::<(String, String)>::new();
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
                    let line = line?;
                    observe_job(&mut jobs, &line);
                    let rendered = readable(&line);
                    if let Ok(event) = serde_json::from_str::<serde_json::Value>(&line) {
                        if let Some(id) = event["jobId"].as_str() {
                            job_lines.push_back((id.to_owned(), rendered.clone()));
                            if job_lines.len() > 2000 {
                                job_lines.pop_front();
                            }
                        }
                    }
                    // Start once on arrival, not on redraw or scroll.
                    if rendered.contains("◆summary ") {
                        summary_motion
                            .entry(rendered.clone())
                            .or_insert_with(std::time::Instant::now);
                    }
                    lines.push_back(rendered);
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
        summary_motion.retain(|_, started| started.elapsed() < Duration::from_millis(450));
        // Fetch authoritative metadata off the UI thread, with a bounded request batch.
        if let Ok(batch) = status_rx.try_recv() {
            polling = false;
            for (id, value) in batch {
                if let Some(state) = value["state"].as_str() {
                    jobs.insert(id.clone(), state.to_owned());
                }
                metadata.insert(id, value);
            }
        }
        if !polling && last_poll.elapsed() >= Duration::from_secs(5) && !jobs.is_empty() {
            let ids: Vec<String> = jobs
                .keys()
                .filter(|id| {
                    !metadata.contains_key(*id) || jobs[*id] == "running" || jobs[*id] == "queued"
                })
                .take(32)
                .cloned()
                .collect();
            if !ids.is_empty() {
                polling = true;
                last_poll = std::time::Instant::now();
                let tx = status_tx.clone();
                thread::spawn(move || {
                    let mut batch = Vec::new();
                    for id in ids {
                        if let Ok(output) = Command::new("timeout")
                            .args(["3", "sudo", "-n", "/opt/orb/bin/orb-runner", "status", &id])
                            .output()
                        {
                            if output.status.success() {
                                if let Ok(value) =
                                    serde_json::from_slice::<serde_json::Value>(&output.stdout)
                                {
                                    batch.push((id, value));
                                }
                            }
                        }
                    }
                    let _ = tx.send(batch);
                });
            }
        }
        let filtered_jobs: BTreeMap<_, _> = jobs.iter().filter(|(id, state)| filters.matches(state, metadata.get(*id))).map(|(id, state)| (id.clone(), state.clone())).collect();
        if selected.as_ref().is_some_and(|id| !filtered_jobs.contains_key(id)) { selected = None; }
        let choices = filter_choices(filter_kind, &filter_query, &metadata, &jobs);
        filter_index = filter_index.min(choices.len().saturating_sub(1));
        session.terminal.draw(|frame| {
            let area = frame.area();
            let [header, area, footer] = ratatui::layout::Layout::vertical([
                ratatui::layout::Constraint::Length(4),
                ratatui::layout::Constraint::Min(1),
                ratatui::layout::Constraint::Length(1),
            ])
            .areas(area);
            let [dashboard, filter_row] = ratatui::layout::Layout::vertical([
                ratatui::layout::Constraint::Length(3),
                ratatui::layout::Constraint::Length(1),
            ])
            .areas(header);
            render_dashboard(
                frame,
                dashboard,
                footer,
                &filtered_jobs,
                position.is_some(),
                animation_start.elapsed(),
            );
            let repo = filters
                .repo
                .as_deref()
                .unwrap_or("*")
                .rsplit('/')
                .next()
                .unwrap_or("*");
            frame.render_widget(
                Paragraph::new(format!(
                    " r:{repo}  t:{}  s:{}",
                    filters.task.as_deref().unwrap_or("*"),
                    filters.state.as_deref().unwrap_or("*")
                ))
                .style(Style::default().fg(Color::LightCyan)),
                filter_row,
            );
            let [cards, area] = ratatui::layout::Layout::vertical([
                ratatui::layout::Constraint::Length(if filtered_jobs.is_empty() { 0 } else { 5 }),
                ratatui::layout::Constraint::Min(1),
            ])
            .areas(area);
            render_job_cards(frame, cards, &filtered_jobs, &metadata, selected.as_deref());
            page = area.height.saturating_sub(3).max(1) as usize;
            let visible: Vec<&String> = match &selected {
                Some(id) => job_lines
                    .iter()
                    .filter(|(job, _)| job == id)
                    .map(|(_, line)| line)
                    .collect(),
                None => {
                    // Preserve first appearance order and chronological order inside each job.
                    let mut groups: Vec<(&str, Vec<&String>)> = Vec::new();
                    for line in &lines {
                        let id = line
                            .strip_prefix('[')
                            .and_then(|s| s.split_once("] "))
                            .filter(|(id, _)| {
                                id.len() == 8 && id.bytes().all(|b| b.is_ascii_hexdigit())
                            })
                            .map(|(id, _)| id)
                            .unwrap_or("");
                        if filters.active() && !id.is_empty() && !filtered_jobs.keys().any(|key| key.starts_with(id)) { continue; }
                        if let Some((_, entries)) = groups.iter_mut().find(|(key, _)| *key == id) {
                            entries.push(line);
                        } else {
                            groups.push((id, vec![line]));
                        }
                    }
                    groups
                        .into_iter()
                        .flat_map(|(_, entries)| entries)
                        .collect()
                }
            };
            let visible: Vec<_> = visible
                .into_iter()
                .filter(|line| rodtui::log_view::matches(line, &query))
                .collect();
            let body =
                render_log_lines(&visible, expanded, &metadata, area.width.saturating_sub(2), &summary_motion);
            let body: Vec<_> = body
                .into_iter()
                .map(|line| rodtui::log_view::highlight(line, &query))
                .collect();
            let body = if body.is_empty() {
                vec![Line::from("Waiting for job logs...")]
            } else {
                body
            };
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
                .title(format!(
                    " Orb | {} | {state} ",
                    selected.as_deref().unwrap_or(target)
                ))
                 .title_bottom(format!(" / {} ", query))
                ;
            let paragraph = Paragraph::new(body.clone()).wrap(Wrap { trim: false });
            // Ratatui measures wrapped rows, including wide Unicode characters.
            bottom = paragraph
                .line_count(area.width.saturating_sub(2).max(1))
                .saturating_sub(page);
            top = position.unwrap_or(bottom).min(bottom);
            let inner = block.inner(area);
            frame.render_widget(block, area);
            let [sticky, viewport] = ratatui::layout::Layout::vertical([
                ratatui::layout::Constraint::Length(1),
                ratatui::layout::Constraint::Min(0),
            ])
            .areas(inner);
            if let Some(header) = rodtui::log_view::sticky_header(&body, inner.width, top) {
                frame.render_widget(Paragraph::new(header), sticky);
            }
            // The pinned header already represents a group boundary at the top.
            let mut row = 0usize;
            let mut skip = 0usize;
            for line in &body {
                if row == top && line.spans.iter().any(|span| span.content.contains("")) {
                    skip = 1;
                    break;
                }
                if row > top {
                    break;
                }
                row += Paragraph::new(line.clone())
                    .wrap(Wrap { trim: false })
                    .line_count(inner.width.max(1));
            }
            frame.render_widget(
                paragraph.scroll((top.saturating_add(skip).min(u16::MAX as usize) as u16, 0)),
                viewport,
            );
            if let Some(opened) = filter_menu {
                use ratatui::{layout::Rect, widgets::Clear};
                let screen = frame.area();
                let timing = rodtui::motion::Timing {
                    duration_ms: 180,
                    easing: rodtui::motion::Easing::CubicOut,
                };
                let progress =
                    timing.sample(opened.elapsed(), std::env::var_os("NO_COLOR").is_some());
                let width = screen.width.min(52);
                let height = screen.height.min(14);
                let x = screen.x + screen.width.saturating_sub(width) / 2;
                let y = screen.y
                    + ((screen.height.saturating_sub(height) / 2) as f64 * progress) as u16;
                let popup = Rect::new(x, y, width, height);
                frame.render_widget(Clear, popup);
                frame.render_widget(
                    Paragraph::new({
                        let mut rows = vec![
                            Line::from("Tab: Repo / Task / State"),
                            Line::from(format!(
                                "{} / {}",
                                ["Repo", "Task", "State"][filter_kind],
                                filter_query
                            )),
                        ];
                        let capacity = height.saturating_sub(5) as usize;
                        let start = filter_index.saturating_sub(capacity.saturating_sub(1));
                        for (index, value) in choices.iter().enumerate().skip(start).take(capacity)
                        {
                            rows.push(Line::styled(
                                format!(
                                    " {} {}",
                                    if index == filter_index { "›" } else { " " },
                                    value.as_deref().unwrap_or("All")
                                ),
                                Style::default().fg(if index == filter_index {
                                    Color::LightCyan
                                } else {
                                    Color::Reset
                                }),
                            ));
                        }
                        rows.push(Line::from("Enter Apply · Esc Close"));
                        rows
                    })
                    .block(
                        Block::default()
                            .borders(Borders::ALL)
                            .title(" Filters ")
                            .border_style(Style::default().fg(Color::LightCyan)),
                    ),
                    popup,
                );
            }
        })?;
        if event::poll(Duration::from_millis(if summary_motion.is_empty() {
            100
        } else {
            33
        }))? {
            match event::read()? {
                Event::Key(key) if filter_menu.is_some() => match key.code {
                    KeyCode::Esc => filter_menu = None,
                    KeyCode::Tab => {
                        filter_kind = (filter_kind + 1) % 3;
                        filter_query.clear();
                        filter_index = 0;
                    }
                    KeyCode::Up => filter_index = filter_index.saturating_sub(1),
                    KeyCode::Down => {
                        filter_index = (filter_index + 1).min(choices.len().saturating_sub(1))
                    }
                    KeyCode::Backspace => {
                        filter_query.pop();
                        filter_index = 0;
                    }
                    KeyCode::Enter => {
                        if let Some(value) = choices.get(filter_index) {
                            match filter_kind {
                                0 => filters.repo = value.clone(),
                                1 => filters.task = value.clone(),
                                _ => filters.state = value.clone(),
                            }
                            position = None;
                        }
                        filter_menu = None;
                    }
                    KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                        return Ok(())
                    }
                    KeyCode::Char(c) if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                        filter_query.push(c);
                        filter_index = 0;
                    }
                    _ => {}
                },
                Event::Key(key) if searching => {
                    match key.code {
                        KeyCode::Esc => {
                            query.clear();
                            searching = false;
                        }
                        KeyCode::Enter => searching = false,
                        KeyCode::Backspace => {
                            query.pop();
                        }
                        KeyCode::Char(c) if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                            query.push(c)
                        }
                        _ => {}
                    }
                    position = None;
                }
                Event::Key(key) => match key.code {
                    KeyCode::Char('f') => {
                        filter_menu = if filter_menu.is_some() {
                            None
                        } else {
                            Some(std::time::Instant::now())
                        };
                    }
                    KeyCode::Enter if filter_menu.is_some() => {
                        filter_menu = None;
                    }
                    KeyCode::Esc if filter_menu.is_some() => {
                        filter_menu = None;
                    }
                    KeyCode::Char('/') => {
                        searching = true;
                    }
                    KeyCode::Char('n') => position = Some(top.saturating_add(page).min(bottom)),
                    KeyCode::Char('N') => position = Some(top.saturating_sub(page)),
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
                    KeyCode::Char('v') => {
                        expanded = !expanded;
                        position = None;
                    }
                    KeyCode::Char('r') => {
                        cycle_filter(&mut filters.repo, metadata.values().filter_map(|v| v["repository"].as_str().or_else(|| v["project"].as_str()).map(str::to_owned)));
                        position = None;
                    }
                    KeyCode::Char('t') => {
                        cycle_filter(&mut filters.task, metadata.values().filter_map(|v| v["task"].as_str().map(str::to_owned)));
                        position = None;
                    }
                    KeyCode::Char('s') => {
                        cycle_filter(&mut filters.state, jobs.values().cloned());
                        position = None;
                    }
                    KeyCode::Char('0') => { filters = Filters::default(); position = None; }
                    KeyCode::Tab => {
                        let keys: Vec<_> = filtered_jobs.keys().collect();
                        selected = match selected
                            .as_ref()
                            .and_then(|id| keys.iter().position(|key| *key == id))
                        {
                            Some(i) => keys.get(i + 1).map(|id| (*id).clone()),
                            None => keys.first().map(|id| (*id).clone()),
                        };
                        position = None;
                    }
                    KeyCode::Esc => {
                        selected = None;
                        position = None;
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

/// Render the structured Rodlog protocol without leaking JSON into the terminal.
fn readable(line: &str) -> String {
    let Ok(event) = serde_json::from_str::<serde_json::Value>(line) else {
        return line.to_owned();
    };
    let event = normalize_event(event);
    let kind = event["type"].as_str().unwrap_or("event");
    let job = event["jobId"].as_str().unwrap_or("");
    let short: String = job.chars().take(8).collect();
    let message = match kind {
        "semantic.output" if event["diagnostic"].is_object() => {
            format!("◆diagnostic {}", format_diagnostic(&event["diagnostic"]))
        }
        "semantic.output" if event["semantic"]["kind"].as_str() == Some("summary.block") => {
            format!(
                "◆summary {}",
                serde_json::json!({"tool":event["tool"],"rows":event["semantic"]["rows"]})
            )
        }
        "semantic.output" if event["semantic"]["kind"].as_str() == Some("summary.row") => {
            let label = event["semantic"]["label"].as_str().unwrap_or("");
            let value = event["semantic"]["value"].as_str().unwrap_or("");
            format!(
                "◆ {} | {} | {}",
                event["tool"].as_str().unwrap_or("summary"),
                label,
                value
            )
        }
        "semantic.output" => event["text"].as_str().unwrap_or("").trim_end().to_owned(),
        "runner.stage" => {
            let fields = &event["fields"];
            if fields["code"].as_str() == Some("build_failed")
                || fields["stage"].as_str() == Some("build_failed")
            {
                let message = fields["message"].as_str().unwrap_or("Build step failed");
                let category = fields["category"].as_str().unwrap_or("unknown");
                format!("Build failed · {category}\n  {message}")
            } else {
            let stage = fields["stage"]
                .as_str()
                .unwrap_or("event")
                .replace('_', " ");
            let detail = fields
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(key, _)| matches!(key.as_str(), "task" | "status" | "cacheHit" | "durationMs"))
                .map(|(key, value)| {
                    if key == "durationMs" { return format_duration(value.as_i64().unwrap_or(0)); }
                    format!(
                        "{key}: {}",
                        value
                            .as_str()
                            .map(str::to_owned)
                            .unwrap_or_else(|| value.to_string())
                    )
                })
                .collect::<Vec<_>>()
                .join(" · ");
            if detail.is_empty() {
                stage
            } else {
                format!("{stage} · {detail}")
            }
            }
        }
        "command.started" => format!(
            "▶ {}",
            event["argv"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
                .collect::<Vec<_>>()
                .join(" ")
        ),
        "command.finished" => format!(
            "{} · {}",
            event["status"].as_str().unwrap_or("finished"),
            format_duration(event["durationMs"].as_i64().unwrap_or(0))
        ),
        _ => format!("{kind} · {}", event["status"].as_str().unwrap_or("")),
    };
    if short.is_empty() {
        message
    } else {
        format!("[{short}] {message}")
    }
}

/// Track observed job states without inventing progress percentages.
fn observe_job(jobs: &mut BTreeMap<String, String>, line: &str) {
    let Ok(event) = serde_json::from_str::<serde_json::Value>(line) else {
        return;
    };
    let event = normalize_event(event);
    let Some(id) = event["jobId"].as_str() else {
        return;
    };
    let kind = event["type"].as_str().unwrap_or("");
    let state = match kind {
        "command.started" => "running",
        "runner.stage" if event["fields"]["stage"].as_str() == Some("execution_finished") => {
            match event["fields"]["status"].as_str() {
                Some("succeeded") => "succeeded",
                Some("failed") => "failed",
                Some("cancelled") => "cancelled",
                _ => "unknown",
            }
        }
        "runner.stage"
            if event["fields"]["stage"].as_str() == Some("build_failed")
                || event["fields"]["code"].as_str() == Some("build_failed") =>
        {
            "failed"
        }
        "runner.stage" => "running",
        "command.finished" => match event["status"].as_str() {
            Some("failed") => "failed",
            _ => "running",
        },
        _ => match event["status"].as_str() {
            Some("succeeded") => "succeeded",
            Some("failed") => "failed",
            Some("running") => "running",
            _ => return,
        },
    };
    if state == "running"
        && jobs
            .get(id)
            .is_some_and(|old| matches!(old.as_str(), "failed" | "succeeded" | "cancelled"))
    {
        return;
    }
    if jobs.len() < 2000 || jobs.contains_key(id) {
        jobs.insert(id.to_owned(), state.to_owned());
    }
}

/// Compose actual RodTUI SDK components in the existing live Ratatui frame.
fn render_dashboard(
    frame: &mut ratatui::Frame<'_>,
    header: ratatui::layout::Rect,
    footer: ratatui::layout::Rect,
    jobs: &BTreeMap<String, String>,
    paused: bool,
    elapsed: Duration,
) {
    use ratatui::layout::{Constraint, Layout};
    use rodtui::{
        ir::ComponentSpec,
        layout_engine::{render_component, UiRuntimeState},
        style::{ColorSupport, ThemeName},
    };
    use serde_json::json;
    let theme = ThemeName::Graphite;
    let support = ColorSupport::detect();
    let mut runtime = UiRuntimeState::default();
    let mut cursor = 0;
    let [title, counts] =
        Layout::vertical([Constraint::Length(1), Constraint::Length(2)]).areas(header);
    let badge = ComponentSpec::new("status").with_prop(
        "label",
        json!(if paused { "ORB / PAUSED" } else { "ORB / LIVE" }),
    );
    render_component(
        frame,
        title,
        &badge,
        Style::default(),
        theme,
        support,
        &mut runtime,
        &mut cursor,
    );
    let cells = Layout::horizontal([
        Constraint::Fill(1),
        Constraint::Fill(1),
        Constraint::Fill(1),
    ])
    .split(counts);
    for (index, (state, label, semantic)) in [
        ("running", "Active", "info"),
        ("succeeded", "OK", "success"),
        ("failed", "Failed", "error"),
    ]
    .into_iter()
    .enumerate()
    {
        let count = jobs.values().filter(|v| v.as_str() == state).count();
        let node = ComponentSpec::new("status")
            .with_prop(
                "label",
                json!(if state == "running" && count > 0 {
                    format!(
                        "{} {label} {count}",
                        rodtui::log_view::activity_spinner(
                            elapsed,
                            std::env::var_os("REDUCE_MOTION").is_some()
                        )
                    )
                } else {
                    format!("{label} {count}")
                }),
            )
            .with_prop("state", json!(semantic));
        render_component(
            frame,
            cells[index],
            &node,
            Style::default(),
            theme,
            support,
            &mut runtime,
            &mut cursor,
        );
    }
    let bar = ComponentSpec::new("statusbar")
        .with_prop("left", json!("Tab Job"))
        .with_prop("center", json!("f Filters"))
        .with_prop("right", json!("q Quit"));
    render_component(
        frame,
        footer,
        &bar,
        Style::default(),
        theme,
        support,
        &mut runtime,
        &mut cursor,
    );
}

/// Render a compact window of job cards using RodTUI's block and status widgets.
fn render_job_cards(
    frame: &mut ratatui::Frame<'_>,
    area: ratatui::layout::Rect,
    jobs: &BTreeMap<String, String>,
    metadata: &BTreeMap<String, serde_json::Value>,
    selected: Option<&str>,
) {
    use ratatui::layout::{Constraint, Layout};
    use rodtui::{
        ir::ComponentSpec,
        layout_engine::{render_component, UiRuntimeState},
        style::{ColorSupport, ThemeName},
    };
    use serde_json::json;
    if area.height == 0 || jobs.is_empty() {
        return;
    }
    let count = ((area.width / 26).max(1).min(3) as usize).min(jobs.len());
    let start = selected
        .and_then(|id| jobs.keys().position(|key| key == id))
        .unwrap_or(0);
    let cells = Layout::horizontal(vec![Constraint::Fill(1); count]).split(area);
    for ((id, state), cell) in jobs.iter().skip(start).take(count).zip(cells.iter()) {
        let short: String = id.chars().take(8).collect();
        let semantic = match state.as_str() {
            "failed" => "error",
            "succeeded" => "success",
            _ => "info",
        };
        let (r, g, b) = job_color(&short);
        let info = metadata.get(id);
        let repo = info
            .and_then(|v| v["repository"].as_str())
            .unwrap_or("repository unknown");
        let task = info
            .and_then(|v| v["task"].as_str())
            .unwrap_or("task unknown");
        let tint = format!("#{r:02x}{g:02x}{b:02x}");
        let task = match info.and_then(job_time) {
            Some(time) => format!("{task} · {time}"),
            None => task.to_owned(),
        };
        let node: ComponentSpec = serde_json::from_value(json!({
            "type":"block", "props":{"title": if selected == Some(id.as_str()) { format!("> {short}") } else { short }},
            "style":{"border":"rounded","fg":tint},
            "children":[{"type":"text","props":{"text":repo.rsplit('/').next().unwrap_or(repo)}},{"type":"text","props":{"text":task}},{"type":"status","props":{"label":state,"state":semantic}}]
        })).unwrap_or_else(|_| ComponentSpec::new("status").with_prop("label", json!(state)).with_prop("state", json!(semantic)));
        render_component(
            frame,
            *cell,
            &node,
            Style::default(),
            ThemeName::Graphite,
            ColorSupport::detect(),
            &mut UiRuntimeState::default(),
            &mut 0,
        );
    }
}

/// Accept lifecycle records embedded in older Rodlog semantic output as well.
fn normalize_event(mut event: serde_json::Value) -> serde_json::Value {
    if event["type"].as_str() == Some("semantic.output") {
        let fields = event["text"]
            .as_str()
            .and_then(|text| text.split_once("[orb-runner]"))
            .and_then(|(_, payload)| {
                serde_json::from_str::<serde_json::Value>(payload.trim()).ok()
            });
        if let Some(fields) = fields {
            if fields["stage"].is_string() || fields["code"].is_string() {
                event["type"] = serde_json::json!("runner.stage");
                event["fields"] = fields;
            }
        }
    }
    event
}

/// Keep job identity independent from semantic success and error colors.
fn job_color(id: &str) -> (u8, u8, u8) {
    const PALETTE: [(u8, u8, u8); 8] = [
        (196, 181, 253),
        (103, 232, 249),
        (249, 168, 212),
        (147, 197, 253),
        (253, 186, 116),
        (165, 180, 252),
        (216, 180, 254),
        (94, 234, 212),
    ];
    let hash = id.bytes().fold(0usize, |hash, byte| {
        hash.wrapping_mul(31).wrapping_add(byte as usize)
    });
    PALETTE[hash % PALETTE.len()]
}

/// Collapse adjacent identical records only in the view; keep the original buffer.
fn render_log_lines<'a>(
    visible: &[&'a String],
    expanded: bool,
    metadata: &BTreeMap<String, serde_json::Value>,
    width: u16,
    summary_motion: &BTreeMap<String, std::time::Instant>,
) -> Vec<Line<'a>> {
    use ratatui::text::Span;
    let mut result = Vec::new();
    let mut previous_id = "";
    let mut previous_tool = String::new();
    let mut index = 0;
    while index < visible.len() {
        let line = visible[index].as_str();
        let mut count = 1;
        while !expanded && index + count < visible.len() && visible[index + count].as_str() == line
        {
            count += 1;
        }
        index += count;
        let color = if line.contains("failed") || line.contains("error") {
            Color::LightRed
        } else if line.contains("succeeded") {
            Color::LightGreen
        } else {
            Color::Reset
        };
        let mut spans = Vec::new();
        let message = if let Some((id, message)) = line
            .strip_prefix('[')
            .and_then(|s| s.split_once("] "))
            .filter(|(id, _)| id.len() == 8 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            if id != previous_id {
                previous_tool.clear();
                let (r, g, b) = job_color(id);
                let time = metadata
                    .iter()
                    .find(|(key, _)| key.starts_with(id))
                    .and_then(|(_, info)| job_time(info));
                // Use runner metadata rather than guessing the repository from output.
                let info = metadata
                    .iter()
                    .find(|(key, _)| key.starts_with(id))
                    .map(|(_, value)| value);
                let repo =
                    info.and_then(|v| v["repository"].as_str().or_else(|| v["project"].as_str()));
                let task = info.and_then(|v| v["task"].as_str());
                let mut label = repo
                    .map(|name| name.rsplit('/').next().unwrap_or(name).to_owned())
                    .unwrap_or_default();
                if let Some(task) = task {
                    if !label.is_empty() {
                        label.push(' ');
                    }
                    label.push_str(task);
                }
                if !label.is_empty() {
                    label.push_str(" / ");
                }
                label.push_str(id);
                if let Some(time) = time {
                    label.push_str(" / ");
                    label.push_str(&time);
                }
                // Prefer repository identity on narrow terminals; retain the ID when it fits.
                let budget = width.saturating_sub(6) as usize;
                if label.chars().count() > budget {
                    label = match repo {
                        Some(name) => format!("{} / {id}", name.rsplit('/').next().unwrap_or(name)),
                        None => id.to_owned(),
                    };
                }
                if label.chars().count() > budget {
                    label = label.chars().take(budget).collect();
                }
                result.push(rodtui::log_view::centered_label(
                    width,
                    &label,
                    ColorSupport::detect().adapt(Color::Rgb(r, g, b)),
                ));
            }
            previous_id = id;
            message
        } else {
            previous_id = "";
            line
        };
        let message = if !expanded && message.starts_with("Build failed") {
            message.split(';').next().unwrap_or(message)
        } else {
            message
        };
        if let Some(payload) = message.strip_prefix("◆summary ") {
            if let Ok(summary) = serde_json::from_str::<serde_json::Value>(payload) {
                let rows = [
                    "Test Files",
                    "Tests",
                    "Start at",
                    "Duration",
                    "Tasks",
                    "Cached",
                    "Time",
                ]
                .iter()
                .filter_map(|label| {
                    summary["rows"][*label]
                        .as_str()
                        .map(|value| (label.to_string(), value.to_owned()))
                })
                .collect::<Vec<_>>();
                let timing = rodtui::motion::Timing {
                    duration_ms: 450,
                    easing: rodtui::motion::Easing::CubicOut,
                };
                let progress = summary_motion.get(line).map_or(1.0, |started| {
                    timing.sample(
                        started.elapsed(),
                        std::env::var_os("REDUCE_MOTION").is_some(),
                    )
                });
                result.extend(rodtui::log_view::test_summary_animated(
                    summary["tool"].as_str().unwrap_or("summary"),
                    &rows,
                    width,
                    progress,
                ));
                continue;
            }
        }
        if let Some(diagnostic) = message.strip_prefix("◆diagnostic ") {
            let mut parts = diagnostic.lines();
            let first = parts.next().unwrap_or("");
            let details: Vec<_> = parts.collect();
            result.push(Line::from(vec![
                Span::styled(first.to_owned(), Style::default().fg(color)),
                Span::styled(
                    if !expanded && !details.is_empty() {
                        format!("  ▸ {} details [v]", details.len())
                    } else {
                        String::new()
                    },
                    Style::default().fg(Color::Gray),
                ),
            ]));
            if expanded {
                for detail in details {
                    result.push(rodtui::log_view::ansi_line(
                        detail,
                        Style::default().fg(color),
                    ));
                }
            }
            continue;
        }
        // Render structured tool summaries with a compact label and value.
        if let Some(summary) = message.strip_prefix("◆ ") {
            let fields: Vec<_> = summary.splitn(3, " | ").collect();
            if fields.len() == 3 {
                let value_color =
                    if fields[2].contains("failed") && !fields[2].starts_with("0 failed") {
                        Color::LightRed
                    } else if fields[2].contains("passed") || fields[2].contains("successful") {
                        Color::LightGreen
                    } else {
                        Color::Reset
                    };
                // Keep consecutive summary rows under one tool heading.
                if previous_tool != fields[0] {
                    result.push(Line::from(""));
                    result.push(rodtui::log_view::centered_label(
                        width,
                        &fields[0].to_uppercase(),
                        Color::LightCyan,
                    ));
                    previous_tool = fields[0].to_owned();
                }
                result.push(Line::from(vec![
                    Span::raw("  "),
                    Span::styled(
                        format!("{}: ", fields[1]),
                        Style::default().fg(Color::Gray),
                    ),
                    Span::styled(fields[2].to_owned(), Style::default().fg(value_color)),
                ]));
                continue;
            }
        }
        previous_tool.clear();
        // Render workspace boundaries separately from the job identity.
        if let Some(package) = message.strip_prefix("▸ ") {
            result.push(rodtui::log_view::centered_label(
                width,
                package,
                ColorSupport::detect().adapt(Color::Rgb(125, 211, 252)),
            ));
            continue;
        }
        // Test results and warnings have independent semantic colors.
        let color = if message.trim_start().starts_with('✓') {
            Color::LightGreen
        } else if message.trim_start().starts_with("[warn]") {
            Color::Yellow
        } else {
            color
        };
        let mut parts = message.lines();
        let first = parts.next().unwrap_or("");
        // Keep successful test output readable without flooding the terminal with green.
        if let Some(test) = first.trim_start().strip_prefix('✓') {
            spans.push(Span::styled("✓", Style::default().fg(Color::LightGreen)));
            if let Some((name, duration)) = test.rsplit_once(' ').filter(|(_, value)| {
                value
                    .strip_suffix("ms")
                    .or_else(|| value.strip_suffix('s'))
                    .is_some_and(|n| n.parse::<f64>().is_ok())
            }) {
                spans.push(Span::raw(name.to_owned()));
                spans.push(Span::styled(
                    format!(" {duration}"),
                    Style::default().fg(Color::Gray),
                ));
            } else {
                spans.push(Span::raw(test.to_owned()));
            }
        } else {
            spans.extend(rodtui::log_view::ansi_line(first, Style::default().fg(color)).spans);
        }
        let details: Vec<_> = parts.collect();
        if count > 1 {
            spans.push(Span::styled(
                format!(" ×{count}"),
                Style::default().fg(Color::Gray),
            ));
        }
        result.push(Line::from(spans));
        for detail in details {
            if expanded || !detail.starts_with("  |") {
                result.push(rodtui::log_view::ansi_line(
                    &format!("  {detail}"),
                    Style::default().fg(color),
                ));
            }
        }
    }
    result
}

fn format_duration(ms: i64) -> String {
    if ms >= 60000 {
        format!("{}m {:02}s", ms / 60000, ms / 1000 % 60)
    } else {
        format!("{:.2}s", ms as f64 / 1000.0)
    }
}

/// Render Rodlog's diagnostic contract without reparsing compiler messages.
fn format_diagnostic(d: &serde_json::Value) -> String {
    let level = d["level"].as_str().unwrap_or("diagnostic");
    let code = d["code"].as_str().unwrap_or("");
    let message = d["message"].as_str().unwrap_or("");
    let mut lines = vec![format!("{level} {code}: {message}")];
    if let Some(file) = d["display_file"].as_str().or_else(|| d["file"].as_str()) {
        let mut location = file.to_owned();
        for key in ["line", "column"] {
            if let Some(n) = d[key].as_u64().filter(|n| *n > 0) {
                location.push_str(&format!(":{n}"));
            }
        }
        lines.push(format!("→ {location}"));
    }
    for (key, prefix) in [
        ("source_lines", "  |"),
        ("notes", "note:"),
        ("help", "help:"),
    ] {
        for item in d[key].as_array().into_iter().flatten() {
            if let Some(text) = item.as_str() {
                lines.push(format!("{prefix} {text}"));
            }
        }
    }
    lines.join("\n")
}

/// Show the recorded job start in UTC, never the viewer's arrival time.
fn job_time(info: &serde_json::Value) -> Option<String> {
    let ms = ["startedAt", "started_at"]
        .iter()
        .find_map(|key| info[*key].as_i64())?;
    if ms <= 0 {
        return None;
    }
    // Convert the recorded instant to a fixed UTC-03:00 offset, including date rollover.
    let local = ms / 1000 - 10800;
    let seconds = local.rem_euclid(86400);
    let z = local.div_euclid(86400) + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    Some(format!(
        "{day:02}/{month:02} {:02}:{:02}:{:02}",
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60
    ))
}
