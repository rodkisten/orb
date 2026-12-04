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
