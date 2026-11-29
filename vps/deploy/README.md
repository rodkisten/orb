# VPS staging installation

Use a trusted checkout at /opt/orb, with dependencies installed as a non-root build user and readable by orb-mcp. Node >=22.13, pnpm, git and tar must be available on the system service PATH (not only in a personal shell).

Run `sudo bash /opt/orb/vps/deploy/install.sh`. It creates a dedicated account, private state directory and root-only environment file, and installs the unit. It does not enable or start it.

Populate /etc/orb-mcp.env securely using your secret manager. Required configuration includes ORB_VPS_MCP_TOKEN (at least 32 bytes), ORB_CI_REPOSITORIES (explicit comma-separated allowlist), and GitHub App credentials. Never commit the environment file. Infisical automated injection is a separate pending step.

Before activation verify the service user's access to Node, pnpm and the checkout. The current endpoint is internal bearer-only staging, not OAuth. Do not expose it via a public tunnel yet.
