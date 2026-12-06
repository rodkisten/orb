#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
exec python3 - <<'PY'
import json, uuid, datetime, urllib.request, urllib.parse, urllib.error
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None
client = urllib.request.build_opener(NoRedirect())
with open(".env.projects.json") as f:
    projects = json.load(f)
failed = False
for slug, p in projects.items():
    dsn = p["dsn"]
    key = urllib.parse.urlsplit(dsn).username
    event_id = uuid.uuid4().hex
    payload = json.dumps({
        "event_id": event_id,
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "platform": "other", "level": "error",
        "environment": "smoke-test", "message": f"Errors Tour: {slug}"
    })
    envelope = "\n".join([
        json.dumps({"event_id": event_id, "dsn": dsn}),
        json.dumps({"type": "event", "length": len(payload.encode())}),
        payload
    ]) + "\n"
    endpoint = f"https://errors.migos.club/api/{int(p['id'])}/envelope/?" + urllib.parse.urlencode({"sentry_key": key, "sentry_version": "7"})
    req = urllib.request.Request(endpoint, data=envelope.encode(), headers={
        "Content-Type": "application/x-sentry-envelope",
        "User-Agent": "Orb-Rustrak/1.0"
    })
    try:
        with client.open(req, timeout=20) as res:
            print(f"OK {slug}: HTTP {res.status} event={event_id}")
    except urllib.error.HTTPError as e:
        failed = True
        print(f"FAIL {slug}: HTTP {e.code}")
        print(e.read(500).decode(errors="replace").replace(key, "[REDACTED]"))
    except urllib.error.URLError:
        failed = True
        print(f"FAIL {slug}: transport error")
raise SystemExit(int(failed))
PY
