import { parseDocument } from "yaml";
import { z } from "zod";

const runnerTask = z.enum([
  "oxfmt-check",
  "oxlint",
  "oxlint-type-aware",
  "oxlint-type-check",
  "code-standards",
  "typecheck",
  "affected-typecheck",
  "affected-test",
  "test",
  "build",
  "rust-format",
  "rust-check",
  "rust-test",
  "rust-build",
  "npm-typecheck",
  "npm-test",
  "npm-build",
]);
const glob = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.includes("\\") &&
      !value
        .split("/")
        .some((part) => part === "." || part === ".." || part === ".git"),
    "Glob must be repository-relative and cannot traverse directories",
  );
const check = z
  .object({
    task: runnerTask,
    when: z
      .object({ files: z.array(glob).min(1).max(32) })
      .strict()
      .optional(),
  })
  .strict();
const presetName = z.enum([
  "orb:typescript/pnpm",
  "orb:rust/cargo",
  "orb:typescript/npm",
]);
const schema = z
  .object({
    version: z.literal(1),
    extends: presetName.optional(),
    hooks: z
      .object({
        "pre-commit": z
          .object({
            formatter: z
              .enum([
                "auto",
                "oxfmt-diff",
                "prettier-only-diff",
                "prettier-diff",
                "off",
              ])
              .optional(),
            checks: z
              .record(z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/), check)
              .optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type QualityGateTask = z.infer<typeof runnerTask>;
export type QualityGateCheck = {
  name: string;
  task: QualityGateTask;
  when?: { files: string[] };
};
export type QualityGatePlan = {
  configured: boolean;
  checks: QualityGateCheck[];
  skipped: string[];
  formatter?: "auto" | "oxfmt-diff" | "prettier-only-diff" | "prettier-diff";
};

const presets: Record<
  z.infer<typeof presetName>,
  Record<string, z.infer<typeof check>>
> = {
  "orb:typescript/pnpm": {
    typecheck: {
      task: "typecheck",
      when: {
        files: [
          "**/*.ts",
          "**/*.tsx",
          "**/*.mts",
          "**/*.cts",
          "**/*.js",
          "**/*.jsx",
          "**/*.mjs",
          "**/*.cjs",
          "**/tsconfig*.json",
          "**/package.json",
          "pnpm-lock.yaml",
          "pnpm-workspace.yaml",
        ],
      },
    },
    test: {
      task: "test",
      when: {
        files: [
          "**/*.ts",
          "**/*.tsx",
          "**/*.js",
          "**/*.mjs",
          "**/*.jsx",
          "**/*.mts",
          "**/*.cts",
          "**/*.cjs",
          "**/package.json",
          "**/tsconfig*.json",
          "pnpm-lock.yaml",
          "pnpm-workspace.yaml",
        ],
      },
    },
  },
  "orb:rust/cargo": {
    format: { task: "rust-format", when: { files: ["**/*.rs"] } },
    check: {
      task: "rust-check",
      when: { files: ["**/*.rs", "**/Cargo.toml", "Cargo.lock"] },
    },
    test: {
      task: "rust-test",
      when: { files: ["**/*.rs", "**/Cargo.toml", "Cargo.lock"] },
    },
  },
  "orb:typescript/npm": {
    typecheck: {
      task: "npm-typecheck",
      when: {
        files: [
          "**/*.ts",
          "**/*.tsx",
          "**/*.mts",
          "**/*.cts",
          "**/*.js",
          "**/*.jsx",
          "**/*.mjs",
          "**/*.cjs",
          "**/tsconfig*.json",
          "**/package.json",
          "package-lock.json",
        ],
      },
    },
    test: {
      task: "npm-test",
      when: {
        files: [
          "**/*.ts",
          "**/*.tsx",
          "**/*.js",
          "**/*.mjs",
          "**/*.jsx",
          "**/*.mts",
          "**/*.cts",
          "**/*.cjs",
          "**/package.json",
          "**/tsconfig*.json",
          "package-lock.json",
        ],
      },
    },
  },
};

function matchesGlob(pattern: string, path: string): boolean {
  let expression = "^";
  for (let i = 0; i < pattern.length;) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      if (pattern[i + 2] === "/") {
        expression += "(?:.*/)?";
        i += 3;
      } else {
        expression += ".*";
        i += 2;
      }
    } else if (char === "*") {
      expression += "[^/]*";
      i++;
    } else if (char === "?") {
      expression += "[^/]";
      i++;
    } else {
      expression += char && /[\\^$+?.()|{}[\]]/.test(char) ? "\\" + char : char;
      i++;
    }
  }
  return new RegExp(expression + "$").test(path);
}

/**
 * Build a deterministic, fail-closed check plan for a proposed Git tree.
 * This module only selects allowlisted runner tasks; it never executes commands.
 * The caller must bind successful job results to the exact candidate commit SHA.
 */
export function planQualityGate(
  source: string | null | undefined,
  changedPaths: readonly string[],
): QualityGatePlan {
  if (source == null) return { configured: false, checks: [], skipped: [] };
  if (new TextEncoder().encode(source).length > 65536)
    throw new Error("ORB_QUALITY_GATE_CONFIG_TOO_LARGE");
  const document = parseDocument(source, { uniqueKeys: true, strict: true });
  if (document.errors.length) throw new Error("ORB_QUALITY_GATE_INVALID_YAML");
  const parsed = schema.safeParse(document.toJS({ maxAliasCount: 0 }));
  if (!parsed.success)
    throw new Error(
      "ORB_QUALITY_GATE_INVALID_CONFIG: " +
        parsed.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  const config = parsed.data;
  const checks = {
    ...(config.extends ? presets[config.extends] : {}),
    ...config.hooks?.["pre-commit"]?.checks,
  };
  const entries = Object.entries(checks);
  if (!entries.length || entries.length > 16)
    throw new Error("ORB_QUALITY_GATE_CHECK_COUNT");
  if (
    changedPaths.some(
      (path) =>
        typeof path !== "string" ||
        path.startsWith("/") ||
        path.split("/").includes(".."),
    )
  )
    throw new Error("ORB_QUALITY_GATE_INVALID_CHANGED_PATH");
  const selected: QualityGateCheck[] = [];
  const skipped: string[] = [];
  for (const [name, item] of entries) {
    if (
      !item.when ||
      changedPaths.includes(".orb.yml") ||
      changedPaths.some((path) =>
        item.when!.files.some((pattern) => matchesGlob(pattern, path)),
      )
    ) {
      selected.push({
        name,
        task: item.task,
        ...(item.when ? { when: item.when } : {}),
      });
    } else {
      skipped.push(name);
    }
  }
  // A change that does not match any check is intentional and visible, not a silent failure.
  const formatter =
    config.hooks?.["pre-commit"]?.formatter ??
    (config.extends?.startsWith("orb:typescript/") ? "auto" : "off");
  if (formatter !== "off" && config.extends === "orb:rust/cargo")
    throw new Error("ORB_QUALITY_GATE_INCOMPATIBLE_FORMATTER");
  return {
    configured: true,
    checks: selected,
    skipped,
    ...(formatter !== "off" ? { formatter } : {}),
  };
}
