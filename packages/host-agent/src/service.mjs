import { startGcScheduler } from "./worktrees/gc-scheduler.mjs";
import { createGcEvidence } from "./worktrees/gc-evidence.mjs";
import { openWorktreeStore } from "./worktrees/store.mjs";
import { createWorktreeEngine } from "./worktrees/engine.mjs";
import { execFile } from "node:child_process";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProjects, readServiceConfig } from "./config.mjs";
import { openHostStore } from "./store.mjs";
import { createHostWorker } from "./worker.mjs";
import { createHostServer } from "./http.mjs";
import { resolveToolchainPath } from "./toolchain-path.mjs";
import { normalizeWithRodlog } from "./rodlog.mjs";
import { persistInfisicalCredentials } from "./infisical-provision.mjs";
import { persistHostExecToken } from "./exec-token.mjs";
import { probeInfisicalCredentials } from "./infisical-probe.mjs";
import { probeObservability } from "./observability-probe.mjs";

const execFileAsync = promisify(execFile);

async function inspectInfisicalContainer() {
  const inspect = async (format) => {
    const { stdout } = await execFileAsync(
      "docker",
      ["inspect", "--format", format, "rod-infisical"],
      { timeout: 3000, maxBuffer: 16 * 1024 },
    );
    return stdout.trim();
  };

  try {
    const [
      image,
      status,
      portBindings,
      networks,
      composeWorkingDir,
      composeFiles,
    ] = await Promise.all([
      inspect("{{.Config.Image}}"),
      inspect("{{.State.Status}}"),
      inspect("{{json .HostConfig.PortBindings}}"),
      inspect("{{json .NetworkSettings.Networks}}"),
      inspect(
        '{{index .Config.Labels "com.docker.compose.project.working_dir"}}',
      ),
      inspect(
        '{{index .Config.Labels "com.docker.compose.project.config_files"}}',
      ),
    ]);
    const bindings = JSON.parse(portBindings || "{}");
    const loopback = bindings["8080/tcp"]?.find(
      (binding) => binding?.HostIp === "127.0.0.1" && binding?.HostPort,
    );
    const localApiUrl = loopback
      ? "http://127.0.0.1:" + loopback.HostPort
      : null;
    let localHealth = null;
    if (localApiUrl) {
      try {
        const response = await fetch(localApiUrl + "/api/status", {
          redirect: "manual",
          signal: AbortSignal.timeout(2000),
        });
        localHealth = {
          reachable: true,
          status: response.status,
          redirected: response.status >= 300 && response.status < 400,
        };
      } catch {
        localHealth = { reachable: false, status: null, redirected: false };
      }
    }
    return {
      container: "rod-infisical",
      image,
      status,
      portBindings: bindings,
      localApiUrl,
      localHealth,
      networkNames: Object.keys(JSON.parse(networks || "{}")),
      composeWorkingDir: composeWorkingDir || null,
      composeFiles: composeFiles || null,
    };
  } catch (error) {
    return {
      container: "rod-infisical",
      available: false,
      reason:
        error?.code === "ENOENT"
          ? "docker_unavailable"
          : "container_inspection_unavailable",
    };
  }
}

export async function startHostService(env = process.env) {
  const config = readServiceConfig(env);
  const projects = await loadProjects(config.projects, config.root);
  const toolchainPath = await resolveToolchainPath(config.path);
  const infisical = await inspectInfisicalContainer();
  infisical.machineIdentity = await probeInfisicalCredentials(
    env,
    infisical.localApiUrl,
  );
  await mkdir(config.data, { recursive: true, mode: 0o700 });
  const stateDirectory =
    env.ORB_HOST_STATE ?? "/home/rod/.local/state/orb-host-agent";
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });

  const store = openHostStore(join(config.data, "jobs.sqlite"), projects);
  store.recoverInterrupted();

  const worktreeStore = openWorktreeStore(
    join(config.data, "worktrees.sqlite"),
  );

  const worktrees = createWorktreeEngine({
    root: join(config.data, "worktrees"),
    projects,
    store: worktreeStore,
  });

  try {
    const recovered = await worktrees.recover();

    for (const session of recovered) {
      console.info(
        JSON.stringify({
          component: "orb.worktrees",
          event: "session_recovered",
          id: session.id,
          project: session.project,
          state: session.state,
        }),
      );
    }
  } catch (error) {
    worktreeStore.close();
    store.close();
    throw error;
  }

  const worker = createHostWorker({
    store,
    projects,
    dataDirectory: config.data,
    stateDirectory,
    path: toolchainPath,
    env,
  });
  // Capture the actual loaded release once, never the mutable current link.
  const runtimeDirectory = dirname(
    dirname(await realpath(fileURLToPath(import.meta.url))),
  );
  const runtimeName = basename(runtimeDirectory);
  const runtimeSha = /^[a-f0-9]{40}$/.test(runtimeName) ? runtimeName : null;
  const readUpdateStatus = async () => {
    try {
      const raw = await readFile(
        join(stateDirectory, "self-update.status"),
        "utf8",
      );
      const [state, targetSha, updatedAt, updateId] = raw.trim().split(/\s+/);
      if (
        !["applying", "healthy", "rolled_back", "rollback_failed"].includes(
          state,
        ) ||
        !/^[a-f0-9]{40}$/.test(targetSha) ||
        !Number.isFinite(Date.parse(updatedAt))
      )
        return null;
      return {
        state,
        targetSha,
        updatedAt,
        updateId: /^[a-f0-9-]{36}$/.test(updateId ?? "") ? updateId : null,
      };
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  };
  const info = {
    user: process.env.USER ?? "unknown",
    root: config.root,
    nodeVersion: process.version,
    runtimeSha,
    pathEntries: toolchainPath.split(":"),
    infisical,
    observability: await probeObservability(),
  };
  const envFile = env.ORB_HOST_ENV ?? "/home/rod/.config/orb-host-agent/env";
  const provisionInfisical = async ({ clientId, clientSecret, token }) => {
    const localApiUrl = info.infisical.localApiUrl;
    if (!localApiUrl || localApiUrl !== "http://127.0.0.1:8093")
      throw new Error("Infisical loopback is unavailable");

    const universalAuth = Boolean(clientId || clientSecret);
    const tokenAuth = Boolean(token);
    if (universalAuth === tokenAuth)
      throw new Error("Configure exactly one Infisical authentication mode");

    const candidate = {
      ...env,
      INFISICAL_API_URL: localApiUrl,
      INFISICAL_DOMAIN: localApiUrl,
    };

    delete candidate.INFISICAL_CLIENT_ID;
    delete candidate.INFISICAL_CLIENT_SECRET;
    delete candidate.INFISICAL_TOKEN;

    if (tokenAuth) {
      candidate.INFISICAL_TOKEN = token;
    } else {
      candidate.INFISICAL_CLIENT_ID = clientId;
      candidate.INFISICAL_CLIENT_SECRET = clientSecret;
    }

    const probe = await probeInfisicalCredentials(candidate, localApiUrl);
    if (probe.localLogin !== "succeeded" || probe.canReadOrbSecrets !== true)
      throw new Error("Infisical credential validation failed");

    await persistInfisicalCredentials(envFile, {
      clientId,
      clientSecret,
      token,
      apiUrl: localApiUrl,
    });

    env.INFISICAL_API_URL = localApiUrl;
    env.INFISICAL_DOMAIN = localApiUrl;
    delete env.INFISICAL_CLIENT_ID;
    delete env.INFISICAL_CLIENT_SECRET;
    delete env.INFISICAL_TOKEN;

    if (tokenAuth) {
      env.INFISICAL_TOKEN = token;
    } else {
      env.INFISICAL_CLIENT_ID = clientId;
      env.INFISICAL_CLIENT_SECRET = clientSecret;
    }

    info.infisical.machineIdentity = probe;
    return {
      configured: true,
      authMode: probe.authMode,
      localLogin: probe.localLogin,
      canReadOrbSecrets: probe.canReadOrbSecrets,
      apiUrl: localApiUrl,
    };
  };
  const provisionExecToken = async (token) => {
    await persistHostExecToken(envFile, token);
    env.ORB_EXEC_TOKEN = token;
    return { configured: true };
  };

  const inspectWorktreeExternal = createGcEvidence({
    store,
    projects,
    execute: execFileAsync,
  });
  const server = createHostServer({
    worktrees,
    inspectWorktreeExternal,
    normalizeDiagnostics: (text) =>
      normalizeWithRodlog(text, { path: toolchainPath }),
    readUpdateStatus,
    store,
    worker,
    projects,
    token: config.token,
    execToken: env.ORB_EXEC_TOKEN,
    info,
    provisionInfisical,
    provisionExecToken,
  });

  let timer;
  let stopping = false;
  let active;
  const tick = () => {
    if (stopping) return;
    active = worker
      .tick()
      .catch(() => {})
      .finally(() => {
        if (!stopping) timer = setTimeout(tick, 250);
      });
  };

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, "127.0.0.1", resolve);
  });
  tick();
  const gc = startGcScheduler({
    engine: worktrees,
    inspectExternal: inspectWorktreeExternal,
    env,
  });

  return {
    address: server.address(),
    async stop() {
      if (stopping) return;
      stopping = true;
      clearTimeout(timer);
      worker.stop();
      if (server.listening) {
        const closed = new Promise((resolve) => server.close(resolve));
        server.closeAllConnections();
        await closed;
      }
      await active;
      await gc.stop();
      worktreeStore.close();
      store.close();
    },
  };
}
