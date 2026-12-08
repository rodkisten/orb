//! Manage explicitly trusted local plugin installations.
use super::{builder, manifest, registry};
use clap::Subcommand;
use std::{fs, io, path::{Path, PathBuf}};

#[derive(Subcommand)]
pub enum Action {
    /// List installed plugins.
    Ls,
    /// Install a local plugin bundle containing orb.plugin.json.
    Install { directory: PathBuf, #[arg(long)] trust: bool },
    /// Remove an installed local plugin.
    Remove { name: String },
    /// Validate installed manifests and command definitions.
    Doctor,
    /// Register a trusted development directory without copying it.
    Link { directory: PathBuf, #[arg(long)] trust: bool },
    /// Inspect a JavaScript or TypeScript CLI without executing it.
    Inspect { file: PathBuf },
    /// Propose a native Node parser migration without modifying source.
    Migrate { file: PathBuf },
    /// Generate a discovery-only plugin manifest.
    Generate { file: PathBuf, #[arg(long)] name: String, #[arg(long)] version: String, #[arg(long)] entrypoint: PathBuf },
}

pub fn run(action: Action) -> io::Result<()> {
    match &action {
        Action::Migrate { file } => return discovery("migrate", file, &[]),
        Action::Inspect { file } => return discovery("inspect", file, &[]),
        Action::Generate { file, name, version, entrypoint } => {
            return discovery("generate", file, &[
                std::ffi::OsStr::new("--name"), std::ffi::OsStr::new(name),
                std::ffi::OsStr::new("--version"), std::ffi::OsStr::new(version),
                std::ffi::OsStr::new("--entrypoint"), entrypoint.as_os_str(),
            ]);
        }
        _ => {}
    }
    let root = registry::root().ok_or_else(|| io::Error::other("plugin data directory unavailable"))?;
    match action {
        Action::Ls | Action::Doctor => {
            for plugin in registry::discover(&root)? {
                builder::build(&plugin.manifest)?;
                println!("{}\t{}\t{}", plugin.manifest.name, plugin.manifest.version, if plugin.linked { "linked" } else { "installed" });
            }
            Ok(())
        }
        Action::Install { directory, trust } => install(&root, &directory, trust),
        Action::Remove { name } => remove(&root, &name),
        Action::Link { directory, trust } => link(&root, &directory, trust),
        Action::Migrate { .. } | Action::Inspect { .. } | Action::Generate { .. } => unreachable!(),
    }
}

fn install(root: &Path, directory: &Path, trust: bool) -> io::Result<()> {
    if !trust { return Err(io::Error::other("local plugins execute arbitrary code; pass --trust after reviewing the bundle")); }
    let source = directory.canonicalize()?;
    if source.join(".orb-link").exists() { return Err(io::Error::other("reserved registration marker")); }
    let spec = manifest::load(&source.join("orb.plugin.json"))?;
    builder::build(&spec)?;
    let executable = source.join(&spec.entrypoint).canonicalize()?;
    if !executable.starts_with(&source) || !executable.is_file() {
        return Err(io::Error::other("invalid plugin entrypoint"));
    }
    fs::create_dir_all(root)?;
    let root = root.canonicalize()?;
    if root.starts_with(&source) { return Err(io::Error::other("installation root is inside source")); }
    let target = root.join(&spec.name);
    // Reserve a private staging directory; never overwrite an existing installation.
    let staging = root.join(format!(".install-{}-{}", spec.name, std::process::id()));
    fs::create_dir(&staging)?;
    let result = (|| {
        copy_tree(&source, &staging, 0)?;
        if target.exists() { return Err(io::Error::new(io::ErrorKind::AlreadyExists, "plugin already installed")); }
        // Reserve the destination before moving contents; concurrent installers cannot overwrite it.
        fs::create_dir(&target)?;
        let moved = (|| {
            for entry in fs::read_dir(&staging)? {
                let entry = entry?;
                fs::rename(entry.path(), target.join(entry.file_name()))?;
            }
            Ok(())
        })();
        if moved.is_err() { let _ = fs::remove_dir_all(&target); }
        moved
    })();
    let _ = fs::remove_dir_all(&staging);
    result
}

fn copy_tree(source: &Path, target: &Path, depth: usize) -> io::Result<()> {
    if depth > 32 { return Err(io::Error::other("bundle nesting exceeds limit")); }
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let dest = target.join(entry.file_name());
        if kind.is_dir() {
            fs::create_dir(&dest)?;
            copy_tree(&entry.path(), &dest, depth + 1)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), dest)?;
        } else {
            return Err(io::Error::other("bundle contains symlink or special file"));
        }
    }
    Ok(())
}

fn remove(root: &Path, name: &str) -> io::Result<()> {
    if name.is_empty() || !name.as_bytes()[0].is_ascii_alphanumeric() || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(io::Error::other("invalid plugin name"));
    }
    let path = root.join(name);
    if !fs::symlink_metadata(&path)?.file_type().is_dir() {
        return Err(io::Error::other("not an installed plugin directory"));
    }
    fs::remove_dir_all(path)
}

fn discovery(action: &str, file: &Path, options: &[&std::ffi::OsStr]) -> io::Result<()> {
    // Resolve relative to the installed binary, never the current project.
    let script = match std::env::var_os("ORB_CLI_DISCOVERY_SCRIPT") {
        Some(path) => PathBuf::from(path),
        None => {
            let binary = std::env::current_exe()?;
            let directory = binary.parent().ok_or_else(|| io::Error::other("binary directory unavailable"))?;
            directory.join("orb-discovery").join("cli-tool.mjs")
        }
    };
    let script = script.canonicalize().map_err(|error| io::Error::new(error.kind(),
        format!("CLI analyzer unavailable at {}: {error}", script.display())))?;
    if !script.is_file() {
        return Err(io::Error::other("CLI discovery script is not a file"));
    }
    let status = std::process::Command::new("node")
        .arg(script)
        .arg(action)
        .args(options)
        .arg("--")
        .arg(file)
        .status()?;
    if status.success() { Ok(()) } else { Err(io::Error::other(format!("CLI discovery failed: {status}"))) }
}

fn link(root: &Path, directory: &Path, trust: bool) -> io::Result<()> {
    if !trust { return Err(io::Error::other("linked code can change; pass --trust after reviewing the directory")); }
    let source = directory.canonicalize()?;
    let spec = manifest::load(&source.join("orb.plugin.json"))?;
    builder::build(&spec)?;
    let executable = source.join(&spec.entrypoint).canonicalize()?;
    if !executable.starts_with(&source) || !executable.is_file() {
        return Err(io::Error::other("invalid plugin entrypoint"));
    }
    fs::create_dir_all(root)?;
    let root = root.canonicalize()?;
    if root.starts_with(&source) || source.starts_with(&root) {
        return Err(io::Error::other("linked source and registry must be separate"));
    }
    let target = root.join(&spec.name);
    fs::create_dir(&target)?;
    let result = (|| {
        let file = fs::OpenOptions::new().write(true).create_new(true).open(target.join(".orb-link"))?;
        serde_json::to_writer(file, &source).map_err(io::Error::other)
    })();
    if result.is_err() { let _ = fs::remove_dir_all(&target); }
    result
}
