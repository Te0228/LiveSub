#!/bin/bash
set -eu
py=../10-bench/.venv/bin/python
mkdir -p results work
if [ "$1" = baselines ];then
  test ! -f results/next.lock
  "$py" -B followup.py --extract
  node next-onset.cjs >results/next-onset.json
  shasum -a 256 next-trial.cjs next-onset.cjs next.json results/next-onset.json results/next-wav.json >results/next.lock
  set -- seven:7:0.8B seven:7:2B eight:8:2B eight:8:0.8B
else
  label=$1
  shasum -a 256 -c results/next.lock
  (cd ../../..; shasum -a 256 -c "prototype/evidence/19-japanese-first/results/$label.sha256") >"work/next-$label-before.log"
  shasum -a 256 "results/$label.sha256" results/next.lock results/next-{seven,eight}-*.jsonl followup.py audit.py >"results/next-$label.lock"
  set -- "$label:9:0.8B" "$label:9:2B"
fi
ids=$(node -p "require('./next.json').map(x=>x.id).join(',')")
for pair in "$@";do
 IFS=: read -r name version profile <<< "$pair"
 tag=next-$name
 log=work/$tag-$profile.log
 test ! -e "results/$tag-$profile.jsonl"
 date; echo "$name $profile"
 JA_VERSION=$version LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron next-trial.cjs "$profile" "$tag" "$ids" >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
 test "$(wc -l <"work/$tag-$profile/replay.jsonl")" -eq 32
 cp -n "work/$tag-$profile/replay.jsonl" "results/$tag-$profile.jsonl"
done
date
if [ -n "${label:-}" ];then
 (cd ../../..; shasum -a 256 -c "prototype/evidence/19-japanese-first/results/$label.sha256") >"work/next-$label-after.log"
 "$py" -B followup.py "$label" --write
fi
