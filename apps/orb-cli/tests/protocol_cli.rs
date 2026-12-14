//! Exercise the Rust CLI with canonical JavaScript fixtures.

use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../core/protocol/fixtures")
        .join(format!("{name}.json"))
}

#[test]
fn canonical_fixtures_preserve_exit_codes() {
    for (name, expected) in [
        ("succeeded", 0),
        ("running", 75),
        ("failed", 42),
        ("ambiguous", 75),
    ] {
        let output = Command::new(env!("CARGO_BIN_EXE_orb"))
            .args(["result", "--file"])
            .arg(fixture(name))
            .output()
            .unwrap();

        assert_eq!(
            output.status.code(),
            Some(expected),
            "{name}: {}",
            String::from_utf8_lossy(&output.stderr)
        );

        assert!(String::from_utf8_lossy(&output.stdout).contains("ORB RESULT V1"));
    }
}

#[test]
fn canonical_json_roundtrip() {
    let output = Command::new(env!("CARGO_BIN_EXE_orb"))
        .args(["result", "--json", "--file"])
        .arg(fixture("succeeded"))
        .output()
        .unwrap();

    assert!(output.status.success());

    let value: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();

    assert_eq!(value["version"], 1);
    assert_eq!(value["status"], "succeeded");
}

#[test]
fn accepts_piped_mcp_result() {
    let envelope: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture("running")).unwrap()).unwrap();

    let payload = serde_json::json!({
        "protocol": envelope
    });

    let mut child = Command::new(env!("CARGO_BIN_EXE_orb"))
        .args(["result", "--json"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();

    child
        .stdin
        .take()
        .unwrap()
        .write_all(payload.to_string().as_bytes())
        .unwrap();

    let output = child.wait_with_output().unwrap();

    assert_eq!(output.status.code(), Some(75));

    let value: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();

    assert_eq!(value["resumeRequired"], true);
}
