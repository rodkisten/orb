# Offline automation foundation

Separate disposable container; no manual profile volume, credentials, published ports or CDP listener. Run from browser/ with Docker build -t orb-automation-smoke automation, then docker run --rm --network none --shm-size=1g --cap-drop ALL --cap-add SYS_CHROOT --security-opt no-new-privileges:true --security-opt seccomp=./seccomp_profile.json orb-automation-smoke. The smoke exercises DOM, console and screenshot without external network access. The process-local controller supports one disposable session, serialized operations, bounded console output, accessibility snapshots, click, fill and screenshots. It is not a network service. Public navigation, session leases and MCP exposure remain disabled pending egress policy and authorization.

## Prisma: native X3 smoke

The trusted Prisma status recipe inspects an already open `https://x.com/home` tab through its container-local page-level CDP WebSocket. It never navigates, injects a bundle, opens the closed shadow root, clicks settings, changes viewport or touches account controls. It reports only fixed booleans, viewport geometry, and X3 control counts. A passing result requires account navigation, a populated timeline, the native `#x3-root`, a shadow root, the settings launcher and dialog, and a rendered launcher. It proves native mount, not the installed bundle version or every interactive feature. A missing tab or partial mount is explicitly blocked rather than treated as success.

Run the offline unit tests with `node --test browser/automation/x3-live.test.mjs` from the repository root. For live evidence, run the trusted `prisma-status` Host Agent recipe with the Chrome home tab already open. No new CDP port or public endpoint is required.
