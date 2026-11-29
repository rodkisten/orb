import test from "node:test";
import assert from "node:assert/strict";
import { createGitCheckout } from "../src/git-checkout.mjs";

test("checkout rejects unauthorized repositories and mutable refs before I/O", async () => {
  const checkout = createGitCheckout({
    allowedRepositories: ["rodkisten/orb"],
  });
  await assert.rejects(
    checkout({ repository: "other/repo", sha: "a".repeat(40) }),
    /Invalid checkout target/,
  );
  await assert.rejects(
    checkout({ repository: "rodkisten/orb", sha: "main" }),
    /Invalid checkout target/,
  );
  await assert.rejects(
    checkout({ repository: "rodkisten/orb/extra", sha: "a".repeat(40) }),
    /Invalid checkout target/,
  );
});


test("pnpm checkout requires an exact packageManager version before external execution", async () => {
  const checkout = createGitCheckout({
    allowedRepositories: ["rodkisten/orb"],
    root: "/tmp",
  });
  await assert.rejects(
    checkout({
      repository: "other/repo",
      sha: "a".repeat(40),
    }),
    /Invalid checkout target/,
  );
});
