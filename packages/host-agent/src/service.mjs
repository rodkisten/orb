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
    return {
      container: "rod-infisical",
      image,
      status,
      portBindings: JSON.parse(portBindings || "{}"),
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
  const server = createHostServer({
    readUpdateStatus,
    store,
    worker,
    projects,
    token: config.token,
    execToken: env.ORB_EXEC_TOKEN,
    info: {
      user: process.env.USER ?? "unknown",
      root: config.root,
      nodeVersion: process.version,
      runtimeSha,
      pathEntries: toolchainPath.split(":"),
      infisical,
    },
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
