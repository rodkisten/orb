#!/usr/bin/env bash
set -euo pipefail

repo=rodkisten/orb
url=https://host.orb.migos.club

command -v gh >/dev/null || { echo "gh CLI is required" >&2; exit 1; }
gh auth status >/dev/null

printf '━━━ HOST AGENT LOCAL ━━━\n'
sudo /opt/orb/bin/orb-host-agent info >/dev/null

token=$(sudo awk -F= '
  $1 == "ORB_HOST_TOKEN" {
    sub(/^[^=]*=/, "")
    gsub(/^"|"$/, "")
    print
    exit
  }
' /etc/orb-host-agent.env)

[[ ${#token} -ge 32 ]] || { echo "ORB_HOST_TOKEN unavailable" >&2; exit 1; }

printf '━━━ SYNC PRODUCTION SECRET ━━━\n'
printf '%s' "$token" | gh secret set ORB_HOST_AGENT_TOKEN -R "$repo" -e production
unset token

gh variable set ORB_HOST_AGENT_URL -R "$repo" -e production --body "$url"

printf '━━━ EDGE EXPECTATION ━━━\n'
code=$(curl -sS -o /dev/null -w '%{http_code}' "$url/info" || true)
case "$code" in
  302|401|403) echo "Anonymous edge protected: HTTP $code" ;;
  *) echo "Unexpected anonymous edge response: HTTP $code" >&2; exit 1 ;;
esac

printf '━━━ DEPLOY API ━━━\n'
gh workflow run deploy.yml -R "$repo" --ref main -f target=api

echo "Host Agent production activation dispatched"
