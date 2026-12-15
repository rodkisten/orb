//! Branch-scoped formatting and linting.

use std::{
    collections::BTreeSet,
    io,
    path::Path,
    process::{Command, ExitCode},
};

fn git(root: &Path, args: &[&str]) -> io::Result<String> {
    let output = Command::new("git").current_dir(root).args(args).output()?;

    if !output.status.success() {
        return Err(io::Error::other(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }

    String::from_utf8(output.stdout).map_err(io::Error::other)
}

fn supported(path: &str, lint: bool) -> bool {
    let ext = Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");

    match ext {
        "js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs" | "mts" | "cts" => true,
        "json" | "jsonc" => !lint,
        _ => false,
    }
}

pub fn execute(lint: bool, flag: bool) -> io::Result<ExitCode> {
    let cwd = std::env::current_dir()?;
    let root = git(&cwd, &["rev-parse", "--show-toplevel"])?;
    let root = Path::new(root.trim_end());

    let branch = git(root, &["rev-parse", "--abbrev-ref", "HEAD"])?;

    let default_ref = git(
        root,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    )
    .unwrap_or_else(|_| "origin/main".into());

    let default_ref = default_ref.trim();
    let default_branch = default_ref.strip_prefix("origin/").unwrap_or(default_ref);

    let base = if branch.trim() == default_branch {
        "HEAD".to_owned()
    } else {
        git(root, &["merge-base", "HEAD", default_ref])?
            .trim()
            .to_owned()
    };

    let changed = git(
        root,
        &[
            "diff",
            "--name-only",
            "-z",
            "--diff-filter=ACMRT",
            &base,
            "--",
        ],
    )?;

    let untracked = git(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;

    let files: BTreeSet<_> = changed
        .split('\0')
        .chain(untracked.split('\0'))
        .filter(|path| !path.is_empty())
        .filter(|path| supported(path, lint))
        .filter(|path| {
            root.join(path)
                .symlink_metadata()
                .map(|meta| meta.is_file())
                .unwrap_or(false)
        })
        .collect();

    if files.is_empty() {
        println!("✓ No changed files");
        return Ok(ExitCode::SUCCESS);
    }

    let tool = if lint { "oxlint" } else { "oxfmt" };

    eprintln!("◉ {} · {} · {} files", tool, branch.trim(), files.len());

    let local = root.join("node_modules/.bin").join(tool);

    let mut command = if local.is_file() {
        Command::new(local)
    } else {
        Command::new(tool)
    };

    command.current_dir(root);

    if flag {
        command.arg(if lint { "--fix" } else { "--check" });
    }

    // Explicit paths prevent accidental repository-wide execution.
    command.arg("--");
    command.args(files.iter().map(|path| format!("./{path}")));

    let status = command.status()?;

    Ok(ExitCode::from(
        status
            .code()
            .and_then(|code| u8::try_from(code).ok())
            .unwrap_or(1),
    ))
}

#[cfg(test)]
mod tests {
    use super::supported;

    #[test]
    fn filters_supported_extensions() {
        assert!(supported("src/index.ts", true));
        assert!(supported("src/App.tsx", true));
        assert!(supported("package.json", false));
        assert!(!supported("package.json", true));
        assert!(!supported("Cargo.toml", false));
        assert!(!supported("image.png", true));
    }
}
