# Terminal credential provisioning

Status: design only; no credentials or Cloudflare resources created.

## Existing infrastructure

Reuse the host-network orb-host-kvm4 connector. Its existing host and browser ingress entries and Access audiences must remain unchanged. The new terminal origin is loopback 8791. The legacy PhotoIntel connector has a different observed egress IP and must not be modified.

Infisical is available at http://127.0.0.1:8093. Existing orb-vps identity is scoped to read prod/orb; do not expand it. Existing infisical-provision.mjs provisions identity configuration, not application secrets. github_secret_upsert only supports fixed Worker bindings and is not a vault writer.

## Fixed provisioning contract

Create a dedicated terminal project or explicitly scoped folder and temporary bootstrap identity with create/read only for that scope. Runtime identity gets read only. Use prod as the environment slug. Store only MANAGE_TERMINAL_GATEWAY_SECRET, MANAGE_TERMINAL_ACCESS_CLIENT_ID and MANAGE_TERMINAL_ACCESS_CLIENT_SECRET. SSH private key stays on host. Existing HMAC must be imported from root-owned gateway.env without rotation or printing. Reject duplicates with differing values; rotation is a separate operation.

Use a trusted operator-side Node 24 process with fixed endpoints and destination names, not an arbitrary MCP secret writer. Cloudflare service-token creation response must be transferred directly in memory to Infisical; never emit response body, argv values, artifacts or job logs. If persistence fails, revoke the newly created token or report its non-secret identifier for cleanup. Do not reuse the existing PhotoIntel token.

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
