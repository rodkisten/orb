// Scoped formatting algorithm adapted from rodkisten/github/src/format/scoped.ts
// Revision: 2921ce0cda2cc3577153799cc4895fdb3c2c3b04
// Installed by the trusted Runner, never loaded from candidate repository files.
import { execFileSync } from "node:child_process";
import {
  writeFileSync,
  readFileSync,
  lstatSync,
  existsSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { join, extname, relative } from "node:path";
import { resolveAutofixTools } from "./autofix-tools.mjs";
import { tmpdir } from "node:os";

function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
}
function hunks(diff) {
  return [
    ...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm),
  ].map((m) => ({
    oldStart: Number(m[1]),
    oldCount: Number(m[2] ?? 1),
    newStart: Number(m[3]),
    newCount: Number(m[4] ?? 1),
  }));
}
function changedLineRanges(path) {
  return hunks(
    git([
      "diff",
      "--no-ext-diff",
      "--no-color",
      "--unified=0",
      "HEAD^...HEAD",
      "--",
      path,
    ]),
  )
    .filter((h) => h.newCount > 0)
    .map((h) => [h.newStart, h.newStart + h.newCount - 1]);
}
function formatterHunks(before, after) {
  if (before === after) return [];
  const dir = mkdtempSync(join(tmpdir(), "orb-format-"));
  try {
    const a = join(dir, "before"),
      b = join(dir, "after");
    writeFileSync(a, before);
    writeFileSync(b, after);
    let diff;
    try {
      diff = git([
        "diff",
        "--no-index",
        "--no-ext-diff",
        "--no-color",
        "--unified=0",
        "--",
        a,
        b,
      ]);
    } catch (error) {
      if (error.status !== 1) throw error;
      diff = String(error.stdout ?? "");
    }
    const result = hunks(diff);
    if (!result.length) throw new Error("Cannot safely map formatter changes");
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function selectAllowedFormatting(
  before,
  after,
  ranges,
  { atomic = false } = {},
) {
  if (before === after) return { content: before, applied: 0, ignored: 0 };
  const split = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const originalLines = split(before),
    formattedLines = split(after);
  const all = formatterHunks(before, after).flatMap((h) => {
    if (atomic || h.oldCount !== h.newCount || h.oldCount < 2) return [h];
    return Array.from({ length: h.oldCount }, (_, index) => ({
      oldStart: h.oldStart + index,
      oldCount: 1,
      newStart: h.newStart + index,
      newCount: 1,
    })).filter(
      (part) =>
        originalLines[part.oldStart - 1] !== formattedLines[part.newStart - 1],
    );
  });
  const accepted = all.filter((h) =>
    ranges.some(([start, end]) =>
      h.oldCount === 0
        ? (h.oldStart >= start && h.oldStart <= end) ||
          (h.oldStart + 1 >= start && h.oldStart + 1 <= end)
        : h.oldStart >= start && h.oldStart + h.oldCount - 1 <= end,
    ),
  );
  const ignored = all.length - accepted.length;
  if (atomic && ignored)
    return { content: before, applied: 0, ignored: all.length };
  if (!accepted.length) return { content: before, applied: 0, ignored };
  if (!ignored) return { content: after, applied: accepted.length, ignored: 0 };
  for (const h of accepted.reverse())
    originalLines.splice(
      h.oldCount === 0 ? h.oldStart : h.oldStart - 1,
      h.oldCount,
      ...formattedLines.slice(h.newStart - 1, h.newStart - 1 + h.newCount),
    );
  return { content: originalLines.join(""), applied: accepted.length, ignored };
}
const extensions = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".json",
  ".jsonc",
  ".yaml",
  ".yml",
  ".css",
  ".scss",
  ".less",
  ".html",
  ".vue",
  ".md",
  ".mdx",
  ".graphql",
  ".gql",
  ".svelte",
  ".astro",
]);
function main() {
  const requestedFormatter = process.argv[2];
  if (
    process.argv.length > 3 ||
    (requestedFormatter !== undefined &&
      !["oxfmt", "prettier"].includes(requestedFormatter))
  )
    throw new Error("Unsupported formatter selector");

  git(["rev-parse", "--verify", "HEAD^"]);
  const raw = execFileSync(
    "git",
    [
      "diff",
      "--name-only",
      "--find-renames",
      "--diff-filter=ACM",
      "-z",
      "HEAD^...HEAD",
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const names = [
    ...new Set(raw.toString("utf8").split("\0").filter(Boolean)),
  ].sort();
  if (names.length > 50)
    throw new Error("Too many changed files for formatter");
  const generatedLocks = new Set([
    "pnpm-lock.yaml",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "Cargo.lock",
    "bun.lock",
    "bun.lockb",
  ]);
  const selected = names.filter(
    (name) =>
      !generatedLocks.has(name.split("/").at(-1)) &&
      name !== ".orb.yml" &&
      extensions.has(extname(name).toLowerCase()) &&
      !name.startsWith("/") &&
      !name.includes("\\") &&
      name
        .split("/")
        .every(
          (part) => part && part !== "." && part !== ".." && part !== ".git",
        ) &&
      existsSync(name) &&
      lstatSync(name).isFile(),
  );
  if (!selected.length) {
    process.stdout.write("[]");
    return;
  }
  const root = process.cwd();
  // Capture immutable source and ranges for every file before running any project code.
  const snapshots = selected.map((name) => {
    const before = git(["show", "HEAD:" + name]);
    if (Buffer.byteLength(before, "utf8") > 262144 || before.includes("\0"))
      throw new Error("Formatter source invalid or too large");
    const ranges = changedLineRanges(name);

    const resolved = resolveAutofixTools(root, name);
    const { lint } = resolved;
    const tool = requestedFormatter
      ? resolved.available[requestedFormatter]
      : resolved.format;

    if (requestedFormatter && !tool)
      throw new Error("Requested formatter unavailable: " + requestedFormatter);

    if (!tool && !lint)
      throw new Error("No installed autofix tool configured for " + name);
    return { name, before, ranges, tool, lint };
  });
  const changes = [];
  for (const { name, before, ranges, tool, lint } of snapshots) {
    if (!ranges.length) continue;
    let input = before;
    if (lint?.engine === "eslint" && /\.[cm]?[jt]sx?$/.test(name)) {
      const filename = relative(lint.cwd, join(root, name));
      const args = [
        "--stdin",
        "--stdin-filename",
        filename,
        "--fix-dry-run",
        "--fix-type",
        "layout",
        "--format",
        "json",
      ];
      let output;
      try {
        output = execFileSync(lint.binary, args, {
          cwd: lint.cwd,
          input,
          encoding: "utf8",
          maxBuffer: 1024 * 1024,
          timeout: 90000,
        });
      } catch (error) {
        if (error.status !== 1) throw error;
        output = String(error.stdout ?? "");
      }
      const result = JSON.parse(output);
      if (
        !Array.isArray(result) ||
        result.length !== 1 ||
        result[0].fatalErrorCount ||
        (result[0].output !== undefined && typeof result[0].output !== "string")
      )
        throw new Error("Invalid ESLint fix result for " + name);
      input = selectAllowedFormatting(
        before,
        result[0].output ?? before,
        ranges,
        {
          atomic: true,
        },
      ).content;
    }
    if (lint?.engine === "oxlint" && /\.[cm]?[jt]sx?$/.test(name)) {
      const path = join(root, name);
      const original = readFileSync(path);
      try {
        writeFileSync(path, before);
        try {
          execFileSync(lint.binary, ["--fix", "--", relative(lint.cwd, path)], {
            cwd: lint.cwd,
            encoding: "utf8",
            maxBuffer: 1024 * 1024,
            timeout: 90000,
          });
        } catch (error) {
          if (error.status !== 1) throw error;
        }
        if (!lstatSync(path).isFile())
          throw new Error("Oxlint replaced source with non-regular file");
        input = selectAllowedFormatting(
          before,
          readFileSync(path, "utf8"),
          ranges,
          {
            atomic: true,
          },
        ).content;
      } finally {
        if (lstatSync(path).isFile()) writeFileSync(path, original);
      }
    }
    if (lint?.engine === "biome" && /\.[cm]?[jt]sx?$/.test(name)) {
      const filename = relative(lint.cwd, join(root, name));
      const fixed = execFileSync(
        lint.binary,
        ["lint", "--write", "--stdin-file-path=" + filename],
        {
          cwd: lint.cwd,
          input: before,
          encoding: "utf8",
          maxBuffer: 1024 * 1024,
          timeout: 90000,
        },
      );
      input = selectAllowedFormatting(before, fixed, ranges, {
        atomic: true,
      }).content;
    }
    const filename = tool ? relative(tool.cwd, join(root, name)) : name;
    const args =
      tool?.engine === "biome"
        ? ["format", "--stdin-file-path=" + filename]
        : tool?.engine === "oxfmt"
          ? ["--stdin-filepath", filename]
          : ["--stdin-filepath", filename, "--ignore-unknown"];
    const formatted = tool
      ? execFileSync(tool.binary, args, {
          cwd: tool.cwd,
          input,
          encoding: "utf8",
          maxBuffer: 1024 * 1024,
          timeout: 90000,
          env: { ...process.env, npm_config_offline: "true" },
        })
      : input;
    const allowed = selectAllowedFormatting(before, formatted, ranges);
    if (allowed.content !== before) {
      if (Buffer.byteLength(allowed.content, "utf8") > 262144)
        throw new Error("Formatted file too large");
      changes.push({ path: name, content: allowed.content });
    }
  }
  const output = JSON.stringify(changes);
  if (Buffer.byteLength(output, "utf8") > 1048576)
    throw new Error("Formatter payload too large");
  process.stdout.write(output);
}
try {
  main();
} catch (error) {
  console.error(
    "[orb-format-diff] " +
      (error instanceof Error ? error.message : "Formatter failed"),
  );
  process.exitCode = 1;
}
