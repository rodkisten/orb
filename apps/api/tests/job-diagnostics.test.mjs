import test from "node:test";
import assert from "node:assert/strict";
import { diagnoseJobText } from "../src/mcp/job-diagnostics.ts";

test("unconfigured normalizer preserves redacted evidence", async () => {
  const secret = "private-example-token-123456789";

  const result = await diagnoseJobText(
    {},
    `src/index.ts(12,5): error TS2322: ${secret}`,
    [secret],
  );

  assert.equal(result.rodlogAvailable, false);
  assert.equal(result.diagnostics[0].code, "TS2322");
  assert.equal(JSON.stringify(result).includes(secret), false);
});

test("redacts both request and normalized response", async () => {
  const originalFetch = globalThis.fetch;
  const secret = "private-example-token-123456789";

  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(new URL(url).pathname, "/diagnostics/normalize");

      assert.equal(options.body.includes(secret), false);

      return Response.json({
        available: true,
        diagnostics: [
          {
            tool: "typescript",
            severity: "error",
            code: "TS2322",
            message: secret,
            line: 12,
          },
        ],
      });
    };

    const result = await diagnoseJobText(
      {
        url: "https://host.example.com",
        token: "test-token",
      },
      `Error: ${secret}`,
      [secret],
    );

    assert.equal(result.rodlogAvailable, true);
    assert.equal(result.diagnostics[0].code, "TS2322");
    assert.equal(JSON.stringify(result).includes(secret), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
