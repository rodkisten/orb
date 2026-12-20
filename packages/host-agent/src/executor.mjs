import { prepareDevelopmentCommand } from "./development-path.mjs";
import { requireFormatCheckout, publishFormatting } from "./format-publish.mjs";

import { spawn } from "node:child_process";
import { executePrismaBatch } from "./prisma-executor.mjs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspectProject, createPlan } from "./planner.mjs";
import { getBrowserPlan } from "./browser-recipe.mjs";
import { infisicalEnvironment, wrapWithInfisical } from "./infisical.mjs";
import { publishRelease } from "./artifacts.mjs";
import { notifyTerminal } from "./notifier.mjs";
import { syncProjectCheckout, inspectLocalCheckout } from "./git-sync.mjs";

export function spawnCommand(
  argv,
  { cwd, env, signal, onOutput, capture = false },
) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    let aborted = false;

    const abort = () => {
      aborted = true;
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}
      setTimeout(() => {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }, 3000).unref();
    };

    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });

    child.stdout.on("data", (chunk) => {
      if (capture) stdout.push(chunk);
      onOutput?.("stdout", chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (capture) stderr.push(chunk);
      onOutput?.("stderr", chunk);
    });

    child.once("error", reject);
    child.once("close", (code) => {
      signal?.removeEventListener("abort", abort);
      if (aborted) return reject(new Error("Command canceled"));
      if (code !== 0)
        return reject(
          new Error(
            argv[0] +
              " exited with " +
              code +
              (capture && stderr.length
                ? ": " +
                  Buffer.concat(stderr).toString("utf8").trim().slice(0, 300)
                : ""),
          ),
        );
      resolve(
        capture ? Buffer.concat(stdout).toString("utf8").trim() : undefined,
      );
    });
  });
}

async function writeVerified(dataDirectory, project, value) {
  const directory = join(dataDirectory, "verified");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const target = join(directory, project.name + ".json");
  const temporary = target + ".tmp-" + process.pid;
  await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(temporary, target);
}

export async function executeHostJob(
  { project, recipe, jobId, mode = "synced", exec },
  { dataDirectory, stateDirectory, path, env = process.env, signal, onOutput },
) {
  if (recipe === "prisma-batch") {
    if (project?.repository !== "rodkisten/orb") {
      return {
        status: "failed",
        reason: "invalid_prisma_project",
      };
    }
    return executePrismaBatch(exec, {
      env,
      path,
      signal,
    });
  }
  const startedAt = Date.now();
  await notifyTerminal(
    stateDirectory,
    { project: project.name, recipe, status: "started" },
    env,
  ).catch(() => {});

  const baseEnv = { ...env, PATH: path, CI: "1", NO_COLOR: "1" };
  if (recipe === "self-update" && jobId) baseEnv.ORB_HOST_UPDATE_ID = jobId;

  try {
    if (recipe === "runner-upgrade-request") {
      if (project.repository !== "rodkisten/orb")
        throw new Error("Orb project required");
      if (signal?.aborted) throw new Error("Command canceled");
      const directory = join(stateDirectory, "runner-requests");
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const id = String(jobId ?? "");
      if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid request id");
      const target = join(directory, id + ".json");
      const temporary = target + ".tmp";
      const request = {
        requestId: id,
        state: "awaiting_approval",
        requestedAt: new Date().toISOString(),
      };
      await writeFile(temporary, JSON.stringify(request) + "\n", {
        mode: 0o600,
      });
      await rename(temporary, target);
      onOutput?.(
        "stdout",
        Buffer.from(
          "Runner upgrade requested; administrator approval required\n",
        ),
      );
      await notifyTerminal(
        stateDirectory,
        {
          project: project.name,
          recipe,
          status: "succeeded",
          durationMs: Date.now() - startedAt,
        },
        env,
      ).catch(() => {});
      return {
        status: "succeeded",
        ...request,
        durationMs: Date.now() - startedAt,
      };
    }
    const runGit = (argv, capture = false) =>
      spawnCommand(argv, {
        cwd: project.directory,
        env: baseEnv,
        signal,
        onOutput,
        capture,
      });
    if (
      mode === "local" &&
      ["update", "self-update", "runner-upgrade-request"].includes(recipe)
    )
      throw new Error("Administrative recipes require synced mode");
    const publishesFormat = recipe === "rust-format";

    const formatBase = publishesFormat
      ? await requireFormatCheckout(project, runGit)
      : null;

    const checkout =
      publishesFormat || mode === "local"
        ? await inspectLocalCheckout(project, runGit)
        : await syncProjectCheckout(project, runGit);
    let sha = checkout.sha;

    if (publishesFormat && sha !== formatBase) {
      throw new Error("Formatting checkout changed");
    }
    if (checkout.backupRef) {
      onOutput?.(
        "stderr",
        Buffer.from(
          "[orb-host] " +
            JSON.stringify({
              stage: "checkout_backup",
              ref: checkout.backupRef,
              ahead: checkout.ahead,
              behind: checkout.behind,
            }) +
            "\n",
        ),
      );
    }
    if (recipe === "exec") {
      if (!exec || mode !== "local") throw new Error("Invalid exec job");
      const timeout = AbortSignal.timeout(exec.timeoutMs);
      const commandSignal = signal
        ? AbortSignal.any([signal, timeout])
        : timeout;
      const commandEnv = Object.fromEntries(
        ["HOME", "USER", "LANG", "LC_ALL", "TERM", "PATH"]
          .filter((key) => baseEnv[key] !== undefined)
          .map((key) => [key, baseEnv[key]]),
      );
      const prepared = prepareDevelopmentCommand(exec.argv, {
        cwd: project.directory,
        root: project.directory,
        env: commandEnv,
      });

      await spawnCommand(prepared.argv, {
        cwd: project.directory,
        env: prepared.env,
        signal: commandSignal,
        onOutput,
      });
      const durationMs = Date.now() - startedAt;
      await notifyTerminal(
        stateDirectory,
        { project: project.name, recipe, status: "succeeded", durationMs },
        env,
      ).catch(() => {});
      return { status: "succeeded", durationMs, sha, checkout };
    }
    const context = await inspectProject(project.directory);
    const plan =
      getBrowserPlan(recipe, project.repository, mode) ??
      (recipe === "self-update"
        ? {
            steps: [
              {
                name: "host-agent:self-update",
                argv: ["orb-host-agent-refresh"],
              },
            ],
            producesBuild: false,
          }
        : createPlan(context, recipe));
    const projectEnv = await infisicalEnvironment(project, baseEnv);

    const runProject = async (argv, detail = {}) => {
      onOutput?.(
        "stderr",
        Buffer.from(
          "[orb-host] " +
            JSON.stringify({ stage: "command", name: detail.name, argv }) +
            "\n",
        ),
      );
      return spawnCommand(wrapWithInfisical(project, argv), {
        cwd: project.directory,
        env: projectEnv,
        signal,
        onOutput,
        capture: detail.capture ?? false,
      });
    };

    for (const step of plan.steps)
      await runProject(step.argv, { name: step.name });

    if (publishesFormat) {
      sha = await publishFormatting(project, runGit, formatBase);
    }

    let release = null;
    if (plan.producesBuild && mode !== "local") {
      release = await publishRelease({
        project,
        sha,
        dataDirectory,
        context,
        run: runProject,
      });
    }

    const finishedAt = Date.now();
    const verified = {
      project: project.name,
      repository: project.repository,
      directory: project.directory,
      branch: project.branch,
      sha,
      recipe,
      verifiedAt: new Date(finishedAt).toISOString(),
      durationMs: finishedAt - startedAt,
      steps: plan.steps.map((step) => step.name),
      release,
      checkout: {
        mode: checkout.mode,
        dirty: checkout.dirty ?? false,
        backupRef: checkout.backupRef,
        ahead: checkout.ahead,
        behind: checkout.behind,
      },
    };
    if (mode !== "local") await writeVerified(dataDirectory, project, verified);
    await notifyTerminal(
      stateDirectory,
      {
        project: project.name,
        recipe,
        status: "succeeded",
        durationMs: finishedAt - startedAt,
        sha,
      },
      env,
    ).catch(() => {});
    return { status: "succeeded", ...verified };
  } catch (error) {
    const finishedAt = Date.now();
    const canceled =
      signal?.aborted || /canceled/i.test(String(error?.message));
    await notifyTerminal(
      stateDirectory,
      {
        project: project.name,
        recipe,
        status: canceled ? "canceled" : "failed",
        durationMs: finishedAt - startedAt,
      },
      env,
    ).catch(() => {});
    return {
      status: canceled ? "canceled" : "failed",
      reason: canceled ? "canceled" : "execution_failed",
      message: String(error?.message ?? error).slice(0, 500),
      durationMs: finishedAt - startedAt,
    };
  }
}
