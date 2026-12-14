//! Execute trusted installed plugins with their original OS arguments.
use super::registry::Installed;
use std::{ffi::OsString, io, process::{Command, ExitStatus}};

pub fn run(plugin: &Installed, args: &[OsString]) -> io::Result<ExitStatus> {
    let mut command = Command::new(&plugin.executable);
    command.args(args).env_clear();
    // Forward only basic terminal, locale and user environment.
    for key in ["PATH", "HOME", "USER", "LOGNAME", "TERM", "COLORTERM", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "USERPROFILE"] {
        if let Some(value) = std::env::var_os(key) { command.env(key, value); }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(command.exec())
    }
    #[cfg(not(unix))]
    { command.status() }
}
