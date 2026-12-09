import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Host Agent self-update stays inside the rod user boundary", async () => {
  const [executor, updater, unit, installer] = await Promise.all([
    readFile(
      new URL("../../../packages/host-agent/src/executor.mjs", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../../../deploy/host-agent/self-update.sh", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../deploy/host-agent/orb-host-agent.service",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../../../deploy/host-agent/install.sh", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(executor, /argv:\s*\[\s*(["\x27])orb-host-agent-refresh\1\s*\]/);
  assert.doesNotMatch(updater, /\bsudo\b/);
  assert.match(updater, /systemd-run[\s\\]+--user/);
  assert.match(updater, /--collect/);
  assert.doesNotMatch(updater, /--on-active/);
  assert.match(unit, /EnvironmentFile=%h\/\.config\/orb-host-agent\/env/);
  assert.match(unit, /runtime\/current\/src\/main\.mjs/);
  assert.match(unit, /NoNewPrivileges=true/);
  assert.match(installer, /loginctl enable-linger/);
  assert.match(installer, /systemctl --user/);
  assert.doesNotMatch(installer, /NOPASSWD/);
});
