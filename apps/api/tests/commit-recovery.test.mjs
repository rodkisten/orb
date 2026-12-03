import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isBotOnlyAdvance,
  isTrustedAutomationCommit,
} from "../src/mcp/commit-recovery.ts";

const bot = { author: { login: "github-actions[bot]", type: "Bot" } };
test("recognizes approved bot identities only", () => {
  assert.equal(isTrustedAutomationCommit(bot), true);
  assert.equal(
    isTrustedAutomationCommit({ author: { login: "human", type: "User" } }),
    false,
  );
  assert.equal(
    isTrustedAutomationCommit({
      author: { login: "github-actions[bot]", type: "User" },
    }),
    false,
  );
  assert.equal(
    isTrustedAutomationCommit({
      author: { login: "unknown[bot]", type: "Bot" },
    }),
    false,
  );
});
test("recovers only fully paginated bot-only linear advances", async () => {
  const api = async () => ({
    status: "ahead",
    total_commits: 2,
    commits: [bot, bot],
  });
  assert.equal(await isBotOnlyAdvance(api, "a", "b"), true);
  assert.equal(await isBotOnlyAdvance(api, "a", "a"), true);
  assert.equal(
    await isBotOnlyAdvance(
      async () => ({ status: "ahead", total_commits: 3, commits: [bot] }),
      "a",
      "b",
    ),
    false,
  );
  assert.equal(
    await isBotOnlyAdvance(
      async () => ({ status: "diverged", total_commits: 1, commits: [bot] }),
      "a",
      "b",
    ),
    false,
  );
  assert.equal(
    await isBotOnlyAdvance(
      async () => ({
        status: "ahead",
        total_commits: 2,
        commits: [bot, { author: { login: "human", type: "User" } }],
      }),
      "a",
      "b",
    ),
    false,
  );
});
