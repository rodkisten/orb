#!/usr/bin/env bash
set -euo pipefail
: "${NODE_TAG:=node:24-bookworm}"
: "${RUST_TAG:=rust:1-bookworm}"
: "${PYTHON_TAG:=python:3.13-bookworm}"
for pair in "NODE_BASE=$NODE_TAG" "RUST_BASE=$RUST_TAG" "PYTHON_BASE=$PYTHON_TAG"; do
  key=${pair%%=*}
  image=${pair#*=}
  digest=$(docker buildx imagetools inspect "$image" --format '{{json .Manifest}}' | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{const d=JSON.parse(s).digest;if(!/^sha256:[a-f0-9]{64}$/.test(d))process.exit(1);console.log(d)})')
  printf '%s=%s@%s\n' "$key" "$image" "$digest"
done
