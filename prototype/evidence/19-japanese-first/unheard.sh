#!/bin/bash
set -eu
py=../10-bench/.venv/bin/python
mkdir -p results work
"$py" -B prepare_unheard.py
ids=$(node -p "require('./unheard.json').map(x=>x.id).join(',')")
if [ "$1" = baselines ];then
  "$py" -B unheard.py --extract
  node new-onset.cjs >results/unheard-onset.json
  shasum -a 256 new-trial.cjs new-onset.cjs unheard.json results/unheard-onset.json results/unheard-wav.json >results/unheard.lock
  set -- seven:7:0.8B seven:7:2B eight:8:2B eight:8:0.8B
else
  label=$1
  shasum -a 256 -c results/unheard.lock
  (cd ../../..; shasum -a 256 -c "prototype/evidence/19-japanese-first/results/$label.sha256") >"work/unheard-$label-before.log"
  shasum -a 256 "results/$label.sha256" results/unheard.lock results/unheard-{seven,eight}-*.jsonl unseen_score.py audit.py >"results/unheard-$label.lock"
  set -- "$label:9:0.8B" "$label:9:2B"
fi
for pair in "$@";do
 IFS=: read -r name version profile <<< "$pair"
 tag=unheard-$name
 log=work/$tag-$profile.log
 test ! -e "results/$tag-$profile.jsonl"
 date; echo "$name $profile"
 JA_VERSION=$version LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron new-trial.cjs "$profile" "$tag" "$ids" >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
 test "$(wc -l <"work/$tag-$profile/replay.jsonl")" -eq 32
 cp -n "work/$tag-$profile/replay.jsonl" "results/$tag-$profile.jsonl"
done
date
if [ -n "${label:-}" ];then
 (cd ../../..; shasum -a 256 -c "prototype/evidence/19-japanese-first/results/$label.sha256") >"work/unheard-$label-after.log"
 "$py" -B unseen_score.py "$label" --write
fi
