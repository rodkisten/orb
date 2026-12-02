import test from "node:test";
import assert from "node:assert/strict";
import {
  buildArguments,
  createBuildkitAdapter,
  preparedImageRepository,
} from "../src/buildkit.mjs";

test("BuildKit uses explicit builder, generated Dockerfile and digest metadata", () => {
  const args = buildArguments({
    builder: "isolated",
    image: "registry.example/orb:sha",
    dockerfile: "/tmp/Dockerfile",
    metadata: "/tmp/metadata.json",
    context: "/tmp/context",
  });
  assert.ok(args.includes("--push"));
  assert.ok(args.includes("--metadata-file"));
  assert.ok(!args.includes("--privileged"));
  assert.deepEqual(args.slice(-2), ["--", "/tmp/context"]);
});

test("invalid builder configuration and mutable targets are rejected", async () => {
  assert.throws(() =>
    createBuildkitAdapter({
      builder: "--bad option",
      registryPrefix: "registry.example",
      dockerConfig: "/tmp/config",
    }),
  );
  const build = createBuildkitAdapter({
    builder: "isolated",
    registryPrefix: "registry.example",
    dockerConfig: "/tmp/config",
  });
  await assert.rejects(
    build({
      plan: { repository: "rodkisten/orb", sha: "main" },
      context: "/tmp/context",
    }),
    /Invalid build target/,
  );
});

test("prepared image repository does not duplicate the GitHub owner", () => {
  assert.equal(
    preparedImageRepository("ghcr.io", "rodkisten/orb"),
    "ghcr.io/rodkisten/orb",
  );
  assert.equal(
    preparedImageRepository("ghcr.io/rodkisten", "rodkisten/orb"),
    "ghcr.io/rodkisten/orb",
  );
  assert.equal(
    preparedImageRepository("registry.example/cache", "rodkisten/orb"),
    "registry.example/cache/rodkisten/orb",
  );
});
