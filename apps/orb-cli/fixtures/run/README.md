# Orb run kitchen sink

From the repository root, with the development orb binary on PATH:

```sh
orb run apps/orb-cli/fixtures/run/kitchen-sink.mjs
orb run apps/orb-cli/fixtures/run/kitchen-sink --fail
ORB_LOG_WIDTH=32 orb run apps/orb-cli/fixtures/run/kitchen-sink.mjs
ORB_LOG_WIDTH=44 orb run apps/orb-cli/fixtures/run/kitchen-sink.mjs
ORB_LOG_WIDTH=80 orb run apps/orb-cli/fixtures/run/kitchen-sink.mjs
cd apps/orb-cli/fixtures/run/monorepo/packages/core
orb run demo
```

The failure fixture should exit 7. TypeScript requires a Node version supporting type stripping. Python and shell are optional for the mixed fixture. No npm dependencies are needed.
