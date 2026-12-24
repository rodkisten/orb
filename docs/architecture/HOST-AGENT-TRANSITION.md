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
