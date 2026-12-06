#!/usr/bin/env bash
set -euo pipefail

config="${ORB_HOST_CONFIG:-$HOME/.config/orb-host-agent/env}"
[[ -r "$config" ]] || { echo "Host Agent config not readable: $config" >&2; exit 1; }
set -a
source "$config"
set +a

base="http://127.0.0.1:${ORB_HOST_PORT:-8790}"
node=/opt/orb/runtime/bin/node
auth=(-H "Authorization: Bearer $ORB_HOST_TOKEN")
request() { curl -fsS "${auth[@]}" "$@"; }

command="${1:-}"
case "$command" in
  info) request "$base/info"; echo ;;
  run)
    project=$2
    recipe=$3
    request -X POST "$base/jobs"       -H 'Content-Type: application/json'       --data "{\"project\":\"$project\",\"recipe\":\"$recipe\"}"
    echo
    ;;
  status) request "$base/jobs/$2"; echo ;;
  logs) request "$base/jobs/$2/logs?after=${3:-0}&limit=${4:-64}"; echo ;;
  cancel) request -X POST "$base/jobs/$2/cancel"; echo ;;
  watch)
    id=$2
    cursor=0
    previous_state=
    cursor_file=$(mktemp)
    trap 'rm -f "$cursor_file"' EXIT
    while :; do
      status=$(request "$base/jobs/$id")
      state=$(printf '%s' "$status" | "$node" -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>console.log(JSON.parse(s).state))')
      if [[ "$state" != "$previous_state" ]]; then
        printf '━━━ %s ━━━\n' "$state"
        previous_state=$state
      fi
      page=$(request "$base/jobs/$id/logs?after=$cursor&limit=64")
      printf '%s' "$page" | "$node" -e '
        const fs=require("node:fs");
        let s="";
        process.stdin.on("data",c=>s+=c);
        process.stdin.on("end",()=>{
          const p=JSON.parse(s);
          for(const e of p.events) process.stdout.write(Buffer.from(e.data,"base64").toString("utf8"));
          fs.writeFileSync(process.argv[1], String(p.nextCursor));
        })' "$cursor_file"
      cursor=$(cat "$cursor_file")
      case "$state" in
        succeeded|failed|canceled)
          printf '%s\n' "$status"
          exit 0
          ;;
      esac
      sleep 1
    done
    ;;
  *)
    echo "Usage: $0 {info|run PROJECT RECIPE|status ID|logs ID [CURSOR] [LIMIT]|watch ID|cancel ID}" >&2
    exit 2
    ;;
esac
