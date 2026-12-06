import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { handleRodlogRequest } from "../src/rodlog-http.mjs";

async function request(input, normalize) {
  const req = Readable.from([Buffer.from(JSON.stringify(input))]);

  return handleRodlogRequest(
    req,
    (status, body) => ({ status, body }),
    normalize,
  );
}

test("returns only bounded public diagnostic fields", async () => {
  const result = await request({ text: "example" }, async () => ({
    available: true,
    events: [{}],
    diagnostics: [
      {
        tool: "typescript",
        severity: "error",
        diagnostic: {
          code: "TS2322",
          message: "Type mismatch",
          line: 12,
          details: { private: "must not escape" },
        },
      },
    ],
  }));

  assert.equal(result.status, 200);
  assert.equal(result.body.diagnostics[0].code, "TS2322");
  assert.equal(result.body.diagnostics[0].line, 12);
  assert.equal("details" in result.body.diagnostics[0], false);
});

test("rejects executable and parser overrides", async () => {
  const result = await request(
    { text: "example", binary: "/bin/bash" },
    async () => assert.fail("must not execute"),
  );

  assert.equal(result.status, 400);
});

test("returns explicit unavailable status", async () => {
  const result = await request({ text: "example" }, async () => ({
    available: false,
    reason: "binary_missing",
  }));

  assert.equal(result.body.available, false);
  assert.equal(result.body.reason, "binary_missing");
});

test("rejects oversized requests", async () => {
  const result = await request({ text: "x".repeat(300000) }, async () =>
    assert.fail("must not execute"),
  );

  assert.equal(result.status, 413);
});

test("does not expose unexpected exceptions", async () => {
  const result = await request({ text: "example" }, async () => {
    throw new Error("private infrastructure details");
  });

  assert.equal(result.body.reason, "normalization_failed");
  assert.equal(
    JSON.stringify(result).includes("private infrastructure"),
    false,
  );
});
