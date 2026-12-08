//! Local script execution without a shell intermediary.
use std::{env, fs, io, path::{Path, PathBuf}, process::{Command, ExitCode}};
use std::ffi::OsString;

fn manifest(dir: &Path) -> Option<serde_json::Value> {
    serde_json::from_slice(&fs::read(dir.join("package.json")).ok()?).ok()
}

fn resolve_file(cwd: &Path, target: &Path) -> io::Result<Option<PathBuf>> {
    let direct = cwd.join(target);
    if direct.is_file() { return Ok(Some(direct)); }
    let mut candidates = Vec::new();
    for base in [direct, cwd.join("scripts").join(target)] {
        if base.is_file() { candidates.push(base.clone()); }
        if base.extension().is_none() {
            for ext in ["mjs", "js", "cjs", "ts", "mts", "cts", "py", "sh", "bash", "rb", "php"] {
                let path = base.with_extension(ext);
                if path.is_file() && !candidates.contains(&path) { candidates.push(path); }
            }
        }
    }
    match candidates.len() {
        0 => Ok(None),
        1 => Ok(candidates.pop()),
        _ => Err(io::Error::other(format!("ambiguous script: {candidates:?}"))),
    }
}

fn file_command(path: &Path) -> Command {
    let runtime = match path.extension().and_then(|e| e.to_str()) {
        Some("js" | "mjs" | "cjs" | "ts" | "mts" | "cts") => Some("node"),
        Some("py") => Some("python3"),
        Some("sh") => Some("sh"),
        Some("bash") => Some("bash"),
        Some("rb") => Some("ruby"),
        Some("php") => Some("php"),
        _ => None,
    };
    // Executable files retain their native shebang/interpreter.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 != 0) {
            return Command::new(path);
        }
    }
    match runtime {
        Some(runtime) => { let mut cmd = Command::new(runtime); cmd.arg(path); cmd }
        None => Command::new(path),
    }
}

fn package_command(cwd: &Path, target: &str) -> Option<Command> {
    let (dir, pkg) = cwd.ancestors().find_map(|dir| manifest(dir).map(|pkg| (dir, pkg)))?;
    pkg.get("scripts")?.get(target)?.as_str()?;
    let root = dir.ancestors().find(|p| p.join("pnpm-workspace.yaml").is_file() || manifest(p).is_some_and(|m| m.get("workspaces").is_some())).unwrap_or(dir);
    let manager = root.ancestors().find_map(|p| {
        manifest(p).and_then(|m| m.get("packageManager").and_then(|v| v.as_str()).map(|s| s.split('@').next().unwrap_or("npm").to_owned()))
        .or_else(|| [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun"), ("package-lock.json", "npm")].iter().find(|(f, _)| p.join(f).is_file()).map(|(_, m)| m.to_string()))
    }).unwrap_or_else(|| "npm".into());
    if !["npm", "pnpm", "yarn", "bun"].contains(&manager.as_str()) { return None; }
    eprintln!("Package: {}", pkg.get("name").and_then(|v| v.as_str()).unwrap_or("(unnamed)"));
    eprintln!("Workspace: {}", root.display());
    eprintln!("Manager: {manager}");
    let mut cmd = Command::new(&manager);
    cmd.current_dir(dir).args(["run", target]);
    if manager == "npm" { cmd.arg("--"); }
    Some(cmd)
}

pub fn execute(target: OsString, args: Vec<OsString>) -> io::Result<ExitCode> {
    let cwd = env::current_dir()?;
    let mut cmd = if let Some(path) = resolve_file(&cwd, Path::new(&target))? {
        file_command(&path)
    } else {
        package_command(&cwd, target.to_str().ok_or_else(|| io::Error::other("invalid script name"))?)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "local script not found"))?
    };
    let status = cmd.args(args).status()?;
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = status.signal() { return Ok(ExitCode::from((128 + signal) as u8)); }
    }
    Ok(ExitCode::from(status.code().and_then(|c| u8::try_from(c).ok()).unwrap_or(1)))
}
