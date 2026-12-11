import { collectRodlog } from "../packages/runner-core/src/repair-rodlog.mjs";
import { styleText } from "node:util";
import { createRepairSnapshot } from "../packages/runner-core/src/repair-snapshot.mjs";
import { spawnSync, execFile } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import {
  normalizeTypeScript,
  unifyDiagnostics,
  compareUnifiedDiagnostics,
  normalizeCodeStandards,
} from "../packages/runner-core/src/diagnostic-unification.mjs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { runRepairProviders } from "../packages/runner-core/src/repair-providers.mjs";
import { createModuleContext } from "../packages/file-intelligence/repair-module-context.mjs";
import { createContextEngine } from "../packages/runner-core/src/repair-context.mjs";
import {
  scanOxlint,
  compareDiagnostics,
} from "../packages/runner-core/src/repair-diagnostics.mjs";
import { nativeRepairProviders } from "../packages/runner-core/src/repair-native.mjs";

// The engine is independent of CLI, API and commit adapters.
function run(cwd, command, args) {
  const start = Date.now();
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 600_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    command,
    args,
    exitCode: result.status,
    durationMs: Date.now() - start,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error?.message ?? null,
  };
}

// Read-only format and lint checks can overlap; tests remain isolated in time.
function runAsync(cwd, command, args) {
  const start = Date.now();
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, encoding: "utf8", timeout: 600_000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const exitCode = error
          ? typeof error.code === "number"
            ? error.code
            : null
          : 0;
        resolve({
          command,
          args,
          exitCode,
          durationMs: Date.now() - start,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          error:
            error && (exitCode === null || error.killed) ? error.message : null,
        });
      },
    );
  });
}

function captureQuality(step) {
  try {
    const report = JSON.parse(step.stdout);
    if (
      report.schemaVersion !== 1 ||
      !Array.isArray(report.violations) ||
      !Array.isArray(report.errors)
    )
      throw new Error("Unsupported Code Standards report");
    step.qualityReport = report;
  } catch (error) {
    step.diagnosticCaptureError = String(error);
  }
  return step;
}

async function runGates(cwd, gates, eventFile) {
  // Run read-only checks concurrently by default; allow serial-heavy mode for constrained hosts.
  const parallel = process.env.ORB_REPAIR_PARALLEL !== "0";
  const count = parallel ? 4 : 2;
  const checks = await Promise.all(
    gates
      .slice(0, count)
      .map((args) =>
        runAsync(
          cwd,
          "pnpm",
          args[0] === "quality:check" ? [...args, "--json"] : args,
        ),
      ),
  );
  for (const args of gates.slice(count)) {
    if (args[0] === "test") {
      const step = run(cwd, "pnpm", [
        "test",
        "--test-reporter=spec",
        "--test-reporter-destination=stdout",
        "--test-reporter=./packages/runner-core/src/repair-test-reporter.mjs",
        "--test-reporter-destination=" + eventFile,
      ]);
      step.args = args;
      try {
        step.diagnostics = readFileSync(eventFile, "utf8")
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      } catch (error) {
        step.diagnosticCaptureError = String(error);
      }
      checks.push(step);
    } else
      checks.push(
        run(
          cwd,
          "pnpm",
          args[0] === "quality:check" ? [...args, "--json"] : args,
        ),
      );
  }
  return checks.map((step) =>
    step.args[0] === "quality:check" ? captureQuality(step) : step,
  );
}

function passed(step) {
  return step.exitCode === 0 && !step.error;
}

export async function repairDryRun(root, reportDir) {
  const started = performance.now();
  const timings = {};
  let phaseStarted = started;
  const mark = (name) => {
    const now = performance.now();
    timings[name] = Math.round(now - phaseStarted);
    phaseStarted = now;
  };
  const id = randomUUID();
  const report = {
    version: 1,
    id,
    mode: "dry-run",
    source: "working-directory",
    status: "running",
    ai: { enabled: false },
    steps: [],
    cleanup: null,
  };
  const temp = mkdtempSync(join(tmpdir(), "orb-repair-"));
  const checkout = join(temp, "checkout");
  try {
    const head = run(root, "git", ["rev-parse", "HEAD"]);
    if (!passed(head)) throw new Error(head.stderr || "Cannot resolve HEAD");
    report.sha = head.stdout.trim();
    report.snapshot = createRepairSnapshot(root, checkout);
    mark("snapshot");
    const install = run(checkout, "pnpm", ["install", "--frozen-lockfile"]);
    report.steps.push(install);
    if (!passed(install)) throw new Error("Dependency installation failed");
    mark("install");
    const execute = (command, args) => run(checkout, command, args);
    const gates = [
      ["format:ox:check"],
      ["lint:ox"],
      ["quality:check"],
      ["typecheck"],
      ["test"],
    ];
    report.baseline = await runGates(
      checkout,
      gates,
      join(temp, "baseline-tests.ndjson"),
    );
    mark("baseline");
    const before = scanOxlint(checkout, execute);
    mark("scanBefore");
    report.providers = await runRepairProviders(nativeRepairProviders(), {
      mode: "dry-run",
      root: checkout,
      execute: (command, args) => run(checkout, command, args),
      fingerprint: () => {
        const diff = run(checkout, "git", [
          "diff",
          "--binary",
          "--no-ext-diff",
        ]);
        if (!passed(diff)) throw new Error("Cannot fingerprint checkout");
        return createHash("sha256").update(diff.stdout).digest("hex");
      },
    });
    mark("providers");
    report.steps.push(
      ...(await runGates(
        checkout,
        gates,
        join(temp, "validation-tests.ndjson"),
      )),
    );
    mark("validation");
    report.gateComparison = report.baseline.map((step, i) => ({
      gate: step.args[0],
      before: passed(step),
      after: passed(report.steps[i + 1]),
      regression: passed(step) && !passed(report.steps[i + 1]),
    }));
    const after = scanOxlint(checkout, execute);
    report.diagnostics = {
      before,
      after,
      comparison: compareDiagnostics(before, after),
    };
    const collect = (lint, steps) =>
      unifyDiagnostics(
        lint,
        ...steps.map((step) =>
          step.args[0] === "typecheck"
            ? normalizeTypeScript(step.stdout + "\n" + step.stderr)
            : step.qualityReport
              ? normalizeCodeStandards(step.qualityReport)
              : (step.diagnostics ?? []),
        ),
      );
    report.unifiedDiagnostics = {
      before: collect(before, report.baseline),
      after: collect(after, report.steps.slice(1)),
    };
    report.unifiedDiagnostics.comparison = compareUnifiedDiagnostics(
      report.unifiedDiagnostics.before,
      report.unifiedDiagnostics.after,
    );
    mark("scanAfter");
    try {
      const context = createContextEngine(checkout);
      let modules;
      try {
        modules = createModuleContext(checkout);
      } catch (error) {
        report.moduleContextError = String(error);
      }
      report.aiContext = after
        .filter((d) => d.repairStrategy)
        .slice(0, 20)
        .map((d) => {
          try {
            return {
              diagnostic: d,
              symbol: context(d),
              module: modules?.(d.file) ?? null,
            };
          } catch (error) {
            return { diagnostic: d, contextError: String(error) };
          }
        });
    } catch (error) {
      report.contextError = String(error);
    }
    mark("semanticContext");
    if (process.env.ORB_REPAIR_RODLOG === "1") {
      const workspaces = [
        ...new Set(
          report.unifiedDiagnostics.after
            .filter((d) => d.engine === "typescript" && d.file)
            .map((d) =>
              [
                "apps/api",
                "apps/web",
                "core",
                "vps",
                "mcp",
                "packages/sdk",
                "packages/error-catcher",
              ].find((w) => d.file.startsWith(w + "/")),
            )
            .filter(Boolean),
        ),
      ];
      report.rodlog = workspaces.map((workspace) =>
        collectRodlog(checkout, workspace, execute),
      );
      report.rodlogStatus = workspaces.length
        ? "collected"
        : "skipped-no-mapped-typescript-errors";
      mark("rodlog");
    }
    report.diff = run(checkout, "git", ["diff", "--binary", "--no-ext-diff"]);
    report.status = report.gateComparison.some((gate) => gate.regression)
      ? "regression"
      : report.steps.every(passed) &&
          report.providers.every((p) =>
            ["changed", "unchanged"].includes(p.status),
          ) &&
          passed(report.diff)
        ? "passed"
        : "unresolved";
  } catch (error) {
    report.status = "error";
    report.error = String(error);
  } finally {
    try {
      rmSync(temp, { recursive: true, force: true });
      report.cleanup = { status: "removed" };
    } catch (error) {
      report.cleanup = { status: "failed", error: String(error) };
      report.status = "error";
    }
    mark("finalize");
    report.timings = {
      ...timings,
      total: Math.round(performance.now() - started),
    };
    mkdirSync(reportDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(reportDir, id + ".json"),
      JSON.stringify(report, null, 2),
      { mode: 0o600 },
    );
  }
  return report;
}

if (process.argv[2] === "--dry-run") {
  const root = process.cwd();
  const args = process.argv.slice(3);
  const summary = args.includes("--summary");
  const ai = args.includes("--ai");
  const positional = args.filter(
    (arg) => !["--summary", "--ai", "--json"].includes(arg),
  );
  if (positional.length > 1 || positional.some((arg) => arg.startsWith("-")))
    throw new Error("Usage: --dry-run [--summary] [report-directory]");
  const reportDir = resolve(
    positional[0] ?? join(tmpdir(), "orb-repair-reports"),
  );
  const report = await repairDryRun(root, reportDir);
  if (ai) {
    console.log(
      JSON.stringify(
        {
          schemaVersion: 1,
          sha: report.sha,
          status: report.status,
          contextError: report.contextError,
          moduleContextError: report.moduleContextError,
          tasks: report.aiContext ?? [],
          constraints: {
            preserveBehavior: true,
            preservePublicApi: true,
            allowRuleSuppression: false,
          },
        },
        null,
        2,
      ),
    );
  } else if (summary) {
    const palette = {
      heading: "cyan",
      success: "green",
      failure: "red",
      warning: "yellow",
      muted: "gray",
    };
    const paint = (role, value) => styleText(palette[role], String(value));
    const section = (name, role = "heading") =>
      console.log(
        "\n" +
          paint(
            role,
            "── " + name + " " + "─".repeat(Math.max(3, 58 - name.length)),
          ),
      );
    const verdict = (ok) =>
      paint(ok ? "success" : "failure", ok ? "PASS" : "FAIL");
    section("ORB REPAIR");
    console.log(
      "Status: " +
        paint(
          report.status === "passed"
            ? "success"
            : report.status === "unresolved"
              ? "warning"
              : "failure",
          report.status,
        ),
    );
    console.log("SHA: " + (report.sha ?? "unknown"));
    section("PROVIDERS");
    for (const provider of report.providers ?? [])
      console.log(provider.id + ": " + provider.status);
    section("QUALITY GATES");
    for (const step of report.steps)
      console.log(
        verdict(passed(step)) +
          " " +
          step.args.join(" ") +
          " (" +
          step.durationMs +
          "ms)",
      );
    section("BEFORE / AFTER");
    for (const gate of report.gateComparison ?? [])
      console.log(
        "Gate " +
          gate.gate +
          ": " +
          verdict(gate.before) +
          " -> " +
          verdict(gate.after) +
          (gate.regression ? paint("failure", " REGRESSION") : ""),
      );
    if (report.contextError)
      console.log("Context error: " + report.contextError);
    if (report.moduleContextError)
      console.log("Module context error: " + report.moduleContextError);
    const comparison = report.diagnostics?.comparison;
    if (comparison) {
      section("DIAGNOSTICS");
      console.log(
        "Diagnostics: " + comparison.before + " -> " + comparison.after,
      );
      for (const rule of comparison.rules.slice(0, 15))
        console.log(rule.rule + ": " + rule.before + " -> " + rule.after);
    }
    section("SOURCE EXCERPTS");
    for (const d of report.diagnostics?.after.slice(0, 5) ?? []) {
      console.log("\n" + d.file + ":" + d.line + ":" + d.column + " " + d.rule);
      console.log(d.message);
      for (const line of d.excerpt ?? [])
        console.log(
          (line.line === d.line ? "> " : "  ") + line.line + " | " + line.text,
        );
    }
    for (const gate of report.gateComparison ?? []) {
      if (!gate.regression) continue;
      const step = report.steps.find((s) => s.args[0] === gate.gate);
      section("REGRESSION: " + gate.gate, "failure");
      console.log(
        (step.stdout + "\n" + step.stderr)
          .split("\n")
          .filter((line) =>
            /not ok|✖|AssertionError|Error:|expected|actual|failureType|location:|stack:|^\s+at /i.test(
              line,
            ),
          )
          .slice(0, 80)
          .map((line) =>
            line.length > 350
              ? line.slice(0, 350) + " … [full output in JSON report]"
              : line,
          )
          .join("\n"),
      );
    }
    section("RELATED FILES");
    const related = new Map();
    for (const task of report.aiContext ?? []) {
      const key = task.diagnostic.file + ":" + task.diagnostic.line;
      if (!related.has(key)) related.set(key, task);
    }
    for (const task of [...related.values()].slice(0, 5)) {
      console.log(
        task.diagnostic.file +
          ":" +
          task.diagnostic.line +
          " " +
          (task.symbol?.name ?? task.diagnostic.rule),
      );
      if (task.contextError)
        console.log("  Context error: " + task.contextError);
      for (const [label, entries] of [
        ["Dependencies", task.module?.dependencies],
        ["Consumers", task.module?.consumers],
        ["Tests", task.module?.tests],
        ["Symbol references", task.symbol?.consumers?.items],
      ]) {
        console.log("  " + paint("heading", label + ":"));
        for (const entry of (entries ?? []).slice(0, 5))
          console.log(
            "    " +
              entry.path +
              (entry.line ? ":" + entry.line : "") +
              (entry.kind ? " [" + entry.kind + "]" : ""),
          );
        if (!entries?.length)
          console.log("    " + (entries ? "(none found)" : "(unavailable)"));
      }
    }
    if (report.error) console.log("Error: " + report.error);
    section("PERFORMANCE");
    for (const [name, ms] of Object.entries(report.timings ?? {}))
      console.log(name.padEnd(20) + (ms / 1000).toFixed(3) + "s");
    section("REPORT");
    console.log("Report: " + join(reportDir, report.id + ".json"));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  process.exitCode = report.status === "passed" ? 0 : 1;
}
