#!/usr/bin/env bash
set -euo pipefail

[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
source /etc/orb-runner.env

base="http://127.0.0.1:${ORB_RUNNER_PORT:-8789}"
node=/opt/orb/runtime/bin/node
auth=(-H "Authorization: Bearer $ORB_RUNNER_TOKEN")

request() {
  curl -fsS "${auth[@]}" "$@"
}

command="${1:-}"
case "$command" in
  session)
    action=${2:?Missing session action}
    shift 2

    case "$action" in
      create)
        [[ $# == 2 ]] || exit 2
        payload=$("$node" -e '
          const [repository,sha]=process.argv.slice(1);
          console.log(JSON.stringify({repository,sha}));
        ' -- "$@")
        request -X POST "$base/sessions" \
          -H 'Content-Type: application/json' \
          --data "$payload"
        ;;
      list)
        [[ $# == 0 ]] || exit 2
        request "$base/sessions"
        ;;
      status|history|run|cancel|rollback|close|patch)
        id=${1:?Missing session ID}
        shift
        [[ "$id" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || exit 2

        case "$action" in
          status)
            request "$base/sessions/$id"
            ;;
          history)
            request "$base/sessions/$id/history"
            ;;
          patch)
            request "$base/sessions/$id/patch?offset=${1:-0}&limit=8192"
            ;;
          run)
            [[ $# -gt 0 ]] || exit 2
            payload=$("$node" -e '
              console.log(JSON.stringify({
                argv:process.argv.slice(1)
              }));
            ' -- "$@")
            request -X POST "$base/sessions/$id/run" \
              -H 'Content-Type: application/json' \
              --data "$payload"
            ;;
          rollback)
            [[ $# == 1 && "$1" =~ ^[0-9]+$ ]] || exit 2
            request -X POST "$base/sessions/$id/rollback" \
              -H 'Content-Type: application/json' \
              --data "{\"generation\":$1}"
            ;;
          cancel|close)
            request -X POST "$base/sessions/$id/$action" \
              -H 'Content-Type: application/json' \
              --data '{}'
            ;;
        esac
        ;;
      *)
        echo "Unknown session action" >&2
        exit 2
        ;;
    esac
    echo
    ;;
  info)
    request "$base/info"
    echo
    ;;
  status)
    request "$base/jobs/$2"
    echo
    ;;
  manifest)
    [[ $# == 2 ]] || exit 2
    id=$2
    [[ "$id" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || exit 2

    request --max-time 15 \
      --max-filesize 65536 \
      "$base/jobs/$id/manifest"

    echo
    ;;
  artifact)
    [[ $# == 2 ]] || exit 2
    id=$2
    [[ "$id" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]] || exit 2

    stage=$(mktemp -d)
    trap 'rm -rf -- "$stage"' EXIT

    request --max-time 15 \
      --max-filesize 65536 \
      "$base/jobs/$id/manifest" \
      > "$stage/manifest.json"

    request --max-time 30 \
      --max-filesize 8388608 \
      "$base/jobs/$id/artifact" \
      > "$stage/changes.patch"

    "$node" -e '
      const fs = require("node:fs");
      const crypto = require("node:crypto");

      const [root, jobId] = process.argv.slice(1);

      const manifest = JSON.parse(
        fs.readFileSync(root + "/manifest.json", "utf8")
      );

      const path = root + "/changes.patch";
      const size = fs.statSync(path).size;

      if (
        manifest.kind !== "git-patch" ||
        manifest.jobId !== jobId ||
        manifest.filename !== "changes.patch" ||
        !/^[a-f0-9]{40}$/.test(manifest.baseSha) ||
        !Number.isSafeInteger(manifest.bytes) ||
        manifest.bytes < 0 ||
        manifest.bytes > 8388608 ||
        manifest.bytes !== size
      ) throw new Error("Invalid patch manifest");

      const bytes = fs.readFileSync(path);

      const digest = crypto.createHash("sha256")
        .update(bytes)
        .digest("hex");

      if (digest !== manifest.sha256)
        throw new Error("Artifact checksum mismatch");

      process.stdout.write(bytes);
    ' -- "$stage" "$id"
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
    if [[ $# -lt 4 ]]; then
      echo "Usage: submit REPO SHA TASK [ARGS...]" >&2
      exit 2
    fi

    repo=$2
    sha=$3
    task=$4

    shift 4

    payload=$("$node" -e '
      const [repository, sha, task, ...args] = process.argv.slice(1);
      process.stdout.write(JSON.stringify({
        repository,
        sha,
        task,
        ...(args.length ? { args } : {}),
      }));
    ' -- "$repo" "$sha" "$task" "$@")

    request -X POST "$base/jobs" \
      -H 'Content-Type: application/json' \
      --data "$payload"
    echo
    ;;
  watch)
    id=${2:?Missing job ID or all}
    format=pretty
    if [[ ${3:-} == --format && $# == 4 ]]; then
      format=$4
    elif [[ $# != 2 ]]; then
      echo "Usage: watch ID|all [--format pretty|json|raw]" >&2
      exit 2
    fi
    case "$format" in pretty|json|raw) ;; *) echo "Invalid format" >&2; exit 2;; esac
    cursor=0
    cursor_file=$(mktemp)
    trap 'rm -f "$cursor_file"' EXIT
    while :; do
      if [[ "$id" == all ]]; then
        status='{"state":"running"}'
        path=/jobs/logs
      else
        status=$(request "$base/jobs/$id")
        path=/jobs/$id/logs
      fi
      state=$(printf '%s' "$status" | "$node" -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>console.log(JSON.parse(s).state))')
      page=$(request "$base$path?after=$cursor&limit=64")
      printf '%s' "$page" | "$node" -e '
        const fs=require("node:fs");
        let s="";
        process.stdin.on("data",c=>s+=c);
        process.stdin.on("end",()=>{
          const p=JSON.parse(s), format=process.argv[2], global=process.argv[3]==="all";
          for(const e of p.events) {
            const tag=e.commandId?.slice(0,8);
            if(format==="json") console.log(JSON.stringify(e));
            else if(e.type==="command.started") {
              if(format==="pretty") console.log("\n━━━ ["+tag+"] "+e.argv.join(" ")+" · "+e.cwd+" ━━━");
            } else if(e.type==="command.finished") {
              if(format==="pretty") console.log("\n━━━ ["+tag+"] "+e.status+" · exit "+(e.exitCode??"—")+" · "+e.durationMs+"ms ━━━");
            } else {
              const data=Buffer.from(e.data,"base64");
              if(global && format==="pretty") {
                const prefix="["+(e.jobId??"").slice(0,8)+(tag?"/"+tag:"")+"] ";
                process.stdout.write(prefix+data.toString("utf8").replace(/\n(?=.)/g,"\n"+prefix)+(data.at(-1)===10?"":"\n"));
              } else process.stdout.write(data);
            }
          }
          fs.writeFileSync(process.argv[1], p.nextCursor+" "+p.hasMore+"\n");
        })' "$cursor_file" "$format" "$id"
      read -r cursor more < "$cursor_file"
      if [[ "$more" == true ]]; then continue; fi
      case "$state" in
        succeeded|failed|timed_out|canceled)
          if [[ "$format" == json ]]; then printf '%s\n' "$status"; fi
          if [[ "$format" == pretty ]]; then printf '\n━━━ %s ━━━\n' "$state"; fi
          exit 0
          ;;
      esac
      sleep 1
    done
    ;;
  *)
    echo "Usage: $0 {info|submit REPO SHA TASK [ARGS...]|status ID|logs ID [CURSOR] [LIMIT]|watch ID|all [--format pretty|json|raw]|cancel ID|manifest ID|artifact ID}" >&2
    exit 2
    ;;
esac
