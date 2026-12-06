import { createSnapshot } from "./snapshot.mjs";
import { createExplorer } from "./explorer.mjs";
import { createFileEngine } from "./files.mjs";
import { randomUUID } from "node:crypto";
import { mkdir, lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { git, assertSha, assertBranch, normalizeOrigin } from "./git.mjs";

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function createWorktreeEngine({ root, projects, store, runGit = git }) {
  const locks = new Set();

  function session(id) {
    if (!uuidPattern.test(id)) throw new Error("INVALID_WORKTREE_ID");

    const value = store.get(id);
    if (!value) throw new Error("WORKTREE_NOT_FOUND");

    return value;
  }

  function projectFor(value) {
    const project = projects.get(value.project);

    if (!project || project.repository !== value.repository)
      throw new Error("PROJECT_NOT_ALLOWED");

    return project;
  }

  async function locked(key, action) {
    if (locks.has(key)) throw new Error("WORKTREE_BUSY");

    locks.add(key);

    try {
      return await action();
    } finally {
      locks.delete(key);
    }
  }

  async function directoryFor(value) {
    const directory = join(root, value.id);
    const metadata = await lstat(directory);

    if (
      metadata.isSymbolicLink() ||
      !metadata.isDirectory() ||
      (await realpath(directory)) !== directory
    )
      throw new Error("UNSAFE_WORKTREE_DIRECTORY");

    return directory;
  }

  async function verifyOrigin(project) {
    const origin = await runGit(project.directory, [
      "remote",
      "get-url",
      "origin",
    ]);

    if (normalizeOrigin(origin) !== project.repository.toLowerCase())
      throw new Error("REPOSITORY_ORIGIN_MISMATCH");
  }

  async function fileOperation(id, operation, input) {
    return locked(id, async () => {
      const value = session(id);

      if (value.state !== "ready") throw new Error("WORKTREE_NOT_READY");

      projectFor(value);

      const directory = await directoryFor(value);
      const files = createFileEngine(directory);

      return files[operation](input);
    });
  }

  async function explorerOperation(id, operation, input) {
    return locked(id, async () => {
      const value = session(id);

      if (value.state !== "ready") throw new Error("WORKTREE_NOT_READY");

      projectFor(value);

      const directory = await directoryFor(value);
      const explorer = createExplorer(directory);

      return explorer[operation](input);
    });
  }

  return {
    async snapshot(id) {
      return locked(id, async () => {
        const value = session(id);

        if (value.state !== "ready") throw new Error("WORKTREE_NOT_READY");

        projectFor(value);

        return createSnapshot(await directoryFor(value), value.base_sha);
      });
    },

    tree(id, input) {
      return explorerOperation(id, "tree", input);
    },

    search(id, input) {
      return explorerOperation(id, "search", input);
    },

    mkdir(id, input) {
      return explorerOperation(id, "mkdir", input);
    },

    read(id, input) {
      return fileOperation(id, "read", input);
    },

    write(id, input) {
      return fileOperation(id, "write", input);
    },

    patch(id, input) {
      return fileOperation(id, "patch", input);
    },

    delete(id, input) {
      return fileOperation(id, "delete", input);
    },

    move(id, input) {
      return fileOperation(id, "move", input);
    },

    async create({ project: name, branch, baseSha }) {
      assertSha(baseSha);
      assertBranch(branch);

      const project = projects.get(name);
      if (!project) throw new Error("PROJECT_NOT_ALLOWED");

      return locked("project:" + name, async () => {
        await mkdir(root, {
          recursive: true,
          mode: 0o700,
        });

        if ((await realpath(root)) !== root)
          throw new Error("UNSAFE_WORKTREE_ROOT");

        await verifyOrigin(project);

        // Fetch the named remote branch without switching
        // or modifying the user's working tree.
        await runGit(project.directory, [
          "fetch",
          "--no-tags",
          "origin",
          "refs/heads/" + branch,
        ]);

        const remoteSha = (
          await runGit(project.directory, ["rev-parse", "FETCH_HEAD"])
        ).trim();

        if (remoteSha !== baseSha) throw new Error("REMOTE_HEAD_CHANGED");

        const id = randomUUID();
        const directory = join(root, id);

        store.create({
          id,
          project: name,
          repository: project.repository,
          branch,
          baseSha,
        });

        try {
          await runGit(project.directory, [
            "worktree",
            "add",
            "--detach",
            directory,
            baseSha,
          ]);

          return store.transition(id, "creating", "ready");
        } catch (error) {
          store.transition(id, "creating", "failed");
          throw error;
        }
      });
    },

    list() {
      return store.list();
    },

    async status(id) {
      const value = session(id);

      if (value.state !== "ready") return value;

      return locked(id, async () => {
        projectFor(value);
        const directory = await directoryFor(value);

        const head = (await runGit(directory, ["rev-parse", "HEAD"])).trim();

        const changes = await runGit(directory, [
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all",
        ]);

        return {
          ...value,
          head,
          baseChanged: head !== value.base_sha,
          dirty: changes.length > 0,
          changes: changes.split("\0").filter(Boolean),
        };
      });
    },

    async diff(id) {
      const value = session(id);

      if (value.state !== "ready") throw new Error("WORKTREE_NOT_READY");

      return locked(id, async () => {
        projectFor(value);
        const directory = await directoryFor(value);

        return {
          id,
          baseSha: value.base_sha,
          diff: await runGit(directory, [
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            value.base_sha,
            "--",
          ]),
          untracked: (
            await runGit(directory, [
              "ls-files",
              "--others",
              "--exclude-standard",
              "-z",
            ])
          )
            .split("\0")
            .filter(Boolean),
        };
      });
    },

    async discard(id) {
      const value = session(id);

      if (value.state !== "ready") throw new Error("WORKTREE_NOT_READY");

      return locked(id, async () => {
        const project = projectFor(value);
        const directory = await directoryFor(value);

        const head = (await runGit(directory, ["rev-parse", "HEAD"])).trim();

        const dirty = await runGit(directory, [
          "status",
          "--porcelain",
          "--untracked-files=all",
        ]);

        if (dirty || head !== value.base_sha)
          throw new Error("WORKTREE_HAS_UNPUBLISHED_CHANGES");

        await runGit(project.directory, ["worktree", "remove", directory]);

        return store.transition(id, "ready", "discarded");
      });
    },
  };
}
