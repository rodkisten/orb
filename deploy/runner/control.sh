#!/usr/bin/env bash
set -euo pipefail

[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
source /etc/orb-runner.env

base="http://127.0.0.1:${ORB_RUNNER_PORT:-8789}"
node=/opt/orb/runtime/bin/node
auth=(-H "Authorization: [REDACTED] $ORB_RUNNER_TOKEN")

request() {
  curl -fsS "${auth[@]}" "$@"
}

command="${1:-}"
case "$command" in
  info)
    request "$base/info"
    echo
    ;;
  status)
    request "$base/jobs/$2"
    echo
    ;;
  logs)
    request "$base/jobs/$2/logs?after=${3:-0}&limit=${4:-64}"
    echo
    ;;
  cancel)
    request -X POST "$base/jobs/$2/cancel"
    echo
    ;;
  submit)
    repo=$2
    sha=$3
    task=$4
    request -X POST "$base/jobs" \
      -H 'Content-Type: application/json' \
      --data "{\"repository\":\"$repo\",\"sha\":\"$sha\",\"task\":\"$task\"}"
    echo
    ;;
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
        succeeded|failed|timed_out|canceled)
          printf '%s\n' "$status"
          exit 0
          ;;
      esac
      sleep 1
    done
    ;;
  *)
    echo "Usage: $0 {info|submit REPO SHA TASK|status ID|logs ID [CURSOR] [LIMIT]|watch ID|cancel ID}" >&2
    exit 2
    ;;
esac
