#!/bin/bash
set -euo pipefail
label=$1
index=$(node -p 'require("./next.json").findIndex(r=>r.id===1825)')
test "$index" -ge 0
for p in 0.8B 2B; do
  log="work/$label-$p.log"
  test ! -e "results/$label-$p.jsonl"
  JA_VERSION=9 LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron name-whole.cjs "$p" "$label" "$index" 1 >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
  test "$(wc -l <"work/$label-$p/replay.jsonl")" -eq 1
  cp -n "work/$label-$p/replay.jsonl" "results/$label-$p.jsonl"
  tail -8 "$log"
done
