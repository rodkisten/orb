//! Framework-independent OPP completion handler.
use serde_json::{json, Value};
use std::io::{self, Read, Write};

pub fn handle_completion(provider: impl FnOnce(&Value) -> io::Result<Vec<Value>>) -> io::Result<bool> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 || args[0] != "__orb" || args[1] != "complete" { return Ok(false); }
    let mut input = Vec::new();
    io::stdin().lock().take(65537).read_to_end(&mut input)?;
    if input.len() > 65536 { return Err(io::Error::other("completion request too large")); }
    let request: Value = serde_json::from_slice(&input).map_err(io::Error::other)?;
    let valid = request["protocol"] == 1 && request["method"] == "complete"
        && request["prefix"].is_string()
        && request["args"].as_array().is_some_and(|args| args.iter().all(Value::is_string)
            && request["cursor"].as_u64().is_some_and(|cursor| cursor <= args.len() as u64));
    if !valid { return Err(io::Error::other("invalid completion request")); }
    let items: Vec<_> = provider(&request)?.into_iter().take(100).collect();
    let output = serde_json::to_vec(&json!({"items":items})).map_err(io::Error::other)?;
    if output.len() + 1 > 65536 { return Err(io::Error::other("completion response too large")); }
    let mut stdout = io::stdout().lock();
    stdout.write_all(&output)?;
    stdout.write_all(b"\n")?;
    Ok(true)
}
