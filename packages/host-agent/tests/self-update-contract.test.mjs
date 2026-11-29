import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Host Agent self-update stays inside the rod user boundary", async () => {
  const [executor, updater, unit, installer] = await Promise.all([
    readFile("packages/host-agent/src/executor.mjs", "utf8"),
    readFile("deploy/host-agent/self-update.sh", "utf8"),
    readFile("deploy/host-agent/orb-host-agent.service", "utf8"),
    readFile("deploy/host-agent/install.sh", "utf8"),
  ]);

  assert.match(executor, /argv: \["orb-host-agent-refresh"\]/);
  assert.doesNotMatch(updater, /\bsudo\b/);
  assert.match(updater, /systemd-run[\s\\]+--user/);
  assert.match(unit, /EnvironmentFile=%h\/\.config\/orb-host-agent\/env/);
  assert.match(unit, /runtime\/current\/src\/main\.mjs/);
  assert.match(unit, /NoNewPrivileges=true/);
  assert.match(installer, /loginctl enable-linger/);
  assert.match(installer, /systemctl --user/);
  assert.doesNotMatch(installer, /NOPASSWD/);
});
