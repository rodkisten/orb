import { accessSync, constants, realpathSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { DEVELOPMENT_TOOLS } from "./exec-policy/development-tools.mjs";

const tools = new Set(DEVELOPMENT_TOOLS);

function contains(root, target) {
  const rel = relative(root, target);

  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep))
  );
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function developmentBinDirectories(cwd, root = cwd) {
  const boundary = realpathSync(root);
  let current = realpathSync(cwd);

  if (!contains(boundary, current)) {
    throw new Error("Development directory outside project");
  }

  const directories = [];

  while (true) {
    const bin = join(current, "node_modules", ".bin");

    try {
      const actual = realpathSync(bin);

      if (contains(boundary, actual)) {
        directories.push(bin);
      }
    } catch {}

    if (current === boundary) break;

    current = dirname(current);
  }

  return directories;
}

export function prepareDevelopmentCommand(argv, { cwd, root = cwd, env }) {
  const directories = developmentBinDirectories(cwd, root);

  const commandEnv = {
    ...env,
    PATH: [
      ...new Set([
        ...directories,
        ...(env.PATH ?? "").split(delimiter).filter(Boolean),
      ]),
    ].join(delimiter),
    CI: "1",
    npm_config_offline: "true",
    npm_config_yes: "false",
    npm_config_verify_deps_before_run: "false",
    PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "false",
  };

  let [command, ...args] = argv;

  if (command === "npm" && args[0] === "exec") {
    args = args.slice(1);

    if (args[0] === "--") args.shift();

    const [tool, ...params] = args;

    if (!tools.has(tool)) {
      throw new Error("Unsupported npm exec tool");
    }

    const local = directories
      .map((directory) => join(directory, tool))
      .find(executable);

    if (!local) {
      throw new Error(`Local development tool not installed: ${tool}`);
    }

    command = local;
    args = params;
  } else if (tools.has(command)) {
    command =
      directories
        .map((directory) => join(directory, command))
        .find(executable) ?? command;
  } else if (command.includes("/")) {
    const target = resolve(cwd, command);
    const boundary = realpathSync(root);

    if (!contains(boundary, target)) {
      throw new Error("Executable outside project");
    }

    const actual = realpathSync(target);

    if (!contains(boundary, actual)) {
      throw new Error("Executable resolves outside project");
    }

    command = target;
  }

  return {
    argv: [command, ...args],
    env: commandEnv,
  };
}
