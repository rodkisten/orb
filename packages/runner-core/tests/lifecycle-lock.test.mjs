import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

test(
  "lifecycle lock rejects concurrent ownership and survives crashes",
  {
    skip: process.platform !== "linux",
    timeout: 10000,
  },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "orb-flock-"));
    const lock = join(directory, "lifecycle.lock");
    const flags = ["--exclusive", "--nonblock", "--no-fork", lock];

    const owner = spawn("/usr/bin/flock", [
      ...flags,
      process.execPath,
      "-e",
      "console.log('LOCK_READY'); setInterval(() => {}, 1000)",
    ]);

    const closed = once(owner, "close");

    try {
      const ready = await Promise.race([
        once(owner.stdout, "data"),
        closed.then(() => {
          throw new Error("Lock owner exited prematurely");
        }),
      ]);

      assert.match(String(ready[0]), /LOCK_READY/);

      const acquire = () =>
        spawnSync("/usr/bin/flock", [...flags, "/usr/bin/true"], {
          timeout: 2000,
        }).status;

      assert.equal(acquire(), 1);

      owner.kill("SIGKILL");
      await closed;

      assert.equal(acquire(), 0);
    } finally {
      owner.kill("SIGKILL");
      await closed;
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
