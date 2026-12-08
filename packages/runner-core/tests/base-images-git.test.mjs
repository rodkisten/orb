import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

for (const profile of ["node", "rust", "python"]) {
  test(profile + " runner base installs Git explicitly", async () => {
    const dockerfile = await readFile(
      new URL(
        "../../../deploy/runner/images/" + profile + ".Dockerfile",
        import.meta.url,
      ),
      "utf8",
    );

    assert.match(
      dockerfile,
      /apt-get install -y --no-install-recommends git ca-certificates/,
    );
    assert.match(dockerfile, /USER 10001:10001/);
  });
}
