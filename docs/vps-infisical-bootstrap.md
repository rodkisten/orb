# VPS MCP credential bootstrap

The production Worker and VPS MCP have independent credential environments. GitHub Actions and Cloudflare Worker secrets are write-only through their administrative APIs.

## Required configuration

- Infisical project: Orb, environment `prod`, path `/`.
- Local API: `http://127.0.0.1:8093/api`.
- GitHub App: `ORB_GITHUB_APP_ID`, `ORB_GITHUB_APP_INSTALLATION_ID`, `ORB_GITHUB_APP_PRIVATE_KEY` (or `ORB_CI_READ_TOKEN` as fallback).
- MCP authentication: `ORB_VPS_MCP_TOKEN`.
- Repository allowlist: `ORB_CI_REPOSITORIES`.

## Secure synchronization design

Use a manually dispatched workflow on the trusted main branch. Source the GitHub App private key from Actions secrets and the IDs from Actions variables. Use a dedicated Infisical machine identity with write permission limited to the required destination. Use a dedicated Cloudflare Access service token scoped to the Infisical API, not the shared KVM application. Preserve existing human access. Never log secret values, upload them as artifacts, or expose them in workflow outputs. Do not overwrite unrelated secrets. Verify names and successful authentication before restarting the service.

## Recovery checks

```sh
sudo systemctl status orb-mcp --no-pager
sudo journalctl -u orb-mcp -n 50 --no-pager
```

If the service reports `GitHub credentials unavailable`, verify presence of all three GitHub App variables inside the actual Infisical-injected service environment without printing values. Verify the MCP token independently. Keep local bootstrap tokens root-readable only. Do not copy secrets into the checkout.

## Provisioning status

The dedicated Access policy, synchronization identity and workflow still require provisioning and end-to-end validation. This document records the intended procedure, not a completed deployment.
