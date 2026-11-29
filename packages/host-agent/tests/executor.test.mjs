import test from "node:test";
import assert from "node:assert/strict";
import { spawnCommand } from "../src/executor.mjs";

test("spawnCommand captures stdout from a successful process", async () => {
  const output = await spawnCommand(
    [process.execPath, "-e", 'process.stdout.write("orb-host-ok")'],
    {
      cwd: process.cwd(),
      env: process.env,
      capture: true,
    },
  );
  assert.equal(output, "orb-host-ok");
});

test("spawnCommand reports non-zero exit codes and stderr", async () => {
  await assert.rejects(
    spawnCommand(
      [
        process.execPath,
        "-e",
        'process.stderr.write("boom"); process.exit(7)',
      ],
      {
        cwd: process.cwd(),
        env: process.env,
        capture: true,
      },
    ),
    /exited with 7: boom/,
  );
});
