#!/bin/bash
set -eu
ids=$(node -p "require('./results/blind-wav.json').map(x=>x.id).join(',')")
for pair in seven:7:0.8B current:20:0.8B current:20:2B seven:7:2B;do
  IFS=: read -r name version profile <<< "$pair"
  tag=blind-$name
  log=work/$tag-$profile.log
  file=results/$tag-$profile.jsonl
  test ! -e "$file"
  shasum -a 256 -c results/freeze.sha256 >"work/check-$name-$profile.log"
  date; echo "$tag $profile"
  JA_VERSION=$version LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron trial.cjs "$profile" "$tag" "$ids" >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
  test "$(wc -l <"work/$tag-$profile/replay.jsonl")" -eq 32
  cp -n "work/$tag-$profile/replay.jsonl" "$file"
done
shasum -a 256 -c results/freeze.sha256 >work/check-end.log
date
