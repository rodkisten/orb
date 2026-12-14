//! Export Clap metadata as a framework-neutral OPP manifest.
use clap::{Arg, ArgAction, Command, CommandFactory};
use serde_json::{json, Value};

/// Generate a manifest from the application's existing Clap definition.
pub fn manifest<T: CommandFactory>(name: &str, version: &str, entrypoint: &str) -> Value {
    let mut root = T::command();
    root.build();
    json!({
        "apiVersion": "orb.dev/v1",
        "kind": "Plugin",
        "name": name,
        "version": version,
        "entrypoint": entrypoint,
        "description": root.get_about().map(ToString::to_string).unwrap_or_default(),
        "compatibility": {"protocol": 1, "orb": ">=0.1.0"},
        "commands": root.get_subcommands().filter(|c| c.get_name() != "help").map(command).collect::<Vec<_>>(),
        "extensions": {"rootArgumentsDelegated": true}
    })
}

fn builtin(arg: &Arg) -> bool {
    matches!(arg.get_id().as_str(), "help" | "version")
}

fn command(cmd: &Command) -> Value {
    let args: Vec<_> = cmd.get_arguments().filter(|a| !builtin(a)).collect();
    // Custom parsers and framework-specific constraints cannot be faithfully inferred.
    // Delegate execution until the consumer supports richer metadata.
    json!({
        "name": cmd.get_name(),
        "description": cmd.get_about().map(ToString::to_string).unwrap_or_default(),
        "aliases": cmd.get_visible_aliases().collect::<Vec<_>>(),
        "hidden": cmd.is_hide_set(),
        "delegated": !args.is_empty(),
        "args": args.into_iter().map(argument).collect::<Vec<_>>(),
        "commands": cmd.get_subcommands().filter(|c| c.get_name() != "help").map(command).collect::<Vec<_>>()
    })
}

fn argument(arg: &Arg) -> Value {
    let values: Vec<_> = arg.get_possible_values().iter().map(|v| v.get_name().to_owned()).collect();
    let (action, kind) = match arg.get_action() {
        ArgAction::SetTrue => ("setTrue", "boolean"),
        ArgAction::SetFalse => ("setFalse", "boolean"),
        ArgAction::Count => ("count", "integer"),
        ArgAction::Append => ("append", if values.is_empty() { "string" } else { "enum" }),
        _ => ("set", if values.is_empty() { "string" } else { "enum" }),
    };
    let mut result = json!({
        "name": arg.get_id().as_str(),
        "type": kind,
        "action": action,
        "required": arg.is_required_set(),
        "hidden": arg.is_hide_set(),
        "delegated": true
    });
    if let Some(long) = arg.get_long() { result["long"] = json!(long); }
    if let Some(short) = arg.get_short() { result["short"] = json!(short.to_string()); }
    if let Some(index) = arg.get_index() { result["position"] = json!(index); }
    if let Some(help) = arg.get_help() { result["description"] = json!(help.to_string()); }
    if !values.is_empty() { result["values"] = json!(values); }
    result
}

/// Handle the reserved discovery command before the application's parser.
pub fn handle_manifest<T: CommandFactory>(name: &str, version: &str, entrypoint: &str) -> bool {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 || args[0] != "__orb" || args[1] != "manifest" { return false; }
    println!("{}", manifest::<T>(name, version, entrypoint));
    true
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
        Spinner { #[arg(long)] text: String },
    }

    #[test]
    fn exports_existing_command_tree() {
        let value = manifest::<Cli>("rodtui", "1.0.0", "bin/rodtui");
        assert_eq!(value["extensions"]["rootArgumentsDelegated"], true);
        assert_eq!(value["commands"][0]["name"], "spinner");
        assert_eq!(value["commands"][0]["args"][0]["long"], "text");
        assert_eq!(value["commands"][0]["args"][0]["required"], true);
    }
}

pub mod completion;

/// Contextual completion for Clap-based plugins.
pub mod clap_completion;
