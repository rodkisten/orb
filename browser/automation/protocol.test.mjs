import test from "node:test";
import assert from "node:assert/strict";
import { dispatch } from "./protocol.mjs";
const id = "12345678-1234-1234-1234-123456789abc";
test("allowlisted dispatch and screenshot encoding", async () => {
  const controller = {
    fill: (...args) => args,
    screenshot: () => Buffer.from("png"),
  };
  assert.deepEqual(
    await dispatch(controller, {
      operation: "fill",
      params: { id, selector: "input", value: "hello" },
    }),
    { result: [id, "input", "hello"] },
  );
  assert.deepEqual(
    await dispatch(controller, { operation: "screenshot", params: { id } }),
    {
      mimeType: "image/png",
      data: "cG5n",
    },
  );
});
test("reject unknown operations and malformed parameters", async () => {
  for (const request of [
    { operation: "constructor", params: {} },
    { operation: "navigate", params: {} },
    { operation: "create", params: { extra: true } },
    { operation: "snapshot", params: { id: "invalid" } },
    {
      operation: "fill",
      params: { id, selector: "input", value: "x".repeat(8193) },
    },
    { operation: "create", params: {}, extra: true },
  ])
    await assert.rejects(dispatch({}, request));
});
