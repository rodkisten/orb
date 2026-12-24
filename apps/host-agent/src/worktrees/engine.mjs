import { classifyDependencyEviction, recentSessionIds, storagePolicy } from './storage-policy.mjs';
import { discoverDependencies, evictDependencies, storageUsage } from './storage-eviction.mjs';
import { runWorktreeRecipe } from './run.mjs';
import { classifyWorktree } from './gc-policy.mjs';
import { planReconciliation } from './reconcile.mjs';
import { exportChangeSet } from './changeset.mjs';
import { createPathGuard } from './path-guard.mjs';
import { pinSnapshot } from './pins.mjs';
import { assertFreeSpace, resourceLimits } from './resource-guard.mjs';
import { createSnapshot } from './snapshot.mjs';
import { createExplorer } from './explorer.mjs';
import { createFileEngine } from './files.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { git, assertSha, assertBranch, normalizeOrigin } from './git.mjs';

const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function createWorktreeEngine({
  root,
  projects,
  store,
  runGit = git,
  checkFreeSpace = assertFreeSpace,
}) {
  const locks = new Set();

  function session(id) {
    if (!uuidPattern.test(id)) throw new Error('INVALID_WORKTREE_ID');

    const value = store.get(id);
    if (!value) throw new Error('WORKTREE_NOT_FOUND');

    return value;
  }

  function projectFor(value) {
    const project = projects.get(value.project);

    if (!project || project.repository !== value.repository) throw new Error('PROJECT_NOT_ALLOWED');

    return project;
  }

  async function locked(key, action, { touch = true } = {}) {
    if (locks.has(key)) throw new Error('WORKTREE_BUSY');

    locks.add(key);

    try {
      if (touch && uuidPattern.test(key)) store.touch?.(key);
      try {
        return await action();
      } finally {
        if (touch && uuidPattern.test(key)) store.touch?.(key);
      }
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
      throw new Error('UNSAFE_WORKTREE_DIRECTORY');

    return directory;
  }

  async function verifyOrigin(project) {
    const origin = await runGit(project.directory, ['remote', 'get-url', 'origin']);

    if (normalizeOrigin(origin) !== project.repository.toLowerCase())
      throw new Error('REPOSITORY_ORIGIN_MISMATCH');
  }

  async function fileOperation(id, operation, input) {
    return locked(id, async () => {
      const value = session(id);

      if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');

      projectFor(value);

      const directory = await directoryFor(value);
      const guard = createPathGuard(directory, runGit);

      await guard.assertAllowed(input.path);

      if (operation === 'move') await guard.assertAllowed(input.destination);

      if (operation !== 'read') await checkFreeSpace(directory);

      const files = createFileEngine(directory);

      return files[operation](input);
    });
  }

  async function explorerOperation(id, operation, input) {
    return locked(id, async () => {
      const value = session(id);

      if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');

      projectFor(value);

      const directory = await directoryFor(value);
      const guard = createPathGuard(directory, runGit);

      if (input?.path) await guard.assertAllowed(input.path);

      if (operation === 'mkdir') {
        await checkFreeSpace(directory);
        await guard.assertAllowed(input.path);
      }

      const explorer = createExplorer(directory, {
        visible: guard.visible,
      });

      return explorer[operation](input);
    });
  }

  return {
    storageSessions() {
      return store.activeSessions();
    },

    async storageUsage() {
      return storageUsage(root);
    },

    async storageEvict(id, { inspectExternal, policy = storagePolicy, apply = false } = {}) {
      return locked(
        id,
        async () => {
          const value = session(id);
          const project = projectFor(value);
          const directory = await directoryFor(value);

          const verify = async () => {
            const current = session(id);
            const external = await inspectExternal?.(current);

            if (
              current.updated_at !== value.updated_at ||
              current.state !== 'ready' ||
              current.pinned !== 0 ||
              store.leases(id).length > 0 ||
              external?.busy !== false ||
              external?.openPr !== false ||
              external?.pinned === true
            ) {
              return false;
            }

            return !recentSessionIds(store.activeSessions(), policy.keepRecent).has(id);
          };

          if (!(await verify())) {
            return {
              id,
              eligible: false,
              reasons: ['protected-or-unavailable'],
              removed: [],
            };
          }

          await verifyOrigin(project);

          const inventory = await runGit(project.directory, [
            'worktree',
            'list',
            '--porcelain',
            '-z',
          ]);

          const head = (await runGit(directory, ['rev-parse', 'HEAD'])).trim();

          const dirty = Boolean(
            await runGit(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
          );

          const decision = classifyDependencyEviction(
            value,
            {
              busy: false,
              pinned: false,
              recent: false,
              dirty,
              unpublished: head !== value.base_sha,
              registered: inventory.split('\0').includes('worktree ' + directory),
            },
            Date.now(),
            policy,
          );

          if (!decision.eligible) {
            return { ...decision, removed: [] };
          }

          const candidates = await discoverDependencies(directory, runGit);

          if (!apply) {
            return {
              ...decision,
              candidates: candidates.length,
              removed: [],
            };
          }

          const result = await evictDependencies({
            directory,
            runGit,
            candidates,
            verify: async () => {
              if (!(await verify())) return false;

              const currentHead = (await runGit(directory, ['rev-parse', 'HEAD'])).trim();

              const status = await runGit(directory, [
                'status',
                '--porcelain=v1',
                '-z',
                '--untracked-files=all',
              ]);

              return currentHead === value.base_sha && status.length === 0;
            },
          });

          return {
            ...decision,
            candidates: candidates.length,
            ...result,
          };
        },
        { touch: false },
      );
    },

    async run(id, { recipe, fingerprint }) {
      return locked(id, async () => {
        const value = session(id);
        if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');
        projectFor(value);
        const directory = await directoryFor(value);
        await checkFreeSpace(directory);
        const before = await createSnapshot(directory, value.base_sha);
        if (before.fingerprint !== fingerprint) throw new Error('SNAPSHOT_FINGERPRINT_MISMATCH');
        store.clearValidation(id);
        const result = await runWorktreeRecipe(directory, recipe);
        const after = await pinSnapshot(
          directory,
          id,
          await createSnapshot(directory, value.base_sha),
          runGit,
        );
        const validated =
          result.status === 'succeeded' &&
          recipe === 'typecheck' &&
          before.fingerprint === after.fingerprint;
        if (validated) store.recordValidation(id, after.fingerprint);
        return {
          ...result,
          recipe,
          fingerprint: after.fingerprint,
          changed: before.fingerprint !== after.fingerprint,
          validated,
        };
      });
    },

    async changeset(id, { fingerprint }) {
      return locked(id, async () => {
        const value = session(id);

        if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');

        projectFor(value);

        const directory = await directoryFor(value);

        if (store.validation(id)?.fingerprint !== fingerprint)
          throw new Error('WORKTREE_VALIDATION_REQUIRED');
        return exportChangeSet(directory, id, value.base_sha, fingerprint, runGit);
      });
    },

    async reconcilePlan(id, { fingerprint, remoteSha }) {
      return locked(id, async () => {
        const value = session(id);
        if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');
        const project = projectFor(value);
        const directory = await directoryFor(value);
        await verifyOrigin(project);
        assertSha(remoteSha);
        const ref = 'refs/orb-host/reconcile/' + randomUUID();

        try {
          await runGit(project.directory, [
            'fetch',
            '--no-tags',
            '--no-write-fetch-head',
            'origin',
            'refs/heads/' + value.branch + ':' + ref,
          ]);
          const actual = (await runGit(project.directory, ['rev-parse', ref])).trim();
          if (actual !== remoteSha) throw new Error('REMOTE_HEAD_CHANGED');
          if (store.validation(id)?.fingerprint !== fingerprint)
            throw new Error('WORKTREE_VALIDATION_REQUIRED');
          await runGit(directory, ['merge-base', '--is-ancestor', value.base_sha, remoteSha]);
          const changeset = await exportChangeSet(
            directory,
            id,
            value.base_sha,
            fingerprint,
            runGit,
          );
          const plan = await planReconciliation(directory, changeset, remoteSha, runGit);
          return { ...plan, sourceId: id, fingerprint, remoteSha, branch: value.branch };
        } finally {
          await runGit(project.directory, ['update-ref', '-d', ref]);
        }
      });
    },

    async reconcile(id, { fingerprint, remoteSha, operationId }) {
      const plan = await this.reconcilePlan(id, { fingerprint, remoteSha });
      if (plan.status !== 'ready' || !plan.changes.length) {
        return {
          status: plan.status === 'ready' ? 'already_applied' : plan.status,
          conflicts: plan.conflicts,
          sourceId: id,
          remoteSha,
          fingerprint,
        };
      }

      if (typeof operationId !== 'string' || !/^[A-Za-z0-9_.-]{8,100}$/.test(operationId))
        throw new Error('INVALID_OPERATION_ID');
      const candidateOperationId =
        'reconcile-' +
        createHash('sha256')
          .update(JSON.stringify([id, fingerprint, remoteSha, operationId]))
          .digest('hex');
      const source = session(id);
      const candidate = await this.create({
        project: source.project,
        branch: source.branch,
        baseSha: remoteSha,
        operationId: candidateOperationId,
      });

      return locked(candidate.id, async () => {
        if (session(candidate.id).state !== 'ready') throw new Error('WORKTREE_NOT_READY');
        const directory = await directoryFor(candidate);
        const guard = createPathGuard(directory, runGit);
        const files = createFileEngine(directory);
        const initial = await createSnapshot(directory, remoteSha);
        const baseTree = (await runGit(directory, ['rev-parse', remoteSha + '^{tree}'])).trim();
        if (initial.treeSha !== baseTree) {
          const existing = await pinSnapshot(directory, candidate.id, initial, runGit);
          const changeset = await exportChangeSet(
            directory,
            candidate.id,
            remoteSha,
            existing.fingerprint,
            runGit,
          );
          const normalize = (entries) =>
            JSON.stringify(
              entries
                .map((entry) => (entry.delete ? [entry.path, null] : [entry.path, entry.content]))
                .sort((a, b) => a[0].localeCompare(b[0])),
            );
          if (normalize(changeset.files) !== normalize(plan.changes))
            throw new Error('WORKTREE_HAS_UNPUBLISHED_CHANGES');
          return {
            status: 'candidate_ready',
            sourceId: id,
            candidateId: candidate.id,
            remoteSha,
            fingerprint: existing.fingerprint,
            validated: store.validation(candidate.id)?.fingerprint === existing.fingerprint,
          };
        }

        for (const change of plan.changes) await guard.assertAllowed(change.path);
        store.clearValidation(candidate.id);

        const prepared = [];
        for (const change of plan.changes) {
          const existing = await runGit(directory, [
            '--literal-pathspecs',
            'ls-tree',
            '-z',
            remoteSha,
            '--',
            change.path,
          ]);
          const expectedHash = existing ? (await files.read({ path: change.path })).hash : null;
          prepared.push({ change, expectedHash });
        }
        for (const { change, expectedHash } of prepared) {
          if (change.delete) {
            await files.delete({ path: change.path, expectedHash });
          } else {
            await files.write({ path: change.path, content: change.content, expectedHash });
          }
        }

        const snapshot = await pinSnapshot(
          directory,
          candidate.id,
          await createSnapshot(directory, remoteSha),
          runGit,
        );
        return {
          status: 'candidate_ready',
          sourceId: id,
          candidateId: candidate.id,
          remoteSha,
          fingerprint: snapshot.fingerprint,
          validated: false,
        };
      });
    },

    async snapshot(id) {
      return locked(id, async () => {
        const value = session(id);

        if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');

        projectFor(value);

        const directory = await directoryFor(value);

        await checkFreeSpace(directory);

        const snapshot = await createSnapshot(directory, value.base_sha);

        return pinSnapshot(directory, id, snapshot, runGit);
      });
    },

    tree(id, input) {
      return explorerOperation(id, 'tree', input);
    },

    search(id, input) {
      return explorerOperation(id, 'search', input);
    },

    mkdir(id, input) {
      return explorerOperation(id, 'mkdir', input);
    },

    read(id, input) {
      return fileOperation(id, 'read', input);
    },

    write(id, input) {
      return fileOperation(id, 'write', input);
    },

    patch(id, input) {
      return fileOperation(id, 'patch', input);
    },

    delete(id, input) {
      return fileOperation(id, 'delete', input);
    },

    move(id, input) {
      return fileOperation(id, 'move', input);
    },

    async create({ project: name, branch, baseSha, operationId }) {
      assertSha(baseSha);
      assertBranch(branch);

      if (
        operationId !== undefined &&
        (typeof operationId !== 'string' || !/^[A-Za-z0-9_.-]{8,100}$/.test(operationId))
      )
        throw new Error('INVALID_OPERATION_ID');

      const project = projects.get(name);
      if (!project) throw new Error('PROJECT_NOT_ALLOWED');

      return locked('project:' + name, async () => {
        if (operationId !== undefined) {
          const previous = store.findOperation(name, operationId);

          if (previous) {
            if (
              previous.repository !== project.repository ||
              previous.branch !== branch ||
              previous.base_sha !== baseSha
            )
              throw new Error('WORKTREE_OPERATION_CONFLICT');

            return previous;
          }
        }

        await mkdir(root, {
          recursive: true,
          mode: 0o700,
        });

        if ((await realpath(root)) !== root) throw new Error('UNSAFE_WORKTREE_ROOT');

        await verifyOrigin(project);

        await checkFreeSpace(root);

        if (store.activeCount() >= resourceLimits.activeSessions)
          throw new Error('WORKTREE_GLOBAL_LIMIT');

        if (store.activeCount(name) >= resourceLimits.activeSessionsPerProject)
          throw new Error('WORKTREE_PROJECT_LIMIT');

        const id = randomUUID();
        const ref = 'refs/orb-host/worktrees/' + id;

        // A private ref prevents another Git operation from
        // replacing FETCH_HEAD between fetch and verification.
        await runGit(project.directory, [
          'fetch',
          '--no-tags',
          '--no-write-fetch-head',
          'origin',
          'refs/heads/' + branch + ':' + ref,
        ]);

        try {
          const remoteSha = (await runGit(project.directory, ['rev-parse', ref])).trim();

          if (remoteSha !== baseSha) throw new Error('REMOTE_HEAD_CHANGED');
        } finally {
          await runGit(project.directory, ['update-ref', '-d', ref]);
        }

        const directory = join(root, id);

        store.create({
          id,
          project: name,
          repository: project.repository,
          branch,
          baseSha,
          operationId,
        });

        try {
          await runGit(project.directory, ['worktree', 'add', '--detach', directory, baseSha]);

          return store.transition(id, 'creating', 'ready');
        } catch (error) {
          store.transition(id, 'creating', 'recovery_required');
          throw error;
        }
      });
    },

    async recover() {
      return locked('recovery', async () => {
        const recovered = [];

        for (const value of store.recoverable()) {
          if (locks.has(value.id)) continue;
          const result = await locked(
            value.id,
            async () => {
              try {
                const project = projectFor(value);
                await verifyOrigin(project);

                const directory = join(root, value.id);

                let exists = true;
                try {
                  await lstat(directory);
                } catch (error) {
                  if (error.code !== 'ENOENT') throw error;
                  exists = false;
                }

                const inventory = await runGit(project.directory, [
                  'worktree',
                  'list',
                  '--porcelain',
                  '-z',
                ]);

                const registeredPaths = inventory
                  .split('\0')
                  .filter((entry) => entry.startsWith('worktree '))
                  .map((entry) => entry.slice('worktree '.length));

                let registered = registeredPaths.includes(directory);

                if (exists && !registered) {
                  const canonical = await realpath(directory);

                  for (const candidate of registeredPaths) {
                    try {
                      if ((await realpath(candidate)) === canonical) {
                        registered = true;
                        break;
                      }
                    } catch {
                      // Ignore inaccessible registry entries.
                    }
                  }
                }

                // Reconcile externally removed worktrees without deleting files.
                // Never retire pinned sessions or sessions with outstanding leases.
                if (!exists && !registered) {
                  if (value.pinned === 1 || store.leases(value.id).length > 0) return value;

                  if ((await realpath(root)) !== root) throw new Error('UNSAFE_WORKTREE_ROOT');

                  if (['ready', 'discarding', 'recovery_required', 'failed'].includes(value.state))
                    return store.transition(value.id, value.state, 'discarded');
                }

                // Existing ready sessions must not be rewritten during recovery.
                if (value.state === 'ready') return value;

                if (exists && registered) {
                  await directoryFor(value);

                  const head = (await runGit(directory, ['rev-parse', 'HEAD'])).trim();

                  if (head === value.base_sha) {
                    return store.transition(value.id, value.state, 'ready');
                  }
                }
              } catch {
                // Preserve ambiguous or inaccessible worktrees.
                // Recovery never deletes files.
              }

              if (value.state === 'ready' || value.state === 'recovery_required') return value;

              return store.transition(value.id, value.state, 'recovery_required');
            },
            { touch: false },
          );

          recovered.push(result);
        }

        return recovered;
      });
    },

    lookup(id) {
      if (!uuidPattern.test(id)) return null;
      return store.get(id);
    },

    list() {
      return store.list();
    },

    async status(id) {
      const value = session(id);

      if (value.state !== 'ready') return value;

      return locked(id, async () => {
        projectFor(value);
        const directory = await directoryFor(value);

        const head = (await runGit(directory, ['rev-parse', 'HEAD'])).trim();

        const changes = await runGit(directory, [
          'status',
          '--porcelain=v1',
          '-z',
          '--untracked-files=all',
        ]);

        return {
          ...value,
          head,
          baseChanged: head !== value.base_sha,
          dirty: changes.length > 0,
          changes: changes.split('\0').filter(Boolean),
        };
      });
    },

    async diff(id) {
      const value = session(id);

      if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');

      return locked(id, async () => {
        projectFor(value);
        const directory = await directoryFor(value);

        await checkFreeSpace(directory);

        const snapshot = await createSnapshot(directory, value.base_sha);

        return {
          id,
          baseSha: value.base_sha,
          diff: await runGit(directory, [
            'diff',
            '--no-ext-diff',
            '--no-textconv',
            value.base_sha,
            snapshot.treeSha,
            '--',
          ]),
          untracked: (await runGit(directory, ['ls-files', '--others', '--exclude-standard', '-z']))
            .split('\0')
            .filter(Boolean),
        };
      });
    },

    async renewLease(id, jobId, ttlMs) {
      return locked(id, async () => {
        projectFor(session(id));
        store.renewLease(id, jobId, ttlMs);
      });
    },

    async releaseLease(id, jobId) {
      return locked(id, async () => {
        projectFor(session(id));
        store.releaseLease(id, jobId);
      });
    },

    async reconcileLeases(id, inspectJob, now = Date.now()) {
      return locked(
        id,
        async () => {
          projectFor(session(id));
          const released = [];
          for (const lease of store.leases(id)) {
            if (lease.expires_at > now) continue;
            const status = await inspectJob(lease.job_id);
            if (status?.terminal !== true) continue;
            store.releaseLease(id, lease.job_id);
            released.push(lease.job_id);
          }
          return released;
        },
        { touch: false },
      );
    },

    async setPinned(id, pinned) {
      if (typeof pinned !== 'boolean') throw new Error('INVALID_PIN');
      return locked(id, async () => {
        const value = session(id);
        projectFor(value);
        return store.setPinned(id, pinned);
      });
    },

    async gcPlan({ inspectExternal, now = Date.now(), policy, repository } = {}) {
      const results = [];
      for (const value of store.activeSessions()) {
        if (repository && value.repository.toLowerCase() !== repository.toLowerCase()) continue;
        const evidence = { busy: locks.has(value.id) };
        if (value.state === 'ready' && !evidence.busy) {
          try {
            const project = projectFor(value);
            await verifyOrigin(project);
            const directory = await directoryFor(value);
            const inventory = await runGit(project.directory, [
              'worktree',
              'list',
              '--porcelain',
              '-z',
            ]);
            evidence.registered = inventory.split('\0').includes('worktree ' + directory);
            evidence.dirty = Boolean(
              await runGit(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
            );
            evidence.ignored = Boolean(
              await runGit(directory, [
                'ls-files',
                '--others',
                '--ignored',
                '--exclude-standard',
                '-z',
              ]),
            );
            evidence.unpublished =
              (await runGit(directory, ['rev-parse', 'HEAD'])).trim() !== value.base_sha;
            const external = await inspectExternal?.(value);
            evidence.pinned = value.pinned === 1 || external?.pinned === true;
            evidence.openPr = external?.openPr;
            evidence.merged = external?.merged;
            evidence.busy =
              locks.has(value.id) || external?.busy !== false || store.leases(value.id).length > 0;
            const current = store.get(value.id);
            if (
              !current ||
              current.updated_at !== value.updated_at ||
              current.state !== value.state
            )
              evidence.busy = true;
          } catch {
            evidence.busy = true;
          }
        }
        results.push(classifyWorktree(value, evidence, now, policy));
      }
      return results;
    },

    async gcApply({ inspectExternal, policy, repository } = {}) {
      const plan = await this.gcPlan({ inspectExternal, policy, repository });
      const results = [];
      for (const candidate of plan.filter((item) => item.eligible)) {
        try {
          await this.discard(candidate.id, {
            gc: true,
            inspectExternal,
            policy,
          });
          results.push({ id: candidate.id, removed: true });
        } catch {
          results.push({ id: candidate.id, removed: false, reason: 'WORKTREE_GC_PROTECTED' });
        }
      }
      return { plan, results };
    },

    async discard(id, { gc = false, inspectExternal, policy } = {}) {
      const value = session(id);

      if (value.state !== 'ready') throw new Error('WORKTREE_NOT_READY');

      return locked(
        id,
        async () => {
          if (session(id).state !== 'ready') throw new Error('WORKTREE_NOT_READY');
          if (store.leases(id).length > 0) throw new Error('WORKTREE_HAS_JOB_LEASES');
          if (session(id).pinned === 1) throw new Error('WORKTREE_GC_PROTECTED');
          const project = projectFor(value);
          const directory = await directoryFor(value);

          const head = (await runGit(directory, ['rev-parse', 'HEAD'])).trim();

          const dirty = await runGit(directory, ['status', '--porcelain', '--untracked-files=all']);

          if (dirty || head !== value.base_sha) throw new Error('WORKTREE_HAS_UNPUBLISHED_CHANGES');

          const ignored = await runGit(directory, [
            'ls-files',
            '--others',
            '--ignored',
            '--exclude-standard',
            '-z',
          ]);

          if (ignored.length > 0) throw new Error('WORKTREE_HAS_IGNORED_FILES');

          if (gc) {
            await verifyOrigin(project);
            const inventory = await runGit(project.directory, [
              'worktree',
              'list',
              '--porcelain',
              '-z',
            ]);
            const external = await inspectExternal?.(value);
            const decision = classifyWorktree(
              session(id),
              {
                busy: external?.busy !== false || store.leases(id).length > 0,
                pinned: session(id).pinned === 1 || external?.pinned === true,
                openPr: external?.openPr,
                merged: external?.merged,
                registered: inventory.split('\0').includes('worktree ' + directory),
                dirty: false,
                ignored: false,
                unpublished: false,
              },
              Date.now(),
              policy,
            );
            if (!decision.eligible) throw new Error('WORKTREE_GC_PROTECTED');
          }

          store.transition(id, 'ready', 'discarding');

          try {
            await runGit(project.directory, ['worktree', 'remove', directory]);

            return store.transition(id, 'discarding', 'discarded');
          } catch (error) {
            store.transition(id, 'discarding', 'recovery_required');
            throw error;
          }
        },
        { touch: !gc },
      );
    },
  };
}
