#!/bin/bash
set -euo pipefail
for p in 2B 0.8B;do
  log="work/$1-$p.log"
  test ! -e "results/$1-$p.jsonl"
  JA_VERSION=9 LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron name-whole.cjs "$p" "$1" 1898,2006 >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
  test $(wc -l <work/$1-$p/replay.jsonl) -eq 2
  cp -n work/$1-$p/replay.jsonl results/$1-$p.jsonl
  tail -10 "$log"
done
