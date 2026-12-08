import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveToolchainPath } from "../src/toolchain-path.mjs";

test("toolchain path discovers mise, pnpm, cargo and keeps base PATH", async () => {
  const home = await mkdtemp(join(tmpdir(), "orb-host-path-"));
  try {
    await Promise.all([
      mkdir(join(home, ".local/share/mise/shims"), { recursive: true }),
      mkdir(join(home, ".local/share/mise/installs/node/24.22.3/bin"), {
        recursive: true,
      }),
      mkdir(join(home, ".local/share/mise/installs/go/1.25.4/bin"), {
        recursive: true,
      }),
      mkdir(join(home, ".local/share/pnpm"), { recursive: true }),
      mkdir(join(home, ".cargo/bin"), { recursive: true }),
    ]);

    const value = await resolveToolchainPath("/usr/local/bin:/usr/bin", home);
    const entries = value.split(":");

    assert.equal(entries[0], join(home, ".local/share/mise/shims"));
    assert.ok(
      entries.includes(
        join(home, ".local/share/mise/installs/node/24.22.3/bin"),
      ),
    );
    assert.ok(
      entries.includes(join(home, ".local/share/mise/installs/go/1.25.4/bin")),
    );
    assert.ok(entries.includes(join(home, ".local/share/pnpm")));
    assert.ok(entries.includes(join(home, ".cargo/bin")));
    assert.ok(entries.includes("/usr/bin"));
    assert.equal(new Set(entries).size, entries.length);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("toolchain path tolerates a home without optional managers", async () => {
  const home = await mkdtemp(join(tmpdir(), "orb-host-path-empty-"));
  try {
    const value = await resolveToolchainPath("/usr/bin:/bin", home);
    assert.match(value, /\/usr\/bin/);
    assert.match(value, /\/bin/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
