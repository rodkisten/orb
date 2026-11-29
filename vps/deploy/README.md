# VPS staging installation

Use a trusted checkout at /opt/orb, with dependencies installed as a non-root build user and readable by orb-mcp. Node >=22.13, pnpm, git and tar must be available on the system service PATH (not only in a personal shell).

Run `sudo bash /opt/orb/vps/deploy/install.sh`. It creates a dedicated account, private state directory and root-only environment file, and installs the unit. It does not enable or start it.

Populate /etc/orb-mcp.env securely using your secret manager. Required configuration includes ORB_VPS_MCP_TOKEN (at least 32 bytes), ORB_CI_REPOSITORIES (explicit comma-separated allowlist), and GitHub App credentials. Never commit the environment file. Infisical automated injection is a separate pending step.

Before activation verify the service user's access to Node, pnpm and the checkout. The current endpoint is internal bearer-only staging, not OAuth. Do not expose it via a public tunnel yet.

## Initial provisioning

From a clean, trusted checkout, run `bash vps/deploy/provision.sh`. It validates a tracked-source archive with the frozen lockfile before installing it under /opt/orb. Existing installations are refused. No automatic upgrade or rollback yet.

## Infisical (optional)

Set ORB_VPS_SECRET_PROVIDER=infisical, INFISICAL_PROJECT_ID, INFISICAL_ENV, INFISICAL_SECRET_PATH and a scoped INFISICAL_TOKEN in the protected systemd environment file. For self-hosted Infisical configure the CLI endpoint using INFISICAL_API_URL as appropriate for your installed CLI. The CLI injects secrets into the process, not into a generated plaintext file. Token renewal is not implemented; provision a valid scoped token and rotate it securely. Verify CLI flags against the installed version before activation. Default provider remains environment.
