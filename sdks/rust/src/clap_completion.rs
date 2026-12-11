//! Contextual completion derived from the native Clap command tree.

use clap::{Command, CommandFactory};
use serde_json::{json, Value};
use std::{collections::BTreeMap, io};

/// Resolve completion candidates without executing application commands.
pub fn complete<T: CommandFactory>(request: &Value) -> io::Result<Vec<Value>> {
    let mut root = T::command();
    root.build();
    candidates(&root, request)
}

/// Resolve the command context and its available candidates.
fn candidates(root: &Command, request: &Value) -> io::Result<Vec<Value>> {
    let args = request["args"]
        .as_array()
        .ok_or_else(|| io::Error::other("missing args"))?;

    let cursor = request["cursor"]
        .as_u64()
        .ok_or_else(|| io::Error::other("missing cursor"))? as usize;

    let prefix = request["prefix"]
        .as_str()
        .ok_or_else(|| io::Error::other("missing prefix"))?;

    if cursor > args.len() {
        return Err(io::Error::other("invalid cursor"));
    }

    let mut command = root;
    let mut pending = None;
    let mut positional_only = false;

    for token in args.iter().take(cursor) {
        let token = token
            .as_str()
            .ok_or_else(|| io::Error::other("invalid argument"))?;

        if pending.take().is_some() {
            continue;
        }

        if token == "--" {
            positional_only = true;
            continue;
        }

        if positional_only {
            continue;
        }

        if token.starts_with('-') {
            let flag = token.split('=').next().unwrap_or(token);

            if let Some(arg) = command.get_arguments().find(|arg| {
                arg.get_long()
                    .is_some_and(|long| flag == format!("--{long}"))
                    || arg
                        .get_short()
                        .is_some_and(|short| flag == format!("-{short}"))
            }) {
                if !token.contains('=') && arg.get_action().takes_values() {
                    pending = Some(arg);
                }
            }

            continue;
        }

        if let Some(child) = command.find_subcommand(token) {
            command = child;
        }
    }

    if positional_only {
        return Ok(Vec::new());
    }

    let mut result = BTreeMap::new();

    if let Some(arg) = pending {
        for value in arg.get_possible_values() {
            if !value.is_hide_set() {
                insert(
                    &mut result,
                    value.get_name(),
                    value.get_help().map(ToString::to_string),
                    "value",
                    prefix,
                );
            }
        }

        return Ok(result.into_values().take(100).collect());
    }

    if let Some((flag, value_prefix)) = prefix.split_once('=') {
        if let Some(arg) = command.get_arguments().find(|arg| {
            arg.get_long()
                .is_some_and(|long| flag == format!("--{long}"))
        }) {
            for value in arg.get_possible_values() {
                if !value.is_hide_set() && value.get_name().starts_with(value_prefix) {
                    insert(
                        &mut result,
                        &format!("{flag}={}", value.get_name()),
                        value.get_help().map(ToString::to_string),
                        "value",
                        prefix,
                    );
                }
            }
        }

        return Ok(result.into_values().take(100).collect());
    }

    if !prefix.starts_with('-') {
        for child in command.get_subcommands() {
            if child.is_hide_set() {
                continue;
            }

            let description = child.get_about().map(ToString::to_string);

            insert(
                &mut result,
                child.get_name(),
                description.clone(),
                "command",
                prefix,
            );

            for alias in child.get_visible_aliases() {
                insert(&mut result, alias, description.clone(), "command", prefix);
            }
        }
    }

    for arg in command.get_arguments() {
        if arg.is_hide_set() {
            continue;
        }

        let description = arg.get_help().map(ToString::to_string);

        if let Some(long) = arg.get_long() {
            insert(
                &mut result,
                &format!("--{long}"),
                description.clone(),
                "flag",
                prefix,
            );
        }

        if let Some(short) = arg.get_short() {
            insert(
                &mut result,
                &format!("-{short}"),
                description,
                "flag",
                prefix,
            );
        }
    }

    Ok(result.into_values().take(100).collect())
}

/// Filter and deduplicate candidates before serialization.
fn insert(
    result: &mut BTreeMap<String, Value>,
    value: &str,
    description: Option<String>,
    kind: &str,
    prefix: &str,
) {
    if value.starts_with(prefix) && !value.chars().any(char::is_control) {
        result.insert(
            value.to_owned(),
            json!({
                "value": value,
                "description": description,
                "kind": kind
            }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::{Parser, Subcommand};

    #[derive(Parser)]
    struct Cli {
        #[command(subcommand)]
        command: Commands,
    }

    #[derive(Subcommand)]
    enum Commands {
        /// Render a terminal widget.
        #[command(visible_alias = "r")]
        Render {
            #[arg(long, short)]
            theme: Option<Theme>,
        },
        Lang {
            #[command(subcommand)]
            command: LangCommands,
        },
    }

    #[derive(Subcommand)]
    enum LangCommands {
        Check,
        Run,
    }

    #[derive(Clone, clap::ValueEnum)]
    enum Theme {
        Dracula,
        Graphite,
    }

    fn values(args: &[&str], prefix: &str) -> Vec<String> {
        complete::<Cli>(&json!({
            "protocol": 1,
            "method": "complete",
            "args": args,
            "cursor": args.len(),
            "prefix": prefix
        }))
        .unwrap()
        .iter()
        .map(|item| item["value"].as_str().unwrap().to_owned())
        .collect()
    }

    #[test]
    fn completes_commands_and_aliases() {
        assert_eq!(values(&[], "r"), ["r", "render"]);
    }

    #[test]
    fn completes_nested_commands() {
        assert_eq!(values(&["lang"], "ch"), ["check"]);
    }

    #[test]
    fn completes_flags() {
        assert_eq!(values(&["render"], "--th"), ["--theme"]);
    }

    #[test]
    fn completes_enum_values() {
        assert_eq!(values(&["render", "--theme"], "dr"), ["dracula"]);
    }

    #[test]
    fn completes_inline_enum_values() {
        assert_eq!(values(&["render"], "--theme=gr"), ["--theme=graphite"]);
    }

    #[test]
    fn completes_after_alias() {
        assert_eq!(values(&["r"], "--th"), ["--theme"]);
    }

    #[test]
    fn respects_argument_separator() {
        assert!(values(&["render", "--"], "").is_empty());
    }
}
