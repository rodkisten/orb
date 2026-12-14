//! Bounded, opt-in completion requests to trusted installed plugins.
use super::registry::Installed;
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

const LIMIT: u64 = 64 * 1024;
const TIMEOUT: Duration = Duration::from_millis(250);

#[derive(Serialize)]
pub struct Request<'a> {
    pub protocol: u8,
    pub method: &'a str,
    pub args: &'a [String],
    pub cursor: usize,
    pub prefix: &'a str,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Item {
    pub value: String,
    pub description: Option<String>,
    pub kind: Option<String>,
}

#[derive(Deserialize)]
struct Response {
    items: Vec<Item>,
}

/// Return no candidates on unsupported capability, failure or timeout.
pub fn query(plugin: &Installed, request: &Request<'_>) -> Vec<Item> {
    if !plugin
        .manifest
        .capabilities
        .iter()
        .any(|cap| cap == "completion")
    {
        return Vec::new();
    }
    query_inner(plugin, request).unwrap_or_default()
}

fn query_inner(plugin: &Installed, request: &Request<'_>) -> Option<Vec<Item>> {
    let mut input = serde_json::to_vec(request).ok()?;
    input.push(b'\n');
    if input.len() as u64 > LIMIT {
        return None;
    }
    let deadline = Instant::now() + TIMEOUT;
    let mut command = Command::new(&plugin.executable);
    command
        .args(["__orb", "complete"])
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for key in [
        "PATH",
        "HOME",
        "LANG",
        "LC_ALL",
        "SYSTEMROOT",
        "USERPROFILE",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command.spawn().ok()?;
    let mut stdin = child.stdin.take().expect("piped stdin");
    let stdout = child.stdout.take().expect("piped stdout");
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = stdin.write_all(&input);
    });
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes);
        let _ = tx.send(result);
    });
    let result = (|| {
        let bytes = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .ok()?
            .ok()?;
        if bytes.len() as u64 > LIMIT {
            return None;
        }
        loop {
            if let Some(status) = child.try_wait().ok()? {
                if !status.success() {
                    return None;
                }
                break;
            }
            if Instant::now() >= deadline {
                return None;
            }
            thread::sleep(Duration::from_millis(2));
        }
        let response: Response = serde_json::from_slice(&bytes).ok()?;
        Some(
            response
                .items
                .into_iter()
                .filter(|item| {
                    !item.value.is_empty()
                        && !item.value.chars().any(char::is_control)
                        && item.value.starts_with(request.prefix)
                })
                .take(100)
                .collect(),
        )
    })();
    if result.is_none() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}
