import { test } from "node:test";
import assert from "node:assert/strict";
import { safeDebugImages, workerCodePath } from "../src/debug-id.ts";

const id = "92b3bff8-741c-4186-9f52-135270b050ba";
test("preserves exact executable paths for SDK association", () => {
  for (const path of [
    "worker.js",
    "./worker.js",
    "app:///worker.js",
    "/dist/worker-release/worker.js",
  ]) {
    assert.deepEqual(
      safeDebugImages(
        [{ type: "sourcemap", code_file: path, debug_id: id }],
        workerCodePath,
      ),
      [{ type: "sourcemap", code_file: path, debug_id: id }],
    );
  }
});
test("rejects private URLs, invalid IDs and unrelated image types", () => {
  assert.deepEqual(
    safeDebugImages(
      [
        {
          type: "sourcemap",
          code_file: "https://example.com/private?token=x",
          debug_id: id,
        },
        { type: "sourcemap", code_file: "worker.js", debug_id: "invalid" },
        { type: "elf", code_file: "worker.js", debug_id: id },
      ],
      workerCodePath,
    ),
    [],
  );
});
