# Terminal credential provisioning

Status: Node 24 bootstrap CLI and 40 mocked tests implemented; no production credentials or Cloudflare resources created.

## Existing infrastructure

Reuse the host-network orb-host-kvm4 connector. Its existing host and browser ingress entries and Access audiences must remain unchanged. The new terminal origin is loopback 8791. The legacy PhotoIntel connector has a different observed egress IP and must not be modified.

Infisical is available at http://127.0.0.1:8093. Existing orb-vps identity is scoped to read prod/orb; do not expand it. Existing infisical-provision.mjs provisions identity configuration, not application secrets. github_secret_upsert only supports fixed Worker bindings and is not a vault writer.

## Fixed provisioning contract

Create a dedicated terminal project or explicitly scoped folder and temporary bootstrap identity with create/read only for that scope. Runtime identity gets read only. Use prod as the environment slug. Store MANAGE_TERMINAL_GATEWAY_SECRET and a single MANAGE_TERMINAL_ACCESS_CREDENTIALS JSON object with clientId and clientSecret. The Worker receives the individual bindings only during deployment; split vault entries are rejected. SSH private key stays on host. Existing HMAC must be imported from root-owned gateway.env without rotation or printing. Reject duplicates with differing values; rotation is a separate operation.

Use a trusted operator-side Node 24 process with fixed endpoints and destination names, not an arbitrary MCP secret writer. Cloudflare service-token creation response must be transferred directly in memory to Infisical; never emit response body, argv values, artifacts or job logs. If creation or persistence is uncertain, retain the operator lock and reconcile without blindly retrying or revoking a potentially persisted token. Only revoke a known newly-created token before persistence begins. Do not reuse the existing PhotoIntel token.

## Operator CLI

Run from a reviewed trusted checkout on kvm4 with Node 24, using a dedicated bootstrap identity and a least-privilege Cloudflare API token (Access: Service Tokens Write for the fixed account). Supply the following environment variables through a trusted local secret channel, never as command arguments or in chat:

- TERMINAL_INFISICAL_PROJECT_ID
- TERMINAL_INFISICAL_CLIENT_ID
- TERMINAL_INFISICAL_CLIENT_SECRET
- TERMINAL_CLOUDFLARE_API_TOKEN

The CLI reads the existing root-owned gateway.env directly (no shell evaluation, no symlinks, no world access or group write). Run as an authorized local operator able to read that file. Inspect the project role and its allowed paths separately; the negative / and /orb probes are sanity checks, not proof of all permissions. The approved dedicated folder is prod/terminal.

```sh
cd /home/rod/code/orb
/opt/node24/bin/node packages/host-agent/src/terminal-secret-cli.mjs --dry-run
```

Only after a satisfactory dry run and review of identity permissions, run the same command with --apply from the trusted local context. The CLI does not change DNS, Access applications, tunnel ingress, or Worker bindings. Apply acquires /run/lock/rod-terminal-secret-provision; an existing lock prevents a second apply. Uncertain outcomes retain the lock. Reconcile vault and Cloudflare inventory before an authorized operator removes the empty lock directory; never blindly rerun or rotate. The lock is local to the host and cannot coordinate external operators.

Dry-run performs authenticated reads only. Reuse checks the named token's client ID, enabled state and expiry but cannot verify the existing secret against Cloudflare until authenticated integration testing. Incomplete inventory fails closed; do not bypass it.

Tests: npm --prefix packages/host-agent run test:terminal-provision (Node 24, mocked HTTP, no real credentials).

## Activation gates

1. Verify scoped identity and negative access outside scope.
2. Verify existing HMAC imported without exposing it.
3. Create dedicated service token and persist credentials before creating public DNS.
4. Create service-auth-only Access application; use its audience and team photointel in new ingress originRequest.access, required true.
5. Preserve existing tunnel config and fallback; re-read before update and verify after.
6. Create proxied DNS only after policy and ingress verification.
7. Deploy Worker secrets from vault without printing; verify unauthorized rejection, authenticated health, PTY and SFTP remotely.
8. Revoke temporary bootstrap permissions. Keep legacy gateway unchanged until explicit cutover.

## Pending

Dedicated Infisical project/folder and scoped bootstrap identity are not yet confirmed. Cloudflare provisioning credential must be supplied through a trusted local secret channel; the existing MCP connection cannot transfer a one-time service-token secret directly into the local vault. No generic secret-write endpoint should be exposed to solve this.

## Edge and Worker cutover (2026-12-04)

Read-only Cloudflare inventory: orb-host-kvm4 configuration revision 3, two
existing Access-protected routes (host and browser) and 404 fallback, WARP
disabled; no terminal.migos.club Access application or DNS record, and no
manage-to-terminal-gateway service token. Production photointel-manage has
four terminal bindings but no MANAGE_TERMINAL_GATEWAY_SECRET. Its currently
observed deployment is e1bb4436-f9ee-401a-87f3-3b2ee978f1e8 (100% version
4c66472d-573c-4191-9662-e0aed4d23504). This is inventory, not permission to
activate that version; re-read immediately before any mutation.

Pure helpers in terminal-edge-plan.mjs prepare the self-hosted Access
application, a single non_identity service-token policy, the protected
ingress insertion (preserving existing routes, WARP and 404 fallback), and
a proxied CNAME. They reject unexpected state and never apply infrastructure
changes by themselves. The operator must obtain the dedicated token ID
after scoped vault provisioning, create and verify the policy, then re-read
the tunnel configuration before applying the planned change. The Tunnel API
does not provide an atomic compare-and-swap here; serialize writers and
verify immediately afterward. Verify the exact policy and the absence of
overlapping permissive Access policies before publishing DNS.

The Worker cutover CLI reads the same fixed local HMAC and target allowlist
and retrieves the unified credential pair from the dedicated Infisical
identity. Use a separate least-privilege TERMINAL_WORKER_API_TOKEN for the
fixed production Worker, not the Access provisioning token. The new URL is
fixed to terminal.migos.club; the initial allowlist is kvm4 only.

After positive/negative edge checks and **after deploying and verifying the
reviewed Manage code**, run from the trusted operator context:

```sh
cd /home/rod/code/orb
/opt/node24/bin/node packages/host-agent/src/terminal-worker-cli.mjs --dry-run
```

The read-only output includes the deployment and version IDs, binding names
only, and planned actions. If reviewed and stable, an authorized operator
can run the CLI with --apply DEPLOYMENT_ID (the fresh dry-run deployment ID,
not the historical ID above). Apply acquires a local lock, runs the remote
PTY/resize/replay and SFTP version-conflict smoke in the reviewed Rodverse
checkout (credentials only through child stdin, output discarded apart from
a bounded success marker), then updates the five fixed bindings via a single
bulk Worker secrets PATCH. The script requires the deployment ID to match
again immediately before the write; no blind retry. It verifies a new
deployment/version and the five binding names afterward. The API does not
reveal secret values, so authenticated browser smoke remains mandatory.
Unexpected/ambiguous writes retain the lock and report only non-secret
rollback metadata. A local lock cannot coordinate other operators.

Keep the legacy gateway running and preserve its configuration. Capture the
actual previous deployed version and confirm rollback is possible before
applying; don't assume past versions can recover rotated credentials. On a
failed browser smoke, stop cutover, reconcile current Worker deployment
and restore the reviewed prior version/configuration if viable. Do not
delete the candidate route or legacy gateway until explicit review.


## Guarded edge activation CLI (2026-12-05)

The Manage release at rodverse/rodverse c1f97490 succeeded (Actions run
47514297775). Cloudflare confirmed deployment
3d4fb792-9e59-4caa-9306-1547ba29314a, version
ba2f54bf-8d2e-448a-b68b-f088d04222a4 at 100%. At that time the terminal
hostname, service token and DNS were still absent, the tunnel was at revision
3, and the Worker still lacked MANAGE_TERMINAL_GATEWAY_SECRET. These are
observations only, not fresh authorization or credentials.

After successful credential bootstrap, grant a **separate** scoped
TERMINAL_EDGE_API_TOKEN with Access Apps and Policies Write, Access Service
Tokens Read, Cloudflare Tunnel Write (fixed account), and DNS Write (fixed
zone). Supply the dedicated Infisical read identity through a trusted channel.
The Node 24 operator CLI verifies the vault HMAC against the local root-owned
file, checks local gateway health, finds the one named service token matching
the vault client ID, and rejects overlapping Access scopes (including
wildcards and paths), existing DNS and unexpected tunnel state.

```sh
cd /home/rod/code/orb
/opt/node24/bin/node packages/host-agent/src/terminal-edge-cli.mjs --dry-run
```

Only after reviewing the dry run, serialize other infrastructure writers and
run with --apply REVISION (the revision returned by that dry run, not a
historical revision). It creates the Access application, verifies exactly one
dedicated service-token policy, inserts the protected tunnel route, verifies
the entire preserved configuration, and only then creates the DNS record.
It rechecks the protected route and policy after DNS publication. It does not
change existing routes, tokens, Worker bindings, or legacy gateway. Local lock
/run/lock/rod-terminal-edge-cutover blocks concurrent local apply operations;
if any write is attempted and the result is uncertain, it retains the lock.
Reconcile via read-only inventory before an authorized operator removes a
lock or performs recovery; no automatic deletion, overwrite or retry.
Cloudflare Tunnel has no atomic revision compare-and-swap, so this lock is
not a substitute for coordination with other operators.

After edge activation, the separate Worker CLI remains responsible for remote
negative/positive smoke, PTY/SFTP, and the reviewed Worker binding deployment.
Do not attempt activation until the dedicated token has been safely stored.

Tests: npm --prefix packages/host-agent run test:terminal-provision.

## Operator diagnostics

The three CLIs now report `stage: environment` with only the missing and
invalid variable **names**, before obtaining any lock or creating adapters.
The project ID must be the dedicated Infisical UUID, and credential values
must be single-line, trimmed strings. A sudo preserved variable must first
be exported in the calling shell. Do not print the values, use shell tracing,
or copy credentials into chat. The bootstrap distinguishes vault scope,
local gateway HMAC, vault read, token inventory, and operator lock failures.
An environment failure is read-only; no resource was created.
