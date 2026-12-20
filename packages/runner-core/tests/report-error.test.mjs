import test from "node:test";
import assert from "node:assert/strict";
import { reportRunnerError } from "../src/report-error.mjs";

test("reports only bounded job metadata", async () => {
  let request;
  const result = await reportRunnerError(
    { task: "typecheck", repository: "rodkisten/orb", cli_args: "SECRET" },
    "build_failed",
    {
      dsn: "https://0123456789abcdef@errors.migos.club/7",
      send: async (url, options) => {
        request = { url, options };
        return { ok: true };
      },
    },
  );
  assert.equal(result, true);
  assert.equal(request.url.pathname, "/api/7/envelope/");
  assert.equal(request.options.redirect, "error");
  assert.doesNotMatch(request.options.body, /SECRET/);
  const event = JSON.parse(request.options.body.split("\n")[2]);
  assert.deepEqual(event.fingerprint, [
    "orb-runner",
    "build_failed",
    "typecheck",
  ]);
});

test("rejects foreign destinations and absorbs transport failures", async () => {
  const send = async () => {
    throw new Error("network");
  };
  assert.equal(
    reportRunnerError({}, "build_failed", {
      dsn: "https://0123456789abcdef@example.com/7",
      send,
    }),
    undefined,
  );
  assert.equal(
    await reportRunnerError({}, "build_failed", {
      dsn: "https://0123456789abcdef@errors.migos.club/7",
      send,
    }),
    false,
  );
});
