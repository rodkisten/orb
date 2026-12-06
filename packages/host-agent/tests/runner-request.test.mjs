import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertJobInput } from "../src/config.mjs";
import { executeHostJob } from "../src/executor.mjs";

test("runner request is restricted to Orb", () => {
  const projects = new Map([
    ["orb", { repository: "rodkisten/orb" }],
    ["other", { repository: "rodkisten/other" }],
  ]);
  assert.equal(
    assertJobInput(
      { project: "orb", recipe: "runner-upgrade-request" },
      projects,
    ).recipe,
    "runner-upgrade-request",
  );
  assert.throws(() =>
    assertJobInput(
      { project: "other", recipe: "runner-upgrade-request" },
      projects,
    ),
  );
});

test("request succeeds without a checkout and records approval pending", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orb-request-"));
  const id = "aabbccdd-1234-4567-8901-aabbccddeeff";
  try {
    const result = await executeHostJob(
      {
        project: {
          name: "orb",
          repository: "rodkisten/orb",
          directory: join(directory, "nonexistent"),
        },
        recipe: "runner-upgrade-request",
        jobId: id,
      },
      {
        dataDirectory: directory,
        stateDirectory: directory,
        path: "/usr/bin:/bin",
        env: {},
      },
    );
    assert.equal(result.status, "succeeded");
    assert.equal(result.state, "awaiting_approval");
    const request = JSON.parse(
      await readFile(join(directory, "runner-requests", id + ".json"), "utf8"),
    );
    assert.equal(request.requestId, id);
    assert.equal(request.state, "awaiting_approval");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
