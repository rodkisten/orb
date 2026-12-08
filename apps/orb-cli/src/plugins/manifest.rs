//! Load and validate language-neutral OPP v1 manifests.
use serde::Deserialize;
use serde_json::Value;
use std::{fs::File, io::{self, Read}, path::Path};

const MAX_BYTES: u64 = 1024 * 1024;
const SCHEMA: &str = include_str!("../../../../schemas/plugin/v1.json");

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub entrypoint: String,
    pub commands: Vec<CommandSpec>,
    #[serde(default)]
    pub extensions: Value,
    #[serde(default)]
    pub capabilities: Vec<String>,
}

impl Manifest {
    pub fn root_delegated(&self) -> bool {
        self.extensions.get("rootArgumentsDelegated").and_then(Value::as_bool).unwrap_or(false)
    }
}

#[derive(Debug, Deserialize)]
pub struct CommandSpec {
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub args: Vec<ArgumentSpec>,
    #[serde(default)]
    pub commands: Vec<CommandSpec>,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub delegated: bool,
}

#[derive(Debug, Deserialize)]
pub struct ArgumentSpec {
    pub name: String,
    pub long: Option<String>,
    pub short: Option<char>,
    pub position: Option<usize>,
    pub description: Option<String>,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub values: Vec<String>,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub repeatable: bool,
    #[serde(default)]
    pub conflicts: Vec<String>,
    #[serde(default)]
    pub requires: Vec<String>,
    #[serde(default)]
    pub hidden: bool,
    pub action: Option<String>,
    pub arity: Option<Value>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    #[serde(default)]
    pub delegated: bool,
}

fn invalid(error: impl std::fmt::Display) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, error.to_string())
}

/// Read bounded input and validate before deserializing.
pub fn load(path: &Path) -> io::Result<Manifest> {
    let mut bytes = Vec::new();
    File::open(path)?.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(invalid("plugin manifest exceeds 1 MiB"));
    }
    parse(&bytes)
}

pub fn parse(bytes: &[u8]) -> io::Result<Manifest> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err(invalid("plugin manifest exceeds 1 MiB"));
    }
    let value: Value = serde_json::from_slice(bytes).map_err(invalid)?;
    let schema: Value = serde_json::from_str(SCHEMA).map_err(invalid)?;
    let validator = jsonschema::validator_for(&schema).map_err(invalid)?;
    validator.validate(&value).map_err(invalid)?;
    let manifest: Manifest = serde_json::from_value(value).map_err(invalid)?;
    if ["ls", "watch", "jobs", "config", "plugins", "worktree", "doctor", "completion", "help", "__orb"].contains(&manifest.name.as_str()) {
        return Err(invalid("reserved plugin name"));
    }
    validate_commands(&manifest.commands, 0)?;
    Ok(manifest)
}

fn validate_commands(commands: &[CommandSpec], depth: usize) -> io::Result<()> {
    use std::collections::HashSet;
    if depth > 16 { return Err(invalid("command nesting exceeds 16")); }
    let mut names = HashSet::new();
    for command in commands {
        for name in std::iter::once(&command.name).chain(&command.aliases) {
            if name == "help" || name == "__orb" || !names.insert(name) {
                return Err(invalid(format!("reserved or duplicate command: {name}")));
            }
        }
        let mut ids = HashSet::new();
        let mut longs = HashSet::new();
        let mut shorts = HashSet::new();
        let mut positions = HashSet::new();
        for arg in &command.args {
            if !ids.insert(&arg.name)
                || arg.long.as_ref().is_some_and(|v| v == "help" || !longs.insert(v))
                || arg.short.is_some_and(|v| v == 'h' || !shorts.insert(v))
                || arg.position.is_some_and(|v| !positions.insert(v)) {
                return Err(invalid(format!("duplicate or reserved argument: {}", arg.name)));
            }
        }
        if (1..=positions.len()).any(|i| !positions.contains(&i)) {
            return Err(invalid("positional indices must be contiguous"));
        }
        for arg in &command.args {
            if arg.conflicts.iter().chain(&arg.requires).any(|id| id == &arg.name || !ids.contains(id)) {
                return Err(invalid(format!("invalid argument relationship: {}", arg.name)));
            }
        }
        validate_commands(&command.commands, depth + 1)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIXTURE: &str = include_str!("../../../../schemas/plugin/fixtures/rodtui.json");

    #[test]
    fn accepts_reference_manifest() {
        assert_eq!(parse(FIXTURE.as_bytes()).unwrap().name, "rodtui");
    }

    #[test]
    fn rejects_reserved_name_and_unknown_fields() {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["name"] = Value::String("watch".into());
        assert!(parse(&serde_json::to_vec(&value).unwrap()).is_err());
        value["name"] = Value::String("rodtui".into());
        value["unknown"] = Value::Bool(true);
        assert!(parse(&serde_json::to_vec(&value).unwrap()).is_err());
    }
}
