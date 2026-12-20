import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const installer = fileURLToPath(new URL("./install.sh", import.meta.url));

function run(password, mode = "ready") {
  const dir = mkdtempSync(join(process.cwd(), ".orb-flow-test-"));

  try {
    const bin = join(dir, "bin");

    mkdirSync(bin);
    copyFileSync(installer, join(dir, "install.sh"));
    writeFileSync(join(dir, ".env"), "");

    const mock = (name, body) =>
      writeFileSync(
        join(bin, name),
        "#!/usr/bin/env bash\nset -eu\n" + body + "\n",
        { mode: 0o755 },
      );

    mock(
      "docker",
      `printf '%s\\n' "$*" >> "$TRACE"
if [[ "$*" == "compose config --format json" ]]; then
  printf '%s' "$MOCK_CONFIG"
elif [[ "$*" == *healthcheck* && "$MODE" == "unready" ]]; then
  exit 1
fi`,
    );
    mock("curl", '[[ "$MODE" != "unready" ]]');
    mock("sleep", "exit 0");

    const trace = join(dir, "trace");

    writeFileSync(trace, "");

    const result = spawnSync("bash", [join(dir, "install.sh")], {
      encoding: "utf8",
      timeout: 15000,
      env: {
        ...process.env,
        PATH: bin + ":" + process.env.PATH,
        TRACE: trace,
        MODE: mode,
        MOCK_CONFIG: JSON.stringify({
          services: {
            "flow-postgres": { environment: { POSTGRES_PASSWORD: password } },
          },
        }),
      },
    });

    assert.ifError(result.error);
    assert.notEqual(result.status, null, result.stderr);

    return { ...result, trace: readFileSync(trace, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("rejects default and placeholder passwords before pulling", () => {
  for (const password of [
    "hatchet",
    "change-me-openssl-rand-hex-24",
    "CHANGE_ME_FROM_INFISICAL_123456789012345678",
  ]) {
    const result = run(password);

    assert.equal(result.status, 1);
    assert.doesNotMatch(result.trace, /compose pull/);
    assert.ok(!result.stderr.includes(password));
  }
});

test("starts dependencies and checks both services", () => {
  const result = run("a".repeat(48));

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.trace, /compose up -d flow-engine flow-dashboard/);
  assert.match(result.trace, /healthcheck/);
});

test("fails closed when readiness never succeeds", () => {
  const result = run("b".repeat(48), "unready");

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /readiness failed/);
  assert.doesNotMatch(result.stdout, /engine and dashboard ready/);
});
