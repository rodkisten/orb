# Runner artifacts

The runner stores opaque archives in its private data directory under `artifacts/<job-id>`. The authenticated GET `/jobs/<id>/manifest` and `/jobs/<id>/artifact` endpoints expose the manifest and stream the archive for an existing job. Missing artifacts return 404. Never extract or execute an untrusted archive on the host.

Collection is not yet wired to execution. The existing scratch tmpfs disappears when the container exits; docker cp after exit cannot reliably recover it. A collector must transfer bounded output before exit, without granting an unrestricted writable host mount. Global quota, retention, MCP forwarding, UI, and deployment validation remain pending. The initial per-artifact limit is 64 MiB.
