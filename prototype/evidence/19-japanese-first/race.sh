#!/bin/bash
set -euo pipefail
for profile in 2B 0.8B; do
  tag=$1
  log="work/$tag-$profile.log"
  JA_VERSION=9 LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron name-trial.cjs "$profile" "$tag" 1898,1898,1898,1898,1898 >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
  test $(wc -l < work/$tag-$profile/replay.jsonl) -eq 5
  cp -n work/$tag-$profile/replay.jsonl results/$tag-$profile.jsonl
  tail -5 "$log"
done
