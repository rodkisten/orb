# Infisical authentication on rod-kvm4

The public UI is https://secrets-kvm.migos.club. The existing Docker container rod-infisical publishes 8080/tcp on 127.0.0.1:8093. Keep this binding private and preserve the existing database and Redis containers.

## Verified diagnostics

`docker port rod-infisical` confirmed the loopback mapping. GET /api/status on the public hostname returned HTTP 302 and HTML; the local endpoint returned HTTP 200 and JSON. Universal Auth via the public hostname produced an empty token despite a success message. Cloudflare Access is the likely cause; the exact redirect target was not inspected.

## Next authentication test

Create or reuse a scoped Universal Auth machine identity with project read permissions, not organization admin. Use the Client ID from the authentication method, not the identity ID. Run `infisical login --domain=http://127.0.0.1:8093 --method=universal-auth --client-id=... --client-secret=... --silent --plain` with credentials supplied securely, not literal shell history. Validate the nonempty token and its project access without printing secrets. Local login succeeded on rod-kvm4. The operator confirmed the token was imported into the root-only /etc/orb-mcp.env. The configured environment is prod and secret path is /. The subsequent protected systemd injection probe reached the local API but returned HTTP 403: identity is not a member of the configured project. Add orb-vps under the target project's Access Control / Machine Identities with a read-only role granting access to the required prod secret path. Organization membership or admin status alone does not resolve this project membership error. Retry the same injection probe before starting the MCP. No database changes or token regeneration are needed solely for this membership error. Successful injection remains pending. Avoid passing secrets in process arguments on shared hosts; use supported secure input or a protected credential mechanism for production.

For the service, the proposed API URL is `http://127.0.0.1:8093/api`; verify the installed CLI's URL conventions. Edit the root-only environment file with `SUDO_EDITOR=micro sudoedit /etc/orb-mcp.env`. The current startup requires INFISICAL_TOKEN in its environment; a standalone token file is not automatically loaded. Automatic authentication and renewal remain pending. Never commit credentials or disable Cloudflare Access to make local authentication work.
