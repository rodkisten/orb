import test from "node:test";
import assert from "node:assert/strict";
import {
  createPreparationPlan,
  preparationDockerfile,
  registerPreparation,
} from "../src/preparation.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);
const base = "node@sha256:" + "b".repeat(64);
const plan = (commit = sha, lock = "lock") =>
  createPreparationPlan(
    {
      repository,
      sha: commit,
      profile: "typescript",
      packageManagerVersion: "12.22.0",
    },
    [repository],
    base,
    Buffer.from(lock),
  );

test("dependency cache is stable across commits but changes with lockfile", () => {
  assert.equal(plan().cacheKey, plan("c".repeat(40)).cacheKey);
  assert.notEqual(plan().cacheKey, plan(sha, "other").cacheKey);
  assert.match(
    preparationDockerfile(plan()),
    /pnpm install --frozen-lockfile --prefer-offline --ignore-pnpmfile --ignore-scripts/,
  );
  assert.match(
    preparationDockerfile(plan()),
    /\.orb-trusted-format\/format-diff\.mjs \/opt\/orb-tools\/format-diff\.mjs/,
  );
  assert.throws(() =>
    createPreparationPlan(
      { repository, sha },
      [repository],
      "node:latest",
      Buffer.from("lock"),
    ),
  );
});

test("registry accepts only matching preparation provenance", () => {
  const registry = openPreparedImages(":memory:");
  try {
    const p = plan();
    const result = {
      repository,
      sha,
      lockDigest: p.lockDigest,
      image: "orb@sha256:" + "d".repeat(64),
    };
    assert.throws(() =>
      registerPreparation(registry, p, { ...result, sha: "e".repeat(40) }),
    );
    assert.equal(registerPreparation(registry, p, result), true);
    assert.equal(registry.resolve(repository, sha), result.image);
  } finally {
    registry.close();
  }
});

test("typescript preparation pins the exact pnpm version into the image", () => {
  const plan = createPreparationPlan(
    {
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      profile: "typescript",
      packageManagerVersion: "12.22.0",
    },
    ["rodkisten/orb"],
    "node@sha256:" + "b".repeat(64),
    Buffer.from("lock"),
  );
  const dockerfile = preparationDockerfile(plan);
  assert.match(dockerfile, /npm install --global pnpm@12\.22\.0/);
  assert.ok(
    dockerfile.indexOf("RUN npm install --global pnpm@") <
      dockerfile.indexOf("COPY --chown=10001:10001 . ."),
  );
  assert.match(dockerfile, /PNPM_CONFIG_CACHE_DIR=\/opt\/pnpm-cache/);
  assert.ok(
    dockerfile.indexOf("pnpm install --frozen-lockfile") >
      dockerfile.indexOf("COPY --chown=10001:10001 . ."),
  );
  assert.match(
    dockerfile,
    /mkdir -p \/workspace \/opt\/cargo \/opt\/pnpm-cache/,
  );
  assert.throws(() =>
    createPreparationPlan(
      {
        repository: "rodkisten/orb",
        sha: "a".repeat(40),
        profile: "typescript",
      },
      ["rodkisten/orb"],
      "node@sha256:" + "b".repeat(64),
      Buffer.from("lock"),
    ),
  );
});

test("pnpm credentials are mounted only for trusted dependency preparation", () => {
  const lines = preparationDockerfile(plan()).split("\n");
  const secretLines = lines.filter((line) => line.includes("id=orb_npmrc"));
  assert.equal(secretLines.length, 1);
  assert.match(secretLines[0], /type=secret/);
  assert.match(
    secretLines[0],
    /mode=0400 pnpm install --frozen-lockfile --prefer-offline/,
  );
  assert.match(
    lines.find((line) => line.includes("pnpm install --frozen-lockfile")),
    /--ignore-pnpmfile --ignore-scripts/,
  );
});

test("preparation persists both package and metadata caches", () => {
  const dockerfile = preparationDockerfile(plan());
  assert.match(dockerfile, /id=orb-meta-[a-f0-9]{64},target=\/opt\/pnpm-cache/);
  assert.match(dockerfile, /--cache-dir=\/opt\/pnpm-cache/);
  assert.doesNotMatch(dockerfile, /pnpm install[^\n]* --offline\b/);
});

test("nested lock digest changes preparation cache identity", () => {
  const make = (nestedLockDigest) =>
    createPreparationPlan(
      {
        repository,
        sha,
        profile: "npm",
        nestedLockDigest,
        nestedDirectories: ["packages/code-standards"],
      },
      [repository],
      base,
      Buffer.from("lock"),
    );

  assert.notEqual(make("a".repeat(64)).cacheKey, make("b".repeat(64)).cacheKey);
  assert.match(
    preparationDockerfile(make("a".repeat(64))),
    /cd \/workspace\/packages\/code-standards && npm ci --userconfig=\/dev\/null/,
  );
});

test("nested install rejects shell and traversal paths", () => {
  for (const path of [
    "../escape",
    "pkg;echo",
    "pkg/../other",
    "/absolute",
    "pkg\nRUN evil",
  ]) {
    assert.throws(() =>
      createPreparationPlan(
        { repository, sha, profile: "npm", nestedDirectories: [path] },
        [repository],
        base,
        Buffer.from("lock"),
      ),
    );
  }
});

test("nested public installs never mount registry credentials", () => {
  const p = createPreparationPlan(
    {
      repository,
      sha,
      profile: "npm",
      nestedDirectories: ["packages/code-standards"],
    },
    [repository],
    base,
    Buffer.from("lock"),
  );
  const line = preparationDockerfile(p)
    .split("\n")
    .find((line) => line.includes("cd /workspace/packages/code-standards"));

  assert.ok(line);
  assert.doesNotMatch(line, /type=secret|orb_npmrc/);
  assert.match(line, /--ignore-scripts/);
  assert.match(line, /--registry=https:\/\/registry\.npmjs\.org/);
});

test("dependency-first preparation preserves immutable checkout verification", () => {
  const make = (sha, dependencyDigest) =>
    createPreparationPlan(
      {
        repository,
        sha,
        profile: "typescript",
        packageManagerVersion: "12.22.0",
        dependencyFiles: ["package.json", "pnpm-lock.yaml"],
        dependencyDigest,
      },
      [repository],
      base,
      Buffer.from("lock"),
    );
  const a = make(sha, "a".repeat(64));
  const b = make("c".repeat(40), "a".repeat(64));
  assert.equal(a.cacheKey, b.cacheKey);
  assert.notEqual(a.cacheKey, make(sha, "b".repeat(64)).cacheKey);
  const dockerfile = preparationDockerfile(a);
  const install = dockerfile.indexOf("pnpm install --frozen-lockfile");
  const copy = dockerfile.indexOf("COPY --chown=10001:10001 . .");
  assert.ok(install > 0 && copy > install);
  assert.ok(dockerfile.indexOf("git rev-parse HEAD") > copy);
  assert.equal(
    dockerfile.slice(0, copy),
    preparationDockerfile(b).slice(0, copy),
  );
});

test("dependency-only cache rejects invalid fingerprints and duplicate inputs", () => {
  const files = ["package.json", "pnpm-lock.yaml"];
  const make = (dependencyFiles, dependencyDigest) =>
    createPreparationPlan(
      {
        repository,
        sha,
        profile: "typescript",
        packageManagerVersion: "12.22.0",
        dependencyFiles,
        dependencyDigest,
      },
      [repository],
      base,
      Buffer.from("lock"),
    );
  for (const invalid of [undefined, "", "bad", "a".repeat(63)]) {
    assert.throws(() => make(files, invalid), /Invalid dependency fingerprint/);
  }
  const fingerprint = "a".repeat(64);
  assert.throws(
    () => make([...files, "package.json"], fingerprint),
    /Duplicate dependency/,
  );
  assert.notEqual(
    make(files, fingerprint).cacheKey,
    make([...files, ".npmrc"], fingerprint).cacheKey,
  );
});
