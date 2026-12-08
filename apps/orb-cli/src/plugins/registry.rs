//! Discover explicitly installed plugin manifests without executing code.
use super::manifest::{self, Manifest};
use std::{collections::HashSet, fs, io, path::{Path, PathBuf}};

pub struct Installed {
    pub manifest: Manifest,
    pub executable: PathBuf,
}

pub fn discover(root: &Path) -> io::Result<Vec<Installed>> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut plugins = Vec::new();
    let mut names = HashSet::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() || entry.file_name().to_string_lossy().starts_with('.') { continue; }
        let directory = entry.path().canonicalize()?;
        let path = directory.join("orb.plugin.json");
        if !path.is_file() { continue; }
        let manifest = manifest::load(&path)?;
        let executable = directory.join(&manifest.entrypoint).canonicalize()?;
        if !executable.starts_with(&directory) || !executable.is_file() {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "plugin entrypoint escapes installation"));
        }
        if !names.insert(manifest.name.clone()) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "duplicate installed plugin"));
        }
        plugins.push(Installed { manifest, executable });
    }
    plugins.sort_by(|a,b| a.manifest.name.cmp(&b.manifest.name));
    Ok(plugins)
}

pub fn root() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("XDG_DATA_HOME").filter(|p| Path::new(p).is_absolute()) {
        return Some(PathBuf::from(path).join("orb/plugins"));
    }
    #[cfg(windows)]
    { std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("orb/plugins")) }
    #[cfg(not(windows))]
    { std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/share/orb/plugins")) }
}
