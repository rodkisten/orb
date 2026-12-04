import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dispatchFailure,
  dispatchRejection,
  describeDispatchInputs,
  validateDispatchInputs,
} from "../src/github-dispatch.ts";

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

test("dispatch rejection preserves safe GitHub diagnostics", async () => {
  const result = await dispatchRejection(
    new Response(
      JSON.stringify({
        message: "Resource not accessible by integration",
        documentation_url: "https://docs.github.com/rest/actions/workflows",
        ignored: "private",
      }),
      {
        status: 403,
        headers: {
          "x-github-request-id": "ABCD:1234",
          "x-accepted-github-permissions": "actions=write",
          authorization: "Bearer private",
        },
      },
    ),
  );
  assert.equal(result.status, 403);
  assert.deepEqual(result.github, {
    message: "Resource not accessible by integration",
    documentationUrl: "https://docs.github.com/rest/actions/workflows",
    requestId: "ABCD:1234",
    acceptedPermissions: "actions=write",
  });
  assert.ok(!JSON.stringify(result).includes("private"));
});

test("dispatch rejection redacts inputs and tokens and rejects unsafe URLs", async () => {
  const result = await dispatchRejection(
    new Response(
      JSON.stringify({
        message: "bad private-input ghp_1234567890 Bearer abc",
        documentation_url: "https://evil.example/token",
      }),
      { status: 422 },
    ),
    ["private-input"],
  );
  assert.equal(result.github.message, "bad [redacted] [redacted] [redacted]");
  assert.equal(result.github.documentationUrl, undefined);
});

test("dispatch rejection survives invalid and oversized bodies", async () => {
  for (const body of [
    "not json",
    JSON.stringify({ message: "x".repeat(20000) }),
  ]) {
    const result = await dispatchRejection(new Response(body, { status: 502 }));
    assert.equal(result.status, 502);
    assert.equal(result.github.message, undefined);
  }
});

test("dispatch input diagnostics list schema and all invalid names without values", () => {
  const schema = {
    action: { type: "choice", required: true, options: ["build", "deploy"] },
    app: { type: "string", required: true },
    token: { type: "string", default: "private-default" },
    force: { type: "boolean" },
  };
  const result = validateDispatchInputs(schema, {
    action: "private-value",
    extra: "private-extra",
    force: "maybe",
  });
  assert.deepEqual(result.unknownInputs, ["extra"]);
  assert.deepEqual(result.missingInputs, ["app"]);
  assert.deepEqual(result.invalidInputs, ["action", "force"]);
  assert.deepEqual(result.availableInputs, describeDispatchInputs(schema));
  assert.deepEqual(result.availableInputs[0].options, ["build", "deploy"]);
  assert.equal(result.availableInputs[2].hasDefault, true);
  assert.ok(!JSON.stringify(result).includes("private-"));
  assert.equal(
    validateDispatchInputs(schema, { action: "build", app: "manage" }),
    null,
  );
});

test("dispatch input diagnostics preserve empty schema and payload limit", () => {
  assert.deepEqual(
    validateDispatchInputs({}, { extra: "value" }).availableInputs,
    [],
  );
  assert.equal(
    validateDispatchInputs({ value: {} }, { value: "x".repeat(65536) })
      .payloadTooLarge,
    true,
  );
});

test("installation Actions permission only exposes recognized permission levels", async () => {
  const { actionsPermission } =
    await import("../../../core/auth/github-auth.ts");
  assert.equal(actionsPermission("write"), "write");
  assert.equal(actionsPermission("read"), "read");
  assert.equal(actionsPermission("secret-value"), null);
  assert.equal(actionsPermission(undefined), null);
});
