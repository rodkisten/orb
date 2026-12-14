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

#[cfg(unix)]
mod rodlog {
    use super::*;
    use std::{
        fs,
        os::unix::fs::PermissionsExt,
        sync::atomic::{AtomicU64, Ordering},
    };

    static NEXT: AtomicU64 = AtomicU64::new(0);

    struct Sandbox(PathBuf);

    impl Sandbox {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "orb-protocol-rodlog-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));

            fs::create_dir(&path).unwrap();

            Self(path)
        }

        fn install(&self, body: &str) {
            let path = self.0.join("rodlog");

            fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();

            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        }

        fn command(&self) -> Command {
            let mut command = Command::new(env!("CARGO_BIN_EXE_orb"));

            let path = format!("{}:/usr/bin:/bin", self.0.display());

            command.env("PATH", path);

            command
        }
    }

    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn pretty_invokes_existing_renderer() {
        let sandbox = Sandbox::new();

        sandbox.install(
            r#"
printf 'RODLOG_ACTIVE\n'
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
    shift
done
shift
exec "$@"
"#,
        );

        let output = sandbox
            .command()
            .args(["result", "--pretty", "--file"])
            .arg(fixture("succeeded"))
            .output()
            .unwrap();

        assert!(output.status.success());

        let stdout = String::from_utf8_lossy(&output.stdout);

        assert!(stdout.contains("RODLOG_ACTIVE"));
        assert!(stdout.contains("ORB RESULT V1"));
    }

    #[test]
    fn renderer_preserves_semantic_exit_codes() {
        let sandbox = Sandbox::new();

        sandbox.install(
            r#"
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
    shift
done
shift
exec "$@"
"#,
        );

        for (name, code) in [
            ("succeeded", 0),
            ("running", 75),
            ("failed", 42),
            ("ambiguous", 75),
        ] {
            let output = sandbox
                .command()
                .args(["result", "--pretty", "--file"])
                .arg(fixture(name))
                .output()
                .unwrap();

            assert_eq!(output.status.code(), Some(code), "{name}");
        }
    }

    #[test]
    fn renderer_failure_cannot_hide_operation_failure() {
        let sandbox = Sandbox::new();

        sandbox.install("exit 99");

        let output = sandbox
            .command()
            .args(["result", "--pretty", "--file"])
            .arg(fixture("failed"))
            .output()
            .unwrap();

        assert_eq!(output.status.code(), Some(42));

        assert!(String::from_utf8_lossy(&output.stdout).contains("ORB RESULT V1"));

        assert!(String::from_utf8_lossy(&output.stderr).contains("renderer failed"));
    }

    #[test]
    fn json_never_invokes_renderer() {
        let sandbox = Sandbox::new();

        sandbox.install("printf 'UNEXPECTED_RENDERER'; exit 99");

        let output = sandbox
            .command()
            .args(["result", "--json", "--file"])
            .arg(fixture("succeeded"))
            .output()
            .unwrap();

        assert!(output.status.success());

        let result: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();

        assert_eq!(result["status"], "succeeded");
    }

    #[test]
    fn json_and_pretty_are_mutually_exclusive() {
        let sandbox = Sandbox::new();

        let output = sandbox
            .command()
            .args(["result", "--json", "--pretty", "--file"])
            .arg(fixture("succeeded"))
            .output()
            .unwrap();

        assert_eq!(output.status.code(), Some(2));
    }
}
