#!/bin/bash
set -eu
ids=$(../10-bench/.venv/bin/python -B -c "import json;print(','.join(json.load(open('topics.json'))))")
for arg in "$@"; do
 name=${arg%:*}; profile=${arg#*:}; tag=whole-$name; log=work/$tag-$profile.log
 test ! -e "results/$tag-$profile.jsonl"
 version=9
 if [ "$name" = eight ]; then version=8; fi
 date; echo "$name $profile"
 JA_VERSION=$version LIVESUB_JA_TIMING=1 ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron whole.cjs "$profile" "$tag" "$ids" >"$log" 2>&1 || { s=$?;tail -15 "$log";exit $s; }
 test "$(wc -l <"work/$tag-$profile/replay.jsonl")" -eq 3
 cp -n "work/$tag-$profile/replay.jsonl" "results/$tag-$profile.jsonl"
 date
done
