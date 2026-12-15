import { test } from "node:test";
import assert from "node:assert/strict";

import {
  sessionVolumeName,
  sessionVolumeLabels,
  assertSessionVolume,
  createSessionVolumeAdapter,
} from "../src/session-volume.mjs";

const session = {
  id: "12345678-1234-1234-1234-123456789abc",
  repository: "rodkisten/orb",
  base_sha: "a".repeat(40),
};

const name = sessionVolumeName(session.id);

function fixture(overrides = {}) {
  const calls = [];

  const volume = {
    Name: name,
    Driver: "local",
    Scope: "local",
    Options: null,
    Labels: sessionVolumeLabels(session),
    ...overrides.volume,
  };

  const adapter = createSessionVolumeAdapter({
    dockerHost: "unix:///run/user/1000/docker.sock",
    dockerConfig: "/tmp/orb-docker-config",
    assertCapacity: overrides.assertCapacity,
    executeFile: async (binary, args, options) => {
      calls.push({ binary, args, options });

      if (args[0] === "info")
        return {
          stdout: JSON.stringify({
            SecurityOptions: overrides.securityOptions ?? ["name=rootless"],
          }),
        };

      if (args[1] === "inspect") return { stdout: JSON.stringify([volume]) };

      if (args[1] === "create" || args[1] === "rm")
        return { stdout: name + "\n" };

      if (args[1] === "ls")
        return {
          stdout: overrides.inventory ?? name + "\n",
        };

      throw new Error("Unexpected Docker invocation");
    },
  });

  return { adapter, calls };
}

test("derives deterministic volume identity", () => {
  assert.equal(name, `orb-session-${session.id}`);
});

test("rejects arbitrary volume names and paths", () => {
  for (const value of [
    "../workspace",
    "/var/lib/docker",
    "--force",
    "",
    null,
  ]) {
    assert.throws(() => sessionVolumeName(value), /Invalid session identity/);
  }
});

test("binds volume to repository and immutable revision", () => {
  const labels = sessionVolumeLabels(session);

  assert.equal(labels["orb.session.id"], session.id);
  assert.equal(labels["orb.session.repository"], session.repository);
  assert.equal(labels["orb.session.base-sha"], session.base_sha);
});

test("rejects mutable revision and invalid repository", () => {
  assert.throws(() => sessionVolumeLabels({ ...session, base_sha: "main" }));

  assert.throws(() =>
    sessionVolumeLabels({ ...session, repository: "../orb" }),
  );
});

test("creates only local session-owned volumes", async () => {
  const { adapter, calls } = fixture();

  assert.equal(await adapter.create(session), name);

  const create = calls.find(({ args }) => args[1] === "create");

  assert.ok(create);
  assert.equal(create.binary, "/usr/bin/docker");
  assert.ok(create.args.includes("local"));
  assert.ok(create.args.includes("orb.owner=orb-developer-session"));
  assert.ok(!create.args.includes("--opt"));
  assert.ok(!create.args.includes("--force"));

  assert.equal(
    create.options.env.DOCKER_HOST,
    "unix:///run/user/1000/docker.sock",
  );
});

test("rejects non-rootless daemon before creation", async () => {
  const { adapter, calls } = fixture({
    securityOptions: ["name=seccomp"],
  });

  await assert.rejects(adapter.create(session), /Rootless Docker required/);

  assert.equal(calls.length, 1);
});

test("checks storage capacity before creation", async () => {
  const { adapter, calls } = fixture({
    assertCapacity: async () => {
      throw new Error("Storage capacity exceeded");
    },
  });

  await assert.rejects(adapter.create(session), /Storage capacity exceeded/);

  assert.ok(!calls.some(({ args }) => args[1] === "create"));
});

test("rejects bind-backed local volumes", () => {
  assert.throws(() =>
    assertSessionVolume(
      {
        Name: name,
        Driver: "local",
        Scope: "local",
        Labels: sessionVolumeLabels(session),
        Options: {
          type: "none",
          o: "bind",
          device: "/home/rod",
        },
      },
      session,
    ),
  );
});

test("rejects volumes belonging to another session", async () => {
  const { adapter } = fixture({
    volume: {
      Labels: {
        ...sessionVolumeLabels(session),
        "orb.session.id": "another-session",
      },
    },
  });

  await assert.rejects(
    adapter.inspect(session),
    /Unexpected session volume identity/,
  );
});

test("rejects foreign volume drivers", async () => {
  const { adapter } = fixture({
    volume: { Driver: "external" },
  });

  await assert.rejects(
    adapter.inspect(session),
    /Unexpected session volume identity/,
  );
});

test("removes exactly one verified volume without force", async () => {
  const { adapter, calls } = fixture();

  assert.equal(await adapter.remove(session), true);

  assert.deepEqual(calls.at(-1).args, ["volume", "rm", name]);
});

test("never removes a volume with mismatched identity", async () => {
  const { adapter, calls } = fixture({
    volume: { Labels: {} },
  });

  await assert.rejects(adapter.remove(session));

  assert.ok(!calls.some(({ args }) => args[1] === "rm"));
});

test("inventory is restricted to session-owned names", async () => {
  const { adapter, calls } = fixture();

  assert.deepEqual(await adapter.inventory(), [name]);

  assert.ok(
    calls.at(-1).args.includes("label=orb.owner=orb-developer-session"),
  );
});

test("rejects unexpected inventory entries", async () => {
  const { adapter } = fixture({
    inventory: "foreign-volume\n",
  });

  await assert.rejects(adapter.inventory(), /Unexpected volume inventory/);
});

test("requires dedicated Docker configuration", () => {
  assert.throws(() => createSessionVolumeAdapter({}));

  assert.throws(() =>
    createSessionVolumeAdapter({
      dockerHost: "unix:///var/run/docker.sock",
      dockerConfig: "/tmp/docker",
    }),
  );
});
