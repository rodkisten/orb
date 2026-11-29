import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchFailure } from "../src/github-dispatch.ts";

test("dispatch diagnostics expose only a safe stage and error class", () => {
  const error = Object.assign(
    new TypeError("secret-bearing transport detail"),
    {
      status: 503,
    },
  );
  assert.deepEqual(dispatchFailure("request", error), {
    error: "Dispatch not confirmed; check GitHub before retrying",
    stage: "request",
    errorType: "TypeError",
    status: 503,
  });
  assert.equal(
    JSON.stringify(dispatchFailure("request", error)).includes(
      "secret-bearing transport detail",
    ),
    false,
  );
});
