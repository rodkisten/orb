import assert from "node:assert/strict";
import { test } from "node:test";
import { openPreparedImages } from "../src/prepared-images.mjs";
import { openQueue } from "../src/queue.mjs";
import { createWorker } from "../src/worker.mjs";
import {
  planImageGc,
  readStorageConfig,
  storagePressure,
} from "../src/storage-policy.mjs";
import {
  createStorageCollector,
  createStorageGate,
} from "../src/storage-gc.mjs";
import {
  createStorageDocker,
  parseImageUsage,
} from "../src/storage-docker.mjs";

const GiB = 1024 ** 3;
const id = (letter) => "sha256:" + letter.repeat(64);
const sha = (letter) => letter.repeat(40);
const repo = "rodkisten/jardim";
const prefix = "ghcr.io/rodkisten";
const repositories = ["rodkisten/orb"];
const tag = (letter) => prefix + "/jardim:" + sha(letter);
const digest = (letter) => prefix + "/jardim@" + id(letter);
const image = (letter, refs = [tag(letter)]) => ({
  Id: id(letter),
  RepoTags: refs.filter((ref) => !ref.includes("@")),
  RepoDigests: refs.filter((ref) => ref.includes("@")),
});
const row = (letter, last_used, ref = id(letter)) => ({
  repository: repo,
  sha: sha(letter),
  image: ref,
  last_used,
});
const config = readStorageConfig({});
const disk = (gib) => ({ availableBytes: gib * GiB, availableInodes: 100000 });

test("storage defaults, thresholds, and inode pressure are validated", () => {
  assert.equal(config.budgetBytes, 20 * GiB);
  assert.equal(storagePressure(disk(40), config), "normal");
  assert.equal(storagePressure(disk(25), config), "pressure");
  assert.equal(storagePressure(disk(1), config), "blocked");
  assert.equal(
    storagePressure({ ...disk(50), availableInodes: 2 }, config),
    "blocked",
  );
  assert.throws(() => readStorageConfig({ ORB_RUNNER_STORAGE_MIN_GIB: "31" }));
});

test("deduplicates image IDs and prefers LRU while preserving queued, pinned and container images", () => {
  const images = [
    image("a", [tag("a"), digest("a")]),
    image("b", [digest("b")]),
    image("c"),
    image("d"),
    image("e"),
    image("f", ["busybox:latest", tag("f")]),
    image("1", [prefix + "/runner-base-typescript@" + id("1")]),
    image("2", []),
    image("3"),
  ];
  const candidates = planImageGc({
    images,
    rows: [row("a", 1), row("b", 2, digest("b")), row("c", 3), row("3", 4)],
    pinned: [id("d"), prefix + "/runner-base-typescript@" + id("1")],
    queued: [tag("c")],
    used: [id("e")],
    prefix,
    repositories,
    retain: 1,
  });

  assert.deepEqual(
    candidates.map((item) => item.id),
    [id("a"), id("b"), id("3")],
  );
  assert.equal(candidates.at(-1).retained, true);
  assert.equal(candidates[0].refs.length, 2);
});

test("usage records survive registry reopen semantics; stale local mappings are reconciled", async () => {
  const registry = openPreparedImages(":memory:");
  const queue = openQueue(":memory:", repositories);

  try {
    for (const letter of ["a", "b", "c"])
      registry.register({
        repository: repo,
        sha: sha(letter),
        image: letter === "c" ? digest("c") : id(letter),
        lockDigest: sha(letter) + letter.repeat(24),
      });

    registry.touch(repo, sha("a"));
    assert.ok(
      registry.list().find((entry) => entry.sha === sha("a")).last_used > 0,
    );

    const queued = queue.enqueue({
      repository: repo,
      sha: sha("a"),
      task: "test",
    });

    let images = [image("a"), image("c", [digest("c")]), image("d")];

    const deleted = [];
    const collector = createStorageCollector({
      config,
      path: "/unused",
      registry,
      queue,
      pinned: [],
      prefix,
      repositories,
      measure: () => disk(images.length === 3 ? 1 : 50),
      docker: {
        assertDaemon: async () => {},
        assertIdle: async () => {},
        inventory: async () => ({
          images,
          imageBytes: images.length * 10 * GiB,
          used: [],
        }),
        imageUsage: async () => images.length * 10 * GiB,
        remove: async (candidate) => {
          deleted.push(candidate.id);
          images = images.filter((item) => item.Id !== candidate.id);

          return true;
        },
      },
    });
    const result = await collector.collect();

    assert.deepEqual(deleted, [id("d")]);
    assert.equal(result.removed, 1);
    assert.equal(result.reclaimedBytes, 49 * GiB);
    assert.throws(() => registry.resolve(repo, sha("b")), /not prepared/);
    assert.equal(registry.resolve(repo, sha("c")), digest("c"));
    assert.equal(queue.get(queued).state, "queued");
  } finally {
    registry.close();
    queue.close();
  }
});

test("collector dry-run and unavailable build evidence never remove images", async () => {
  for (const [dryRun, fails] of [
    [true, false],
    [false, true],
  ]) {
    const collector = createStorageCollector({
      config: { ...config, dryRun },
      path: "/unused",
      registry: { list: () => [] },
      queue: { pendingCommits: () => [] },
      pinned: [],
      prefix,
      repositories,
      measure: () => disk(1),
      docker: {
        assertDaemon: async () => {},
        assertIdle: async () => {
          if (fails) throw new Error("busy");
        },
        inventory: async () => ({
          images: [image("a")],
          imageBytes: 120 * GiB,
          used: [],
        }),
        remove: async () => assert.fail("unsafe removal"),
      },
    });

    assert.equal(
      (await collector.collect()).status,
      fails ? "failed" : "dry_run",
    );
  }
});

test("maintenance waits for active leases, blocks new ones, and resumes after collection", async () => {
  let now = 0;
  let collections = 0;
  let release;

  const gate = createStorageGate({
    config,
    now: () => now,
    collector: {
      measure: () => disk(50),
      collect: async () => {
        collections++;
      },
    },
  });

  assert.equal(await gate.run(() => assert.fail("initial maintenance")), false);
  assert.equal(collections, 1);

  const running = gate.run(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );

  now += config.intervalMs;
  assert.equal(await gate.run(() => assert.fail("maintenance pending")), false);
  assert.equal(collections, 1);
  release(true);
  await running;
  assert.equal(await gate.run(() => assert.fail("maintenance due")), false);
  assert.equal(collections, 2);
  assert.equal(await gate.run(() => true), true);
  await gate.stop();
});

test("disk-full becomes a structured retryable job failure before preparation", async () => {
  const queue = openQueue(":memory:", repositories);
  const gate = createStorageGate({
    config,
    collector: { measure: () => disk(1) },
  });

  try {
    const job = queue.enqueue({
      repository: repo,
      sha: sha("a"),
      task: "test",
    });
    const worker = createWorker({
      queue,
      images: {},
      allowedRepositories: repositories,
      assertCapacity: () => gate.assertCapacity(),
      execute: () => assert.fail("must not build"),
    });

    await worker.tick();
    assert.deepEqual(JSON.parse(queue.get(job).result), {
      status: "failed",
      reason: "disk_full",
      retryable: true,
      storage: disk(1),
    });
  } finally {
    queue.close();
  }
});

test("Docker adapter uses dedicated socket, shared usage and non-force removal only", async () => {
  const calls = [];
  const docker = createStorageDocker({
    dockerHost: "unix:///run/user/1001/docker.sock",
    dockerConfig: "/runner/.docker",
    data: "/runner",
    builder: "orb-restricted",
    executeFile: async (file, args, options) => {
      assert.equal(file, "/usr/bin/docker");
      assert.equal(
        options.env.DOCKER_HOST,
        "unix:///run/user/1001/docker.sock",
      );
      calls.push(args);

      if (args[0] === "info")
        return {
          stdout: JSON.stringify({
            SecurityOptions: ["name=rootless"],
            DockerRootDir: "/runner/.local/share/docker",
          }),
        };

      if (args[0] === "system")
        return { stdout: '{"Type":"Images","Size":"116.8GB"}\n' };

      if (args[0] === "container") return { stdout: "" };

      if (args[0] === "image" && args[1] === "ls")
        return { stdout: id("a") + "\n" };

      if (args[0] === "image" && args[1] === "inspect")
        return { stdout: JSON.stringify([image("a")]) };

      return { stdout: "" };
    },
  });

  await docker.assertDaemon();
  await docker.assertIdle();

  const inventory = await docker.inventory();

  assert.equal(inventory.imageBytes, 116800000000);
  await docker.remove({ id: id("a"), refs: [tag("a")] });
  assert.deepEqual(calls.at(-1), ["image", "rm", "--no-prune", tag("a")]);
  assert.ok(
    !calls.some((args) => args.includes("--force") || args.includes("prune")),
  );
  assert.equal(parseImageUsage('{"Type":"Images","Size":"0B"}'), 0);
  assert.throws(() => parseImageUsage('{"Type":"Containers","Size":"0B"}'));
});

test("Docker adapter rejects production daemon before doing maintenance", async () => {
  const docker = createStorageDocker({
    dockerHost: "unix:///run/user/1001/docker.sock",
    dockerConfig: "/runner/.docker",
    data: "/runner",
    builder: "orb-restricted",
    executeFile: async () => ({
      stdout:
        '{"SecurityOptions":["name=seccomp"],"DockerRootDir":"/var/lib/docker"}',
    }),
  });

  await assert.rejects(docker.assertDaemon(), /Unexpected GC Docker daemon/);
});

test("maintenance blocks only new admissions and preserves idempotent job lookup", () => {
  let canEnqueue = true;

  const queue = openQueue(":memory:", repositories, {
    canEnqueue: () => canEnqueue,
  });

  try {
    const input = {
      repository: repo,
      sha: sha("a"),
      task: "test",
      idempotencyKey: id("a").slice(7),
    };
    const job = queue.enqueue(input);

    canEnqueue = false;
    assert.equal(queue.enqueue(input), job);
    assert.throws(
      () => queue.enqueue({ ...input, idempotencyKey: id("b").slice(7) }),
      {
        code: "RUNNER_STORAGE_MAINTENANCE",
      },
    );
  } finally {
    queue.close();
  }
});

test("collector preserves images if a stopped container references them", async () => {
  const calls = [];
  const docker = createStorageDocker({
    dockerHost: "unix:///run/user/1001/docker.sock",
    dockerConfig: "/runner/.docker",
    data: "/runner",
    builder: "orb-restricted",
    executeFile: async (_file, args) => {
      calls.push(args);

      if (args[1] === "ls") return { stdout: "e".repeat(64) };

      return { stdout: JSON.stringify([{ Image: id("a") }]) };
    },
  });

  assert.equal(await docker.remove({ id: id("a"), refs: [tag("a")] }), false);
  assert.equal(calls.length, 2);
});
