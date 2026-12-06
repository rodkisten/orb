#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077
exec python3 - "$@" <<'PY'
import json, os, pathlib, urllib.request, urllib.error, http.cookiejar, tempfile, fcntl
root = pathlib.Path.cwd()
lock = open(root / ".env", "r")
fcntl.flock(lock, fcntl.LOCK_EX)
env = dict(line.rstrip("\n").split("=", 1) for line in lock if "=" in line and not line.startswith("#"))
base = "http://127.0.0.1:" + env.get("RUSTRAK_PORT", "18080")
# Aceita cookies Secure somente neste transporte local de loopback.
class LoopbackCookiePolicy(http.cookiejar.DefaultCookiePolicy):
    def return_ok_secure(self, cookie, request):
        if request.host == base.removeprefix("http://"):
            return True
        return super().return_ok_secure(cookie, request)
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
opener = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    NoRedirect(),
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar(policy=LoopbackCookiePolicy())),
)
token = os.environ.get("RUSTRAK_API_TOKEN")
def api(path, data=None):
    headers = {"Accept": "application/json"}
    if token: headers["Authorization"] = "Bearer " + token
    if data is not None: headers["Content-Type"] = "application/json"
    req = urllib.request.Request(base + path, data=None if data is None else json.dumps(data).encode(), headers=headers)
    try:
        with opener.open(req, timeout=30) as response:
            if response.status == 202: raise SystemExit("Two-factor authentication requires an API token")
            return json.load(response)
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"{path}: HTTP {exc.code}") from None
if not token:
    email, password = env["CREATE_SUPERUSER"].split(":", 1)
    api("/auth/login", {"email": email, "password": password})
projects = {}
page = 1
while True:
    result = api(f"/api/projects?per_page=100&page={page}")
    projects.update({p["slug"]: p for p in result["items"]})
    if page >= result["total_pages"]: break
    page += 1
desired = {"orb":"Orb", "jardim":"Jardim", "userscripts":"Userscripts", "shell":"Shell", "rodtui":"RodTUI", "manage":"Manage", "orb-runner":"Orb Runner", "orb-host-agent":"Orb Host Agent", "orb-mcp":"Orb MCP"}
output = {}
for slug, name in desired.items():
    p = projects.get(slug)
    if p is None:
        p = api("/api/projects", {"name":name, "slug":slug})
        print(f"Created {slug} (id={p['id']})")
    else:
        print(f"Existing {slug} (id={p['id']})")
    if p["slug"] != slug or not p.get("dsn"): raise SystemExit(f"Unexpected project response: {slug}")
    output[slug] = {"id":p["id"], "dsn":p["dsn"]}
# Escreve atomicamente, sem imprimir chaves nos logs.
with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False) as f:
    json.dump(output, f, indent=2)
    f.write("\n")
    tmp = f.name
os.replace(tmp, root / ".env.projects.json")
print("Project registry saved to .env.projects.json")
PY
