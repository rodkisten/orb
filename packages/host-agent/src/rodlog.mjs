import { spawn } from "node:child_process";
import { access, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join, delimiter } from "node:path";

export async function resolveRodlogBinary(path, checkAccess = access) {
  for (const directory of String(path ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;

    // Mise shims depend on HOME and runtime configuration.
    if (directory.endsWith("/mise/shims")) continue;

    try {
      const candidate = await realpath(join(directory, "rodlog"));

      if (candidate.endsWith("/mise/shims/rodlog")) continue;

      const metadata = await stat(candidate);
      if (!metadata.isFile()) continue;

      await checkAccess(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Continue searching the configured toolchain.
    }
  }

  return null;
}

const MAX_INPUT = 1024 * 1024;
const MAX_OUTPUT = 4 * 1024 * 1024;
const MAX_EVENTS = 2000;

const TOOLS = new Set([
  "auto",
  "typescript",
  "rust",
  "go",
  "npm",
  "pnpm",
  "vitest",
  "node-test",
  "docker",
  "wrangler",
  "gcloud",
]);

export function parseRodlogJsonl(output) {
  const events = [];
  let malformed = 0;
  let truncated = false;

  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;

    if (events.length >= MAX_EVENTS) {
      truncated = true;
      break;
    }

    let raw;

    try {
      raw = JSON.parse(line);
    } catch {
      malformed++;
      continue;
    }

    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      malformed++;
      continue;
    }

    const diagnostic =
      raw.Diagnostic &&
      typeof raw.Diagnostic === "object" &&
      !Array.isArray(raw.Diagnostic)
        ? raw.Diagnostic
        : null;

    events.push({
      source: "rodlog",
      sequence: raw.Sequence ?? null,
      tool: diagnostic?.tool ?? raw.Tool ?? "unknown",
      severity: diagnostic?.level ?? raw.Level ?? "info",
      text: typeof raw.Text === "string" ? raw.Text : "",
      diagnostic: diagnostic
        ? {
            code: diagnostic.code ?? null,
            message: diagnostic.message ?? "",
            file: diagnostic.file ?? null,
            line: diagnostic.line ?? null,
            column: diagnostic.column ?? null,
            spans: diagnostic.spans ?? [],
            related: diagnostic.related ?? [],
            suggestions: diagnostic.suggestions ?? [],
            details: diagnostic,
          }
        : null,
    });
  }

  return {
    events,
    diagnostics: events.filter((event) => event.diagnostic),
    malformed,
    truncated,
  };
}

export async function normalizeWithRodlog(
  input,
  {
    binary = "rodlog",
    tool = "auto",
    timeoutMs = 5000,
    path = process.env.PATH,
  } = {},
) {
  if (typeof input !== "string") throw new TypeError("Expected text input");

  if (!TOOLS.has(tool)) throw new Error("Unsupported Rodlog tool");

  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000)
    throw new Error("Invalid Rodlog timeout");

  if (Buffer.byteLength(input) > MAX_INPUT)
    return {
      available: false,
      reason: "input_limit",
    };

  if (binary === "rodlog") {
    binary = await resolveRodlogBinary(path);

    if (!binary) {
      return {
        available: false,
        reason: "binary_missing",
      };
    }
  }

  return new Promise((resolve) => {
    let settled = false;
    let size = 0;
    const chunks = [];

    const child = spawn(
      binary,
      [
        "-tool",
        tool,
        "-output",
        "jsonl",
        "-color",
        "never",
        "-links",
        "never",
        "-context-before",
        "0",
        "-context-after",
        "0",
      ],
      {
        shell: false,
        stdio: ["pipe", "pipe", "ignore"],
        env: {
          PATH: path ?? "/usr/bin:/bin",
          HOME: "/nonexistent",
          LANG: "C.UTF-8",
          NO_COLOR: "1",
        },
      },
    );

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const stop = (reason) => {
      child.kill("SIGKILL");
      finish({ available: false, reason });
    };

    const timer = setTimeout(() => stop("timeout"), timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (settled) return;
      size += chunk.length;

      if (size > MAX_OUTPUT) {
        stop("output_limit");
        return;
      }

      chunks.push(chunk);
    });

    child.stdin.on("error", () => {});

    child.once("error", (error) => {
      finish({
        available: false,
        reason: error.code === "ENOENT" ? "binary_missing" : "spawn_failed",
      });
    });

    child.once("close", (code) => {
      if (code !== 0) {
        finish({
          available: false,
          reason: "rodlog_failed",
          exitCode: code,
        });
        return;
      }

      finish({
        available: true,
        ...parseRodlogJsonl(Buffer.concat(chunks).toString("utf8")),
      });
    });

    child.stdin.end(input);
  });
}
