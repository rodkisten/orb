#!/usr/bin/env bash
set -euo pipefail
uid=$(id -u)
[[ "$uid" != 0 ]] || { echo "Run as orb-runner" >&2; exit 1; }
export DOCKER_HOST="unix:///run/user/$uid/docker.sock"
docker info --format '{{json .SecurityOptions}}' | grep -q 'name=rootless'
docker info --format 'Cgroup driver: {{.CgroupDriver}}; version: {{.CgroupVersion}}'
docker run --rm --memory=128m --cpus=0.5 --pids-limit=32 --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --user=10001:10001 alpine:3.22 sh -ec '
test "$(id -u)" = 10001
test "$(cat /sys/fs/cgroup/memory.max)" = 134217728
test "$(cat /sys/fs/cgroup/pids.max)" = 32
read quota period < /sys/fs/cgroup/cpu.max
test "$((quota * 2))" = "$period"
echo "Rootless resource limits verified"
'
