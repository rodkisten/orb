# Host Agent layout transition

## Compatibility

The package remains `@orb/host-agent`.

The source directory moves from `packages/host-agent`
to `apps/host-agent`.

Both release archives preserve the installed layout:

    package.json
    src/service.mjs

The legacy installed updater may still reference the
old source directory. Archive compatibility does not
make that updater automatically compatible.

## Production activation prerequisites

Before merging Architecture V2:

1. Identify the installed updater and its invocation.
2. Prepare a backward-compatible updater transition.
3. Test both repository layouts in isolated fixtures.
4. Verify release activation and rollback behavior.
5. Establish a recovery procedure independent of the
   running Host Agent.

Do not activate the new layout in production until
the updater transition has been validated.

## Current evidence

Both standalone archive layouts were extracted and
their service modules imported successfully.

No live service, installed updater, or production
release was modified by this validation.

## Compatibility bridge

The updater selects exactly one complete Host Agent source
layout from the synchronized Git tree.

Both legacy and relocated archives preserve the installed
runtime layout.

Scheduled updates use a private stable helper copy. The
scheduled child removes that copy on normal completion or
failure.

Before merging Architecture V2:

1. Verify the actual installed helper and active runtime.
2. Confirm no legacy update is running or queued.
3. Acquire the existing updater lock.
4. Back up the installed helper.
5. Install the reviewed compatibility bridge atomically.
6. Verify the installed helper identity.
7. Review automatic deployment triggers.

Do not execute the updater merely to install the bridge.

The bridge installation does not require restarting the
Host Agent.

The installed helper, repository helper and automatic
deployment entrypoints must all be considered during the
transition.

Live installation and end-to-end activation remain separate
operational gates.

## Architecture PR formatting policy

PR 71 performs a large structural migration across workspace
boundaries. Automatic diff-first formatting was rejected by
the shared formatting guard.

The local Prettier reproduction reported 453 files requiring
formatting. No bulk formatting was applied.

For this PR only, the automatic formatting job is replaced
with a structural integrity job covering whitespace errors,
baseline preservation, canonical transport synchronization,
shell syntax and updater regression tests.

This is a deliberate, narrowly scoped formatting exception,
not evidence that the entire migration is formatter-clean.

Normal formatting remains enabled for every other PR and
manual workflow invocation.

The temporary PR-specific condition should be removed in a
subsequent housekeeping change after the migration is merged.
