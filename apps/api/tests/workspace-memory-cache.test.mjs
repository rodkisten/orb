import test from "node:test";
import assert from "node:assert/strict";

import { registerWorkspaceMemory } from "../src/mcp/workspace-memory.ts";

const SHA = "a".repeat(40);

// Minimal fake D1 that records reads so we can prove cache behaviour.
function fakeDb(state) {
  const reads = [];
  return {
    reads,
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          statement.args = args;
          return statement;
        },
        async first() {
          if (!sql.includes("SELECT revision,payload,created_at")) return null;
          reads.push([...statement.args]);
          const [repo, workspace] = statement.args;
          const row = state.get(`${repo}:${workspace}`);
          return row ?? null;
        },
        async run() {
          return { meta: { changes: 1 } };
        },
        async all() {
          return { results: [] };
        },
      };
      return statement;
    },
  };
}

// Capture the handlers registered on a fake MCP server.
function fakeServer() {
  const tools = new Map();
  return {
    tools,
    registerTool(name, _config, handler) {
      tools.set(name, handler);
    },
  };
}

function setup(state) {
  const db = fakeDb(state);
  const server = fakeServer();
  registerWorkspaceMemory(server, {
    ORB_DB: db,
    ORB_CI_REPOSITORIES: "acme/repo",
  });
  return { server, db };
}

test("workspace_resume serves repeated reads from cache", async () => {
  const state = new Map([
    [
      "acme/repo:resume-hit",
      { revision: 2, payload: '{"summary":"hi"}', created_at: 10 },
    ],
  ]);
  const { server, db } = setup(state);
  const resume = server.tools.get("workspace_resume");

  const first = await resume({
    repository: "acme/repo",
    workspace: "resume-hit",
  });
  const second = await resume({
    repository: "acme/repo",
    workspace: "resume-hit",
  });

  assert.equal(db.reads.length, 1);
  assert.equal(first.content[0].text, second.content[0].text);
  const body = JSON.parse(second.content[0].text);
  assert.equal(body.revision, 2);
  assert.equal(body.checkpoint.summary, "hi");
});

test("workspace_resume caches an empty result", async () => {
  const state = new Map();
  const { server, db } = setup(state);
  const resume = server.tools.get("workspace_resume");

  const first = await resume({ repository: "acme/repo", workspace: "empty" });
  const second = await resume({ repository: "acme/repo", workspace: "empty" });

  assert.equal(db.reads.length, 1);
  assert.equal(JSON.parse(first.content[0].text).revision, 0);
  assert.equal(JSON.parse(second.content[0].text).checkpoint, null);
});

test("checkpoint writes invalidate the cached resume entry", async () => {
  const state = new Map([
    [
      "acme/repo:invalidate",
      { revision: 1, payload: '{"summary":"old"}', created_at: 1 },
    ],
  ]);
  const { server, db } = setup(state);
  const resume = server.tools.get("workspace_resume");
  const save = server.tools.get("workspace_checkpoint");

  await resume({ repository: "acme/repo", workspace: "invalidate" });
  assert.equal(db.reads.length, 1);

  // Store a new revision in the backing state, then write through the tool.
  state.set("acme/repo:invalidate", {
    revision: 2,
    payload: '{"summary":"new"}',
    created_at: 2,
  });
  await save({
    repository: "acme/repo",
    workspace: "invalidate",
    expectedRevision: 1,
    checkpoint: {
      branch: "main",
      summary: "new",
      decisions: [],
      nextSteps: [],
    },
  });

  const after = await resume({
    repository: "acme/repo",
    workspace: "invalidate",
  });
  assert.equal(db.reads.length, 2);
  assert.equal(JSON.parse(after.content[0].text).revision, 2);
});

test("workspace_resume isolates repositories and workspaces", async () => {
  const state = new Map([
    ["acme/repo:a", { revision: 1, payload: '{"summary":"a"}', created_at: 1 }],
    ["acme/repo:b", { revision: 9, payload: '{"summary":"b"}', created_at: 9 }],
  ]);
  const { server, db } = setup(state);
  const resume = server.tools.get("workspace_resume");

  assert.equal(
    JSON.parse(
      (await resume({ repository: "acme/repo", workspace: "a" })).content[0]
        .text,
    ).revision,
    1,
  );
  assert.equal(
    JSON.parse(
      (await resume({ repository: "acme/repo", workspace: "b" })).content[0]
        .text,
    ).revision,
    9,
  );
  assert.equal(db.reads.length, 2);
});
