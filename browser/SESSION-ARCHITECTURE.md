# ORBrowser session architecture

The existing /data/profiles/default profile is manual-only. Preserve its volume and installed Tampermonkey. Automated sessions use separate directories under /data/profiles/automation, never copy cookies or credentials from the manual profile.

The session policy module is a foundation, not a running automation service. HTTP URL validation is not an SSRF defense: before exposing navigation, implement destination/redirect and network egress controls, including private and metadata addresses.

Next: a same-origin noVNC client behind the existing Access application, with no password in URLs or persistent browser storage. Use a private Playwright controller with a dedicated Chrome profile and no published CDP port. Require explicit manual takeover and exclusive session leases before enabling automation. Bound console, screenshot and network artifacts; redact credentials. Do not expose arbitrary CDP or shell commands.

VNC password mounts must be existing regular files. Never remove the persistent profiles volume during upgrades.
