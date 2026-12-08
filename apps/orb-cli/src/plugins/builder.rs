//! Translate supported OPP metadata into native Clap commands.
use super::manifest::{ArgumentSpec, CommandSpec, Manifest};
use clap::{builder::PossibleValuesParser, Arg, ArgAction, Command};
use std::io;

fn unsupported(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

/// Build the plugin root without invoking its executable.
pub fn build(manifest: &Manifest) -> io::Result<Command> {
    let mut root = Command::new(manifest.name.clone()).version(manifest.version.clone());
    if let Some(description) = &manifest.description {
        root = root.about(description.clone());
    }
    for spec in &manifest.commands {
        root = root.subcommand(command(spec)?);
    }
    Ok(root)
}

fn command(spec: &CommandSpec) -> io::Result<Command> {
    let mut cmd = Command::new(spec.name.clone()).hide(spec.hidden);
    if let Some(description) = &spec.description {
        cmd = cmd.about(description.clone());
    }
    for alias in &spec.aliases {
        cmd = cmd.visible_alias(alias.clone());
    }
    if spec.delegated {
        return Ok(cmd.arg(Arg::new("__orb_args").num_args(0..).trailing_var_arg(true).allow_hyphen_values(true)));
    }
    for arg in &spec.args {
        cmd = cmd.arg(argument(arg)?);
    }
    for child in &spec.commands {
        cmd = cmd.subcommand(command(child)?);
    }
    Ok(cmd)
}

fn argument(spec: &ArgumentSpec) -> io::Result<Arg> {
    if spec.delegated || spec.arity.is_some() || spec.min.is_some() || spec.max.is_some() {
        return Err(unsupported("unsupported argument semantics; mark the command delegated"));
    }
    let action = match spec.action.as_deref() {
        Some("set") => ArgAction::Set,
        Some("append") => ArgAction::Append,
        Some("setTrue") => ArgAction::SetTrue,
        Some("setFalse") => ArgAction::SetFalse,
        Some("count") => ArgAction::Count,
        None if spec.kind == "boolean" && spec.position.is_none() => ArgAction::SetTrue,
        None if spec.repeatable => ArgAction::Append,
        None => ArgAction::Set,
        _ => return Err(unsupported("unknown argument action")),
    };
    let takes_value = matches!(action, ArgAction::Set | ArgAction::Append);
    let mut arg = Arg::new(spec.name.clone()).action(action).required(spec.required).hide(spec.hidden);
    if let Some(long) = &spec.long { arg = arg.long(long.clone()); }
    if let Some(short) = spec.short { arg = arg.short(short); }
    if let Some(position) = spec.position {
        if !takes_value { return Err(unsupported("positional argument must take a value")); }
        arg = arg.index(position);
    }
    if let Some(description) = &spec.description { arg = arg.help(description.clone()); }
    if takes_value {
        arg = match spec.kind.as_str() {
            "enum" => arg.value_parser(PossibleValuesParser::new(spec.values.clone())),
            "integer" => arg.value_parser(clap::value_parser!(i64)),
            "number" => arg.value_parser(clap::value_parser!(f64)),
            "boolean" => arg.value_parser(clap::value_parser!(bool)),
            "path" => arg.value_parser(clap::value_parser!(std::path::PathBuf)),
            _ => arg,
        };
    }
    for id in &spec.conflicts { arg = arg.conflicts_with(id.clone()); }
    for id in &spec.requires { arg = arg.requires(id.clone()); }
    Ok(arg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::manifest::parse;

    #[test]
    fn validates_reference_command() {
        let manifest = parse(include_bytes!("../../../../schemas/plugin/fixtures/rodtui.json")).unwrap();
        let cmd = build(&manifest).unwrap();
        cmd.clone().debug_assert();
        assert!(cmd.clone().try_get_matches_from(["rodtui", "spinner", "--text", "Loading", "--style", "orbit"]).is_ok());
        assert!(cmd.clone().try_get_matches_from(["rodtui", "spinner", "--text", "Loading", "--style", "banana"]).is_err());
        assert!(cmd.try_get_matches_from(["rodtui", "spinner"]).is_err());
    }
}
