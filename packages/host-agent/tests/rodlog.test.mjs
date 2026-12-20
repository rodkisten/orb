import test from "node:test";
import assert from "node:assert/strict";
import { parseRodlogJsonl, normalizeWithRodlog } from "../src/rodlog.mjs";

test("normalizes structured diagnostics", () => {
  const result = parseRodlogJsonl(
    JSON.stringify({
      Sequence: 1,
      Tool: "typescript",
      Level: "error",
      Text: "Type mismatch",
      Diagnostic: {
        tool: "typescript",
        level: "error",
        code: "TS2322",
        file: "src/index.ts",
        line: 12,
        column: 5,
        message: "Type mismatch",
      },
    }),
  );

  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].diagnostic.code, "TS2322");
  assert.equal(result.diagnostics[0].diagnostic.line, 12);
});

test("preserves unstructured Rust events", () => {
  const result = parseRodlogJsonl(
    JSON.stringify({
      Sequence: 1,
      Tool: "rust",
      Level: "error",
      Text: "error[E0308]: mismatched types",
      Diagnostic: null,
    }),
  );

  assert.equal(result.events.length, 1);
  assert.equal(result.diagnostics.length, 0);
  assert.match(result.events[0].text, /E0308/);
});

test("handles malformed JSONL without losing valid events", () => {
  const result = parseRodlogJsonl('invalid\n{"Text":"valid","Sequence":2}\n');

  assert.equal(result.malformed, 1);
  assert.equal(result.events.length, 1);
});

test("missing binary produces explicit fallback", async () => {
  const result = await normalizeWithRodlog("test", {
    binary: "/nonexistent/orb-rodlog",
  });

  assert.equal(result.available, false);
  assert.equal(result.reason, "binary_missing");
});

test("rejects unsupported parser names", async () => {
  await assert.rejects(
    normalizeWithRodlog("test", {
      tool: "invalid",
    }),
    /Unsupported Rodlog tool/,
  );
});

test("bounds input size", async () => {
  const result = await normalizeWithRodlog("x".repeat(1024 * 1024 + 1));

  assert.equal(result.reason, "input_limit");
});

test("bounds event count", () => {
  const output = Array.from({ length: 2001 }, (_, Sequence) =>
    JSON.stringify({ Sequence, Text: "test" }),
  ).join("\n");

  const result = parseRodlogJsonl(output);

  assert.equal(result.events.length, 2000);
  assert.equal(result.truncated, true);
});

test("rejects invalid timeout", async () => {
  await assert.rejects(
    normalizeWithRodlog("test", { timeoutMs: -1 }),
    /Invalid Rodlog timeout/,
  );
});

test("real Rodlog TypeScript integration", async (t) => {
  const result = await normalizeWithRodlog(
    "src/index.ts(12,5): error TS2322: Type mismatch\n",
    {
      tool: "typescript",
    },
  );

  if (
    !result.available &&
    result.reason === "binary_missing" &&
    process.env.ORB_REQUIRE_RODLOG !== "1"
  ) {
    t.skip("Rodlog not installed");
    return;
  }

  assert.equal(result.available, true);
  assert.equal(result.diagnostics[0]?.diagnostic.code, "TS2322");
});

test("real Rodlog Go integration", async (t) => {
  const result = await normalizeWithRodlog(
    "./main.go:12:5: undefined: example\n",
    { tool: "go" },
  );

  if (
    !result.available &&
    result.reason === "binary_missing" &&
    process.env.ORB_REQUIRE_RODLOG !== "1"
  ) {
    t.skip("Rodlog not installed");
    return;
  }

  assert.equal(result.available, true);
  assert.equal(result.diagnostics[0]?.diagnostic.line, 12);
});

test("resolves Rodlog without invoking Mise shims", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, delimiter } = await import("node:path");
  const { resolveRodlogBinary } = await import("../src/rodlog.mjs");

  const root = await mkdtemp(join(tmpdir(), "orb-rodlog-path-"));

  try {
    const shim = join(root, "mise", "shims");
    const bin = join(root, "bin");

    await mkdir(shim, { recursive: true });
    await mkdir(bin);

    await writeFile(join(shim, "rodlog"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });

    await writeFile(join(bin, "rodlog"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });

    assert.equal(
      await resolveRodlogBinary(
        [shim, bin].join(delimiter),
        async (candidate) => {
          assert.equal(candidate, join(bin, "rodlog"));
        },
      ),
      join(bin, "rodlog"),
    );
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
});
