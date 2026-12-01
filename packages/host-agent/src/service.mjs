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
import { persistInfisicalCredentials } from "./infisical-provision.mjs";

const execFileAsync = promisify(execFile);

async function probeInfisicalMachineIdentity(env, localApiUrl) {
  const universalAuth = Boolean(
    env.INFISICAL_CLIENT_ID && env.INFISICAL_CLIENT_SECRET,
  );
  const tokenAuth = Boolean(env.INFISICAL_TOKEN);
  const configured = universalAuth || tokenAuth;
  const authMode = tokenAuth
    ? "token"
    : universalAuth
      ? "universal-auth"
      : "none";

  if (!configured || !localApiUrl)
    return {
      configured,
      authMode,
      localLogin: configured ? "local_api_unavailable" : "missing_credentials",
      canReadOrbSecrets: false,
    };

  const localEnv = {
    ...env,
    INFISICAL_DOMAIN: localApiUrl,
    INFISICAL_API_URL: localApiUrl,
  };

  try {
    let token = env.INFISICAL_TOKEN;

    if (!token) {
      const { stdout } = await execFileAsync(
        "infisical",
        [
          "login",
          "--method=universal-auth",
          "--client-id",
          env.INFISICAL_CLIENT_ID,
          "--client-secret",
          env.INFISICAL_CLIENT_SECRET,
          "--silent",
          "--plain",
        ],
        { env: localEnv, timeout: 5000, maxBuffer: 16 * 1024 },
      );
      token = stdout.trim();
    }

    if (!token)
      return {
        configured: true,
        authMode,
        localLogin: "empty_token",
        canReadOrbSecrets: false,
      };

    const secretEnv = { ...localEnv, INFISICAL_TOKEN: token };
    const result = await execFileAsync(
      "infisical",
      [
        "secrets",
        "get",
        "--projectId=29b995b4-85d7-4afc-9913-6480500f9a5a",
        "--env=prod",
        "--path=/orb",
        "ORB_GITHUB_APP_ID",
        "--plain",
      ],
      { env: secretEnv, timeout: 5000, maxBuffer: 16 * 1024 },
    );

    return {
      configured: true,
      authMode,
      localLogin: "succeeded",
      canReadOrbSecrets: Boolean(result.stdout.trim()),
    };
  } catch {
    return {
      configured: true,
      authMode,
      localLogin: "failed",
      canReadOrbSecrets: false,
    };
  }
}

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
  infisical.machineIdentity = await probeInfisicalMachineIdentity(
    env,
    infisical.localApiUrl,
  );
  await mkdir(config.data, { recursive: true, mode: 0o700 });
  const stateDirectory =
    env.ORB_HOST_STATE ?? "/home/rod/.local/state/orb-host-agent";
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });

  const store = openHostStore(join(config.data, "jobs.sqlite"), projects);
  store.recoverInterrupted();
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

    const probe = await probeInfisicalMachineIdentity(candidate, localApiUrl);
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
  const server = createHostServer({
    readUpdateStatus,
    store,
    worker,
    projects,
    token: config.token,
    execToken: env.ORB_EXEC_TOKEN,
    info,
    provisionInfisical,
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
      store.close();
    },
  };
}
