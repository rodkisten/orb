import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { git } from "../src/worktrees/git.mjs";
import { openWorktreeStore } from "../src/worktrees/store.mjs";
import { createWorktreeEngine } from "../src/worktrees/engine.mjs";

async function fixture(action) {
  const temp = await mkdtemp(join(tmpdir(), "orb-recovery-"));

  const directory = join(temp, "repo");
  const root = join(temp, "worktrees");

  await mkdir(directory);
  await mkdir(root);

  const store = openWorktreeStore(join(temp, "sessions.sqlite"));

  try {
    await git(directory, ["init", "-b", "main"]);
    await git(directory, ["config", "user.name", "Test"]);
    await git(directory, ["config", "user.email", "test@example.invalid"]);

    await writeFile(join(directory, ".gitignore"), "ignored.txt\n");
    await writeFile(join(directory, "index.ts"), "original");

    await git(directory, ["add", "."]);
    await git(directory, ["commit", "-m", "initial"]);
    await git(directory, [
      "remote",
      "add",
      "origin",
      "https://github.com/example/orb.git",
    ]);

    const baseSha = (await git(directory, ["rev-parse", "HEAD"])).trim();

    const projects = new Map([
      [
        "orb",
        {
          name: "orb",
          directory,
          repository: "example/orb",
          branch: "main",
        },
      ],
    ]);

    const calls = [];

    async function runGit(cwd, args) {
      calls.push(args);

      if (args[0] === "fetch") {
        const refspec = args.at(-1);
        const ref = refspec.split(":").at(-1);

        return git(cwd, ["update-ref", ref, baseSha]);
      }

      return git(cwd, args);
    }

    const engine = createWorktreeEngine({
      checkFreeSpace: async () => 2n * 1024n * 1024n * 1024n,
      root,
      projects,
      store,
      runGit,
    });

    const create = () =>
      engine.create({
        project: "orb",
        branch: "main",
        baseSha,
      });

    const interrupted = () =>
      store.create({
        id: randomUUID(),
        project: "orb",
        repository: "example/orb",
        branch: "main",
        baseSha,
      });

    await action({
      root,
      directory,
      baseSha,
      store,
      engine,
      create,
      interrupted,
      calls,
    });
  } finally {
    store.close();
    await rm(temp, { recursive: true, force: true });
  }
}

test("creation uses a private ref instead of FETCH_HEAD", async () => {
  await fixture(async ({ create, calls }) => {
    const session = await create();

    assert.equal(session.state, "ready");

    const fetch = calls.find((args) => args[0] === "fetch");

    assert.ok(fetch.includes("--no-write-fetch-head"));
    assert.ok(fetch.at(-1).includes(":refs/orb-host/worktrees/" + session.id));

    assert.ok(!calls.some((args) => args.includes("FETCH_HEAD")));
  });
});

test("recovery restores an interrupted registered worktree", async () => {
  await fixture(async ({ interrupted, directory, root, baseSha, engine }) => {
    const session = interrupted();
    const path = join(root, session.id);

    await git(directory, ["worktree", "add", "--detach", path, baseSha]);

    await writeFile(join(path, "index.ts"), "preserve me");

    const recovered = await engine.recover();

    assert.equal(recovered[0].state, "ready");
    assert.equal(await readFile(join(path, "index.ts"), "utf8"), "preserve me");
  });
});

test("ambiguous interrupted creation preserves files", async () => {
  await fixture(async ({ interrupted, root, engine }) => {
    const session = interrupted();
    const path = join(root, session.id);

    await mkdir(path);
    await writeFile(join(path, "important.txt"), "keep");

    const recovered = await engine.recover();

    assert.equal(recovered[0].state, "recovery_required");
    assert.equal(await readFile(join(path, "important.txt"), "utf8"), "keep");
  });
});

test("discard refuses ignored files", async () => {
  await fixture(async ({ create, root, engine }) => {
    const session = await create();

    const file = join(root, session.id, "ignored.txt");

    await writeFile(file, "keep this too");

    await assert.rejects(
      engine.discard(session.id),
      /WORKTREE_HAS_IGNORED_FILES/,
    );

    assert.equal(await readFile(file, "utf8"), "keep this too");
  });
});

test("recovery completes an interrupted successful discard", async () => {
  await fixture(async ({ create, root, directory, store, engine }) => {
    const session = await create();

    store.transition(session.id, "ready", "discarding");

    await git(directory, ["worktree", "remove", join(root, session.id)]);

    const recovered = await engine.recover();

    assert.equal(recovered[0].state, "discarded");
  });
});

test("persistent session quota rejects excessive creation", async () => {
  await fixture(async ({ interrupted, create }) => {
    for (let i = 0; i < 16; i++) interrupted();

    await assert.rejects(create(), /WORKTREE_PROJECT_LIMIT/);
  });
});

test("retries reuse the original persistent session", async () => {
  await fixture(async ({ engine, baseSha, calls }) => {
    const input = {
      project: "orb",
      branch: "main",
      baseSha,
      operationId: "create-session-001",
    };

    const first = await engine.create(input);
    const second = await engine.create(input);

    assert.equal(first.id, second.id);
    assert.equal(second.state, "ready");

    assert.equal(calls.filter((args) => args[0] === "fetch").length, 1);
  });
});

test("operation keys cannot be reused with different revisions", async () => {
  await fixture(async ({ engine, baseSha }) => {
    const input = {
      project: "orb",
      branch: "main",
      baseSha,
      operationId: "create-session-002",
    };

    await engine.create(input);

    await assert.rejects(
      engine.create({
        ...input,
        baseSha: "f".repeat(40),
      }),
      /WORKTREE_OPERATION_CONFLICT/,
    );

    await assert.rejects(
      engine.create({
        ...input,
        branch: "different",
      }),
      /WORKTREE_OPERATION_CONFLICT/,
    );
  });
});

test("invalid operation keys fail before Git operations", async () => {
  await fixture(async ({ engine, baseSha, calls }) => {
    await assert.rejects(
      engine.create({
        project: "orb",
        branch: "main",
        baseSha,
        operationId: "../bad",
      }),
      /INVALID_OPERATION_ID/,
    );

    assert.equal(calls.length, 0);
  });
});

test("discarded operation keys do not create replacement sessions", async () => {
  await fixture(async ({ engine, baseSha }) => {
    const input = {
      project: "orb",
      branch: "main",
      baseSha,
      operationId: "create-session-003",
    };

    const first = await engine.create(input);
    await engine.discard(first.id);

    const second = await engine.create(input);

    assert.equal(second.id, first.id);
    assert.equal(second.state, "discarded");
  });
});

test("operation keys survive database reopen", async () => {
  const temp = await mkdtemp(join(tmpdir(), "orb-idempotency-"));

  const filename = join(temp, "sessions.sqlite");

  const session = {
    id: randomUUID(),
    project: "orb",
    repository: "example/orb",
    branch: "main",
    baseSha: "a".repeat(40),
    operationId: "persistent-session-001",
  };

  try {
    const first = openWorktreeStore(filename);
    first.create(session);
    first.close();

    const second = openWorktreeStore(filename);

    try {
      assert.equal(
        second.findOperation(session.project, session.operationId).id,
        session.id,
      );

      assert.throws(() =>
        second.create({
          ...session,
          id: randomUUID(),
        }),
      );
    } finally {
      second.close();
    }
  } finally {
    await rm(temp, {
      recursive: true,
      force: true,
    });
  }
});

test("recovery retires externally removed ready worktrees", async () => {
  await fixture(async ({ create, root, directory, store, engine }) => {
    const session = await create();
    await git(directory, ["worktree", "remove", join(root, session.id)]);

    await engine.recover();

    assert.equal(store.get(session.id).state, "discarded");
    assert.equal(store.activeCount("orb"), 0);
  });
});

test("recovery preserves pinned missing worktrees", async () => {
  await fixture(async ({ create, root, directory, store, engine }) => {
    const session = await create();
    await engine.setPinned(session.id, true);
    await git(directory, ["worktree", "remove", join(root, session.id)]);

    await engine.recover();

    assert.equal(store.get(session.id).state, "ready");
  });
});

test("recovery preserves existing dirty ready worktrees", async () => {
  await fixture(async ({ create, root, store, engine }) => {
    const session = await create();
    const file = join(root, session.id, "index.ts");
    await writeFile(file, "preserve this");

    await engine.recover();

    assert.equal(store.get(session.id).state, "ready");
    assert.equal(await readFile(file, "utf8"), "preserve this");
  });
});

test("recovery preserves missing worktrees with job leases", async () => {
  await fixture(async ({ create, root, directory, store, engine }) => {
    const session = await create();
    await engine.renewLease(session.id, "active-job", 60000);
    await git(directory, ["worktree", "remove", join(root, session.id)]);

    await engine.recover();

    assert.equal(store.get(session.id).state, "ready");
  });
});
