import { test } from "node:test";
import assert from "node:assert/strict";
import { restToolResponse } from "../src/mcp/rest-response.ts";

test("REST unwraps JSON text", async () => {
  const response = await restToolResponse(
    Response.json({
      result: {
        content: [{ type: "text", text: '{"repository":"rodkisten/orb"}' }],
        isError: false,
      },
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { repository: "rodkisten/orb" });
});
test("REST preserves tool failure status", async () => {
  const response = await restToolResponse(
    Response.json({
      result: {
        content: [{ type: "text", text: '{"status":404,"error":"missing"}' }],
        isError: true,
      },
    }),
  );
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { status: 404, error: "missing" });
});
test("REST preserves plain text and structured results", async () => {
  for (const [result, expected] of [
    [{ content: [{ type: "text", text: "hello" }] }, "hello"],
    [{ structuredContent: { ok: true } }, { ok: true }],
  ]) {
    assert.deepEqual(
      await (await restToolResponse(Response.json({ result }))).json(),
      expected,
    );
  }
});
