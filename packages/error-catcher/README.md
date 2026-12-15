# Error Catcher

Shared Rustrak integration. Browser and Vite entry points remain unchanged.

## Debug metadata

The dependency-free `@rodkisten/error-catcher/debug-id` entry point exports
`safeDebugImages` and `workerCodePath`. Use the same path policy for stack
frames and debug images. Preserve exact allowed paths and SDK-generated IDs;
never invent an ID or attach one to unrelated frames.

Service-specific privacy rules remain with each consumer. This module does
not initialize an SDK, upload artifacts, or perform symbolication.

## Rollout

- Validate the shared contract in Orb CI and on the VPS.
- Migrate Worker consumers without changing their privacy policies.
- Publish a versioned package before migrating external repositories.
- Confirm a real event resolves to original source in Rustrak.
