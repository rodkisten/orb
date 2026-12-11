//! End-to-end contracts for trusted local plugins.
#![cfg(unix)]

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    process::{Command, Output},
    sync::atomic::{AtomicUsize, Ordering},
};

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Sandbox {
    root: PathBuf,
    bundle: PathBuf,
}

impl Sandbox {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "orb-plugin-e2e-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));

        fs::create_dir(&root).unwrap();

        let bundle = root.join("bundle");
        fs::create_dir(&bundle).unwrap();

        let manifest = serde_json::json!({
            "apiVersion": "orb.dev/v1",
            "kind": "Plugin",
            "name": "saturn",
            "version": "1.0.0",
            "description": "Saturn lifecycle fixture",
            "entrypoint": "plugin.sh",
            "compatibility": {
                "protocol": 1,
                "orb": ">=0.1.0"
            },
            "commands": [],
            "capabilities": ["completion"],
            "extensions": {
                "rootArgumentsDelegated": true
            }
        });

        fs::write(
            bundle.join("orb.plugin.json"),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();

        let executable = bundle.join("plugin.sh");

        fs::write(
            &executable,
            r#"#!/bin/sh
case "$1" in
  __orb)
    case "$2" in
      complete)
        cat >/dev/null
        printf '%s\n' '{"items":[{"value":"saturn"},{"value":"venus"}]}'
        ;;
    esac
    ;;
  fail)
    exit 37
    ;;
  secret)
    printf '%s' "${ORB_TEST_SECRET-unset}"
    ;;
  *)
    printf '<%s>\n' "$@"
    ;;
esac
"#,
        )
        .unwrap();

        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();

        Self { root, bundle }
    }

    fn orb(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_orb"))
            .args(args)
            .env_remove("COMPLETE")
            .env("XDG_DATA_HOME", self.root.join("data"))
            .env("ORB_TEST_SECRET", "must-not-leak")
            .output()
            .unwrap()
    }

    fn bundle(&self) -> &str {
        self.bundle.to_str().unwrap()
    }

    fn success(&self, args: &[&str]) -> String {
        let output = self.orb(args);
        assert!(
            output.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    }

    fn install(&self) {
        self.success(&["plugins", "install", self.bundle(), "--trust"]);
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn install_requires_explicit_trust() {
    let s = Sandbox::new();
    assert!(!s.orb(&["plugins", "install", s.bundle(),]).status.success());
}

#[test]
fn install_list_doctor_remove() {
    let s = Sandbox::new();
    s.install();

    assert!(s.success(&["plugins", "ls"]).contains("saturn"));
    assert!(s.success(&["plugins", "doctor"]).contains("1.0.0"));
    assert!(s.success(&["ls"]).contains("saturn"));

    s.success(&["plugins", "remove", "saturn"]);

    assert!(!s.success(&["plugins", "ls"]).contains("saturn"));
    assert!(!s.orb(&["saturn"]).status.success());
}

#[test]
fn duplicate_install_is_rejected() {
    let s = Sandbox::new();
    s.install();

    assert!(!s
        .orb(&["plugins", "install", s.bundle(), "--trust",])
        .status
        .success());

    assert!(s.success(&["plugins", "ls"]).contains("saturn"));
}

#[test]
fn preserves_original_arguments() {
    let s = Sandbox::new();
    s.install();

    let result = s.success(&["saturn", "--unknown", "hello world", "--", "ação"]);

    assert_eq!(result, "<--unknown>\n<hello world>\n<-->\n<ação>\n");
}

#[test]
fn preserves_plugin_exit_code() {
    let s = Sandbox::new();
    s.install();

    assert_eq!(s.orb(&["saturn", "fail"]).status.code(), Some(37));
}

#[test]
fn does_not_forward_arbitrary_secrets() {
    let s = Sandbox::new();
    s.install();

    assert_eq!(s.success(&["saturn", "secret"]), "unset");
}

#[test]
fn dynamic_completion_filters_prefix() {
    let s = Sandbox::new();
    s.install();

    assert_eq!(
        s.success(&[
            "complete-plugin",
            "saturn",
            "--cursor",
            "0",
            "--prefix",
            "sat",
        ]),
        "saturn\n"
    );
}

#[test]
fn linked_plugin_removal_preserves_source() {
    let s = Sandbox::new();

    s.success(&["plugins", "link", s.bundle(), "--trust"]);

    assert!(s.success(&["plugins", "ls"]).contains("linked"));

    s.success(&["plugins", "remove", "saturn"]);

    assert!(s.bundle.join("plugin.sh").is_file());
    assert!(s.bundle.join("orb.plugin.json").is_file());
}

#[test]
fn rejects_path_traversal_on_removal() {
    let s = Sandbox::new();
    s.install();

    assert!(!s.orb(&["plugins", "remove", "../bundle",]).status.success());

    assert!(s.bundle.join("plugin.sh").is_file());
}

#[test]
fn rejects_malformed_manifest() {
    let s = Sandbox::new();

    fs::write(s.bundle.join("orb.plugin.json"), "{invalid json").unwrap();

    assert!(!s
        .orb(&["plugins", "install", s.bundle(), "--trust",])
        .status
        .success());
}

#[test]
fn rejects_oversized_manifest() {
    let s = Sandbox::new();

    fs::write(
        s.bundle.join("orb.plugin.json"),
        vec![b' '; 1024 * 1024 + 1],
    )
    .unwrap();

    assert!(!s
        .orb(&["plugins", "install", s.bundle(), "--trust",])
        .status
        .success());
}

#[test]
fn rejects_native_command_collision() {
    let s = Sandbox::new();
    let path = s.bundle.join("orb.plugin.json");

    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();

    manifest["name"] = serde_json::json!("watch");

    fs::write(path, serde_json::to_vec(&manifest).unwrap()).unwrap();

    assert!(!s
        .orb(&["plugins", "install", s.bundle(), "--trust",])
        .status
        .success());
}

#[test]
fn rejects_bundle_symlinks() {
    let s = Sandbox::new();

    std::os::unix::fs::symlink("/etc/passwd", s.bundle.join("external-file")).unwrap();

    assert!(!s
        .orb(&["plugins", "install", s.bundle(), "--trust",])
        .status
        .success());

    assert!(!s.success(&["plugins", "ls",]).contains("saturn"));
}

#[test]
fn completion_timeout_is_bounded() {
    let s = Sandbox::new();

    fs::write(s.bundle.join("plugin.sh"), "#!/bin/sh\nexec sleep 10\n").unwrap();

    s.install();

    let start = std::time::Instant::now();

    let result = s.success(&[
        "complete-plugin",
        "saturn",
        "--cursor",
        "0",
        "--prefix",
        "sat",
    ]);

    assert!(result.is_empty());
    assert!(
        start.elapsed() < std::time::Duration::from_secs(3),
        "completion exceeded its execution budget"
    );
}

#[test]
fn completion_rejects_invalid_json() {
    let s = Sandbox::new();

    fs::write(
        s.bundle.join("plugin.sh"),
        "#!/bin/sh\nprintf 'invalid-json'\n",
    )
    .unwrap();

    s.install();

    assert!(s
        .success(&["complete-plugin", "saturn", "--cursor", "0",])
        .is_empty());
}

#[test]
fn completion_rejects_oversized_output() {
    let s = Sandbox::new();

    fs::write(
        s.bundle.join("plugin.sh"),
        "#!/bin/sh\nexec head -c 70000 /dev/zero\n",
    )
    .unwrap();

    s.install();

    assert!(s
        .success(&["complete-plugin", "saturn", "--cursor", "0",])
        .is_empty());
}

#[test]
fn broken_manifest_can_still_be_removed() {
    let s = Sandbox::new();
    s.install();

    fs::write(
        s.root.join("data/orb/plugins/saturn/orb.plugin.json"),
        "{broken",
    )
    .unwrap();

    assert!(!s.orb(&["plugins", "doctor",]).status.success());

    s.success(&["plugins", "remove", "saturn"]);

    assert!(s.success(&["plugins", "ls",]).is_empty());
}

#[test]
fn link_requires_explicit_trust() {
    let s = Sandbox::new();

    assert!(!s.orb(&["plugins", "link", s.bundle(),]).status.success());
}

/// Configure a plugin whose arguments are validated by Orb.
fn declarative_plugin(s: &Sandbox) {
    let path = s.bundle.join("orb.plugin.json");

    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();

    manifest["extensions"] = serde_json::json!({});
    manifest["commands"] = serde_json::json!([
        {
            "name": "render",
            "description": "Render a fixture",
            "aliases": ["r"],
            "args": [
                {
                    "name": "text",
                    "long": "text",
                    "short": "t",
                    "type": "string",
                    "required": true
                },
                {
                    "name": "style",
                    "long": "style",
                    "type": "enum",
                    "values": ["dots", "pulse"]
                }
            ]
        }
    ]);

    fs::write(path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();

    s.install();
}

#[test]
fn declarative_command_preserves_arguments() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    assert_eq!(
        s.success(&[
            "saturn",
            "render",
            "--text",
            "Olá Saturno",
            "--style",
            "pulse",
        ]),
        "<render>\n<--text>\n<Olá Saturno>\n<--style>\n<pulse>\n"
    );
}

#[test]
fn declarative_command_preserves_alias() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    assert_eq!(
        s.success(&["saturn", "r", "-t", "hello",]),
        "<r>\n<-t>\n<hello>\n"
    );
}

#[test]
fn declarative_command_requires_mandatory_arguments() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    assert!(!s.orb(&["saturn", "render",]).status.success());
}

#[test]
fn declarative_command_rejects_invalid_enum() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    assert!(!s
        .orb(&["saturn", "render", "--text", "hello", "--style", "invalid",])
        .status
        .success());
}

#[test]
fn declarative_command_rejects_unknown_flags() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    assert!(!s
        .orb(&["saturn", "render", "--text", "hello", "--unknown",])
        .status
        .success());
}

#[test]
fn declarative_help_exposes_manifest_metadata() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    let help = s.success(&["saturn", "render", "--help"]);

    assert!(help.contains("Render a fixture"));
    assert!(help.contains("--text"));
    assert!(help.contains("--style"));
}

#[test]
fn static_completion_includes_installed_plugin() {
    let s = Sandbox::new();
    declarative_plugin(&s);

    let completion = s.success(&["completion", "zsh", "--static-script"]);

    assert!(completion.contains("saturn"));
    assert!(completion.contains("render"));
}

#[test]
fn completion_supports_json_output() {
    let s = Sandbox::new();
    s.install();

    let output = s.success(&[
        "complete-plugin",
        "saturn",
        "--format",
        "json",
        "--cursor",
        "0",
        "--prefix",
        "sat",
    ]);

    let result: serde_json::Value = serde_json::from_str(&output).unwrap();

    assert_eq!(result["items"][0]["value"], "saturn");
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
}

#[test]
fn completion_supports_tsv_output() {
    let s = Sandbox::new();
    s.install();

    let output = s.success(&[
        "complete-plugin",
        "saturn",
        "--format",
        "tsv",
        "--cursor",
        "0",
        "--prefix",
        "sat",
    ]);

    assert_eq!(output, "saturn\t\t\n");
}

#[test]
fn missing_plugin_returns_empty_json_candidates() {
    let s = Sandbox::new();

    let output = s.success(&[
        "complete-plugin",
        "nonexistent",
        "--format",
        "json",
        "--cursor",
        "0",
    ]);

    let result: serde_json::Value = serde_json::from_str(&output).unwrap();

    assert_eq!(result["items"], serde_json::json!([]));
}
