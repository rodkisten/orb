import type { Command, Option, Argument } from "commander";

export interface PluginIdentity {
  name: string;
  version: string;
  entrypoint: string;
}

function optionMetadata(option: Option) {
  const values = option.argChoices ?? [];
  const takesValue = option.required || option.optional;
  return {
    name: option.name(),
    ...(option.long ? { long: option.long.slice(2) } : {}),
    ...(option.short ? { short: option.short.slice(1) } : {}),
    description: option.description,
    type: values.length ? "enum" : takesValue ? "string" : "boolean",
    action: takesValue
      ? option.variadic
        ? "append"
        : "set"
      : option.negate
        ? "setFalse"
        : "setTrue",
    required: option.mandatory,
    hidden: option.hidden,
    repeatable: option.variadic,
    ...(values.length ? { values } : {}),
    delegated: true,
  };
}

function argumentMetadata(argument: Argument, index: number) {
  const values = argument.argChoices ?? [];
  return {
    name: argument.name(),
    position: index + 1,
    description: argument.description,
    type: values.length ? "enum" : "string",
    required: argument.required,
    repeatable: argument.variadic,
    ...(values.length ? { values } : {}),
    delegated: true,
  };
}

function describe(command: Command): Record<string, unknown> {
  return {
    name: command.name(),
    description: command.description(),
    aliases: command.aliases(),
    delegated: true,
    args: [
      ...command.options.map(optionMetadata),
      ...command.registeredArguments.map(argumentMetadata),
    ],
    commands: command.commands
      .filter((child) => child.name() !== "__orb")
      .map(describe),
  };
}

/** Export metadata without parsing arguments or executing command handlers. */
export function manifest(root: Command, identity: PluginIdentity) {
  return {
    apiVersion: "orb.dev/v1",
    kind: "Plugin",
    ...identity,
    description: root.description(),
    compatibility: { protocol: 1, orb: ">=0.1.0" },
    commands: root.commands
      .filter((child) => child.name() !== "__orb")
      .map(describe),
    extensions: { rootArgumentsDelegated: true },
  };
}

/** Handle discovery before invoking Commander. Defaults are intentionally omitted. */
export function handleManifest(
  root: Command,
  identity: PluginIdentity,
  args = process.argv.slice(2),
  write: (value: string) => unknown = (value) => process.stdout.write(value),
): boolean {
  if (args.length !== 2 || args[0] !== "__orb" || args[1] !== "manifest")
    return false;
  write(JSON.stringify(manifest(root, identity)) + "\n");
  return true;
}

export * from "./completion.js";
