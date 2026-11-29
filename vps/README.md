# Orb VPS adapter

Staging composition root for a persistent Node process. Credentials may be injected through Infisical CLI environment injection or another implementation of GithubCredentialsProvider. Credentials are loaded at startup; restart after rotation. The file index implementation is injected, not executed through a shell.

No public listener, host command execution or Docker socket access is enabled by this package. MCP transport, authorization, local index adapter, persistent journal and service deployment are pending. Do not expose this staging adapter publicly.
