import test from "node:test";
import assert from "node:assert/strict";

import { registerRepositoryFoundation } from "../src/mcp/repository-foundation.ts";

const SHA = "a".repeat(40);

function fakeServer() {
  const tools = new Map();
  return {
    tools,
    registerTool: (name, _c, handler) => tools.set(name, handler),
  };
}

function lineBlob(lines) {
  const body = Array.from(
    { length: lines },
    (_, i) => `line ${i} of a fairly long source file`,
  );
  const text = body.join("\n");
  return {
    content: Buffer.from(text, "utf8").toString("base64"),
    encoding: "base64",
    size: text.length,
    type: "file",
  };
}

test("github_files_read_batch compacts large responses into valid JSON", async (t) => {
  const blob = lineBlob(500);
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path.includes("/contents/"))
      return Response.json({ ...blob, type: "file" });
    return Response.json({}, { status: 200 });
  });

  const server = fakeServer();
  registerRepositoryFoundation(server, {
    ORB_CI_REPOSITORIES: "acme/repo",
    ORB_CI_READ_TOKEN: "test-token",
  });
  const handler = server.tools.get("github_files_read_batch");
  const paths = Array.from({ length: 10 }, (_, i) => ({
    path: `src/file${i}.ts`,
    startLine: 1,
    lineCount: 500,
  }));
  const result = await handler({
    repository: "acme/repo",
    sha: SHA,
    files: paths,
  });

  assert.notEqual(result.isError, true);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(Array.isArray(payload.files), true);
  // Output must stay small enough to protect the model context and remain valid JSON.
  assert.ok(
    result.content[0].text.length <= 4000 * 4,
    "compacted to the token budget",
  );
});

test("small responses pass through unchanged", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      content: Buffer.from("tiny", "utf8").toString("base64"),
      encoding: "base64",
      size: 4,
      type: "file",
    }),
  );
  const server = fakeServer();
  registerRepositoryFoundation(server, {
    ORB_CI_REPOSITORIES: "acme/repo",
    ORB_CI_READ_TOKEN: "test-token",
  });
  const handler = server.tools.get("github_files_read_batch");
  const result = await handler({
    repository: "acme/repo",
    sha: SHA,
    files: [{ path: "a.ts", startLine: 1, lineCount: 200 }],
  });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.files.length, 1);
  assert.match(payload.files[0].content ?? "", /tiny/);
});
