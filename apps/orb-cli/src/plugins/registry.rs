//! Discover explicitly installed plugin manifests without executing code.
use super::manifest::{self, Manifest};
use std::{collections::HashSet, fs, io, path::{Path, PathBuf}};

pub struct Installed {
    pub manifest: Manifest,
    pub executable: PathBuf,
    pub linked: bool,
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
        let Some(plugin) = load_registration(
            &entry.path(),
            &entry.file_name(),
        )? else { continue; };
        if !names.insert(plugin.manifest.name.clone()) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "duplicate installed plugin"));
        }
        plugins.push(plugin);
    }
    plugins.sort_by(|a,b| a.manifest.name.cmp(&b.manifest.name));
    Ok(plugins)
}


/// Resolve one explicitly registered plugin.
pub fn resolve(root: &Path, name: &str) -> io::Result<Option<Installed>> {
    if name.is_empty()
        || name.starts_with('.')
        || !name.bytes().all(|b| {
            b.is_ascii_alphanumeric() || b == b'-' || b == b'_'
        })
    {
        return Ok(None);
    }

    load_registration(&root.join(name), std::ffi::OsStr::new(name))
}

/// Load a registration using the same checks as global discovery.
fn load_registration(
    registration: &Path,
    name: &std::ffi::OsStr,
) -> io::Result<Option<Installed>> {
    match fs::symlink_metadata(registration) {
        Ok(metadata) if metadata.file_type().is_dir() => {}
        Ok(_) => return Ok(None),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(None);
        }
        Err(error) => return Err(error),
    }
        let registration = registration.canonicalize()?;
        let link = registration.join(".orb-link");
        let linked = link.is_file();
        let directory = if linked {
            let target: PathBuf = serde_json::from_reader(fs::File::open(link)?).map_err(io::Error::other)?;
            if !target.is_absolute() { return Err(io::Error::other("invalid linked plugin path")); }
            target.canonicalize()?
        } else { registration };
        let path = directory.join("orb.plugin.json");
        if !path.is_file() { return Ok(None); }
        let manifest = manifest::load(&path)?;
        let executable = directory.join(&manifest.entrypoint).canonicalize()?;
        if !executable.starts_with(&directory) || !executable.is_file() {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "plugin entrypoint escapes installation"));
        }
        if name != std::ffi::OsStr::new(&manifest.name) {
            return Err(io::Error::other("plugin name differs from registration"));
        }

    Ok(Some(Installed { manifest, executable, linked }))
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
