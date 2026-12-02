# Offline automation foundation

Separate disposable container; no manual profile volume, credentials, published ports or CDP listener. Run from browser/ with Docker build -t orb-automation-smoke automation, then docker run --rm --network none --shm-size=1g --cap-drop ALL --cap-add SYS_CHROOT --security-opt no-new-privileges:true --security-opt seccomp=./seccomp_profile.json orb-automation-smoke. The smoke exercises DOM, console and screenshot without external network access. Public navigation, session leases and MCP exposure remain disabled pending egress policy and authorization.
