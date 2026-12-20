import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createHostServer } from "../src/http.mjs";

const token = "a".repeat(64);
const execToken = "b".repeat(64);
const id = randomUUID();
const repository = "example/orb";

async function fixture(action) {
  const calls = [];

  const session = {
    id,
    project: "orb",
    repository,
    branch: "main",
    base_sha: "a".repeat(40),
    state: "ready",
  };

  const projects = new Map([
    [
      "orb",
      {
        name: "orb",
        repository,
      },
    ],
    [
      "other",
      {
        name: "other",
        repository: "example/other",
      },
    ],
  ]);

  const engine = {
    lookup(value) {
      return value === id ? session : null;
    },

    list() {
      return [
        session,
        {
          ...session,
          repository: "example/other",
          project: "other",
        },
      ];
    },

    async create(input) {
      calls.push(["create", input]);
      return session;
    },

    async read(value, input) {
      calls.push(["read", value, input]);

      return {
        path: input.path,
        lines: ["export {};"],
      };
    },

    async write(value, input) {
      calls.push(["write", value, input]);

      throw new Error("FILE_VERSION_CONFLICT");
    },

    async status() {
      throw new Error("private internal stderr must not escape");
    },
  };

  const server = createHostServer({
    worktrees: engine,
    projects,
    token,
    execToken,
    store: {},
    worker: {},
    info: {},
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const url = `http://127.0.0.1:${server.address().port}`;

  const request = (operation, body, credential = token) =>
    fetch(`${url}/worktrees/${operation}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credential}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

  try {
    await action({ request, calls });
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
}

test("worktree HTTP requires administrative authentication", async () => {
  await fixture(async ({ request, calls }) => {
    for (const credential of ["wrong", execToken]) {
      const response = await request(
        "read",
        { repository, id, path: "index.ts" },
        credential,
      );

      assert.equal(response.status, 401);
    }

    assert.equal(calls.length, 0);
  });
});

test("authorized worktree read reaches engine", async () => {
  await fixture(async ({ request, calls }) => {
    const response = await request("read", {
      repository,
      id,
      path: "index.ts",
    });

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.equal(body.repository, repository);
    assert.equal(body.operation, "read");
    assert.equal(calls.length, 1);
  });
});

test("cross-repository session access is rejected before mutation", async () => {
  await fixture(async ({ request, calls }) => {
    const response = await request("write", {
      repository: "example/other",
      id,
      path: "index.ts",
      content: "changed",
      expectedHash: null,
    });

    assert.equal(response.status, 404);
    assert.equal(calls.length, 0);
  });
});

test("worktree list is scoped to repository", async () => {
  await fixture(async ({ request }) => {
    const response = await request("list", {
      repository,
    });

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.equal(body.result.sessions.length, 1);
    assert.equal(body.result.sessions[0].repository, repository);
  });
});

test("creation requires matching project and operation key", async () => {
  await fixture(async ({ request, calls }) => {
    const input = {
      repository,
      project: "orb",
      branch: "main",
      baseSha: "a".repeat(40),
    };

    const missing = await request("create", input);
    assert.equal(missing.status, 400);

    const mismatch = await request("create", {
      ...input,
      project: "other",
      operationId: "operation-123",
    });

    assert.equal(mismatch.status, 403);
    assert.equal(calls.length, 0);

    const accepted = await request("create", {
      ...input,
      operationId: "operation-123",
    });

    assert.equal(accepted.status, 200);
    assert.equal(calls.length, 1);
  });
});

test("unknown operations and input fields are rejected", async () => {
  await fixture(async ({ request, calls }) => {
    const unknown = await request("constructor", {
      repository,
      id,
    });

    assert.equal(unknown.status, 404);

    const extra = await request("read", {
      repository,
      id,
      path: "index.ts",
      command: "unexpected",
    });

    assert.equal(extra.status, 400);
    assert.equal(calls.length, 0);
  });
});

test("version conflicts have stable public errors", async () => {
  await fixture(async ({ request }) => {
    const response = await request("write", {
      repository,
      id,
      path: "index.ts",
      content: "changed",
      expectedHash: "a".repeat(64),
    });

    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, "FILE_VERSION_CONFLICT");
  });
});

test("unexpected errors never expose internal stderr", async () => {
  await fixture(async ({ request }) => {
    const response = await request("status", {
      repository,
      id,
    });

    assert.equal(response.status, 500);

    const body = await response.json();
    assert.equal(body.error, "WORKTREE_OPERATION_FAILED");
    assert.equal(body.retryable, false);
    assert.match(body.diagnosticId, /^[a-f0-9-]{36}$/);
    assert.equal(
      JSON.stringify(body).includes("private internal stderr"),
      false,
    );
  });
});
