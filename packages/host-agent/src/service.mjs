import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { loadProjects, readServiceConfig } from "./config.mjs";
import { openHostStore } from "./store.mjs";
import { createHostWorker } from "./worker.mjs";
import { createHostServer } from "./http.mjs";\nimport { resolveToolchainPath } from "./toolchain-path.mjs";

export async function startHostService(env = process.env) {
  const config = readServiceConfig(env);
  const projects = await loadProjects(config.projects, config.root);\n  const toolchainPath = await resolveToolchainPath(config.path);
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
  const server = createHostServer({
    store,
    worker,
    projects,
    token: config.token,
    info: {
      user: process.env.USER ?? "unknown",
      root: config.root,
      nodeVersion: process.version,\n      pathEntries: toolchainPath.split(":"),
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
