import { createExecutionAdmission } from "./execution-admission.mjs";
import { openSessionRegistry } from "./session-registry.mjs";
import { openSessionCheckpoints } from "./session-checkpoints.mjs";
import { createSessionManager } from "./session-manager.mjs";
import { createSessionService } from "./session-service.mjs";
import { resolvePreparedImage } from "./prepared-image.mjs";
import { createHash } from "node:crypto";
import { dockerEnvironment } from "./docker-env.mjs";
import { executePreparedImage } from "./executor.mjs";
import { readFile, stat } from "node:fs/promises";
import { mkdir, open, unlink } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { openQueue } from "./queue.mjs";
import { openLogs } from "./logs.mjs";
import { openPreparedImages } from "./prepared-images.mjs";
import { createWorker } from "./worker.mjs";
import { createRunnerServer } from "./http.mjs";
import { prepareCommit } from "./builder.mjs";
import { createGitCheckout } from "./git-checkout.mjs";
import { createFileIndex } from "./file-index.mjs";
import { createBuildkitAdapter } from "./buildkit.mjs";
import { createImagePuller } from "./image-pull.mjs";
import { createWorkerPool } from "./worker-pool.mjs";
import { readStorageConfig } from "./storage-policy.mjs";
import { createStorageDocker } from "./storage-docker.mjs";
import { createStorageCollector, createStorageGate } from "./storage-gc.mjs";
import { createPreparationCoordinator } from "./preparation-coordinator.mjs";

function validateConfig(env, repositories, port, concurrency) {
  if (
    !repositories.length ||
    repositories.some((v) => !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(v)) ||
    !Number.isInteger(port) ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 4 ||
    port < 1 ||
    port > 65535 ||
    !isAbsolute(env.ORB_RUNNER_DATA ?? "") ||
    (env.ORB_RUNNER_TOKEN ?? "").length < 32
  )
    throw new Error("Invalid runner configuration");
}

export function readConfig(env) {
  const repositories = (env.ORB_RUNNER_REPOSITORIES ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const port = Number(env.ORB_RUNNER_PORT ?? 8789);
  const concurrency = Number(env.ORB_RUNNER_CONCURRENCY ?? 2);
  validateConfig(env, repositories, port, concurrency);
  return {
    repositories,
    port,
    data: env.ORB_RUNNER_DATA,
    token: env.ORB_RUNNER_TOKEN,
    concurrency,
    storage: readStorageConfig(env),
  };
}

async function createServiceAdapters(env, config) {
  const dockerHost = env.ORB_RUNNER_DOCKER_HOST;
  const dockerConfig = env.ORB_RUNNER_DOCKER_CONFIG;
  if (!dockerHost || !dockerConfig)
    throw new Error("Dedicated Docker configuration required");
  dockerEnvironment({ dockerHost, dockerConfig });
  const socket = await stat(dockerHost.slice("unix://".length));
  if (!socket.isSocket() || socket.uid !== process.getuid())
    throw new Error("Runner must own its rootless Docker socket");
  const checkout = createGitCheckout({
    allowedRepositories: config.repositories,
    token: env.ORB_RUNNER_GIT_TOKEN,
  });
  const build = createBuildkitAdapter({
    local: env.ORB_RUNNER_IMAGE_MODE === "local",
    builder: env.ORB_RUNNER_BUILDER ?? "",
    registryPrefix: env.ORB_RUNNER_REGISTRY ?? "",
    npmrcSecretFile: env.ORB_RUNNER_NPMRC_SECRET_FILE,
    dockerConfig,
    dockerHost,
  });
  const ensureImage = createImagePuller({ dockerConfig, dockerHost });
  if (
    !/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(
      env.ORB_RUNNER_BASE_IMAGE ?? "",
    )
  )
    throw new Error("Digest-pinned base image required");
  const baseImages = {
    typescript: env.ORB_RUNNER_BASE_IMAGE,
    rust: env.ORB_RUNNER_RUST_IMAGE,
    python: env.ORB_RUNNER_PYTHON_IMAGE,
    npm: env.ORB_RUNNER_NPM_IMAGE ?? env.ORB_RUNNER_BASE_IMAGE,
  };
  return {
    dockerHost,
    dockerConfig,
    checkout,
    build,
    ensureImage,
    baseImages,
  };
}

async function resolveReleaseSha(env) {
  const releaseSha = (
    env.ORB_RUNNER_RELEASE_SHA ??
    (await readFile(new URL("../../../RELEASE_SHA", import.meta.url), "utf8"))
  ).trim();
  if (!/^[a-f0-9]{40}$/.test(releaseSha))
    throw new Error("Invalid runner release identity");
  return releaseSha;
}

export async function startService(env = process.env) {
  const config = readConfig(env);
  const releaseSha = await resolveReleaseSha(env);
  const { dockerHost, dockerConfig, checkout, build, ensureImage, baseImages } =
    await createServiceAdapters(env, config);
  await mkdir(config.data, { recursive: true, mode: 0o700 });
  const lockPath = join(config.data, "runner.lock");
  const lock = await open(lockPath, "wx", 0o600);
  const resources = [];
  let server;
  let pool;
  let preparationCoordinator;
  let sessionService;
  let sessionTimer;
  let leaseTimer;
  let admission;
  let shutdown;
  const stop = () =>
    (shutdown ??= (async () => {
      if (server?.listening) {
        const closed = new Promise((resolve) => server.close(resolve));
        server.closeAllConnections();
        await closed;
      }
      clearInterval(sessionTimer);
      clearInterval(leaseTimer);
      admission?.stop();
      await sessionService?.stop();
      const preparationShutdown = preparationCoordinator?.stop();
      await pool?.stop();
      await preparationShutdown;
      for (const resource of resources.reverse()) resource.close();
      await lock.close();
      await unlink(lockPath);
    })());
  try {
    let storage;
    const queue = openQueue(
      join(config.data, "jobs.sqlite"),
      config.repositories,
      {
        canEnqueue: () => !storage?.admissionBlocked,
      },
    );
    resources.push(queue);
    const logs = openLogs(join(config.data, "logs.sqlite"));
    resources.push(logs);
    const preparationIdentity = createHash("sha256")
      .update(JSON.stringify(["orb-preparation-v4", releaseSha, baseImages]))
      .digest("hex");
    const images = openPreparedImages(
      join(config.data, "images.sqlite"),
      preparationIdentity,
    );
    resources.push(images);
    storage = createStorageGate({
      config: config.storage,
      collector: createStorageCollector({
        config: config.storage,
        path: config.data,
        docker: createStorageDocker({
          dockerHost,
          dockerConfig,
          data: config.data,
          builder: env.ORB_RUNNER_BUILDER ?? "",
        }),
        registry: images,
        queue,
        pinned: Object.values(baseImages).filter(Boolean),
        prefix: env.ORB_RUNNER_REGISTRY,
        repositories: config.repositories,
      }),
      report: (result) =>
        console.log("[orb-runner-storage] " + JSON.stringify(result)),
    });
    // Interrupted jobs require explicit operator recovery after orphan cleanup.
    preparationCoordinator = createPreparationCoordinator((input, signal) =>
      prepareCommit(input, {
        checkout,
        build,
        registry: images,
        allowedRepositories: config.repositories,
        baseImages,
        signal,
      }),
    );
    admission = createExecutionAdmission({
      capacity: config.concurrency,
    });

    const sessionRegistry = openSessionRegistry(
      join(config.data, "sessions.sqlite"),
      {
        allowedRepositories: config.repositories,
      },
    );
    resources.push(sessionRegistry);

    const sessionCheckpoints = openSessionCheckpoints(
      join(config.data, "session-checkpoints.sqlite"),
    );
    resources.push(sessionCheckpoints);

    // Interrupted sessions are quarantined, never replayed.
    sessionRegistry.recoverInterrupted();

    const resolveSessionImage = (repo, sha, signal) =>
      resolvePreparedImage(
        {
          images,
          prepare: (input, signal) => preparationCoordinator.run(input, signal),
          ensureImage,
          assertCapacity: () => storage.assertCapacity(),
          stage: () => {},
          signal,
        },
        repo,
        sha,
      );

    const manager = createSessionManager({
      registry: sessionRegistry,
      checkpoints: sessionCheckpoints,
      allowedRepositories: config.repositories,
      maxConcurrent: config.concurrency,
      assertCapacity: () => storage.assertCapacity(),
      ensureImage: (repo, sha, { signal }) =>
        resolveSessionImage(repo, sha, signal),
      execute: (input, options) =>
        executePreparedImage(input, {
          ...options,
          allowedRepositories: config.repositories,
          dockerHost,
          dockerConfig,
          resolvePreparedImage: (repo, sha) =>
            resolveSessionImage(repo, sha, options.signal),
        }),
    });

    sessionService = createSessionService({
      manager,
      queue,
      admission,
      storage,
      logs,
    });

    sessionTimer = setInterval(() => {
      try {
        manager.collect();
      } catch {
        console.error("Session collection failed");
      }
    }, 60000);
    sessionTimer.unref();

    const leaseTtlMs = Number(
      env.ORB_RUNNER_LEASE_TTL_MS ?? Math.max(30000, 60000),
    );
    const executorId = `${releaseSha.slice(0, 12)}:${process.pid}`;
    const workers = Array.from({ length: config.concurrency }, () =>
      createWorker({
        queue,
        logs,
        images,
        executorId,
        heartbeatMs: Number(env.ORB_RUNNER_HEARTBEAT_MS ?? 5000),
        allowedRepositories: config.repositories,
        ensureImage,
        assertCapacity: () => storage.assertCapacity(),
        execute: (input, options) =>
          executePreparedImage(input, {
            ...options,
            dockerHost,
            dockerConfig,
            artifactRoot: join(config.data, "artifacts"),
          }),
        prepare: (input, signal) => preparationCoordinator.run(input, signal),
      }),
    );
    pool = createWorkerPool({
      workers,
      storage,
      admission,
      onError: () => console.error("Runner slot failed"),
    });
    // Independently expire stalled leases so a wedged executor never keeps a
    // slot pinned forever. Failed as `lease_expired`; orphan cleanup remains a
    // separate, operator-visible step (never silently replayed).
    leaseTimer = setInterval(
      () => {
        try {
          const expired = queue.expireLeases(leaseTtlMs);
          if (expired > 0)
            console.log(
              "[orb-runner] " + JSON.stringify({ lease_expired: expired }),
            );
        } catch {
          console.error("Lease expiration failed");
        }
      },
      Math.min(leaseTtlMs, 15000),
    );
    leaseTimer.unref();
    // Compiler is optional on existing runner installations; never load it from a target checkout.
    const compiler = await import("typescript").catch(() => null);
    const fileIndex = compiler
      ? createFileIndex({
          checkout,
          ts: compiler.default ?? compiler,
          allowedRepositories: config.repositories,
        })
      : undefined;
    server = createRunnerServer({
      artifactRoot: join(config.data, "artifacts"),
      fileIndex,
      queue,
      worker: pool,
      sessions: sessionService,
      logs,
      token: config.token,
      storageStatus: () => storage.status(),
      diagnostics: () => queue.diagnostics({ executorId, leaseTtlMs }),
      info: {
        releaseSha,
        concurrency: config.concurrency,
        nodeVersion: process.version,
      },
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, "127.0.0.1", resolve);
    });
    pool.start();
    return { stop, address: server.address() };
  } catch (error) {
    await stop();
    throw error;
  }
}
