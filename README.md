# 🪐 orb

Event ingestion, automation, and observability hub for GitHub, Jardim, PhotoIntel, Manage, and Relay.

## Architecture

- **Monorepo:** pnpm workspaces, without Turborepo
- **Web:** React 19, Vite, TanStack Router, TanStack Query, Tailwind CSS v4, shadcn/ui
- **API:** Elysia on Cloudflare Workers, OpenAPI
- **SDK:** @hey-api/openapi-ts
- **Async:** Cloudflare Queues, Workflows, SSE\n- **Execution:** isolated Runner for untrusted jobs + trusted Host Agent for verified VPS checkouts
- **Integrations:** GitHub App, Spotify, YouTube, TMDB, PhotoIntel, Jardim, Manage, Relay

## Routing contract

All shareable navigation state belongs in the URL: selected workspace, search, filters, tabs, sort, pagination, and entity identifiers. Use typed TanStack Router search params. Keep credentials and sensitive values out of URLs.

## Design system

Use **only Tailwind CSS v4 and shadcn/ui**. The uploaded Next.js component catalog is a reference to migrate into `apps/web` as a Vite application, not a reason to adopt Next.js.

## Execution documentation

- [Runner architecture and developer sessions](docs/runner.md)
- [Patch artifacts and checkpoints](docs/runner-artifacts.md)
- [Administrative deployment](docs/runner-admin-deployment.md)
- [Host Agent](docs/host-agent.md)
- [Operational validation](docs/runner-validation.md)

Developer execution V1, patch export V2.1 and checkpoint-backed sessions V2.2 are validated on the VPS. See validation for exact evidence and remaining MCP discovery gates. Other initiatives are tracked in the [workboard](docs/WORKBOARD.md).
