# Machine gateway pilot

Only trusted HTTP applications may be exposed on migos.club. Sibling hosts share a registrable domain; stripping HTTP cookies does not prevent browser scripts from setting domain cookies. Use a separate registrable domain for untrusted applications.

## Installation

Build with `cargo build --release --locked`. Install the binary as /usr/local/bin/orb-machine-gateway and the provided unit in /etc/systemd/system. Create /etc/orb/machine-gateway.env with mode 0600 using the example. Configure distinct Cloudflare Access audiences for the admin and application hosts. Start with a single explicitly approved port.

## Tunnel

Use explicit DNS and tunnel ingress hostnames for the pilot, not an apex wildcard. Route machine-admin.migos.club and the approved machine-PORT.migos.club to http://127.0.0.1:19000. Preserve existing ingress rules. Require Access authentication on both hosts, with distinct audiences. Disable caching. Do not expose port 19000 directly.

## Acceptance

Verify unauthenticated requests cannot reach either host, authorized requests reach only the intended application, administrative audience isolation, denied ports, and existing unrelated hostnames. Test WebSocket only after HTTP acceptance. Upstream TLS and application cookies are not supported by this pilot.

## Rollback

Remove only the pilot DNS and ingress entries, then stop and disable orb-machine-gateway. Preserve existing tunnel routes and Access applications.
