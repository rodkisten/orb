import assert from "node:assert/strict";
import { test } from "node:test";
import {
  squashMergePayload,
  stripCiSkipDirectives,
} from "../src/mcp/merge-policy.ts";

test("CI skip directives are removed without stripping deploy markers", () => {
  assert.equal(
    stripCiSkipDirectives(
      "feat: release [deploy:api] [skip ci] [CI SKIP] [no ci]",
    ),
    "feat: release [deploy:api]",
  );
  assert.equal(
    stripCiSkipDirectives("[skip actions] fix [actions skip]"),
    "fix",
  );
});

test("squash payload never inherits intermediate CI skip directives", () => {
  assert.deepEqual(
    squashMergePayload({
      title: "feat: runner release [deploy:api] [skip ci]",
      body: "Safe body\n[ci skip]\nKeeps deploy marker [deploy:web]",
      prNumber: 42,
      sha: "a".repeat(40),
    }),
    {
      sha: "a".repeat(40),
      merge_method: "squash",
      commit_title: "feat: runner release [deploy:api] (#42)",
      commit_message: "Safe body\n\nKeeps deploy marker [deploy:web]",
    },
  );
});
