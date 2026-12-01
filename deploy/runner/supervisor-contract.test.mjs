import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

test("administrative scripts parse as Bash", () => {
  for (const name of [
    "supervisor.sh",
    "supervisor-preflight.sh",
    "upgrade.sh",
  ]) {
    const result = spawnSync("bash", ["-n"], {
      input: read(name),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
});

test("supervisor is fixed-path and rejects arguments", () => {
  const source = read("supervisor.sh");
  assert.ok(source.includes("$# == 0"));
  assert.ok(source.includes("flock -n 9"));
  assert.ok(source.includes("/opt/orb-admin/source"));
  assert.ok(source.includes("/opt/orb-admin/bin/supervisor-preflight.sh"));
  assert.ok(!source.includes("eval "));
});

test("unit is manual and invokes only the installed supervisor", () => {
  const unit = read("orb-runner-upgrade.service");
  assert.ok(unit.includes("Type=oneshot"));
  assert.ok(
    unit.includes("ExecStart=/usr/bin/bash /opt/orb-admin/bin/supervisor.sh"),
  );
  assert.ok(!unit.includes("[Install]"));
});

test("installer does not start or enable the upgrade unit", () => {
  const source = read("install-supervisor.sh");
  assert.ok(source.includes("systemctl daemon-reload"));
  assert.ok(!/systemctl\s+(start|enable|restart)\b/.test(source));
});
