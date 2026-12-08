import test from "node:test";
import assert from "node:assert/strict";
import {
  buildArguments,
  classifyBuildFailure,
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

test("local BuildKit exports to Docker without publishing", () => {
  const args = buildArguments({
    builder: "isolated",
    image: "orb:local",
    dockerfile: "/tmp/Dockerfile",
    metadata: "/tmp/meta",
    context: "/tmp/context",
    local: true,
  });
  assert.ok(args.includes("--load"));
  assert.ok(!args.includes("--push"));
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

test("registry secret is optional and passed by file reference", () => {
  const input = {
    builder: "isolated",
    image: "orb:local",
    dockerfile: "/tmp/Dockerfile",
    metadata: "/tmp/meta",
    context: "/tmp/context",
  };
  assert.ok(!buildArguments(input).includes("--secret"));
  const args = buildArguments({
    ...input,
    npmrcSecretFile: "/run/credentials/npmrc",
  });
  assert.equal(
    args[args.indexOf("--secret") + 1],
    "id=orb_npmrc,src=/run/credentials/npmrc",
  );
  for (const npmrcSecretFile of [
    "relative",
    "/tmp/file,id=other",
    "/tmp/file\nother",
  ]) {
    assert.throws(
      () =>
        createBuildkitAdapter({
          builder: "isolated",
          registryPrefix: "registry.example",
          dockerConfig: "/tmp/config",
          npmrcSecretFile,
        }),
      /Invalid builder configuration/,
    );
  }
});

test("BuildKit diagnostics classify known failures without leaking output", () => {
  for (const [output, category] of [
    ["ERR_PNPM_NO_OFFLINE_TARBALL", "offline_cache"],
    ["ERR_PNPM_IGNORED_BUILDS", "dependency_policy"],
    ["ERR_PNPM_FETCH_404", "dependency_resolution"],
    ["ERR_PNPM_FETCH_403", "registry_auth"],
    ["ERR_PNPM_LOCKFILE_CONFIG_MISMATCH 403", "lockfile"],
    ["EACCES", "permissions"],
    ["ENOSPC", "disk_full"],
  ]) {
    const result = classifyBuildFailure(output + " private-token-example");
    assert.equal(result.category, category);
    assert.ok(!JSON.stringify(result).includes("private-token-example"));
  }
  assert.equal(
    classifyBuildFailure("arbitrary private output").category,
    "unknown",
  );
});
