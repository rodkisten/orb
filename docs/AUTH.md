# 🔐 orb authentication and deployment gates

## Browser reads: Cloudflare Access

The API's `GET /v1/events` and `GET /v1/events/:id` require a cryptographically verified Cloudflare Access JWT, supplied in the `Cf-Access-Jwt-Assertion` request header by a properly configured Cloudflare Access application.

Required Worker environment variables:

- `CF_ACCESS_TEAM_DOMAIN`: the team domain, e.g. `your-team.cloudflareaccess.com`.
- `CF_ACCESS_AUD`: the Access application's AUD tag.

Verification checks RS256 signature against the team's published JWKS, exact issuer, audience, expiration, not-before, and nonempty subject. Missing or invalid configuration denies access. The token is **never** accepted from URL parameters. The browser does not need to manage JWTs directly when Cloudflare Access fronts the API.

**Important:** This is an authentication gate, not project-level authorization. All authenticated users currently have access to all events. Restrict Access application membership to trusted operators only. Do not enable public access until project-level authorization, retention/redaction, and deployment verification are complete. Cloudflare Access must protect the API hostname; placing the UI on a separate hostname requires carefully configured same-origin routing or Access policies.

## Ingestion

- `POST /v1/webhooks/github` verifies the GitHub HMAC-SHA256 delivery signature against `ORB_WEBHOOK_SECRET` before parsing.
- `POST /v1/events` retains the legacy `ORB_INGEST_TOKEN` bootstrap bearer gate. **Do not treat this as final integration authorization.**
- `POST /v1/events/validate` is a public validation-only endpoint and does not persist data.

## Remaining deployment gates

### Production workflow

After the deploy workflow reaches `main`, run **Deploy API** from GitHub
Actions on `main`. The workflow uses the `production` environment and deploys
`orb-api` only at `api.orb.migos.club`. Both workers.dev and preview URLs are disabled.

Configure these environment variables in GitHub:

- `CLOUDFLARE_ACCOUNT_ID`, `CF_ACCESS_APP_ID`, `CF_ACCESS_AUD`, `CF_ACCESS_TEAM_DOMAIN`.
- `ORB_CI_REPOSITORIES`, a comma-separated list of allowed repositories.

Configure these environment secrets in GitHub:

- `CLOUDFLARE_API_TOKEN` with Access application and policy read access, plus
  permissions to deploy the Worker, bind its domain and queues, and migrate D1.
- `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` from a dedicated service
  token allowed by a Service Auth policy on the Orb API application.
- `ORB_INGEST_TOKEN`, `ORB_WEBHOOK_SECRET`, and `ORB_CI_READ_TOKEN`.
  Limit the GitHub credential to the allowed repositories and read permissions
  for Pull requests, Actions, and Checks.

The workflow validates Access configuration before mutating resources, applies
the checked-in migration to `orb-events`, deploys the Worker and its secrets,
then compares unauthenticated and authenticated requests to `/v1/health`.
The GitHub webhook requires its own delivery access configuration and a matching
signing secret before enabling real deliveries.

1. Install dependencies, generate lockfile, and pass TypeScript, frontend build, and Wrangler dry-run.
2. Apply D1 migrations and configure Cloudflare Access application, hostname policy, AUD, and team domain.
3. Set the GitHub webhook secret in Cloudflare and the matching GitHub App configuration.
4. Implement per-integration scoped credentials, project-level authorization, rate limits, payload retention/redaction, and replay controls.
5. Validate Access-protected reads and real signed webhook deliveries before opening public routes.

## GitHub App credential coherence

Production GitHub authentication uses three values that form one indivisible identity:

- `ORB_GITHUB_APP_ID`;
- `ORB_GITHUB_APP_INSTALLATION_ID`;
- `ORB_GITHUB_APP_PRIVATE_KEY`.

The App ID and private key must authenticate the same GitHub App, and the Installation ID must be one of that App's installations. A syntactically valid Installation ID from another App returns HTTP 404 when requesting an installation token.

Before changing production credentials, use `tooling/scripts/sync-orbot-production.sh`. It validates the PEM against the GitHub App API, verifies the expected Orbot App and the `rodkisten` installation, updates the `production` environment, and then dispatches an API-only production deploy.

The MCP authentication path also returns sanitized App/installation diagnostics when installation-token creation fails with 404. These diagnostics expose only App metadata and installation IDs, never JWTs, access tokens, or private keys.

See [the 2026-12-01 Orbot/Infisical recovery runbook](runbooks/orbot-infisical-recovery-2026-12-01.md) for the verified incident timeline and recovery procedure.
